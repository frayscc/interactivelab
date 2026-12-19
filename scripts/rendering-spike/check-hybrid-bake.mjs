// Check image orientation against the Blender data; test overlaps in the
// actual texture by rasterizing face interiors at lightmap texel centres.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { FloatType, PropertyBinding } from "three";
const directory =
  "assets/experiments/electric-bell/build/rendering-spike/hybrid/";
const output = "docs/rendering-evidence/hybrid/";
const sky = process.argv.includes("--sky");
const pass = sky ? "sky" : "bake";
const info = JSON.parse(await fs.readFile(output + pass + ".json", "utf8"));
if (sky) {
  const other = JSON.parse(await fs.readFile(output + "bake.json", "utf8"));
  assert.equal(other.exrSHA256, info.indirectSHA256);
  assert.equal(other.uvSHA256, info.uvSHA256);
}
const hash = (buf) => createHash("sha256").update(buf).digest("hex");
const asset = await fs.readFile(directory + "../wear-C.glb");
assert.equal(hash(asset), info.assetSHA256);
assert.equal(hash(await fs.readFile("." + info.rig.hdr)), info.hdrSHA256);
const gltf = JSON.parse(asset.subarray(20, 20 + asset.readUInt32LE(12)));

// Rebuild the exclusion lists independently from the hierarchy in the C GLB.
const dynamic = [
  "switch_lever",
  "bell_gong",
  "contact_screw",
  "moving_armature",
];
const moving = [],
  schematic = [],
  staticIndices = new Map();
function visit(id, motion = false, hidden = false) {
  const node = gltf.nodes[id];
  motion ||= dynamic.includes(node.name);
  hidden ||= node.name.startsWith("schematic_");
  if (node.mesh !== undefined) {
    const name = PropertyBinding.sanitizeNodeName(node.name);
    if (motion) moving.push(name);
    else if (hidden) schematic.push(name);
    else {
      const { primitives } = gltf.meshes[node.mesh];
      assert.equal(primitives.length, 1);
      staticIndices.set(name, gltf.accessors[primitives[0].indices].count);
    }
  }
  for (const child of node.children || []) visit(child, motion, hidden);
}
for (const id of gltf.scenes[gltf.scene ?? 0].nodes) visit(id);
assert.deepEqual(moving.sort(), info.excludedMotion.toSorted());
assert.deepEqual(schematic.sort(), info.excludedSchematic.toSorted());
const file = await fs.readFile(directory + (sky ? "sky.exr" : "indirect.exr"));
const uvFile = await fs.readFile(directory + "uv.json");
assert.equal(hash(file), info.exrSHA256);
assert.equal(hash(uvFile), info.uvSHA256);
const atlas = JSON.parse(uvFile),
  size = info.atlas.size;
const exr = new EXRLoader()
  .setDataType(FloatType)
  .parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
assert.equal(exr.width, size);
assert.equal(exr.height, size);
const bitmap = new Uint8Array(size * size);
let collisions = 0,
  lit = 0,
  covered = 0;
function sample(u, v) {
  const i = 4 * (Math.floor(v * size) * size + Math.floor(u * size));
  return (exr.data[i] + exr.data[i + 1] + exr.data[i + 2]) / 3;
}

function raster(x0, y0, x1, y1, x2, y2) {
  const ax = x1 - x0,
    ay = y1 - y0,
    bx = x2 - x0,
    by = y2 - y0;
  const det = ax * by - ay * bx;
  if (!det) return;
  const right = Math.max(x0, x1, x2),
    bottom = Math.max(y0, y1, y2);
  const left = Math.floor(Math.min(x0, x1, x2)),
    top = Math.floor(Math.min(y0, y1, y2));
  for (let j = top; j < bottom; j++)
    for (let i = left; i < right; i++) {
      const dx = i + 0.5 - x0,
        dy = j + 0.5 - y0;
      const a = (dx * by - dy * bx) / det,
        b = (dy * ax - dx * ay) / det;
      if (Math.min(a, b, 1 - a - b) <= 1e-8) continue;
      const n = j * size + i;
      if (bitmap[n]++) {
        collisions++;
        continue;
      }
      covered++;
      if (exr.data[4 * n] > 1e-6) lit++;
    }
}

const names = Object.keys(atlas);
assert.equal(names.length, 34);
assert.deepEqual(names.sort(), [...staticIndices.keys()].sort());
const results = {};
let maxDifference = 0,
  cornerCount = 0;
for (const [name, uv] of Object.entries(atlas)) {
  const expected = info.atlas.meshes[name];
  assert.equal(expected.triangles * 6, uv.length);
  assert.equal(staticIndices.get(name) * 2, uv.length);
  assert.ok(uv.every((v) => v > 0 && v < 1));
  let current = 0,
    flipped = 0;
  for (let i = 0; i < uv.length; i += 6) {
    const u = (uv[i] + uv[i + 2] + uv[i + 4]) / 3,
      v = (uv[i + 1] + uv[i + 3] + uv[i + 5]) / 3;
    current += sample(u, v);
    flipped += sample(u, 1 - v);
    raster(...uv.slice(i, i + 6).map((x) => x * size));
  }
  cornerCount += uv.length / 2;
  const mean = current / expected.triangles;
  const diff = Math.abs(mean - expected.meanAtCentroids);
  maxDifference = Math.max(maxDifference, diff);
  results[name] = {
    mean,
    flipped: flipped / expected.triangles,
    deltaFromBlender: diff,
  };
}
assert.equal(cornerCount, info.proxy.staticTriangles * 3);
const report = {
  size,
  exrSHA256: info.exrSHA256,
  assetSHA256: info.assetSHA256,
  hierarchy: {
    static: names.length,
    moving: moving.length,
    schematic: schematic.length,
  },
  flipY: false,
  cornerCount,
  maxDifference,
  texelCentersCovered: covered,
  nonzeroRed: lit,
  texelCenterOverlaps: collisions,
  means: results,
};
console.log({ size, cornerCount, maxDifference, covered, lit, collisions });
assert.equal(collisions, 0);
assert.ok(maxDifference < 0.0005);
assert.ok(covered > size * size * 0.35 && lit > covered * 0.42);
await fs.writeFile(
  output + pass + "-readback.json",
  JSON.stringify(report, null, 2) + "\n",
);
