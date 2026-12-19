import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { MeshoptDecoder } from "meshoptimizer";
import { pass, mrt, output, normalView, metalness, vec4, mix } from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { upgradeBellMaterials } from "../../src/experiments/electric-bell/studio";
import { BellPhysics } from "../../src/experiments/electric-bell/physics";
const snap = await fetch("/docs/rendering-evidence/scene.json").then((r) =>
  r.json(),
);
const canvas = document.querySelector("canvas")!;
const start = performance.now();
const renderer = new THREE.WebGPURenderer({
  canvas,
  antialias: true,
  trackTimestamp: true,
});
await renderer.init();
renderer.setSize(1440, 900);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc8c6c2);
scene.environmentIntensity = 1.05;
const environment = await new RGBELoader().loadAsync(
  "/assets/experiments/electric-bell/build/rendering-spike/studio-v8.hdr",
);
environment.mapping = THREE.EquirectangularReflectionMapping;
scene.environment = environment;
await MeshoptDecoder.ready;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const gltf = await loader.loadAsync("/models/electric-bell.glb");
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
for (const light of snap.lights) {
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
  post?.dispose();
  post = undefined;
  if (next === "base") return;
  post = new THREE.PostProcessing(renderer);
  const p = pass(scene, camera);
  p.setMRT(mrt({ output, normal: normalView, metalness }));
  const color = p.getTextureNode("output");
  const normal = p.getTextureNode("normal");
  const depth = p.getTextureNode("depth");
  const occlusion = ao(depth, normal, camera);
  occlusion.radius.value = 0.012;
  occlusion.thickness.value = 0.012;
  occlusion.SAMPLES.value = 16;
  let composite = vec4(
    color.rgb.mul(mix(1, occlusion.getTextureNode().r, 0.65)),
    color.a,
  );
  if (next === "ssr") {
    const reflections = ssr(
      color,
      depth,
      normal,
      p.getTextureNode("metalness"),
      camera,
    );
    reflections.maxDistance.value = 0.15;
    reflections.thickness.value = 0.003;
    reflections.opacity.value = 0.65;
    const reflected = reflections.getTextureNode();
    composite = vec4(mix(composite.rgb, reflected.rgb, reflected.a), color.a);
  }
  post.outputNode = composite;
}
function draw() {
  if (post) post.render();
  else renderer.render(scene, camera);
}
function pose(name: string) {
  const p = snap.views[name];
  camera.position.fromArray(p.pos);
  camera.lookAt(new THREE.Vector3().fromArray(p.target));
  draw();
}
pose("overview");
await renderer.backend.device?.queue.onSubmittedWorkDone();
const mountMs = performance.now() - start;
async function measure(seconds = 5, motion = "run") {
  const samples: number[] = [],
    cpu: number[] = [];
  let start = performance.now(),
    prev = 0;
  physics.setPlaying(motion === "run");
  await new Promise<void>((resolve) => {
    const next = (t: number) => {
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
      if (t - start < seconds * 1000) requestAnimationFrame(next);
      else resolve();
    };
    requestAnimationFrame(next);
  });
  await renderer.backend.device?.queue.onSubmittedWorkDone();
  const summarize = (a: number[]) => ({
    n: a.length,
    mean: a.reduce((x, y) => x + y, 0) / a.length,
    p95: [...a].sort((a, b) => a - b)[Math.ceil(a.length * 0.95) - 1],
  });
  const result = {
    fps: 1000 / summarize(samples).mean,
    intervals: summarize(samples),
    cpu: summarize(cpu),
    physics: physics.getSnapshot(),
    render: renderer.info.render,
    memory: renderer.info.memory,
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
    backend: renderer.backend.constructor.name,
    adapter: renderer.backend.adapter?.info,
    open: () => {
      physics.setSwitch(false);
      for (let i = 0; i < 90; i++) sync(1 / 60);
      pose("overview");
    },
  },
});
