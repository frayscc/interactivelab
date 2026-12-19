import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
// Node >=22.18 strips the type-only imports. Use the same Three instance as
// studio.ts (the spike directory also has an isolated secondary dependency).
import * as THREE from "../../node_modules/three/build/three.module.js";
import { upgradeBellMaterials } from "../../src/experiments/electric-bell/studio.ts";
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const doc = await io.read("public/models/electric-bell.glb");
const node = doc
  .getRoot()
  .listNodes()
  .find((n) => n.getName() === "bell_dome");
assert.equal(node.getMesh().listPrimitives().length, 1);
const p = node.getMesh().listPrimitives()[0];
const n = p.getAttribute("NORMAL"),
  t = p.getAttribute("TANGENT"),
  pos = p.getAttribute("POSITION"),
  idx = p.getIndices(),
  uv = p.getAttribute("TEXCOORD_0");
const r = {
  vertices: pos.getCount(),
  indices: idx.getCount(),
  triangles: idx.getCount() / 3,
  normalUnitMaxError: 0,
  tangentUnitMaxError: 0,
  normalTangentMaxAbsDot: 0,
  invalidHandedness: 0,
  degenerateFaces: 0,
  opposingFaceNormal: 0,
  uvDegenerateFaces: 0,
  uvOrientation: {
    positiveFaces: 0,
    negativeFaces: 0,
    positiveTangentWCorners: 0,
    negativeTangentWCorners: 0,
    cornersOppositeW: 0,
    allThreeCornersOppositeW: 0,
    note: "Compare sign(det(dUV)) with tangent.w for faces wound with N. V is flipped on Blender glTF export. Opposite signs alone do not imply invalid tangents or a broken normal map.",
  },
};
const a = [],
  b = [],
  c = [],
  v = [],
  ta = [];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((v, i) => v - b[i]);
for (let i = 0; i < n.getCount(); i++) {
  n.getElement(i, v);
  t.getElement(i, ta);
  r.normalUnitMaxError = Math.max(
    r.normalUnitMaxError,
    Math.abs(Math.hypot(...v) - 1),
  );
  r.tangentUnitMaxError = Math.max(
    r.tangentUnitMaxError,
    Math.abs(Math.hypot(...ta.slice(0, 3)) - 1),
  );
  r.normalTangentMaxAbsDot = Math.max(
    r.normalTangentMaxAbsDot,
    Math.abs(dot(v, ta)),
  );
  if (Math.abs(Math.abs(ta[3]) - 1) > 0.001) r.invalidHandedness++;
}
for (let i = 0; i < idx.getCount(); i += 3) {
  const ids = [idx.getScalar(i), idx.getScalar(i + 1), idx.getScalar(i + 2)];
  pos.getElement(ids[0], a);
  pos.getElement(ids[1], b);
  pos.getElement(ids[2], c);
  const f = cross(sub(b, a), sub(c, a));
  if (Math.hypot(...f) < 1e-9) r.degenerateFaces++;
  else {
    for (const j of ids) {
      n.getElement(j, v);
      if (dot(f, v) < 0) r.opposingFaceNormal++;
    }
  }
  uv.getElement(ids[0], a);
  uv.getElement(ids[1], b);
  uv.getElement(ids[2], c);
  const det = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(det) < 1e-9) {
    r.uvDegenerateFaces++;
    continue;
  }
  const orientation = r.uvOrientation;
  if (det > 0) orientation.positiveFaces++;
  else orientation.negativeFaces++;
  let opposite = 0;
  for (const j of ids) {
    const w = t.getElement(j, ta)[3];
    if (w > 0) orientation.positiveTangentWCorners++;
    if (w < 0) orientation.negativeTangentWCorners++;
    if (Math.sign(det) === -Math.sign(w)) opposite++;
  }
  orientation.cornersOppositeW += opposite;
  if (opposite === 3) orientation.allThreeCornersOppositeW++;
}

