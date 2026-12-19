// Bake from final decoded Meshopt triangles. This avoids matching CAD vertices
// after weld, meshopt, glTF coordinate conversion and index rotations.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import { resolveExperimentContext } from './cli-args.mjs';
const { expId, publicModelGlb, buildDir } = resolveExperimentContext();
if (expId === 'electric-bell') throw Error('The reference bell has its own light fields');
const folder = buildDir + '/bounce';
await fs.mkdir(folder, { recursive: true });
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
await MeshoptDecoder.ready;
const input = await fs.readFile(publicModelGlb);
const hash = (b) => createHash('sha256').update(b).digest('hex');
const doc = await io.readBinary(input);
for (const t of doc.getRoot().listTextures()) {
  if (t.getMimeType() === 'image/webp')
    t.setImage(await sharp(t.getImage()).png().toBuffer()).setMimeType('image/png');
}
for (const ext of doc.getRoot().listExtensionsUsed())
  if (['EXT_meshopt_compression', 'EXT_texture_webp'].includes(ext.extensionName)) ext.dispose();
await doc.transform(dequantize());
await io.write(folder + '/decoded.glb', doc);
execFileSync(
  process.env.BLENDER_BIN || 'blender',
  [
    '-b',
    '--factory-startup',
    '--python-exit-code',
    '1',
    '-P',
    'assets/pipeline/bake-instrument-light.py',
    '--',
    expId,
  ],
  { stdio: 'inherit' },
);
const report = JSON.parse(await fs.readFile(folder + '/report.json'));
const uv = JSON.parse(await fs.readFile(folder + '/uv.json'));
const image = await sharp(await fs.readFile(folder + '/irradiance.rgb'), {
  raw: { width: report.size, height: report.size, channels: 3 },
})
  .webp({ quality: 93, effort: 5 })
  .toBuffer();
const blocks = [],
  meshes = [];
for (const node of doc.getRoot().listNodes()) {
  const name = node.getName(),
    coords = uv[name];
  if (!coords) continue;
  const index = node.getMesh().listPrimitives()[0].getIndices().getArray();
  if (index.length * 2 !== coords.length) throw Error(name);
  let signature = 0;
  for (const x of index) signature = (Math.imul(signature, 31) + x) | 0;
  meshes.push([name.replaceAll('.', ''), index.length, signature]);
  blocks.push(Buffer.from(Uint16Array.from(coords, (x) => Math.round(x * 65535)).buffer));
}
if (meshes.length !== Object.keys(uv).length) throw Error('Missing UVs');
const header = Buffer.from(JSON.stringify(meshes));
const n = Buffer.alloc(4);
n.writeUInt32LE(header.length);
const packed = Buffer.concat([n, header, Buffer.alloc(header.length % 2), ...blocks, image]);
const out = 'public/models/' + expId + '-light.bin';
if (!input.equals(await fs.readFile(publicModelGlb))) throw Error('Model changed during bake');
await fs.writeFile(out, packed);
Object.assign(report, { meshes, glb: hash(input), sha256: hash(packed), bytes: packed.length });
await fs.mkdir('docs/instruments', { recursive: true });
await fs.writeFile('docs/instruments/' + expId + '-light.json', JSON.stringify(report, null, 2) + '\n');
console.log('Baked', meshes.length, 'static surfaces in', packed.length, 'bytes');
