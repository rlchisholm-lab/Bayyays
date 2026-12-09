import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { stopLoadingGalleries } from "./loading-gallery.js";

const MAP_URL =
  "models-animations/car_driving_simulator_sf_-_san_francisco.glb";
const RIGGED_URL =
  "models-animations/rigged_t-pose_human_male_w_50_face_blendshapes.glb";
const ANIMATION_ROOT = "models-animations/fbx/";
const CHARACTER_SPAWN = new THREE.Vector3(308.6, 42.1, -250.8);

const canvas = document.querySelector("#scene");
const statusElement = document.querySelector("#status");
const percentElement = document.querySelector("#percent");
const progressElement = document.querySelector("#progress");
const detailElement = document.querySelector("#detail");
const performanceElement = document.querySelector("#performance");
const errorElement = document.querySelector("#error");
const characterSelect = document.querySelector("#character");
const animationSelect = document.querySelector("#animation");
const focusCharacterButton = document.querySelector("#focus-character");
const frameCityButton = document.querySelector("#frame-city");
const etaElement = document.querySelector("#eta");
const inputStatusElement = document.querySelector("#input-status");
const movePad = document.querySelector("#move-pad");
const moveKnob = document.querySelector("#move-knob");
const runToggleButton = document.querySelector("#run-toggle");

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
const startupAssetUrls = [
  MAP_URL,
  `${ANIMATION_ROOT}male_idle1_200f.FBX`,
];
const startupSizes = new Map();
const pressedKeys = new Set();
const touchMovement = { side: 0, forward: 0, pointerId: null };
let startupExpectedBytes = 0;
let startupCompletedBytes = 0;
let startupStartedAt = 0;
let startupEstimateReady = false;
let currentAssetStartedAt = 0;
let runToggle = false;
let locomotionMode = "idle";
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

function updateEta(loaded, total, url) {
  const isStartupAsset = startupSizes.has(url);
  const expectedBytes = isStartupAsset ? startupExpectedBytes : total;
  const completedBytes = isStartupAsset
    ? startupCompletedBytes + loaded
    : loaded;
  const startedAt = isStartupAsset ? startupStartedAt : currentAssetStartedAt;
  const elapsed = Math.max((performance.now() - startedAt) / 1000, 0.1);
  const bytesPerSecond = completedBytes / elapsed;
  if (!Number.isFinite(expectedBytes) || expectedBytes <= 0 || bytesPerSecond <= 0) {
    etaElement.textContent = "Estimated ready: calculating…";
    return;
  }
  etaElement.textContent = `Estimated ready in ${formatDuration(
    Math.max(0, expectedBytes - completedBytes) / bytesPerSecond,
  )}`;
}

function setProgress(event, requestId, url) {
  if (requestId !== loadSequence) return;
  const isStartupAsset = startupEstimateReady && startupSizes.has(url);
  if (isStartupAsset) {
    const size = startupExpectedBytes;
    const loaded = startupCompletedBytes + event.loaded;
    const ratio = Math.min(loaded / size, 1);
    progressElement.value = ratio;
    percentElement.textContent = `${Math.round(ratio * 100)}%`;
    detailElement.textContent = `${formatBytes(event.loaded)} of ${formatBytes(startupSizes.get(url))} · ${url.split("/").at(-1)}`;
    updateEta(event.loaded, event.total, url);
  } else if (event.lengthComputable && event.total > 0) {
    const ratio = Math.min(event.loaded / event.total, 1);
    progressElement.value = ratio;
    percentElement.textContent = `${Math.round(ratio * 100)}%`;
    detailElement.textContent = `${formatBytes(event.loaded)} of ${formatBytes(event.total)}`;
    updateEta(event.loaded, event.total, url);
  } else {
    progressElement.removeAttribute("value");
    percentElement.textContent = "";
    detailElement.textContent = `${formatBytes(event.loaded)} downloaded`;
    etaElement.textContent = "Estimated ready: calculating…";
  }
}

function beginLoad(message, detail, url) {
  const requestId = ++loadSequence;
  if (startupSizes.has(url) && startupEstimateReady) {
    progressElement.value = startupCompletedBytes / startupExpectedBytes;
  } else {
    progressElement.value = 0;
  }
  percentElement.textContent = "";
  setStatus(message, detail);
  currentAssetStartedAt = performance.now();
  return requestId;
}

function finishLoad(requestId, message, detail, url) {
  if (requestId !== loadSequence) return;
  if (startupEstimateReady && startupSizes.has(url)) {
    startupCompletedBytes += startupSizes.get(url);
    const ratio = Math.min(startupCompletedBytes / startupExpectedBytes, 1);
    progressElement.value = ratio;
    percentElement.textContent = `${Math.round(ratio * 100)}%`;
    updateEta(0, startupSizes.get(url), url);
  } else {
    progressElement.value = 1;
    percentElement.textContent = "100%";
  }
  setStatus(message, detail);
}

