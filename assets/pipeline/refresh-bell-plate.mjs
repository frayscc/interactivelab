// Replace only the three engraved-plate textures in the fallback, first paint
// and HD payload. Re-encoding geometry would invalidate the per-corner light UVs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import validator from 'gltf-validator';
import { resolveExperimentContext } from './cli-args.mjs';

const ctx = resolveExperimentContext(['--exp', 'electric-bell']);
const folder = ctx.buildDir + '/plate';
const dir = 'public/models/electric-bell/';
await mkdir(folder, { recursive: true });
execFileSync('python3', ['assets/shared/label_utils.py', folder, 'electric-bell', '--plate-only']);
const pad = (n) => (4 - (n % 4)) % 4;
const encoded = async (channel, width) =>
  sharp(folder + '/nameplate_' + channel + '.png')
    .resize(width)
    .webp({ quality: channel === 'col' ? 95 : 92, effort: 6 })
    .toBuffer();

async function stamp(input, width) {
  const size = input.readUInt32LE(12);
  const json = JSON.parse(input.subarray(20, 20 + size));
  const bytes = input.subarray(28 + size);
  const m = json.materials.find((x) => x.name.startsWith('engraved_brass'));
  const channels = new Map([
    [m.pbrMetallicRoughness.baseColorTexture.index, 'col'],
    [m.pbrMetallicRoughness.metallicRoughnessTexture.index, 'orm'],
    [m.normalTexture.index, 'nrm'],
  ]);
  const changes = [];
  for (const [i, channel] of channels) {
    const image = json.images[json.textures[i].extensions.EXT_texture_webp.source];
    assert.match(image.name, /^(engraved_brass-|nameplate_)/);
    const view = json.bufferViews[image.bufferView];
    const data = await encoded(channel, width);
    const end = view.byteOffset + view.byteLength + pad(view.byteLength);
    changes.push({ start: view.byteOffset, end, data });
    view.byteLength = data.length;
  }
  let at = 0;
  const chunks = [];
  for (const { start, end, data } of changes.sort((a, b) => a.start - b.start)) {
    chunks.push(bytes.subarray(at, start), data, Buffer.alloc(pad(data.length)));
    at = end;
  }
  chunks.push(bytes.subarray(at));
  const bin = Buffer.concat(chunks);
  const move = (v) => {
    if (!v || v.buffer !== 0) return;
    const x = v.byteOffset ?? 0;
    v.byteOffset =
      x +
      changes.reduce(
        (d, c) => d + (x < c.end ? 0 : c.data.length + pad(c.data.length) - (c.end - c.start)),
        0,
      );
  };
  for (const v of json.bufferViews) {
    move(v);
    move(v.extensions?.EXT_meshopt_compression);
  }
  json.buffers[0].byteLength = bin.length;
  const header = Buffer.from(input.subarray(0, 20));
  const body = Buffer.from(JSON.stringify(json));
  const text = Buffer.concat([body, Buffer.alloc(pad(body.length), 32)]);
  const chunk = Buffer.from(input.subarray(20 + size, 28 + size));
  chunk.writeUInt32LE(bin.length);
  header.writeUInt32LE(text.length, 12);
  header.writeUInt32LE(28 + text.length + bin.length, 8);
  const output = Buffer.concat([header, text, chunk, bin]);
  const { issues } = await validator.validateBytes(output);
  assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages.slice(0, 2)));
  return { output, channels };
}
const { output: preview, channels } = await stamp(await readFile(dir + 'preview.glb'), 768);
const { output: fallback } = await stamp(await readFile(ctx.publicModelGlb), 1024);
const patch = await readFile(dir + 'materials.bin');
let at = 4 + patch.readUInt32LE(0);
const records = JSON.parse(patch.subarray(4, at));
const blocks = [];
let count = 0;
for (const record of records) {
  const [i, , size] = record;
  let data = patch.subarray(at, at + size);
  at += size;
  if (channels.has(i)) {
    data = await encoded(channels.get(i), 1024);
    count++;
  }
  record[2] = data.length;
  blocks.push(data);
}
assert.equal(at, patch.length);
assert.equal(count, 3);
const directory = Buffer.from(JSON.stringify(records));
const n = Buffer.alloc(4);
n.writeUInt32LE(directory.length);
const hd = Buffer.concat([n, directory, ...blocks]);
const layout = JSON.parse(await readFile(dir + 'layout.json'));
delete layout.revision;
const hash = createHash('sha256').update(JSON.stringify(layout)).update(preview).update(hd);
for (const file of [
  'uv.bin',
  'ground-ao.png',
  'first.webp',
  ...Object.keys(layout.tiles).map((x) => x + '.webp'),
])
  hash.update(await readFile(dir + file));
layout.revision = hash.digest('hex').slice(0, 16);
await writeFile(ctx.publicModelGlb, fallback);
await writeFile(dir + 'preview.glb', preview);
await writeFile(dir + 'materials.bin', hd);
await writeFile(dir + 'layout.json', JSON.stringify(layout));
console.log('Bell plate', layout.revision, preview.length, fallback.length);