// Interrogate the production upgrade directly. It creates the direction map
// independently of the base color, ORM and normal textures in the glTF.
const source = p.getMaterial();
const mesh = new THREE.Mesh(
  new THREE.BufferGeometry(),
  new THREE.MeshStandardMaterial(),
);
mesh.material.name = source.getName();
const map = upgradeBellMaterials(mesh);
assert.equal(mesh.material.anisotropyMap, map);
assert.equal(map.channel, 0);
assert.equal(mesh.material.anisotropyRotation, 0);
assert.equal(map.magFilter, THREE.LinearFilter);
assert.equal(map.colorSpace, THREE.NoColorSpace);
map.updateMatrix();
const { data, width, height } = map.image;
function textureInfo(info) {
  if (!info) return null;
  const transform = info.getExtension("KHR_texture_transform");
  return {
    texCoord: transform?.getTexCoord() ?? info.getTexCoord(),
    offset: transform?.getOffset() ?? [0, 0],
    rotation: transform?.getRotation() ?? 0,
    scale: transform?.getScale() ?? [1, 1],
  };
}
r.material = {
  name: source.getName(),
  gltfExtensions: source.listExtensions().map((e) => e.extensionName),
  baseColor: textureInfo(source.getBaseColorTextureInfo()),
  normal: textureInfo(source.getNormalTextureInfo()),
  metallicRoughness: textureInfo(source.getMetallicRoughnessTextureInfo()),
  ao: textureInfo(source.getOcclusionTextureInfo()),
  threeRevision: THREE.REVISION,
  anisotropy: mesh.material.anisotropy,
  anisotropyRotation: mesh.material.anisotropyRotation,
  anisotropyMap: {
    size: [width, height],
    texCoord: map.channel,
    flipY: map.flipY,
    uvMatrix: map.matrix.toArray(),
  },
};

// A circular section stays circular only under the rest pose's uniform scale.
// Reject mirrored/skewed variants rather than silently changing the reference.
const world = new THREE.Matrix4().fromArray(node.getWorldMatrix());
const axes = [0, 1, 2].map((k) =>
  new THREE.Vector3().setFromMatrixColumn(world, k),
);
const lengths = axes.map((axis) => axis.length());
const hierarchy = [];
for (let current = node; current; current = current.getParentNode()) {
  hierarchy.push({ name: current.getName(), scale: current.getScale() });
  assert.ok(
    current.getScale().every((s) => s > 0),
    "Negative or zero local scale",
  );
}
assert.ok(
  world.determinant() > 0 &&
    Math.max(...lengths) / Math.min(...lengths) < 1 + 1e-6,
);
axes.forEach((axis) => axis.normalize());
axes.forEach((axis, i) =>
  assert.ok(Math.abs(axis.dot(axes[(i + 1) % 3])) < 1e-6),
);
const positions = Array.from({ length: r.vertices }, (_, i) =>
  new THREE.Vector3().fromArray(pos.getElement(i, [])),
);
const bounds = new THREE.Box3().setFromPoints(positions);
const center = bounds.getCenter(new THREE.Vector3());
const extent = bounds.getSize(new THREE.Vector3());
assert.ok(
  Math.abs(extent.x / extent.z - 1) < 1e-5 &&
    Math.hypot(center.x, center.z) < 1e-5,
  "Recheck the local Y axis of rotation",
);
r.restPose = {
  hierarchy,
  determinant: world.determinant(),
  localBoundsCenter: center.toArray(),
  worldBoundsCenterM: center.clone().applyMatrix4(world).toArray(),
  worldAxis: axes[1].toArray(),
  worldDiameterM: extent.x * lengths[0],
};

