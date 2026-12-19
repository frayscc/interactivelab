import { applyHardware } from './apply-hardware.mjs';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import {
  dedup,
  join,
  meshopt,
  prune,
  resample,
  weld,
} from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import validator from 'gltf-validator';
import { ROOT, resolveExperimentContext } from './cli-args.mjs';

const ctx = resolveExperimentContext();
fs.mkdirSync(path.dirname(ctx.publicModelGlb), { recursive: true });
fs.mkdirSync(ctx.buildDir, { recursive: true });

function loadPreservedGroups() {
  if (!fs.existsSync(ctx.preserveNodesJson)) return new Set();
  const list = JSON.parse(fs.readFileSync(ctx.preserveNodesJson, 'utf8'));
  return new Set(Array.isArray(list) ? list : []);
}

function countStats(doc) {
  let triangles = 0;
  let primitives = 0;
  const meshes = doc.getRoot().listMeshes();
  for (const m of meshes) {
    for (const p of m.listPrimitives()) {
      primitives++;
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      triangles += idx ? idx.getCount() / 3 : pos ? pos.getCount() / 3 : 0;
    }
  }
  return {
    meshes: meshes.length,
    primitives,
    triangles: Math.round(triangles),
    materials: doc.getRoot().listMaterials().length,
    textures: doc.getRoot().listTextures().length,
    nodes: doc.getRoot().listNodes().length,
  };
}

function buildNodeManifest(doc) {
  const manifest = [];
  function walk(node, parentName) {
    const mesh = node.getMesh();
    let triangles = 0;
    const materials = [];
    if (mesh) {
      for (const p of mesh.listPrimitives()) {
        const idx = p.getIndices();
        const pos = p.getAttribute('POSITION');
        triangles += Math.round(idx ? idx.getCount() / 3 : pos ? pos.getCount() / 3 : 0);
        const mName = p.getMaterial()?.getName();
        if (mName && !materials.includes(mName)) materials.push(mName);
      }
    }
    manifest.push({
      name: node.getName(),
      parent: parentName,
      translation: node.getTranslation().map(v => +v.toFixed(5)),
      hasMesh: Boolean(mesh),
      triangles,
      materials,
    });
    for (const child of node.listChildren()) walk(child, node.getName());
  }
  for (const scene of doc.getRoot().listScenes()) {
    for (const child of scene.listChildren()) walk(child, 'SCENE_ROOT');
  }
  return manifest;
}

async function compressTexturesToWebP(doc) {
  doc.createExtension(EXTTextureWebP).setRequired(false);
  const textures = doc.getRoot().listTextures();
  let savedBytes = 0;
  let converted = 0;

  for (let i = 0; i < textures.length; i++) {
    const tex = textures[i];
    const raw = tex.getImage();
    if (!raw || raw.byteLength === 0 || tex.getMimeType() === 'image/webp') continue;
    const name = (tex.getName() || `tex_${i}`).toLowerCase();
    const isDataMap = name.includes('normal') || name.includes('nrm') || name.includes('orm') || name.includes('rough');
    const plywood = name.startsWith('plywood_2k_');
    const boardColor = name === 'plywood_2k_basecolor' && ctx.expId !== 'electric-bell';
    const maxDim = boardColor ? 1536 : plywood ? 2048 : 1024;
    const q = boardColor ? 81 : plywood ? (isDataMap ? 79 : 83) : (isDataMap ? 92 : 88);

    const pixels = sharp(Buffer.from(raw))
      .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true });
    // Tiny periodic patterns (e.g. the woven grille) pack better losslessly
    // and must also be WebP for the classroom texture pipeline.
    let webpBytes = await pixels.clone().webp({ quality: q, effort: 5 }).toBuffer();
    if (webpBytes.byteLength >= raw.byteLength)
      webpBytes = await pixels.webp({ lossless: true, effort: 5 }).toBuffer();
    savedBytes += raw.byteLength - webpBytes.byteLength;
    tex.setImage(new Uint8Array(webpBytes));
    tex.setMimeType('image/webp');
    converted++;
  }

  console.log(`Compressed ${converted}/${textures.length} PBR textures to WebP via sharp (saved ${(savedBytes / 1024).toFixed(1)} KB)`);
}

async function main() {
  if (!fs.existsSync(ctx.bakedGlb)) {
    throw new Error(`Input baked GLB not found for "${ctx.expId}": ${ctx.bakedGlb}`);
  }

  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.read(ctx.bakedGlb);

  await applyHardware(doc, ctx);
  const beforeSize = fs.statSync(ctx.bakedGlb).size;
  const beforeStats = countStats(doc);

  console.log(`=== glTF Transform Web Optimization [${ctx.expId}] ===`);
  console.log('Before:', { sizeKB: +(beforeSize / 1024).toFixed(1), ...beforeStats });

  await doc.transform(
    dedup(),
    // glTF Transform 4 welds bitwise-identical vertices, preserving fine profiles.
    weld(),
    resample(),
    join({ keepNamed: false, keepMeshes: false }),
    prune()
  );

  await compressTexturesToWebP(doc);

  await doc.transform(
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    prune()
  );

  const preservedGroups = loadPreservedGroups();
  const nodeNames = doc.getRoot().listNodes().map(n => n.getName());
  const missing = [...preservedGroups].filter(g => !nodeNames.some(n => n.startsWith(g)));
  if (missing.length) {
    console.warn('WARNING: Missing preserved group nodes:', missing);
  }

  await io.write(ctx.publicModelGlb, doc);
  const afterSize = fs.statSync(ctx.publicModelGlb).size;
  const afterStats = countStats(doc);
  const nodeManifest = buildNodeManifest(doc);

  const glbBytes = fs.readFileSync(ctx.publicModelGlb);
  const valReport = await validator.validateBytes(new Uint8Array(glbBytes));

  const summary = {
    experiment: ctx.expId,
    inputFile: path.relative(ROOT, ctx.bakedGlb),
    outputFile: path.relative(ROOT, ctx.publicModelGlb),
    beforeSizeKB: +(beforeSize / 1024).toFixed(1),
    afterSizeKB: +(afterSize / 1024).toFixed(1),
    sizeReductionPct: +((1 - afterSize / beforeSize) * 100).toFixed(1),
    beforeStats,
    afterStats,
    preservedNodesFound: [...preservedGroups].filter(g => nodeNames.some(n => n.startsWith(g))),
    missingPreservedNodes: missing,
    nodeManifest,
    gltfValidator: {
      numErrors: valReport.issues.numErrors,
      numWarnings: valReport.issues.numWarnings,
      numInfos: valReport.issues.numInfos,
      extensionsUsed: valReport.info?.extensionsUsed || [],
      messages: valReport.issues.messages.slice(0, 10),
    },
  };

  fs.writeFileSync(ctx.optReportJson, JSON.stringify(summary, null, 2), 'utf8');
  console.log(
    `After [${ctx.expId}]:`,
    summary.afterStats,
    `size=${summary.afterSizeKB} KB (-${summary.sizeReductionPct}%)`,
    `validator=${summary.gltfValidator.numErrors}E/${summary.gltfValidator.numWarnings}W`
  );

  if (valReport.issues.numErrors > 0) {
    console.error('glTF Validator reported errors!');
    process.exit(1);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
