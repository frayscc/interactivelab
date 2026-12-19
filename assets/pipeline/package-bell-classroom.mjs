// Run after the Cycles delivery pipeline (rendering-technology-evaluation.md §14).
// Meshopt's triangle codec may rotate indices within a face. Preserve index
// *sequence* exactly because baked light UVs are indexed by triangle corner.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import validator from 'gltf-validator';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const source = 'assets/experiments/electric-bell/build/rendering-spike/delivery/';
const target = 'public/models/electric-bell/';
const load = (name) => readFile(source + name);
const file = await load('preview.glb');
const end = 20 + file.readUInt32LE(12);
const doc = JSON.parse(file.toString('utf8', 20, end));
const input = file.subarray(end + 8);
const name = 'EXT_meshopt_compression';
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const parts = [];
let at = 0,
  size = 0;
for (const view of doc.bufferViews) {
  const raw = input.subarray(view.byteOffset, view.byteOffset + view.byteLength);
  let bytes = raw;
  if (view.target) {
    const mode = view.target === 34963 ? 'INDICES' : 'ATTRIBUTES';
    const byteStride = view.byteStride ?? 2;
    const count = raw.length / byteStride;
    bytes = MeshoptEncoder.encodeGltfBuffer(raw, count, byteStride, mode);
    const verify = Buffer.alloc(raw.length);
    MeshoptDecoder.decodeGltfBuffer(verify, count, byteStride, bytes, mode);
    assert.ok(verify.equals(raw), 'Lossless mesh and lightmap UV order required');
    size = Math.max(size, view.byteOffset + view.byteLength);
    view.buffer = 1;
    view.extensions = {
      [name]: { buffer: 0, byteOffset: at, byteLength: bytes.length, byteStride, count, mode },
    };
  } else {
    view.byteOffset = at;
  }
  const pad = Buffer.alloc((4 - (bytes.length % 4)) % 4);
  parts.push(bytes, pad);
  at += bytes.length + pad.length;
}
doc.buffers = [{ byteLength: at }, { byteLength: size, extensions: { [name]: { fallback: true } } }];
doc.extensionsRequired.push(name);
doc.extensionsUsed.push(name);
const encoded = Buffer.from(JSON.stringify(doc));
const header = Buffer.alloc(20);
const text = Buffer.alloc((encoded.length + 3) & ~3, 32);
encoded.copy(text);
const chunk = Buffer.alloc(8);
header.write('glTF');
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + text.length + at, 8);
header.writeUInt32LE(text.length, 12);
header.write('JSON', 16);
chunk.writeUInt32LE(at);
chunk.write('BIN', 4);
const glb = Buffer.concat([header, text, chunk, ...parts]);
const { issues } = await validator.validateBytes(glb);
assert.equal(
  issues.numErrors + issues.numWarnings,
  0,
  JSON.stringify(issues.messages.filter((m) => m.severity <= 1)),
);
const triangles = doc.meshes.reduce(
  (n, m) => n + m.primitives.reduce((v, p) => v + doc.accessors[p.indices].count / 3, 0),
  0,
);
assert.ok(glb.length < 3500000 && triangles <= 80000);
await mkdir(target, { recursive: true });
await mkdir('public/env', { recursive: true });
const layout = JSON.parse(await load('layout.json'));
const files = new Map([
  ['preview.glb', glb],
  ['ground-ao.png', await readFile('scripts/rendering-spike/ground-ao.png')],
  ['first.webp', await load('first.webp')],
  ['uv.bin', await load('uv.f32')],
  ['materials.bin', await load('compact.patch')],
]);
for (const field of Object.keys(layout.tiles))
  files.set(field + '.webp', await load('compact/' + field + '.webp'));
const hash = (b) => createHash('sha256').update(b).digest('hex');
const revision = hash(Buffer.concat([Buffer.from(JSON.stringify(layout)), ...files.values()])).slice(0, 16);
layout.revision = revision;
for (const p of [...layout.prior.probes, ...layout.extra.probes]) delete p.file;
for (const [key, data] of files) await writeFile(target + key, data);
await writeFile(target + 'layout.json', JSON.stringify(layout));
await writeFile('public/env/paper.webp', await load('paper.webp'));
await writeFile('public/env/agx.bin', await load('color.bin'));
console.log({
  revision,
  glb: glb.length,
  triangles,
  meshoptExact: true,
  errors: issues.numErrors,
  warnings: issues.numWarnings,
});

await import('./refresh-bell-plate.mjs');
