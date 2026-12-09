import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const MAP_URL =
  "models-animations/car_driving_simulator_sf_-_san_francisco.glb";
const RIGGED_URL =
  "models-animations/rigged_t-pose_human_male_w_50_face_blendshapes.glb";
const ANIMATION_ROOT = "models-animations/fbx/";

const canvas = document.querySelector("#scene");
const statusElement = document.querySelector("#status");
const percentElement = document.querySelector("#percent");
const progressElement = document.querySelector("#progress");
const detailElement = document.querySelector("#detail");
const performanceElement = document.querySelector("#performance");
const errorElement = document.querySelector("#error");
const characterSelect = document.querySelector("#character");
const animationSelect = document.querySelector("#animation");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9abed2);

const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 100000);
camera.position.set(45, 32, 45);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = false;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.rotateSpeed = 0.65;
controls.zoomSpeed = 0.8;
controls.panSpeed = 0.7;
controls.minDistance = 1;

scene.add(new THREE.HemisphereLight(0xd8efff, 0x44443d, 1.65));
scene.add(new THREE.AmbientLight(0xffffff, 0.28));
const keyLight = new THREE.DirectionalLight(0xffe6c2, 2.1);
keyLight.position.set(1, 2, 1);
scene.add(keyLight);

const gltfLoader = new GLTFLoader();
const fbxLoader = new FBXLoader();
const clips = new Map();
let activeCharacter = null;
let animatedCharacter = null;
let riggedCharacter = null;
let mixer = null;
let worldBounds = null;
let loadSequence = 0;
let characterSelectionSequence = 0;
let frameHandle = 0;
let previousFrameTime = 0;
let slowFrames = 0;

function setStatus(message, detail = "") {
  statusElement.textContent = message;
  if (detail) detailElement.textContent = detail;
}

function setProgress(event, requestId) {
  if (requestId !== loadSequence) return;
  if (event.lengthComputable && event.total > 0) {
    const ratio = Math.min(event.loaded / event.total, 1);
    progressElement.value = ratio;
    percentElement.textContent = `${Math.round(ratio * 100)}%`;
    detailElement.textContent = `${formatBytes(event.loaded)} of ${formatBytes(event.total)}`;
  } else {
    progressElement.removeAttribute("value");
    percentElement.textContent = "";
    detailElement.textContent = `${formatBytes(event.loaded)} downloaded`;
  }
}

function beginLoad(message, detail) {
  const requestId = ++loadSequence;
  progressElement.value = 0;
  percentElement.textContent = "";
  setStatus(message, detail);
  return requestId;
}

function finishLoad(requestId, message, detail) {
  if (requestId !== loadSequence) return;
  progressElement.value = 1;
  percentElement.textContent = "100%";
  setStatus(message, detail);
}

function loadAsset(loader, url, label) {
  const requestId = beginLoad(`Loading ${label}…`, url);
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (asset) => {
        finishLoad(requestId, `${label} ready`, "Asset loaded and added to the scene");
        resolve(asset);
      },
      (event) => setProgress(event, requestId),
      (error) => {
        if (requestId === loadSequence) {
          percentElement.textContent = "";
          progressElement.value = 0;
        }
        reject(new Error(`Could not load ${label} (${url}): ${error.message || error}`));
      },
    );
  });
}

function geometrySignature(geometry) {
  const attributes = Object.entries(geometry.attributes)
    .map(
      ([name, attribute]) =>
        `${name}:${attribute.itemSize}:${attribute.normalized}:${attribute.array.constructor.name}`,
    )
    .sort()
    .join(",");
  const indexType = geometry.index?.array.constructor.name || "unindexed";
  return `${attributes}|${indexType}`;
}

