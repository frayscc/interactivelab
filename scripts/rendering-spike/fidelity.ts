import { installHybrid, hybridEnabled, cyclesProbes } from "./hybrid";
import { paper, termRig, termAsset, termSky } from "./term-webgl";
import { tuneMaterials } from "./fidelity-materials";
import * as THREE from "three";
import type { BellStudioProfile } from "../../src/experiments/electric-bell/studio";
import { reflectGong, diskOcclusion, correctDomeProbe } from "./local-light";
import { orientBrass } from "./spun-brass";
import { softenReceiver } from "./soft-shadow";

function afterClones(mesh: THREE.Mesh, install: (mesh: THREE.Mesh) => void) {
  const original = mesh.onBeforeRender;
  mesh.onBeforeRender = function (...args) {
    mesh.onBeforeRender = original;
    original.apply(mesh, args);
    install(mesh);
  };
}

const params = new URLSearchParams(location.search);
export const previewEnabled =
  termAsset !== null || params.get("look") === "fidelity";
export function diagnosticStudio(model: THREE.Group) {
  const axis = params.get("axis");
  if (axis === "flip" || axis === "project") {
    afterClones(model.getObjectByName("bell_dome") as THREE.Mesh, (mesh) =>
      orientBrass(mesh, axis, Number(params.get("strength") ?? ".19")),
    );
  }
}
const ground =
  previewEnabled && !params.has("noGround")
    ? await new THREE.ImageLoader().loadAsync(
        "/scripts/rendering-spike/ground-ao.png",
      )
    : null;

type Helpers = {
  createDiffuserTexture(): THREE.DataTexture;
  captureEnvironment(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    centre: THREE.Vector3,
    size: number,
  ): THREE.WebGLRenderTarget;
  captureLocalReflections(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    model: THREE.Group,
    env: THREE.Texture,
    lights: THREE.Group,
    table: THREE.MeshStandardMaterial,
  ): ReadonlyMap<string, THREE.WebGLRenderTarget>;
  disposeStudioCapture(scene: THREE.Scene): void;
};

// Create finite light sources in the reflection capture only. No extra model meshes.
function softboxes(diffuser: Helpers["createDiffuserTexture"]) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color().setRGB(0.065, 0.069, 0.077);
  function panel(
    pos: THREE.Vector3Tuple,
    size: [number, number],
    rgb: THREE.Vector3Tuple,
  ) {
    const surface = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(...rgb),
      map: diffuser(),
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), surface);
    mesh.position.set(...pos);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  }
  panel([-3, 4.2, 1.2], [3.24, 2.4], [5.88, 5.7, 5.55]);
  panel([2.2, 2.4, -1.2], [0.77, 3.25], [2.91, 3.12, 3.29]);
  panel([-0.8, 4.5, -3.2], [1.1, 2.9], [3.65, 3.56, 3.48]);
  panel([3.9, 0.85, 3.4], [2.8, 2.1], [0.78, 0.81, 0.85]);
  panel([0, -5, 0], [18, 18], [0.29, 0.25, 0.2]);
  return scene;
}

