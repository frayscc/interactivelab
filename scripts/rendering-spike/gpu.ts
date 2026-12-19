import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { MeshoptDecoder } from "meshoptimizer";
import {
  pass,
  mrt,
  output,
  normalView,
  metalness,
  roughness,
  vec4,
  mix,
} from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { upgradeBellMaterials } from "../../src/experiments/electric-bell/studio";
import { BellPhysics } from "../../src/experiments/electric-bell/physics";
const params = new URLSearchParams(location.search);
const wear = params.get("wear") === "D" ? await import("./wear-gpu") : null;
const snap = await fetch("/docs/rendering-evidence/scene.json").then((r) =>
  r.json(),
);
if (wear) Object.assign(snap.views, wear.rig.views);
const canvas = document.querySelector("canvas")!;
const start = performance.now();
const renderer = new THREE.WebGPURenderer({
  canvas,
  antialias: true,
  trackTimestamp: true,
});
await renderer.init();
if (wear && !renderer.backend.isWebGPUBackend) {
  throw new Error("The wear experiment requires native WebGPU");
}
const scale = wear && params.get("scale") === "2" ? 2 : 1;
renderer.setSize(1440 * scale, 900 * scale);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = wear?.rig.exposure ?? 1.1;
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc8c6c2);
scene.environmentIntensity = wear?.rig.env ?? 1.05;
const environment = await new HDRLoader().loadAsync(
  wear?.rig.hdr ??
    "/assets/experiments/electric-bell/build/rendering-spike/studio-v8.hdr",
);
environment.mapping = THREE.EquirectangularReflectionMapping;
scene.environment = environment;
await MeshoptDecoder.ready;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const modelUrl = wear?.modelUrl ?? "/models/electric-bell.glb";
const gltf = await loader.loadAsync(modelUrl);
const model = gltf.scene;
upgradeBellMaterials(model);
model.traverse((o: any) => {
  if (o.name.startsWith("schematic_")) o.visible = false;
  if (o.isMesh) {
    o.castShadow = true;
    o.receiveShadow = true;
  }
});
scene.add(model);
const table = new THREE.Mesh(
  new THREE.PlaneGeometry(1.8, 1.8),
  new THREE.MeshStandardMaterial({
    color: 0xbab9b6,
    roughness: 0.84,
    envMapIntensity: 0.62,
  }),
);
table.rotation.x = -Math.PI / 2;
table.position.y = -0.0036;
table.receiveShadow = true;
scene.add(table);
const updateProbes = await wear?.install(renderer, scene, model, table);
const registration = wear?.checkRegistration(model, snap.nodes);
for (const light of wear ? [] : snap.lights) {
  let l: any;
  if (light.type === "DirectionalLight") {
    l = new THREE.DirectionalLight(
      new THREE.Color().fromArray(light.color),
      light.intensity,
    );
    l.position.fromArray(light.position);
    if (light.intensity > 1) {
      l.castShadow = true;
      l.shadow.mapSize.set(2048, 2048);
      Object.assign(l.shadow.camera, {
        near: 0.05,
        far: 0.9,
        left: -0.17,
        right: 0.17,
        bottom: -0.13,
        top: 0.13,
      });
      l.shadow.camera.updateProjectionMatrix();
      l.shadow.bias = -0.00023;
      l.shadow.normalBias = 0.00036;
      l.shadow.radius = 3;
    }
  } else {
    l = new THREE.HemisphereLight(
      new THREE.Color().fromArray(light.color),
      new THREE.Color().fromArray(light.groundColor),
      light.intensity,
    );
  }
  scene.add(l);
}
const camera = new THREE.PerspectiveCamera(34, 1440 / 900, 0.005, 4);
const physics = new BellPhysics();
physics.setPlaying(false);
const arm = model.getObjectByName("moving_armature")!,
  lever = model.getObjectByName("switch_lever")!,
  gong = model.getObjectByName("bell_gong")!;
