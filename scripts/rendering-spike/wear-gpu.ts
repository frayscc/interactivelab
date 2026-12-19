// vite-gpu.config.mjs resolves both Three and TSL to the isolated r187 package.
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  PCFShadowFilter,
  dFdx,
  dFdy,
  float,
  interleavedGradientNoise,
  ivec2,
  materialAO,
  normalGeometry,
  positionGeometry,
  positionWorld,
  tangentGeometry,
  texture,
  textureLoad,
  uniform,
  varying,
  vec2,
  vec3,
  vogelDiskSample,
} from "three/tsl";
import { tuneMaterials } from "./fidelity-materials";

type BellMesh = THREE.Mesh<
  THREE.BufferGeometry,
  THREE.MeshStandardMaterial | THREE.MeshPhysicalNodeMaterial
>;
type RestNode = { name: string; matrix: number[] };
function part(model: THREE.Group, name: string) {
  const mesh = model.getObjectByName(name);
  if (!(mesh instanceof THREE.Mesh))
    throw new Error("Missing bell mesh " + name);
  return mesh as BellMesh;
}

const params = new URLSearchParams(location.search);
export const rig = await fetch("/scripts/rendering-spike/term.json").then((r) =>
  r.json(),
);
const variant = params.get("source");
const file =
  variant === "decoded"
    ? "decoded"
    : "wear-" + (variant === "A" || variant === "B" ? variant : "C");
export const modelUrl =
  "/assets/experiments/electric-bell/build/rendering-spike/" + file + ".glb";

// Same receiver-plane depth correction, 16 blockers and 48 filter samples as
// soft-shadow.ts. WebGPU has a real depth texture and hardware compare samples.
const contactShadow = Fn(
  ({ shadowCoord: p, depthTexture, shadow, depthLayer }, builder) => {
    if (!builder.object.userData.broadReceiver)
      return PCFShadowFilter({
        depthTexture,
        shadowCoord: p,
        shadow,
        depthLayer,
      });
    const { left, right, top, bottom, near, far } = shadow.camera;
    const sx = dFdx(p),
      sy = dFdy(p);
    const det = sx.x.mul(sy.y).sub(sx.y.mul(sy.x));
    const grad = vec2(0).toVar();
    If(det.abs().greaterThan(1e-14), () => {
      grad.assign(
        vec2(sy.y, sy.x.negate())
          .mul(sx.z)
          .add(vec2(sx.y.negate(), sx.x).mul(sy.z))
          .div(det),
      );
    });
    const span = vec2(1 / (right - left), 1 / (top - bottom));
    const size = shadow.mapSize.x;
    const phi = interleavedGradientNoise(p.xy.mul(size).floor()).mul(
      2 * Math.PI,
    );
    const blocked = float(0).toVar();
    const sum = float(0).toVar();
    const lit = float(1).toVar();
    Loop(16, ({ i }) => {
      const delta = vogelDiskSample(i, 16, phi).mul(span).mul(0.006);
      const cell = ivec2(
        p.xy
          .add(delta)
          .mul(size)
          .clamp(0, size - 1),
      );
      const dz = p.z
        .add(grad.dot(delta))
        .sub(textureLoad(depthTexture, cell))
        .mul(far - near);
      If(dz.greaterThan(0.00005), () => {
        blocked.addAssign(1);
        sum.addAssign(dz);
      });
    });
    If(blocked.greaterThan(0), () => {
      const radius = sum.mul(0.19).div(blocked).clamp(0.00032, 0.008);
      lit.assign(0);
      Loop(48, ({ i }) => {
        const delta = vogelDiskSample(i, 48, phi).mul(span).mul(radius);
        lit.addAssign(
          texture(depthTexture, p.xy.add(delta)).compare(
            p.z.add(grad.dot(delta)),
          ),
        );
      });
      lit.divAssign(48);
    });
    return lit;
  },
);