// Decode the actual 8-bit production map with bilinear magnification. The
// direction is normalized after filtering, as in lights_physical_fragment.
function sampleDirection(coordinates) {
  const point = map.transformUv(new THREE.Vector2().fromArray(coordinates));
  const x = point.x * width - 0.5,
    y = point.y * height - 0.5;
  const x0 = Math.floor(x),
    y0 = Math.floor(y);
  const at = (u, v, c) => data[(v * width + u) * 4 + c] / 255;
  assert.ok(x0 >= 0 && x0 + 1 < width && y0 >= 0 && y0 + 1 < height);
  const lerp = THREE.MathUtils.lerp;
  return [0, 1, 2].map((c) =>
    lerp(
      lerp(at(x0, y0, c), at(x0 + 1, y0, c), x - x0),
      lerp(at(x0, y0 + 1, c), at(x0 + 1, y0 + 1, c), x - x0),
      y - y0,
    ),
  );
}
const observations = [];
for (const [i, position] of positions.entries()) {
  const coords = uv.getElement(i, []);
  const dx = coords[0] - 0.5,
    dy = coords[1] - 0.5;
  const radius = Math.hypot(dx, dy);
  if (radius < 0.015 || radius > 0.48) continue;
  const [red, green, blue] = sampleDirection(coords);
  assert.ok(blue > 0);
  const normal = new THREE.Vector3()
    .fromArray(n.getElement(i, []))
    .transformDirection(world);
  const tangent = new THREE.Vector3()
    .fromArray(t.getElement(i, ta))
    .transformDirection(world);
  const bitangent = new THREE.Vector3()
    .crossVectors(normal, tangent)
    .normalize()
    .multiplyScalar(ta[3]);
  const circle = position
    .clone()
    .sub(center)
    .transformDirection(world)
    .cross(axes[1])
    .normalize();
  assert.ok(circle.lengthSq() > 0.99);
  function angle(x, y) {
    const predicted = tangent
      .clone()
      .multiplyScalar(x)
      .addScaledVector(bitangent, y)
      .normalize();
    // An anisotropic lobe is unchanged when both axes reverse.
    return THREE.MathUtils.radToDeg(
      Math.acos(Math.min(1, Math.abs(predicted.dot(circle)))),
    );
  }
  observations.push({
    radius,
    analytic: angle(-dy, dx),
    analyticFlipR: angle(dy, dx),
    productionMip0: angle(2 * red - 1, 2 * green - 1),
    flipRMip0: angle(1 - 2 * red, 2 * green - 1),
    projected: angle(circle.dot(tangent), circle.dot(bitangent)),
  });
}
function summarize(rows) {
  assert.ok(rows.length);
  const result = { vertices: rows.length };
  for (const key of Object.keys(rows[0]).filter((k) => k !== "radius")) {
    const values = rows.map((row) => row[key]).sort((x, y) => x - y);
    const mid = (values.length - 1) / 2;
    result[key] = {
      median: (values[Math.floor(mid)] + values[Math.ceil(mid)]) / 2,
      p95: values[Math.ceil(values.length * 0.95) - 1],
      max: values.at(-1),
    };
  }
  return result;
}
r.axisErrorDegrees = {
  reference:
    "Unoriented circular tangent Q = normalize((position - center) cross Y), with B = normalize(N cross T) * tangent.w. Error = acos(abs(dot(normalize(T*x + B*y), Q))).",
  methods:
    "analytic = (-dv, du) at UV0 relative to (0.5, 0.5). productionMip0 = bilinear production RG decoded to [-1,1]. FlipR negates x only. projected = (dot(Q,T), dot(Q,B)).",
  limits:
    "Rest-pose vertex estimates for the exterior UV island only. Includes duplicate seam vertices. Excludes pixel weighting, mip selection, fragment interpolation, normal perturbation, vibration and BRDF evaluation. The outer UV band approximates shoulder and rim location. Evaluating the actual curvature and optical response requires further measurements.",
  bands:
    "UV radius from (0.5, 0.5). Exterior 0.015 to 0.48 inclusive. Crown below 0.40. Shoulder and rim at or above 0.40.",
  exterior: summarize(observations),
  crown: summarize(observations.filter((o) => o.radius < 0.4)),
  shoulderAndRim: summarize(observations.filter((o) => o.radius >= 0.4)),
};
mesh.geometry.dispose();
mesh.material.dispose();
map.dispose();
await fs.writeFile(
  "docs/rendering-evidence/dome-geometry.json",
  JSON.stringify(r, null, 2),
);
console.log(r);