function sync(dt: number) {
  physics.update(dt);
  const s = physics.getSnapshot();
  arm.rotation.y = -s.theta;
  lever.rotation.x = s.switchAngle;
  const k = 1 + Math.sin(s.bellVibPhase) * 0.007 * s.bellVib;
  gong.scale.set(k, 1, 1 / Math.sqrt(k));
}
let post: any;
let mode = "base";
function configure(next: string) {
  mode = next;
  post?.dispose?.();
  post = undefined;
  if (next === "base") return;
  post = new THREE.RenderPipeline(renderer);
  const p = pass(scene, camera);
  p.setMRT(mrt({ output, normal: normalView, metalness, roughness }));
  const color = p.getTextureNode("output");
  const normal = p.getTextureNode("normal");
  const depth = p.getTextureNode("depth");
  const occlusion = ao(depth, normal, camera);
  occlusion.radius.value = 0.012;
  occlusion.thickness.value = 0.012;
  occlusion.samples.value = 16;
  let composite = vec4(
    color.rgb.mul(mix(1, occlusion.getTextureNode().r, 0.65)),
    color.a,
  );
  if (next === "ssr") {
    const reflections = ssr(color, depth, normal, {
      metalnessNode: p.getTextureNode("metalness"),
      roughnessNode: p.getTextureNode("roughness"),
      camera,
    });
    reflections.maxDistance.value = 0.15;
    reflections.thickness.value = 0.003;
    reflections.intensity.value = 0.65;
    reflections.resolutionScale = 0.5;
    const reflected = reflections.getTextureNode();
    composite = vec4(mix(composite.rgb, reflected.rgb, reflected.a), color.a);
  }
  post.outputNode = composite;
}
function draw() {
  updateProbes?.();
  if (post) post.render();
  else renderer.render(scene, camera);
}
function pose(name: string | { pos: number[]; target: number[] }) {
  const p =
    typeof name === "string"
      ? snap.views[name === "orbit" ? "overview" : name]
      : name;
  const target = new THREE.Vector3().fromArray(p.target);
  camera.position.fromArray(p.pos);
  if (name === "orbit")
    camera.position
      .sub(target)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.55)
      .add(target);
  camera.lookAt(target);
  draw();
}
if (wear && params.get("post") === "gtao") configure("gtao");
pose(wear ? (params.get("view") ?? "overview") : "overview");
await renderer.backend.device?.queue.onSubmittedWorkDone();
const mountMs = performance.now() - start;
function summarize(a: number[]) {
  const sorted = [...a].sort((x, y) => x - y);
  return {
    n: a.length,
    max: a.length ? Math.max(...a) : null,
    mean: a.length ? a.reduce((x, y) => x + y, 0) / a.length : null,
    p95: a.length ? sorted[Math.ceil(a.length * 0.95) - 1] : null,
  };
}
async function measure(seconds = 5, motion = "run") {
  const samples: number[] = [],
    cpu: number[] = [];
  let start = performance.now(),
    prev = 0;
  const strikes = physics.getSnapshot().strikeCount;
  physics.setPlaying(motion === "run");
  // RAF CPU submissions and completed frames are kept separate. A queue fence
  // for each frame prevents submitting several rendering jobs ahead of GPU execution.
  await new Promise<void>((resolve) => {
    const next = async (t: number) => {
      if (prev) samples.push(t - prev);
      const dt = prev ? Math.min(0.05, (t - prev) / 1000) : 1 / 60;
      prev = t;
      const c = performance.now();
      sync(dt);
      if (motion === "orbit") {
        camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.45);
        camera.lookAt(
          new THREE.Vector3().fromArray(snap.views.overview.target),
        );
      }
      draw();
      cpu.push(performance.now() - c);
      await renderer.backend.device?.queue.onSubmittedWorkDone();
      if (t - start < seconds * 1000) requestAnimationFrame(next);
      else resolve();
    };
    requestAnimationFrame(next);
  });
  const snapshot = physics.getSnapshot(),
    memory = { ...renderer.info.memory };
  // Query completed GPU execution on 30 separate frames. Clear preceding queued
  // timestamps, then resolve each frame's timestamp once before the next render.
  const gpu: number[] = [];
  if (renderer.backend.trackTimestamp) {
    await renderer.resolveTimestampsAsync();
    for (let i = 0; i < 30; i++) {
      sync(1 / 60);
      draw();
      const ms = await renderer.resolveTimestampsAsync();
      if (Number.isFinite(ms) && ms > 0) gpu.push(ms);
    }
  }
  const result = {
    revision: THREE.REVISION,
    timestampSupport: renderer.backend.trackTimestamp,
    fps: 1000 / (summarize(samples).mean ?? 1),
    intervals: summarize(samples),
    cpu: summarize(cpu),
    gpu: gpu.length ? summarize(gpu) : null,
    physics: snapshot,
    strikeDelta: snapshot.strikeCount - strikes,
    memory,
  };
  physics.reset();
  physics.setPlaying(false);
  sync(0);
  pose("overview");
  return result;
}
Object.assign(window, {
  gpuSpike: {
    configure,
    pose,
    draw,
    measure,
    mountMs,
    revision: THREE.REVISION,
    backend: renderer.backend.constructor.name,
    native: renderer.backend.isWebGPUBackend === true,
    modelUrl,
    dims: [canvas.width, canvas.height],
    rig: wear?.rig,
    registration,
    adapter: renderer.backend.adapter?.info,
    open: () => {
      physics.setSwitch(false);
      for (let i = 0; i < 90; i++) sync(1 / 60);
      pose("overview");
    },
  },
});
