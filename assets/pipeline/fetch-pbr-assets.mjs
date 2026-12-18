import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './cli-args.mjs';

const PBR_DIR = path.join(ROOT, 'assets/shared/pbr');
const ENV_DIR = path.join(ROOT, 'public/env');
const LICENSE_MD = path.join(ROOT, 'docs/asset-licenses.md');

fs.mkdirSync(PBR_DIR, { recursive: true });
fs.mkdirSync(ENV_DIR, { recursive: true });
fs.mkdirSync(path.dirname(LICENSE_MD), { recursive: true });

const HEADERS = { 'User-Agent': 'InteractiveLab/2.0' };

async function fetchJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) {
    console.log(`  [cached] ${path.relative(ROOT, dest)}`);
    return fs.statSync(dest).size;
  }
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`Download failed HTTP ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`  [saved]  ${path.relative(ROOT, dest)} (${(buf.length / 1024).toFixed(1)} KB)`);
  return buf.length;
}

async function fetchPolyHavenTexture(slug, targetDirName, maps = ['Diffuse', 'Rough', 'nor_gl', 'arm']) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${slug}`);
  const outDir = path.join(PBR_DIR, targetDirName);
  fs.mkdirSync(outDir, { recursive: true });
  for (const mapKey of maps) {
    const entry = files[mapKey]?.['1k'];
    if (!entry) continue;
    const fmt = entry.png ? 'png' : entry.jpg ? 'jpg' : Object.keys(entry)[0];
    const url = entry[fmt]?.url;
    if (!url) continue;
    await downloadFile(url, path.join(outDir, `${mapKey}.${fmt}`));
  }
}

async function fetchPolyHavenHdri(slug) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${slug}`);
  const hdrUrl = files?.hdri?.['1k']?.hdr?.url;
  if (!hdrUrl) throw new Error(`No 1k HDR found for ${slug}`);
  const destSrc = path.join(PBR_DIR, `${slug}_1k.hdr`);
  const destPublic = path.join(ENV_DIR, 'studio.hdr');
  await downloadFile(hdrUrl, destSrc);
  fs.copyFileSync(destSrc, destPublic);
}

async function main() {
  await fetchPolyHavenHdri('studio_small_09');
  await fetchPolyHavenTexture('american_walnut_veneer', 'walnut', ['Diffuse', 'Rough', 'nor_gl', 'arm']);
  await fetchPolyHavenTexture('metal_plate', 'metal_plate', ['Diffuse', 'Rough', 'nor_gl', 'arm']);
  await fetchPolyHavenTexture('metal_plate_02', 'metal_plate_02', ['Diffuse', 'Rough', 'nor_gl', 'arm']);
  await fetchPolyHavenTexture('rubber_tiles', 'rubber', ['Rough', 'nor_gl']);
  console.log('Shared CC0 PBR assets ready -> assets/shared/pbr/');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
