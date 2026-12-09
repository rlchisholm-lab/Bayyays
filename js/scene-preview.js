import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { stopLoadingGalleries } from "./loading-gallery.js";

const MAP_URL =
  "models-animations/car_driving_simulator_sf_-_san_francisco_2x.glb";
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
const missionStatusElement = document.querySelector("#mission-status");
const targetStatusElement = document.querySelector("#target-status");
const interactActionButton = document.querySelector("#interact-action");
const fireActionButton = document.querySelector("#fire-action");
const touchInteractButton = document.querySelector("#touch-interact");
const touchFireButton = document.querySelector("#touch-fire");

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
const collisionGrid = new Map();
const missionMarkers = [];
const pulseTargets = new Set();
const pulseRaycaster = new THREE.Raycaster();
const pulseScreenCenter = new THREE.Vector2(0, 0);
const COLLISION_CELL_SIZE = 32;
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
let vehicle = null;
let drivingVehicle = false;
let mixer = null;
let worldBounds = null;
let missionIndex = 0;
let pulseHits = 0;
let previousGamepadInteract = false;
let previousGamepadFire = false;
let lastPulseAt = 0;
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
  focusCurrentActor();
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

function collisionCell(x, z) {
  return `${Math.floor(x / COLLISION_CELL_SIZE)}:${Math.floor(z / COLLISION_CELL_SIZE)}`;
}

function indexWorldColliders(root) {
  root.updateMatrixWorld(true);
  let colliderCount = 0;

  root.traverse((node) => {
    if (!node.isMesh || node.isSkinnedMesh || !node.geometry.attributes.position) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    const bounds = node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld);
    const size = bounds.getSize(new THREE.Vector3());
    if (
      size.y < 1.2 ||
      size.x > 50 ||
      size.z > 50 ||
      (size.x < 0.5 && size.z < 0.5) ||
      bounds.max.y < CHARACTER_SPAWN.y + 0.2 ||
      bounds.min.y > CHARACTER_SPAWN.y + 2
    ) {
      return;
    }

    const minCellX = Math.floor(bounds.min.x / COLLISION_CELL_SIZE);
    const maxCellX = Math.floor(bounds.max.x / COLLISION_CELL_SIZE);
    const minCellZ = Math.floor(bounds.min.z / COLLISION_CELL_SIZE);
    const maxCellZ = Math.floor(bounds.max.z / COLLISION_CELL_SIZE);
    if ((maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1) > 32) return;

    const collider = {
      minX: bounds.min.x,
      maxX: bounds.max.x,
      minY: bounds.min.y,
      maxY: bounds.max.y,
      minZ: bounds.min.z,
      maxZ: bounds.max.z,
    };
    for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
      for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
        const key = collisionCell(
          (cellX + 0.5) * COLLISION_CELL_SIZE,
          (cellZ + 0.5) * COLLISION_CELL_SIZE,
        );
        const entries = collisionGrid.get(key) || [];
        entries.push(collider);
        collisionGrid.set(key, entries);
      }
    }
    colliderCount += 1;
  });
  return colliderCount;
}

function isPositionBlocked(x, z, y, radius) {
  if (
    worldBounds &&
    (x - radius < worldBounds.min.x ||
      x + radius > worldBounds.max.x ||
      z - radius < worldBounds.min.z ||
      z + radius > worldBounds.max.z)
  ) {
    return true;
  }

  const firstCellX = Math.floor((x - radius) / COLLISION_CELL_SIZE);
  const lastCellX = Math.floor((x + radius) / COLLISION_CELL_SIZE);
  const firstCellZ = Math.floor((z - radius) / COLLISION_CELL_SIZE);
  const lastCellZ = Math.floor((z + radius) / COLLISION_CELL_SIZE);
  const candidates = new Set();
  for (let cellX = firstCellX; cellX <= lastCellX; cellX += 1) {
    for (let cellZ = firstCellZ; cellZ <= lastCellZ; cellZ += 1) {
      const entries = collisionGrid.get(
        collisionCell(
          (cellX + 0.5) * COLLISION_CELL_SIZE,
          (cellZ + 0.5) * COLLISION_CELL_SIZE,
        ),
      );
      if (entries) for (const entry of entries) candidates.add(entry);
    }
  }

  for (const collider of candidates) {
    if (y + 1.6 < collider.minY || y + 0.25 > collider.maxY) continue;
    const closestX = THREE.MathUtils.clamp(x, collider.minX, collider.maxX);
    const closestZ = THREE.MathUtils.clamp(z, collider.minZ, collider.maxZ);
    if ((x - closestX) ** 2 + (z - closestZ) ** 2 < radius ** 2) return true;
  }
  return false;
}