function batchStaticMeshes(root) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  let meshCount = 0;

  root.traverse((node) => {
    if (!node.isMesh) return;
    meshCount += 1;
    const material = node.material;
    const geometry = node.geometry;
    if (
      node.isSkinnedMesh ||
      node.morphTargetInfluences?.length ||
      Array.isArray(material) ||
      material.transparent ||
      geometry.groups.length ||
      !geometry.attributes.position
    ) {
      return;
    }

    const key = `${material.uuid}|${geometrySignature(geometry)}`;
    let group = groups.get(key);
    if (!group) {
      group = { material, geometries: [], nodes: [] };
      groups.set(key, group);
    }
    const transformed = geometry.clone();
    transformed.applyMatrix4(node.matrixWorld);
    group.geometries.push(transformed);
    group.nodes.push(node);
  });

  const batches = new THREE.Group();
  let batchCount = 0;
  for (const group of groups.values()) {
    if (group.geometries.length < 2) {
      for (const geometry of group.geometries) geometry.dispose();
      continue;
    }

    const merged = mergeGeometries(group.geometries, false);
    for (const geometry of group.geometries) geometry.dispose();
    if (!merged) continue;

    const mesh = new THREE.Mesh(merged, group.material);
    mesh.name = "batched-city-geometry";
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    batches.add(mesh);
    for (const node of group.nodes) node.parent?.remove(node);
    batchCount += 1;
  }

  const retainedGeometry = new Set();
  root.traverse((node) => {
    if (node.isMesh) retainedGeometry.add(node.geometry);
  });
  root.traverse((node) => {
    if (node.isMesh && !retainedGeometry.has(node.geometry)) {
      node.geometry.dispose();
    }
  });

  return { batches, meshCount, batchCount };
}

function fitCamera(bounds) {
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() * 0.5, 2);
  const verticalHalfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  const heightDistance = radius / Math.tan(verticalHalfFov);
  const widthDistance =
    radius / (Math.tan(verticalHalfFov) * Math.max(camera.aspect, 0.5));
  const distance = Math.max(heightDistance, widthDistance) * 1.12;

  camera.near = Math.max(radius / 10000, 0.05);
  camera.far = Math.max(distance * 8, 1000);
  camera.position.set(
    center.x + distance * 0.78,
    center.y + distance * 0.48,
    center.z + distance,
  );
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.minDistance = Math.max(radius / 1000, 0.75);
  controls.maxDistance = Math.max(distance * 6, 250);
  controls.update();

  keyLight.position.set(
    center.x + size.x * 0.3,
    center.y + Math.max(size.y, radius) * 1.5,
    center.z + size.z * 0.25,
  );
}

function setCharacterTransform(character) {
  character.updateMatrixWorld(true);
  const originalBounds = new THREE.Box3().setFromObject(character);
  const originalHeight = originalBounds.max.y - originalBounds.min.y;
  if (!Number.isFinite(originalHeight) || originalHeight <= 0) {
    throw new Error("The character model has no measurable height.");
  }

  character.scale.multiplyScalar(1.8 / originalHeight);
  character.updateMatrixWorld(true);
  const scaledBounds = new THREE.Box3().setFromObject(character);
  const center = worldBounds.getCenter(new THREE.Vector3());
  character.position.x += center.x - scaledBounds.getCenter(new THREE.Vector3()).x;
  character.position.y += worldBounds.min.y - scaledBounds.min.y;
  character.position.z += center.z - scaledBounds.getCenter(new THREE.Vector3()).z;
  character.updateMatrixWorld(true);
}

function disposeObject(object) {
  object.traverse((node) => {
    node.geometry?.dispose();
    const materials = Array.isArray(node.material)
      ? node.material
      : node.material
        ? [node.material]
        : [];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value?.isTexture) value.dispose();
      }
      material.dispose();
    }
  });
}

function adaptAnimation(clip, character) {
  const nodeNames = new Set();
  character.traverse((node) => {
    if (node.name) nodeNames.add(node.name);
  });
  const tracks = clip.tracks.filter((track) => {
    const separator = track.name.lastIndexOf(".");
    return separator > 0 && nodeNames.has(track.name.slice(0, separator));
  });
  if (tracks.length === 0) {
    throw new Error(`Animation "${clip.name}" has no tracks compatible with this character.`);
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode);
}

async function loadCity() {
  const gltf = await loadAsset(gltfLoader, MAP_URL, "city");
  const city = gltf.scene;
  const { batches, meshCount, batchCount } = batchStaticMeshes(city);
  scene.add(city, batches);
  worldBounds = new THREE.Box3().setFromObject(city);
  worldBounds.union(new THREE.Box3().setFromObject(batches));
  if (worldBounds.isEmpty()) throw new Error("The city asset contains no renderable geometry.");
  fitCamera(worldBounds);
  performanceElement.textContent =
    `Optimized ${meshCount.toLocaleString()} city meshes into ${batchCount.toLocaleString()} material batches.`;
}

async function loadAnimatedCharacter() {
  if (animatedCharacter) return animatedCharacter;

  const file = animationSelect.value;
  const fbx = await loadAsset(fbxLoader, `${ANIMATION_ROOT}${file}`, "animated character");
  const sourceClip = fbx.animations[0];
  if (!sourceClip) throw new Error(`The character asset has no animation clip: ${file}`);
  const clip = adaptAnimation(sourceClip, fbx);

  clips.set(file, clip);
  setCharacterTransform(fbx);
  fbx.name = "animated-city-person";
  animatedCharacter = fbx;
  mixer = new THREE.AnimationMixer(animatedCharacter);
  scene.add(animatedCharacter);
  mixer.clipAction(clip).play();
  activeCharacter = animatedCharacter;
  return animatedCharacter;
}

