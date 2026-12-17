import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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

const ROOT = path.resolve(import.meta.dirname, '../..');
const INPUT_GLB = path.join(ROOT, 'assets/source/blender/electric-bell-baked.glb');
const OUTPUT_DIR = path.join(ROOT, 'public/models');
const OUTPUT_GLB = path.join(OUTPUT_DIR, 'electric-bell-v2.glb');
const REPORT_JSON = path.join(ROOT, 'assets/source/blender/optimization-report.json');

fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const PRESERVED_GROUPS = new Set([
  'moving_armature',
  'contact_leaf',
  'switch_lever',
  'bell_gong',
  'contact_screw',
  'contact_locknut',
  'rheostat_slider',
  'schem_rheostat_wiper',
  'realistic_baseboard',
  'realistic_battery',
  'realistic_switch',
  'realistic_electromagnet',
  'realistic_rheostat',
  'realistic_spring_mount',
  'realistic_contact_post',
  'realistic_bell_mount',
  'realistic_wiring',
  'shared_electromagnet',
  'shared_spring_mount',
  'shared_contact_post',
  'shared_bell_mount',
  'schematic_only',
  'schematic_coils',
]);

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
    for (const child of node.listChildren()) {
      walk(child, node.getName());
    }
  }
  for (const scene of doc.getRoot().listScenes()) {
    for (const child of scene.listChildren()) {
      walk(child, 'SCENE_ROOT');
    }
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
    if (!raw || raw.byteLength === 0) continue;
    const name = (tex.getName() || `tex_${i}`).toLowerCase();
    const isDataMap = name.includes('normal') || name.includes('nrm') || name.includes('orm') || name.includes('rough');
    const q = isDataMap ? 92 : 88;

    const webpBytes = await sharp(Buffer.from(raw))
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: q, effort: 5 })
      .toBuffer();

    if (webpBytes.byteLength < raw.byteLength) {
      savedBytes += raw.byteLength - webpBytes.byteLength;
      tex.setImage(new Uint8Array(webpBytes));
      tex.setMimeType('image/webp');
      converted++;
    }
  }

  console.log(`Compressed ${converted}/${textures.length} PBR textures to WebP via sharp (saved ${(savedBytes / 1024).toFixed(1)} KB)`);
}

async function main() {
  if (!fs.existsSync(INPUT_GLB)) {
    throw new Error(`Input baked GLB not found: ${INPUT_GLB}`);
  }

  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const doc = await io.read(INPUT_GLB);

  const beforeSize = fs.statSync(INPUT_GLB).size;
  const beforeStats = countStats(doc);

  console.log('=== glTF Transform V4 Web Asset Optimization ===');
  console.log('Before:', { sizeKB: +(beforeSize / 1024).toFixed(1), ...beforeStats });

  // 1. Deduplicate, weld, and join meshes ONLY within each semantic/kinematic parent group
  //    (Because Sculta V4 groups parts semantically: realistic_battery, realistic_wiring, etc.,
  //     every component remains individually pickable/highlightable while Draw Calls stay ultra-low!)
  await doc.transform(
    dedup(),
    weld({ tolerance: 0.0001 }),
    resample(),
    join({ keepNamed: false, keepMeshes: false }),
    prune()
  );

  // 2. Compress embedded PBR textures to WebP (EXT_texture_webp)
  await compressTexturesToWebP(doc);

  // 3. Apply Meshopt geometry compression & quantization
  await doc.transform(
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
    prune()
  );

  // Verify preserved kinematic & semantic parent nodes survived optimization
  const nodeNames = doc.getRoot().listNodes().map(n => n.getName());
  const missing = [...PRESERVED_GROUPS].filter(g => !nodeNames.some(n => n.startsWith(g)));
  if (missing.length) {
    console.warn('WARNING: Missing preserved group nodes:', missing);
  }

  await io.write(OUTPUT_GLB, doc);
  const afterSize = fs.statSync(OUTPUT_GLB).size;
  const afterStats = countStats(doc);
  const nodeManifest = buildNodeManifest(doc);

  // Validate with official Khronos glTF Validator
  const glbBytes = fs.readFileSync(OUTPUT_GLB);
  const valReport = await validator.validateBytes(new Uint8Array(glbBytes));

  const summary = {
    inputFile: path.relative(ROOT, INPUT_GLB),
    outputFile: path.relative(ROOT, OUTPUT_GLB),
    beforeSizeKB: +(beforeSize / 1024).toFixed(1),
    afterSizeKB: +(afterSize / 1024).toFixed(1),
    sizeReductionPct: +((1 - afterSize / beforeSize) * 100).toFixed(1),
    beforeStats,
    afterStats,
    preservedNodesFound: [...PRESERVED_GROUPS].filter(g => nodeNames.some(n => n.startsWith(g))),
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

  fs.writeFileSync(REPORT_JSON, JSON.stringify(summary, null, 2), 'utf8');
  console.log('After stats:', summary.afterStats, `size=${summary.afterSizeKB} KB (-${summary.sizeReductionPct}%)`, `validator=${summary.gltfValidator.numErrors}E/${summary.gltfValidator.numWarnings}W`);

  if (valReport.issues.numErrors > 0) {
    console.error('glTF Validator reported errors!');
    process.exit(1);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
