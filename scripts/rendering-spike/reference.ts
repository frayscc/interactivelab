import * as THREE from "three";
import { StageHost } from "../../src/core/StageHost";
import { ElectricBellExperiment } from "../../src/experiments/electric-bell";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const host = new StageHost(document.querySelector("canvas")!, null, () => {});
const exp = new ElectricBellExperiment();
const context = host.createContext();
const start = performance.now();
await exp.mount({
  ...context,
  loadGltf: (url) =>
    context.loadGltf(
      url.startsWith("/") ? url : "/" + url.replace(/^\.\//, ""),
    ),
});
const mountMs = performance.now() - start;
exp.setAudioEnabled(false);
exp.reset();
exp.setPlaying(false);
const scene = host.scene;
const renderer = host.renderer;
const model = scene.getObjectByName("electric_bell_root")!;
const dome = model.getObjectByName("bell_dome") as THREE.Mesh;
const brass = dome.material as THREE.MeshPhysicalMaterial;
const nativeEnv = scene.environment;
const nativeProbe = brass.envMap;
const nativeNormal = brass.normalMap;
const nativeRoughness = brass.roughnessMap;
const nativeAnisotropy = brass.anisotropy;
const board = model.getObjectByName("base_board") as THREE.Mesh;
const boardMaterial = board.material as THREE.MeshStandardMaterial;
const nativeExposure = renderer.toneMappingExposure;
const nativeShadowType = renderer.shadowMap.type;
const nativeTable = scene.children.find(
  (o) => o instanceof THREE.Mesh && o.geometry.type === "PlaneGeometry",
) as THREE.Mesh;
const views = Object.fromEntries(exp.meta.cameraPresets.map((p) => [p.id, p]));
const dims = new THREE.Vector2();
renderer.getDrawingBufferSize(dims);
let composer: EffectComposer | undefined;
let gt: GTAOPass | undefined;
const opts = { morphValue: 0, showCurrent: false, showMagnet: false };
function sync(dt = 0) {
  exp.updatePhysics(dt);
  exp.syncVisuals(dt, opts);
}
function render() {
  if (composer) composer.render();
  else {
    host.requestRender(1);
    host.renderIfNeeded(false, false);
  }
}
function draw(name: string) {
  host.setCameraPoseImmediate(views[name]);
  sync();
  render();
}
const lights = scene.children.filter(
  (o) =>
    o instanceof THREE.Group &&
    o.visible &&
    o.children.some((c) => c instanceof THREE.Light),
);
function snapshot() {
  model.updateMatrixWorld(true);
  const nodes = [];
  model.traverseVisible((o) => {
    if (o instanceof THREE.Mesh) {
      const m = o.material as THREE.MeshPhysicalMaterial;
      nodes.push({
        name: o.name,
        matrix: o.matrixWorld.toArray(),
        material: m.name,
        color: m.color.toArray(),
        roughness: m.roughness,
        metalness: m.metalness,
        normalScale: m.normalScale.toArray(),
        anisotropy: m.anisotropy ?? 0,
        clearcoat: m.clearcoat ?? 0,
        clearcoatRoughness: m.clearcoatRoughness ?? 0,
        ior: m.ior ?? 1.5,
        hasAO: !!m.aoMap,
        aoIntensity: m.aoMapIntensity,
        hasTangent: !!o.geometry.getAttribute("tangent"),
        indices:
          o.geometry.index?.count ?? o.geometry.getAttribute("position").count,
      });
    }
  });
  return {
    dims: dims.toArray(),
    fov: host.camera.fov,
    near: host.camera.near,
    far: host.camera.far,
    views,
    nodes,
    mountMs,
    toneMapping: renderer.toneMapping,
    exposure: renderer.toneMappingExposure,
    environmentIntensity: scene.environmentIntensity,
    table: {
      color: (
        nativeTable.material as THREE.MeshStandardMaterial
      ).color.toArray(),
      position: nativeTable.position.toArray(),
    },
    lights: lights.flatMap((o) =>
      o.children.map((l: any) => ({
        type: l.type,
        color: l.color.toArray(),
        intensity: l.intensity,
        position: l.position.toArray(),
        groundColor: l.groundColor?.toArray(),
      })),
    ),
    physics: (exp.getDebugApi().getPhysics as any)(),
  };
}
async function mode(name: string) {
  composer?.dispose();
  gt?.dispose();
  composer = undefined;
  gt = undefined;
  brass.envMap = nativeProbe;
  brass.normalMap = nativeNormal;
  brass.roughnessMap = nativeRoughness;
  brass.roughness = 1;
  brass.anisotropy = nativeAnisotropy;
  scene.environment = nativeEnv;
  renderer.toneMappingExposure = nativeExposure;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.shadowMap.type = nativeShadowType;
  if (name === "no-probe") brass.envMap = null;
  if (name === "no-anisotropy") brass.anisotropy = 0;
  if (name === "no-normal") brass.normalMap = null;
  if (name === "flat-roughness") {
    brass.roughnessMap = null;
    brass.roughness = 0.34;
  }
  if (name === "studio-hdri") {
    const hdr = await new RGBELoader().loadAsync("/env/studio.hdr");
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = hdr;
    brass.envMap = null;
  }
  if (name === "neutral") renderer.toneMapping = THREE.NeutralToneMapping;
  if (name === "gtao" || name === "gtao-msaa") {
    renderer.autoClear = true;
    const target =
      name === "gtao-msaa"
        ? new THREE.WebGLRenderTarget(dims.x, dims.y, {
            type: THREE.HalfFloatType,
            samples: 4,
          })
        : undefined;
    composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, host.camera));
    gt = new GTAOPass(scene, host.camera, dims.x, dims.y);
    gt.updateGtaoMaterial({
      radius: 0.012,
      distanceExponent: 1,
      thickness: 0.012,
      scale: 1,
      samples: 16,
      distanceFallOff: 1,
      screenSpaceRadius: false,
    });
    gt.blendIntensity = 0.65;
    composer.addPass(gt);
    composer.addPass(new OutputPass());
  } else renderer.autoClear = false;
  boardMaterial.lightMap = null;
  if (name === "hybrid" || name === "hybrid-small") {
    const exr = await new EXRLoader().loadAsync(
      "/assets/experiments/electric-bell/build/rendering-spike/board-indirect" +
        (name === "hybrid-small" ? "-small" : "") +
        ".exr",
    );
    exr.channel = 0;
    // Blender glTF importer flips V; EXRLoader stores scanlines bottom-up.
    exr.flipY = true;
    exr.needsUpdate = true;
    boardMaterial.lightMap = exr;
    boardMaterial.lightMapIntensity = 0.7;
  }
  boardMaterial.needsUpdate = true;
  brass.needsUpdate = true;
  render();
}
async function measure(seconds = 5, motion = "running") {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const queries: WebGLQuery[] = [];
  const gpu: number[] = [];
  const cpu: number[] = [];
  const intervals: number[] = [];
  let prev = 0,
    begin = performance.now();
  const initialStrikes = (exp.getDebugApi().getPhysics as any)().strikeCount;
  exp.setPlaying(motion === "running");
  await new Promise<void>((resolve) => {
    function frame(t: number) {
      if (prev) intervals.push(t - prev);
      const dt = prev ? Math.min(0.05, (t - prev) / 1000) : 1 / 60;
      prev = t;
      if (motion === "orbit") {
        host.camera.position.applyAxisAngle(
          new THREE.Vector3(0, 1, 0),
          dt * 0.45,
        );
        host.controls.update();
      }
      const c = performance.now();
      sync(dt);
      let q: WebGLQuery | null = null;
      if (ext && (q = gl.createQuery())) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      render();
      if (ext && q) {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        queries.push(q);
      }
      cpu.push(performance.now() - c);
      if (ext && !gl.getParameter(ext.GPU_DISJOINT_EXT))
        while (
          queries.length &&
          gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)
        ) {
          gpu.push(gl.getQueryParameter(queries[0], gl.QUERY_RESULT) / 1e6);
          gl.deleteQuery(queries.shift()!);
        }
      if (t - begin < seconds * 1000) requestAnimationFrame(frame);
      else resolve();
    }
    requestAnimationFrame(frame);
  });
  for (const q of queries) gl.deleteQuery(q);
  const summarize = (a: number[]) => {
    const s = [...a].sort((a, b) => a - b);
    return {
      n: a.length,
      max: a.length ? Math.max(...a) : null,
      mean: a.length ? a.reduce((x, y) => x + y, 0) / a.length : null,
      p95: a.length ? s[Math.ceil(a.length * 0.95) - 1] : null,
    };
  };
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const result = {
    motion,
    strikeDelta:
      (exp.getDebugApi().getPhysics as any)().strikeCount - initialStrikes,
    fps: (intervals.length * 1000) / intervals.reduce((a, b) => a + b, 0),
    intervals: summarize(intervals),
    cpu: summarize(cpu),
    gpu: summarize(gpu),
    gpuRenderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
    diagnostics: host.getDiagnostics(),
    physics: (exp.getDebugApi().getPhysics as any)(),
    resource: performance
      .getEntriesByType("resource")
      .filter((r: any) => r.name.includes("electric-bell.glb"))
      .map((r: any) => ({
        duration: r.duration,
        transferSize: r.transferSize,
      })),
  };
  exp.reset();
  exp.setPlaying(false);
  draw("overview");
  return result;
}
async function opened() {
  exp.reset();
  exp.setPlaying(false);
  exp.toggleSwitch();
  for (let i = 0; i < 90; i++) sync(1 / 60);
  draw("overview");
}
function orbitPose() {
  const camera = host.camera;
  const p = views.overview;
  const target = new THREE.Vector3(...p.target);
  const pos = new THREE.Vector3(...p.pos)
    .sub(target)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.55)
    .add(target);
  host.setCameraPoseImmediate({ pos: pos.toArray(), target: p.target });
  sync();
  render();
}
function resetClosed() {
  exp.reset();
  exp.setPlaying(false);
  for (let i = 0; i < 90; i++) sync(1 / 60);
  draw("overview");
}
function strike() {
  resetClosed();
  for (let stage = 0; stage < 2; stage++) {
    exp.triggerSingleStep();
    for (let i = 0; i < 300; i++) {
      sync(1 / 1600);
      if (!(exp.getDebugApi().getPhysics as any)().isStepping) break;
    }
  }
  draw("hammer");
  return (exp.getDebugApi().getPhysics as any)();
}
draw("overview");
Object.assign(window, {
  spike: {
    draw,
    mode,
    measure,
    snapshot,
    opened,
    strike,
    orbitPose,
    resetClosed,
    renderer,
    scene,
    host,
    model,
    exp,
    views,
  },
});