function moveWithCollision(position, deltaX, deltaZ, y, radius) {
  let moved = false;
  const nextX = position.x + deltaX;
  if (!isPositionBlocked(nextX, position.z, y, radius)) {
    position.x = nextX;
    moved ||= Math.abs(deltaX) > 0;
  }
  const nextZ = position.z + deltaZ;
  if (!isPositionBlocked(position.x, nextZ, y, radius)) {
    position.z = nextZ;
    moved ||= Math.abs(deltaZ) > 0;
  }
  return moved;
}

function createVehicle() {
  const car = new THREE.Group();
  car.name = "playtest-car";
  const paint = new THREE.MeshStandardMaterial({
    color: 0x1678a5,
    metalness: 0.35,
    roughness: 0.34,
  });
  const dark = new THREE.MeshStandardMaterial({
    color: 0x17232b,
    metalness: 0.15,
    roughness: 0.22,
  });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x17191b, roughness: 0.92 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x83c9de,
    metalness: 0.1,
    roughness: 0.18,
    transparent: true,
    opacity: 0.72,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 4.1), paint);
  body.position.y = 0.78;
  car.add(body);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.78, 2.05), glass);
  cabin.position.set(0, 1.47, -0.05);
  car.add(cabin);
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.22, 0.18), dark);
  bumper.position.set(0, 0.56, 2.04);
  car.add(bumper);

  for (const x of [-1.12, 1.12]) {
    for (const z of [-1.35, 1.35]) {
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 0.28, 12),
        rubber,
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.43, z);
      car.add(wheel);
    }
  }
  car.position.set(CHARACTER_SPAWN.x + 7, CHARACTER_SPAWN.y, CHARACTER_SPAWN.z);
  scene.add(car);
  return car;
}

function createMissionMarkers() {
  const offsets = [
    new THREE.Vector3(0, 0, -22),
    new THREE.Vector3(24, 0, -45),
    new THREE.Vector3(-15, 0, -72),
  ];
  for (const [index, offset] of offsets.entries()) {
    const marker = new THREE.Group();
    marker.name = `mission-marker-${index + 1}`;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.65, 0.16, 8, 28),
      new THREE.MeshStandardMaterial({
        color: 0xffc857,
        emissive: 0xf18a12,
        emissiveIntensity: 1.5,
        roughness: 0.35,
      }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.25;
    marker.add(ring);
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.42, 3.2, 8, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffd26e,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    beacon.position.y = 2.1;
    marker.add(beacon);
    marker.position.set(
      CHARACTER_SPAWN.x + offset.x,
      CHARACTER_SPAWN.y,
      CHARACTER_SPAWN.z + offset.z,
    );
    scene.add(marker);
    missionMarkers.push(marker);
  }
  updateMissionStatus();
}

function createPulseTargets() {
  const positions = [
    new THREE.Vector3(-12, 0, -16),
    new THREE.Vector3(-20, 0, -24),
    new THREE.Vector3(-4, 0, -32),
  ];
  for (const [index, offset] of positions.entries()) {
    const target = new THREE.Group();
    target.name = `pulse-target-${index + 1}`;
    const material = new THREE.MeshStandardMaterial({
      color: 0xff6b5c,
      emissive: 0xa62215,
      emissiveIntensity: 0.8,
      roughness: 0.55,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.56, 1.25, 10), material);
    body.position.y = 0.85;
    target.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 8), material);
    head.position.y = 1.75;
    target.add(head);
    target.position.set(
      CHARACTER_SPAWN.x + offset.x,
      CHARACTER_SPAWN.y,
      CHARACTER_SPAWN.z + offset.z,
    );
    target.traverse((node) => {
      if (node.isMesh) node.userData.pulseTarget = target;
    });
    scene.add(target);
    pulseTargets.add(target);
  }
  updateTargetStatus();
}

function updateMissionStatus() {
  missionStatusElement.textContent =
    missionIndex >= missionMarkers.length
      ? "Mission complete! Free roam is still active."
      : `Mission: reach marker ${missionIndex + 1} / ${missionMarkers.length}`;
  missionMarkers.forEach((marker, index) => {
    marker.visible = index >= missionIndex;
  });
}

function updateTargetStatus() {
  targetStatusElement.textContent = `Pulse targets: ${pulseHits} / 3`;
}

function currentActor() {
  return drivingVehicle ? vehicle : activeCharacter;
}

function updateInteractLabel() {
  interactActionButton.textContent = drivingVehicle
    ? "Exit vehicle (E)"
    : "Enter vehicle (E)";
  touchInteractButton.textContent = drivingVehicle ? "Exit" : "Enter";
}

