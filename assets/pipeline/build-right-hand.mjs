// The organic, articulated hand is loaded only by the grip demonstration.
// Keep its alternate poses out of the instrument's static irradiance atlas.
import { ROOT } from './cli-args.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import validator from 'gltf-validator';
import assert from 'node:assert/strict';

const src = 'assets/experiments/ampere-rule';
const path = 'public/models/ampere-rule-hand.glb';
if (!process.argv.includes('--pack-only')) {
  execFileSync(
    process.env.BLENDER_BIN || 'blender',
    ['-b', '--factory-startup', '--python-exit-code', '1', '-P', src + '/grip/build.py'],
    { cwd: ROOT, stdio: 'inherit' },
  );
}
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(src + '/build/grip/hand.glb');
for (const mat of doc.getRoot().listMaterials()) mat.setDoubleSided(false);
doc.createExtension(EXTTextureWebP).setRequired(true);
for (const texture of doc.getRoot().listTextures()) {
  const pixels = await sharp(texture.getImage()).resize(400).webp({ quality: 83, effort: 6 }).toBuffer();
  texture.setImage(pixels).setMimeType('image/webp');
}
await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 12 }));
await io.write(path, doc);
const bytes = readFileSync(path);
const { issues } = await validator.validateBytes(bytes);
assert.equal(issues.numErrors + issues.numWarnings, 0, JSON.stringify(issues.messages.slice(0, 4)));
console.log(path, bytes.length, 'bytes. No glTF errors or warnings.');