function loadAsset(loader, url, label) {
  const requestId = beginLoad(`Loading ${label}…`, url, url);
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (asset) => {
        finishLoad(
          requestId,
          `${label} ready`,
          "Asset loaded and added to the scene",
          url,
        );
        resolve(asset);
      },
      (event) => setProgress(event, requestId, url),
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

async function measureStartupAssets() {
  setStatus("Estimating download time…", "Checking the sizes of the city and character");
  etaElement.textContent = "Estimated ready: calculating…";
  try {
    const sizes = await Promise.all(
      startupAssetUrls.map(async (url) => {
        const response = await fetch(url, { method: "HEAD" });
        if (!response.ok) {
          throw new Error(`Could not check asset size (${response.status}): ${url}`);
        }
        const size = Number(response.headers.get("content-length"));
        if (!Number.isFinite(size) || size <= 0) {
          throw new Error(`The server did not report an asset size: ${url}`);
        }
        return [url, size];
      }),
    );
    for (const [url, size] of sizes) {
      startupSizes.set(url, size);
      startupExpectedBytes += size;
    }
    startupStartedAt = performance.now();
    startupEstimateReady = true;
  } catch (error) {
    console.warn("[scene-preview] Startup ETA is unavailable:", error);
    etaElement.textContent = "Estimated ready: unavailable";
  }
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

function focusCharacter() {
  if (!activeCharacter) return;
  const bounds = new THREE.Box3().setFromObject(activeCharacter);
  const target = bounds.getCenter(new THREE.Vector3());
  const direction = new THREE.Vector3(1, 0.62, 1).normalize();
  camera.position.copy(target).addScaledVector(direction, 42);
  controls.target.copy(target);
  controls.minDistance = 1;
  controls.update();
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
  const modelCenter = scaledBounds.getCenter(new THREE.Vector3());
  character.position.x += CHARACTER_SPAWN.x - modelCenter.x;
  character.position.y += CHARACTER_SPAWN.y - scaledBounds.min.y;
  character.position.z += CHARACTER_SPAWN.z - modelCenter.z;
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

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "calculating…";
  if (seconds < 1) return "less than 1 sec";
  const totalSeconds = Math.ceil(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  return minutes
    ? `${minutes}m ${remainingSeconds}s`
    : `${remainingSeconds}s`;
}

function isEditableTarget(target) {
  return target instanceof Element &&
    target.closest("input, select, textarea, button, [contenteditable='true']");
}

function deadZone(value) {
  const threshold = 0.16;
  const magnitude = Math.abs(value);
  if (magnitude <= threshold) return 0;
  return Math.sign(value) * (magnitude - threshold) / (1 - threshold);
}

function readGamepad() {
  const gamepads = navigator.getGamepads?.() || [];
  const gamepad = Array.from(gamepads).find((candidate) => candidate?.connected);
  if (!gamepad) return { side: 0, forward: 0, lookX: 0, lookY: 0, run: false };
  return {
    side: deadZone(gamepad.axes[0] || 0),
    forward: -deadZone(gamepad.axes[1] || 0),
    lookX: deadZone(gamepad.axes[2] || 0),
    lookY: deadZone(gamepad.axes[3] || 0),
    run: Boolean(gamepad.buttons[0]?.pressed),
  };
}

function rotateCameraWithController(x, y, delta) {
  if (Math.abs(x) < 0.01 && Math.abs(y) < 0.01) return;
  const offset = camera.position.clone().sub(controls.target);
  const spherical = new THREE.Spherical().setFromVector3(offset);
  spherical.theta -= x * 2.2 * delta;
  spherical.phi = THREE.MathUtils.clamp(
    spherical.phi + y * 2.2 * delta,
    0.12,
    Math.PI - 0.12,
  );
  camera.position.copy(controls.target).add(offset.setFromSpherical(spherical));
  camera.lookAt(controls.target);
}

function updateLocomotion(moving, running) {
  if (activeCharacter !== animatedCharacter) return;
  const nextMode = moving ? (running ? "run" : "walk") : "idle";
  if (nextMode === locomotionMode) return;
  locomotionMode = nextMode;
  const clipsByMode = {
    idle: "male_idle1_200f.FBX",
    walk: "male_BasicWalk_30f.FBX",
    run: "male_running_20f.FBX",
  };
  animationSelect.value = clipsByMode[nextMode];
  void selectAnimation();
}

function updateMovement(delta) {
  const controller = readGamepad();
  rotateCameraWithController(controller.lookX, controller.lookY, delta);

  const keySide =
    Number(pressedKeys.has("d") || pressedKeys.has("arrowright")) -
    Number(pressedKeys.has("a") || pressedKeys.has("arrowleft"));
  const keyForward =
    Number(pressedKeys.has("w") || pressedKeys.has("arrowup")) -
    Number(pressedKeys.has("s") || pressedKeys.has("arrowdown"));
  let side = keySide + touchMovement.side + controller.side;
  let forward = keyForward + touchMovement.forward + controller.forward;
  const magnitude = Math.hypot(side, forward);
  if (magnitude > 1) {
    side /= magnitude;
    forward /= magnitude;
  }

  const moving = magnitude > 0.08 && Boolean(activeCharacter);
  const running =
    runToggle || pressedKeys.has("shift") || controller.run;
  if (moving && delta > 0) {
    if (camera.position.distanceTo(controls.target) > 160) focusCharacter();

    const direction = controls.target.clone().sub(camera.position);
    direction.y = 0;
    if (direction.lengthSq() < 0.001) direction.set(0, 0, -1);
    direction.normalize();
    const right = direction.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
    const movement = direction.multiplyScalar(forward).addScaledVector(right, side);
    if (movement.lengthSq() > 0.001) {
      movement.normalize();
      const step = movement.multiplyScalar((running ? 10 : 4.5) * delta);
      activeCharacter.position.add(step);
      camera.position.add(step);
      controls.target.add(step);
      activeCharacter.rotation.y = Math.atan2(movement.x, movement.z);
    }
  }
  updateLocomotion(moving, running);
}

function updateTouchMovement(event) {
  const bounds = movePad.getBoundingClientRect();
  const centerX = bounds.left + bounds.width / 2;
  const centerY = bounds.top + bounds.height / 2;
  const radius = bounds.width * 0.3;
  const dx = event.clientX - centerX;
  const dy = event.clientY - centerY;
  const distance = Math.min(1, Math.hypot(dx, dy) / radius);
  const angle = Math.atan2(dy, dx);
  const x = Math.cos(angle) * distance;
  const y = Math.sin(angle) * distance;
  touchMovement.side = x;
  touchMovement.forward = -y;
  moveKnob.style.transform = `translate(calc(-50% + ${x * radius}px), calc(-50% + ${y * radius}px))`;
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
  updateMovement(delta);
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
focusCharacterButton.addEventListener("click", focusCharacter);
frameCityButton.addEventListener("click", () => {
  if (worldBounds) fitCamera(worldBounds);
});
window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (
    !["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift"].includes(key) ||
    isEditableTarget(event.target)
  ) {
    return;
  }
  event.preventDefault();
  pressedKeys.add(key);
});
window.addEventListener("keyup", (event) => {
  pressedKeys.delete(event.key.toLowerCase());
});
window.addEventListener("blur", () => {
  pressedKeys.clear();
  touchMovement.side = 0;
  touchMovement.forward = 0;
  touchMovement.pointerId = null;
  moveKnob.style.transform = "translate(-50%, -50%)";
});
movePad.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  touchMovement.pointerId = event.pointerId;
  movePad.setPointerCapture(event.pointerId);
  updateTouchMovement(event);
});
movePad.addEventListener("pointermove", (event) => {
  if (event.pointerId === touchMovement.pointerId) updateTouchMovement(event);
});
function releaseTouchMovement(event) {
  if (event.pointerId !== touchMovement.pointerId) return;
  touchMovement.pointerId = null;
  touchMovement.side = 0;
  touchMovement.forward = 0;
  moveKnob.style.transform = "translate(-50%, -50%)";
}
movePad.addEventListener("pointerup", releaseTouchMovement);
movePad.addEventListener("pointercancel", releaseTouchMovement);
runToggleButton.addEventListener("click", () => {
  runToggle = !runToggle;
  runToggleButton.setAttribute("aria-pressed", String(runToggle));
});
window.addEventListener("gamepadconnected", (event) => {
  inputStatusElement.textContent =
    `${event.gamepad.id} connected · left stick move · right stick look · A run`;
});
window.addEventListener("gamepaddisconnected", () => {
  inputStatusElement.textContent =
    "WASD / arrows · Touch stick · Gamepad left stick";
});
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
  .then(measureStartupAssets)
  .then(loadCity)
  .then(loadAnimatedCharacter)
  .then(() => {
    characterSelect.disabled = false;
    animationSelect.disabled = false;
    etaElement.textContent = "Estimated ready: ready";
    stopLoadingGalleries();
    focusCharacter();
    requestRender();
  })
  .catch(showError);