async function loadRiggedCharacter() {
  if (riggedCharacter) return riggedCharacter;

  const gltf = await loadAsset(gltfLoader, RIGGED_URL, "rigged human");
  riggedCharacter = gltf.scene;
  setCharacterTransform(riggedCharacter);
  riggedCharacter.name = "rigged-human";
  return riggedCharacter;
}

async function loadAnimation(file) {
  if (clips.has(file)) return clips.get(file);
  const fbx = await loadAsset(
    fbxLoader,
    `${ANIMATION_ROOT}${file}`,
    `animation: ${animationSelect.selectedOptions[0].textContent}`,
  );
  const sourceClip = fbx.animations[0];
  if (!sourceClip) {
    disposeObject(fbx);
    throw new Error(`No animation clip was found in ${file}.`);
  }
  let clip;
  try {
    clip = adaptAnimation(sourceClip, animatedCharacter);
  } finally {
    disposeObject(fbx);
  }
  clips.set(file, clip);
  return clip;
}

async function selectCharacter() {
  const selection = characterSelect.value;
  const requestId = ++characterSelectionSequence;
  animationSelect.disabled = selection !== "animated";
  if (activeCharacter) scene.remove(activeCharacter);
  activeCharacter = null;

  if (selection === "rigged") {
    const character = await loadRiggedCharacter();
    if (requestId !== characterSelectionSequence || characterSelect.value !== selection) return;
    activeCharacter = character;
    scene.add(character);
    setStatus("Rigged human ready", "This model is static; choose the animated character to play clips");
    return;
  }

  const character = await loadAnimatedCharacter();
  if (requestId !== characterSelectionSequence || characterSelect.value !== selection) return;
  activeCharacter = character;
  if (!scene.children.includes(character)) scene.add(character);
  await selectAnimation();
}

async function selectAnimation() {
  if (!mixer || characterSelect.value !== "animated") return;
  const file = animationSelect.value;
  try {
    const clip = await loadAnimation(file);
    if (characterSelect.value !== "animated" || animationSelect.value !== file) return;
    mixer.stopAllAction();
    mixer.clipAction(clip).reset().play();
    setStatus("Character animation ready", `${clip.tracks.length} animated bone tracks`);
  } catch (error) {
    showError(error);
  }
}

function showError(error) {
  console.error("[scene-preview]", error);
  errorElement.textContent = error.message || String(error);
  errorElement.hidden = false;
  setStatus("Could not load the 3D scene", "Check the local server and asset files, then reload");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function resize() {
  const width = Math.max(window.innerWidth, 1);
  const height = Math.max(window.innerHeight, 1);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

function render(time) {
  frameHandle = 0;
  if (document.hidden) return;

  if (previousFrameTime) {
    const frameDuration = time - previousFrameTime;
    slowFrames = frameDuration > 45 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames > 45 && renderer.getPixelRatio() > 1) {
      renderer.setPixelRatio(1);
      resize();
      performanceElement.textContent += " Reduced render resolution to maintain performance.";
      slowFrames = 0;
    }
  }
  previousFrameTime = time;

  const delta = Math.min((time - (render.lastTime || time)) / 1000, 0.05);
  render.lastTime = time;
  if (activeCharacter === animatedCharacter && mixer) mixer.update(delta);
  controls.update();
  renderer.render(scene, camera);
  frameHandle = window.requestAnimationFrame(render);
}

function requestRender() {
  if (!document.hidden && !frameHandle) {
    frameHandle = window.requestAnimationFrame(render);
  }
}

window.addEventListener("resize", resize);
document.addEventListener("visibilitychange", () => {
  previousFrameTime = 0;
  if (document.hidden) {
    window.cancelAnimationFrame(frameHandle);
    frameHandle = 0;
  } else {
    requestRender();
  }
});
characterSelect.addEventListener("change", () => {
  selectCharacter().catch(showError);
});
animationSelect.addEventListener("change", selectAnimation);

resize();
requestRender();
Promise.resolve()
  .then(loadCity)
  .then(loadAnimatedCharacter)
  .then(() => {
    characterSelect.disabled = false;
    animationSelect.disabled = false;
    requestRender();
  })
  .catch(showError);
