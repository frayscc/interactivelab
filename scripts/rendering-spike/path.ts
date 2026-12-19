import "./reference";
import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { WebGLPathTracer } from "three-gpu-pathtracer";

const { renderer, model, scene, host, views, exp } = (window as any).spike;
// Strip overlays, hidden schematic elements and pick targets by selecting the model and visible stage only.
const traceScene = new THREE.Scene();
traceScene.background = scene.background.clone();
traceScene.environmentIntensity = scene.environmentIntensity;
const hdr = await new RGBELoader().loadAsync(
  "/assets/experiments/electric-bell/build/rendering-spike/studio-v8.hdr",
);
hdr.mapping = THREE.EquirectangularReflectionMapping;
traceScene.environment = hdr;
// The source model and table retain their geometry, UV and material maps.
traceScene.add(model);
const table = scene.children.find(
  (o: any) => o.isMesh && o.geometry.type === "PlaneGeometry",
);
traceScene.add(table);
for (const group of scene.children.filter(
  (o: any) =>
    o.isGroup && o.visible && o.children.some((c: any) => c.isDirectionalLight),
)) {
  group.children
    .filter((c: any) => c.isDirectionalLight)
    .forEach((c: any) => traceScene.add(c.clone()));
}
model.traverseVisible((o: any) => {
  if (o.isMesh) {
    o.material.envMap = null;
    o.material.needsUpdate = true;
  }
});
// BVH merger in v0.0.23 retains source integer attribute storage when applying
// world transforms. Decode normalized components to Float32 before merging.
let convertedAttributes = 0;
if (new URLSearchParams(location.search).get("quantized") !== "1")
  model.traverseVisible((o: any) => {
    if (!o.isMesh) return;
    o.geometry = o.geometry.clone();
    for (const [name, attribute] of Object.entries(
      o.geometry.attributes,
    ) as any) {
      const values = new Float32Array(attribute.count * attribute.itemSize);
      for (let i = 0; i < attribute.count; i++)
        for (let j = 0; j < attribute.itemSize; j++)
          values[i * attribute.itemSize + j] = attribute.getComponent(i, j);
      o.geometry.setAttribute(
        name,
        new THREE.BufferAttribute(values, attribute.itemSize),
      );
      convertedAttributes++;
    }
  });
// Optional compatibility ablation: V0.0.23 renders all nonzero clearcoat
// surfaces black on this device. Keep every imported map and disable coat.
const coatEnabled = new URLSearchParams(location.search).get("coat") === "1";
let coatDisabled = 0;
if (!coatEnabled)
  model.traverseVisible((o: any) => {
    if (o.isMesh && o.material.clearcoat > 0) {
      o.material.clearcoat = 0;
      o.material.clearcoatNormalMap = null;
      coatDisabled++;
    }
  });
renderer.autoClear = true;
const tracer = new WebGLPathTracer(renderer);
tracer.renderDelay = 0;
tracer.minSamples = 1;
tracer.fadeDuration = 0;
tracer.dynamicLowRes = false;
tracer.bounces = 6;
tracer.tiles.set(2, 2);
tracer.textureSize.set(1024, 1024);
function pose(name: string) {
  const p = views[name];
  host.camera.position.set(...p.pos);
  host.camera.lookAt(...p.target);
  host.camera.updateMatrixWorld();
  tracer.updateCamera();
}
const t = performance.now();
tracer.setScene(traceScene, host.camera);
const initMs = performance.now() - t;
const gl = renderer.getContext();
async function samples(target: number, timeoutMs = 30000) {
  const start = performance.now();
  let frames = 0;
  await new Promise<void>((resolve) => {
    const step = () => {
      tracer.renderSample();
      frames++;
      if (tracer.samples >= target || performance.now() - start > timeoutMs)
        resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  gl.finish();
  return { samples: tracer.samples, ms: performance.now() - start, frames };
}
async function move() {
  const start = performance.now();
  let count = 0;
  const p = host.camera.position.clone();
  await new Promise<void>((resolve) => {
    const step = () => {
      host.camera.position
        .copy(p)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), count * 0.007);
      host.camera.lookAt(...views.overview.target);
      tracer.updateCamera();
      tracer.renderSample();
      count++;
      if (performance.now() - start > 2500) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  gl.finish();
  return { ms: performance.now() - start, count, samples: tracer.samples };
}
function mechanical() {
  exp.toggleSwitch();
  for (let i = 0; i < 90; i++) {
    exp.updatePhysics(1 / 60);
    exp.syncVisuals(1 / 60, {
      morphValue: 0,
      showCurrent: false,
      showMagnet: false,
    });
  }
  const t = performance.now();
  tracer.setScene(traceScene, host.camera);
  gl.finish();
  return {
    updateMs: performance.now() - t,
    samples: tracer.samples,
    physics: exp.getDebugApi().getPhysics(),
  };
}
Object.assign(window, {
  pathSpike: {
    pose,
    samples,
    move,
    mechanical,
    initMs,
    convertedAttributes,
    coatDisabled,
  },
});