// Project the CAD circular axis into the existing glTF tangent frame per
// vertex. Only the blue falloff from the original anisotropy map survives.
function spunAxis(renderer: THREE.WebGPURenderer, dome: BellMesh) {
  const m = renderer.library.fromMaterial(
    dome.material,
  ) as THREE.MeshPhysicalNodeMaterial;
  if (!m.anisotropyMap || !dome.geometry.hasAttribute("tangent"))
    throw new Error("Missing spindle tangent data");
  const axis = vec3(positionGeometry.z.negate(), 0, positionGeometry.x);
  const t = tangentGeometry.xyz.normalize();
  const b = normalGeometry.cross(t).normalize().mul(tangentGeometry.w);
  const dir = varying(vec2(axis.dot(t), axis.dot(b)))
    .add(vec2(1e-8, 0))
    .normalize();
  m.anisotropyNode = dir.mul(texture(m.anisotropyMap).b).mul(m.anisotropy);
  m.aoMapIntensity = 1.48;
  dome.material = m;
}

// The gong is excluded from the baked AO. Resolve its subtended solid angle
// at the board from its current world transform, as in local-light.ts.
function boardVisibility(
  renderer: THREE.WebGPURenderer,
  board: BellMesh,
  dome: BellMesh,
) {
  const m = renderer.library.fromMaterial(
    board.material,
  ) as THREE.MeshPhysicalNodeMaterial;
  dome.geometry.computeBoundingBox();
  const box = dome.geometry.boundingBox!;
  const center = box.getCenter(new THREE.Vector3());
  center.y = box.min.y;
  const world = new THREE.Vector3();
  const vector = new THREE.Vector4();
  const disk = uniform(vector).onObjectUpdate(() => {
    world.copy(center).applyMatrix4(dome.matrixWorld);
    const e = dome.matrixWorld.elements;
    return vector.set(
      world.x,
      world.y,
      world.z,
      (box.max.x - box.min.x) * 0.5 * Math.hypot(e[0], e[1], e[2]),
    );
  });
  const d = positionWorld.sub(disk.xyz);
  const r2 = disk.w.mul(disk.w);
  const h2 = d.y.mul(d.y).max(1e-9);
  const k = d.xz.dot(d.xz).add(h2).sub(r2);
  const ff = k
    .div(k.mul(k).add(r2.mul(h2).mul(4)).sqrt())
    .oneMinus()
    .mul(0.5);
  m.aoNode = materialAO.mul(ff.mul(0.84).oneMinus());
  board.material = m;
}

// Exclude all moving roots from the dome capture. The hammer sees the gong
// with its current transform and rebuilds its cube only on relative motion.
function probes(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  model: THREE.Group,
  dome: BellMesh,
) {
  const hammer = part(model, "hammer_ball");
  const hidden: THREE.Object3D[] = [];
  model.traverse((o) => {
    if (
      /^(moving_armature|switch_lever|contact_screw|realistic_bell_mount|shared_bell_mount)/.test(
        o.name,
      )
    )
      hidden.push(o);
  });
  function makeProbe(object: BellMesh, includeGong: boolean) {
    const target = new THREE.CubeRenderTarget(256, {
      type: THREE.HalfFloatType,
    });
    const cube = new THREE.CubeCamera(0.001, 40, target);
    const exclude = includeGong
      ? hidden
      : [...hidden, model.getObjectByName("bell_gong")!];
    const bounds = new THREE.Box3();
    const previous = new Array<boolean>(exclude.length);
    function capture() {
      const bg = scene.background;
      const intensity = scene.backgroundIntensity;
      exclude.forEach((o, i) => (previous[i] = o.visible));
      try {
        scene.background = scene.environment;
        scene.backgroundIntensity = scene.environmentIntensity;
        bounds.setFromObject(object).getCenter(cube.position);
        exclude.forEach((o) => (o.visible = false));
        cube.update(renderer, scene);
      } finally {
        exclude.forEach((o, i) => (o.visible = previous[i]));
        scene.background = bg;
        scene.backgroundIntensity = intensity;
      }
    }
    capture();
    object.material.envMap = target.texture;
    const attached = part(model, includeGong ? "hammer_rod" : "bell_cap_nut");
    attached.material = attached.material.clone();
    attached.material.envMap = target.texture;
    return capture;
  }
  model.updateMatrixWorld(true);
  makeProbe(dome, false);
  const refresh = makeProbe(hammer, true);
  const lastHammer = hammer.matrixWorld.clone();
  const lastGong = dome.matrixWorld.clone();
  return () => {
    model.updateMatrixWorld();
    if (
      !lastHammer.equals(hammer.matrixWorld) ||
      !lastGong.equals(dome.matrixWorld)
    ) {
      refresh();
      lastHammer.copy(hammer.matrixWorld);
      lastGong.copy(dome.matrixWorld);
    }
  };
}

