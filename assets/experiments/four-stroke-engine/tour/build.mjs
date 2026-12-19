// Secondary, independently loadable scene. Keep the single-cylinder GLB and
// its light maps unchanged when updating the vehicle.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join as path } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, join, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import validator from 'gltf-validator';
import sharp from 'sharp';
import { ROOT, resolveExperimentContext } from '../../../pipeline/cli-args.mjs';

const experiment = resolveExperimentContext(['--exp', 'four-stroke-engine']);
const here = import.meta.dirname;
const build = path(experiment.buildDir, 'tour');
const dest = path(ROOT, 'public/models/four-stroke-engine-tour.glb');

const json = (glb) => JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));

function buildCad() {
  mkdirSync(build, { recursive: true });
  const input = path(build, 'tour.sculta');
  const glb = path(build, 'tour-sculta.glb');
  const source = [
    'units("mm")',
    'smooth(36)',
    ...['car', 'engine'].map((name) =>
      readFileSync(path(here, name + '.sculta'), 'utf8').replace(/^# INCLUDE (\w+\.sculta)$/gm, (_, file) =>
        readFileSync(path(here, file), 'utf8'),
      ),
    ),
  ].join('\n');
  writeFileSync(input, source);
  const log = execFileSync(
    process.execPath,
    [path(ROOT, 'node_modules/sculta-3d/bin/sculta.mjs'), 'eval', '--strict', '--scene', '--out', glb, input],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 << 20 },
  );
  writeFileSync(path(build, 'strict.log'), log);
  const parts = Number(log.match(/^OK .*parts=(\d+) unit=mm/m)?.[1]);
  const checks = [...log.matchAll(/^query: clearance\((.*?)\): (\w+)/gm)];
  assert(parts > 0 && parts === log.match(/WT=ok NM=0 B=0/g)?.length, 'Non-manifold CAD part');
  assert(checks.length && checks.length === source.match(/^\s*clearance\(/gm)?.length);
  for (const [, pair, result] of checks) assert.equal(result, 'CLEAR', pair);
  console.log('Tour CAD', parts, 'closed parts,', checks.length, 'clearance checks');
  const cad = json(readFileSync(glb));
  const groups = cad.scenes[cad.scene ?? 0].nodes.map((i) => cad.nodes[i]);
  const sourceSha256 = createHash('sha256')
    .update(source.replaceAll('\r\n', '\n'))
    .update(readFileSync(path(here, 'bake.py'), 'utf8').replaceAll('\r\n', '\n'))
    .digest('hex');
  return { parts, checks: checks.length, groups, sourceSha256 };
}

async function optimize(sourceSha256) {
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.read(path(build, 'tour-baked.glb'));
  doc.getRoot().setExtras({ ...doc.getRoot().getExtras(), sourceSha256 });
  // Only sibling meshes of the same material are joined. Never flatten or
  // recenter: even single-child nodes can define a connecting-rod pivot.
  await doc.transform(dedup(), weld(), join(), prune());
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const tex of doc.getRoot().listTextures()) {
    const image = await sharp(tex.getImage()).webp({ quality: 95, effort: 5 }).toBuffer();
    tex.setImage(image).setMimeType('image/webp');
  }
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }), prune());
  return Buffer.from(await io.writeBinary(doc));
}

async function verify(buffer, { parts, checks, groups, sourceSha256 }) {
  const { issues } = await validator.validateBytes(buffer);
  assert.equal(
    issues.numErrors + issues.numWarnings,
    0,
    JSON.stringify(issues.messages.filter((m) => m.severity <= 1)),
  );
  const file = json(buffer);
  assert.equal(file.extras?.sourceSha256, sourceSha256, 'Tour CAD or finishes changed; rebuild the tour GLB');
  const roots = file.scenes[file.scene ?? 0].nodes.map((index) => file.nodes[index]);
  const pivots = {};
  for (const g of groups) {
    const found = roots.find((o) => o.name === g.name);
    assert(found, 'Lost CAD group ' + g.name);
    const actual = found.translation ?? [0, 0, 0];
    const expected = g.translation ?? [0, 0, 0];
    assert(
      actual.every((v, i) => Math.abs(v - expected[i]) < 0.000002),
      'Pivot changed ' + g.name,
    );
    pivots[g.name] = actual;
  }
  assert(file.extensionsUsed.includes('EXT_meshopt_compression'));
  assert(file.images.length && file.images.every((i) => i.mimeType === 'image/webp'));
  const engineSurfaces = file.meshes
    .flatMap((mesh) => mesh.primitives)
    .filter((p) => file.materials[p.material].name.startsWith('engine_'));
  assert(
    engineSurfaces.length && engineSurfaces.every((p) => p.attributes.COLOR_0 != null),
    'Missing baked metal finish on the engine',
  );
  const countTriangles = (file) => {
    const meshes = file.meshes.map((m) =>
      m.primitives.reduce((n, p) => n + file.accessors[p.indices ?? p.attributes.POSITION].count / 3, 0),
    );
    return file.nodes.reduce((n, node) => n + (meshes[node.mesh] ?? 0), 0);
  };
  const triangles = countTriangles(file);
  const bench = readFileSync(path(ROOT, 'public/models/four-stroke-engine.glb'));
  const combined = {
    bytes: bench.byteLength + buffer.byteLength,
    triangles: triangles + countTriangles(json(bench)),
  };
  assert(combined.bytes <= 3500000 && combined.triangles <= 80000, JSON.stringify(combined));
  console.log('Both scenes', combined);
  const report = {
    sourceSha256,
    parts,
    checks,
    bytes: buffer.byteLength,
    combined,
    triangles,
    errors: issues.numErrors,
    warnings: issues.numWarnings,
    materials: file.materials.map((m) => m.name),
    pivots,
  };
  writeFileSync(path(build, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('Four-stroke tour', report.bytes, 'bytes,', triangles, 'triangles, validator=0E/0W');
  assert(report.bytes < 1550000, 'Tour GLB over budget');
}

const cad = buildCad();
if (process.argv.includes('--check')) {
  await verify(readFileSync(dest), cad);
} else {
  execFileSync(
    process.env.BLENDER_BIN || 'blender',
    ['-b', '--factory-startup', '--python-exit-code', '1', '-P', path(here, 'bake.py'), '--', build],
    { cwd: ROOT, stdio: 'inherit' },
  );
  const glb = await optimize(cad.sourceSha256);
  await verify(glb, cad);
  mkdirSync(path(ROOT, 'public/models'), { recursive: true });
  writeFileSync(path(build, 'tour.glb'), glb);
  renameSync(path(build, 'tour.glb'), dest);
}