export function createPreviewStudio(
  renderer: THREE.WebGLRenderer,
  model: THREE.Group,
  helpers: Helpers,
): BellStudioProfile {
  tuneMaterials(model);
  const capture = termSky
    ? new THREE.Scene()
    : softboxes(helpers.createDiffuserTexture);
  if (termSky) capture.background = termSky;
  const environment = helpers.captureEnvironment(
    renderer,
    capture,
    new THREE.Vector3(),
    256,
  );
  if (termRig) {
    capture.backgroundIntensity = termRig.env;
    capture.userData.termEnv = termRig.env;
  }
  const lights = new THREE.Group();
  // The earlier, lower key is retained to reproduce the cast-shadow comparison.
  const first = params.has("first");
  const key = new THREE.DirectionalLight(0xfff9ef, first ? 2.6 : 2.3);
  if (first) key.position.set(-0.34, 0.54, -0.3);
  else key.position.set(-0.27, 0.6, -0.12);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -0.17,
    right: 0.17,
    top: 0.16,
    bottom: -0.16,
    near: 0.05,
    far: 0.9,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.00016;
  key.shadow.normalBias = 0.00021;
  key.shadow.radius = 3;
  const fill = new THREE.DirectionalLight(0xe9f2ff, first ? 0.12 : 0.39);
  if (first) fill.position.set(0.22, 0.24, 0.12);
  else fill.position.set(0.25, 0.18, 0.22);
  if (termRig) {
    for (const [light, cfg] of [
      [key, termRig.key],
      [fill, termRig.fill],
    ] as const) {
      light.position.fromArray(cfg.position);
      light.color.set(cfg.color);
      light.intensity = cfg.intensity;
    }
    lights.add(key, fill);
  } else
    lights.add(key, fill, new THREE.HemisphereLight(0xfffcf6, 0xb9a488, 0.066));
  const table = new THREE.MeshStandardMaterial({
    map: paper,
    color: termRig?.table ?? 0xcacac9,
    roughness: termRig?.tableRoughness ?? 0.87,
  });
  table.userData.bellPreview = true;
  if (ground) {
    // The production tabletop spans 1.8 m. Centre the baked linear AO footprint.
    const ao = new THREE.Texture(ground);
    const scale = 1.8 / 0.38;
    ao.repeat.setScalar(scale);
    ao.offset.setScalar((1 - scale) / 2);
    ao.needsUpdate = true;
    table.aoMap = ao;
    table.addEventListener("dispose", () => ao.dispose());
  }
  let probes;
  try {
    probes = cyclesProbes
      ? new Map<string, THREE.WebGLRenderTarget>()
      : helpers.captureLocalReflections(
          renderer,
          capture,
          model,
          environment.texture,
          lights,
          table,
        );
  } finally {
    helpers.disposeStudioCapture(capture);
  }
  if (!params.has("hard")) {
    softenReceiver(table);
    // The product clones its materials for fading before first render. Install
    // the filter once on the final board material, leaving schematic meshes untouched.
    const board = model.getObjectByName("base_board") as THREE.Mesh;
    afterClones(board, (mesh) =>
      softenReceiver(mesh.material as THREE.Material),
    );
  }
  afterClones(model.getObjectByName("bell_dome") as THREE.Mesh, (mesh) =>
    orientBrass(mesh, "project", Number(params.get("strength") ?? ".045")),
  );
  const sharedProbes = [
    ["bell_cap_nut", "bell_dome"],
    ["hammer_rod", "hammer_ball"],
  ];
  const replaced = new Set<THREE.Material>();
  for (const [part, source] of sharedProbes) {
    const mesh = model.getObjectByName(part) as THREE.Mesh;
    const texture = probes.get(source)?.texture;
    if (mesh && texture) {
      const material = (mesh.material as THREE.MeshStandardMaterial).clone();
      material.envMap = texture;
      replaced.add(mesh.material as THREE.Material);
      mesh.material = material;
    }
  }
  model.traverse((o) => {
    if (o instanceof THREE.Mesh) replaced.delete(o.material);
  });
  replaced.forEach((m) => m.dispose());
  if (!params.has("noLocal") && (probes.size === 2 || cyclesProbes)) {
    const dome = model.getObjectByName("bell_dome") as THREE.Mesh;
    const board = model.getObjectByName("base_board") as THREE.Mesh;
    // The original dome ORM already includes the static washer occlusion.
    afterClones(dome, (mesh) => {
      (mesh.material as THREE.MeshStandardMaterial).aoMapIntensity = 1.48;
    });
    afterClones(board, (mesh) => diskOcclusion(mesh, dome, 0.16));
    if (!cyclesProbes) reflectGong(model, lights, probes, table);
    if (!cyclesProbes && !params.has("noParallax"))
      afterClones(dome, (mesh) =>
        correctDomeProbe(mesh, model.getObjectByName("coil_bobbin_left")!),
      );
  }
  if (hybridEnabled)
    installHybrid(renderer, model, lights, table, environment.texture);
  return {
    environment,
    lights,
    localReflections: probes,
    tableMaterial: table,
    background: new THREE.Color(0xd0cfcc),
    toneMapping: THREE.AgXToneMapping,
    shadowMapType: THREE.PCFShadowMap,
    exposure: termRig?.exposure ?? (first ? 1.26 : 1.42),
    environmentIntensity: termRig?.env ?? 1.05,
  };
}