export async function install(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  model: THREE.Group,
  table: BellMesh,
) {
  tuneMaterials(model);
  const dome = part(model, "bell_dome");
  const board = part(model, "base_board");
  spunAxis(renderer, dome);
  boardVisibility(renderer, board, dome);
  table.userData.broadReceiver = board.userData.broadReceiver = true;
  const ao = await new THREE.TextureLoader().loadAsync(
    "/scripts/rendering-spike/ground-ao.png",
  );
  ao.repeat.setScalar(1.8 / 0.38);
  ao.offset.setScalar((1 - ao.repeat.x) / 2);
  table.material.aoMap = ao;
  table.material.envMapIntensity = 1;
  const paper=await new THREE.TextureLoader().loadAsync(rig.paper);
  paper.colorSpace=THREE.SRGBColorSpace;
  paper.repeat.setScalar(1.8/rig.paperSize);
  paper.offset.setScalar((1-paper.repeat.x)/2);
  table.material.map=paper;
  table.material.color.set(rig.table);
  table.material.roughness = rig.tableRoughness;
  for (const spec of [rig.key, rig.fill]) {
    const light = new THREE.DirectionalLight(spec.color, spec.intensity);
    light.position.fromArray(spec.position);
    if (spec === rig.key) {
      light.castShadow = true;
      light.shadow.mapSize.set(2048, 2048);
      Object.assign(light.shadow.camera, {
        near: 0.05,
        far: 0.9,
        left: -0.17,
        right: 0.17,
        top: 0.16,
        bottom: -0.16,
      });
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.bias = -0.00016;
      light.shadow.normalBias = 0.00021;
      light.shadow.radius = 3;
      if (!params.has("hard")) light.shadow.filterNode = contactShadow;
    }
    scene.add(light);
  }
  if (!params.has("noLocal")) return probes(renderer, scene, model, dome);
}

// Catch invisible schematic leakage and any stage transform not reproduced
// by this standalone loader. The comparison snapshot is the resting pose.
export function checkRegistration(model: THREE.Group, expected: RestNode[]) {
  model.updateMatrixWorld(true);
  let visible = 0,
    maxTransformDelta = 0,
    triangles = 0;
  const original = new Map(expected.map((n) => [n.name, n.matrix]));
  model.traverseVisible((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    visible++;
    triangles +=
      (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
    const matrix = original.get(o.name);
    if (!matrix) throw new Error("Unexpected visible mesh " + o.name);
    o.matrixWorld.elements.forEach((x, i) => {
      maxTransformDelta = Math.max(maxTransformDelta, Math.abs(x - matrix[i]));
    });
    original.delete(o.name);
  });
  if (original.size || maxTransformDelta > 1e-6) {
    throw new Error(
      "Mismatched resting pose: " +
        [...original.keys()].join(",") +
        " delta=" +
        maxTransformDelta,
    );
  }
  return { visible, maxTransformDelta, triangles };
}