function focusCurrentActor() {
  const actor = currentActor();
  if (!actor) return;
  const target = actor.position.clone();
  target.y += drivingVehicle ? 1.2 : 1;
  const direction = new THREE.Vector3(1, 0.58, 1).normalize();
  camera.position.copy(target).addScaledVector(direction, drivingVehicle ? 34 : 24);
  controls.target.copy(target);
  controls.minDistance = 1;
  controls.update();
}

function interactWithWorld() {
  if (!vehicle || !activeCharacter) return;
  if (drivingVehicle) {
    drivingVehicle = false;
    characterSelect.disabled = false;
    animationSelect.disabled = characterSelect.value !== "animated";
    activeCharacter.position.copy(vehicle.position);
    activeCharacter.position.x += 3;
    activeCharacter.visible = true;
    focusCurrentActor();
    setStatus("Exited vehicle", "Walk to the car and press E to drive again");
    updateInteractLabel();
    return;
  }

  if (activeCharacter.position.distanceTo(vehicle.position) > 10) {
    setStatus("Vehicle is nearby", "Move closer to the blue car and press E");
    return;
  }
  drivingVehicle = true;
  characterSelect.disabled = true;
  animationSelect.disabled = true;
  activeCharacter.visible = false;
  focusCurrentActor();
  setStatus("Driving", "WASD / arrows steer and accelerate · E exits");
  updateInteractLabel();
}

function firePulse() {
  const now = performance.now();
  if (now - lastPulseAt < 250 || pulseTargets.size === 0) return;
  lastPulseAt = now;
  pulseRaycaster.setFromCamera(pulseScreenCenter, camera);
  const hits = pulseRaycaster.intersectObjects([...pulseTargets], true);
  const target = hits[0]?.object.userData.pulseTarget;
  if (!target) {
    setStatus("Pulse fired", "Aim at a glowing target and press F");
    return;
  }
  pulseTargets.delete(target);
  scene.remove(target);
  disposeObject(target);
  pulseHits += 1;
  updateTargetStatus();
  setStatus("Target hit", pulseTargets.size ? "Find the remaining glowing targets" : "Target practice complete");
}

function updateMission(delta) {
  const actor = currentActor();
  for (const marker of missionMarkers) {
    marker.rotation.y += delta * 0.65;
  }
  const marker = missionMarkers[missionIndex];
  if (actor && marker && actor.position.distanceTo(marker.position) < 3.5) {
    missionIndex += 1;
    updateMissionStatus();
  }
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
  const colliderCount = indexWorldColliders(city);
  const { batches, meshCount, batchCount } = batchStaticMeshes(city);
  scene.add(city, batches);
  worldBounds = new THREE.Box3().setFromObject(city);
  worldBounds.union(new THREE.Box3().setFromObject(batches));
  if (worldBounds.isEmpty()) throw new Error("The city asset contains no renderable geometry.");
  vehicle = createVehicle();
  createMissionMarkers();
  createPulseTargets();
  updateInteractLabel();
  fitCamera(worldBounds);
  performanceElement.textContent =
    `Optimized ${meshCount.toLocaleString()} city meshes into ${batchCount.toLocaleString()} batches; ${colliderCount.toLocaleString()} world collision objects indexed.`;
}

async function loadAnimatedCharacter(file = animationSelect.value) {
  const desiredGender = file.toLowerCase().startsWith("female_") ? "female" : "male";
  if (animatedCharacter?.userData.gender === desiredGender) return animatedCharacter;

  const fbx = await loadAsset(fbxLoader, `${ANIMATION_ROOT}${file}`, "animated character");
  const sourceClip = fbx.animations[0];
  if (!sourceClip) throw new Error(`The character asset has no animation clip: ${file}`);
  const clip = adaptAnimation(sourceClip, fbx);

  if (file !== animationSelect.value && characterSelect.value === "animated") {
    disposeObject(fbx);
    return loadAnimatedCharacter(animationSelect.value);
  }
  if (animatedCharacter) scene.remove(animatedCharacter);
  clips.set(file, clip);
  setCharacterTransform(fbx);
  fbx.name = `animated-city-person-${desiredGender}`;
  fbx.userData.gender = desiredGender;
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
    const desiredGender = file.toLowerCase().startsWith("female_") ? "female" : "male";
    if (animatedCharacter?.userData.gender !== desiredGender) {
      await loadAnimatedCharacter(file);
      if (characterSelect.value !== "animated" || animationSelect.value !== file) return;
      activeCharacter = animatedCharacter;
      setStatus("Character model ready", `${desiredGender} model · ${clips.get(file)?.tracks.length || 0} animated bone tracks`);
      return;
    }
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
  if (!gamepad) {
    return {
      side: 0,
      forward: 0,
      lookX: 0,
      lookY: 0,
      run: false,
      interact: false,
      fire: false,
    };
  }
  return {
    side: deadZone(gamepad.axes[0] || 0),
    forward: -deadZone(gamepad.axes[1] || 0),
    lookX: deadZone(gamepad.axes[2] || 0),
    lookY: deadZone(gamepad.axes[3] || 0),
    run: Boolean(gamepad.buttons[0]?.pressed),
    interact: Boolean(gamepad.buttons[2]?.pressed),
    fire: Boolean(gamepad.buttons[7]?.pressed),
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
  if (drivingVehicle || activeCharacter !== animatedCharacter) return;
  const nextMode = moving ? (running ? "run" : "walk") : "idle";
  if (nextMode === locomotionMode) return;
  locomotionMode = nextMode;
  const gender = animatedCharacter?.userData.gender === "female" ? "female" : "male";
  const clipsByMode = {
    idle: gender === "female" ? "female_idle1_150f.FBX" : "male_idle1_200f.FBX",
    walk: gender === "female" ? "female_BasicWalk_30f.FBX" : "male_BasicWalk_30f.FBX",
    run: gender === "female" ? "female_running_20f.FBX" : "male_running_20f.FBX",
  };
  animationSelect.value = clipsByMode[nextMode];
  void selectAnimation();
}

function updateMovement(delta) {
  const controller = readGamepad();
  rotateCameraWithController(controller.lookX, controller.lookY, delta);
  if (controller.interact && !previousGamepadInteract) interactWithWorld();
  if (controller.fire && !previousGamepadFire) firePulse();
  previousGamepadInteract = controller.interact;
  previousGamepadFire = controller.fire;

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

  const actor = currentActor();
  const moving = magnitude > 0.08 && Boolean(actor);
  const running = !drivingVehicle && (runToggle || pressedKeys.has("shift") || controller.run);
  if (moving && delta > 0) {
    if (camera.position.distanceTo(controls.target) > 160) focusCurrentActor();
    if (drivingVehicle) {
      const directionSign = forward < 0 ? -1 : 1;
      vehicle.rotation.y += side * delta * (1.3 + Math.abs(forward) * 1.5) * directionSign;
      const speed = forward * 12;
      const stepX = Math.sin(vehicle.rotation.y) * speed * delta;
      const stepZ = Math.cos(vehicle.rotation.y) * speed * delta;
      const oldX = vehicle.position.x;
      const oldZ = vehicle.position.z;
      moveWithCollision(vehicle.position, stepX, stepZ, vehicle.position.y, 2.1);
      const movedX = vehicle.position.x - oldX;
      const movedZ = vehicle.position.z - oldZ;
      camera.position.x += movedX;
      camera.position.z += movedZ;
      controls.target.set(vehicle.position.x, vehicle.position.y + 1.2, vehicle.position.z);
    } else {
      const direction = controls.target.clone().sub(camera.position);
      direction.y = 0;
      if (direction.lengthSq() < 0.001) direction.set(0, 0, -1);
      direction.normalize();
      const right = direction.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
      const movement = direction.multiplyScalar(forward).addScaledVector(right, side);
      if (movement.lengthSq() > 0.001) {
        movement.normalize();
        const step = movement.multiplyScalar((running ? 10 : 4.5) * delta);
        const oldPosition = activeCharacter.position.clone();
        moveWithCollision(
          activeCharacter.position,
          step.x,
          step.z,
          activeCharacter.position.y,
          0.42,
        );
        const actualStep = activeCharacter.position.clone().sub(oldPosition);
        camera.position.add(actualStep);
        controls.target.add(actualStep);
        if (actualStep.lengthSq() > 0.0001) {
          activeCharacter.rotation.y = Math.atan2(movement.x, movement.z);
        }
      }
    }
  }
  updateLocomotion(moving && !drivingVehicle, running);
  updateMission(delta);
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
  if (["e", "f"].includes(key) && !isEditableTarget(event.target)) {
    event.preventDefault();
    if (!event.repeat) {
      if (key === "e") interactWithWorld();
      else firePulse();
    }
    return;
  }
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
interactActionButton.addEventListener("click", interactWithWorld);
touchInteractButton.addEventListener("click", interactWithWorld);
fireActionButton.addEventListener("click", firePulse);
touchFireButton.addEventListener("click", firePulse);
window.addEventListener("gamepadconnected", (event) => {
  inputStatusElement.textContent =
    `${event.gamepad.id} connected · left stick move/drive · right stick look · A run · X enter · RT pulse`;
});
window.addEventListener("gamepaddisconnected", () => {
  inputStatusElement.textContent =
    "WASD / arrows · E enter/exit · F pulse · Touch controls · Gamepad sticks";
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
