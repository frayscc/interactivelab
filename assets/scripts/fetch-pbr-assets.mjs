import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PBR_DIR = path.join(ROOT, 'assets/source/pbr');
const ENV_DIR = path.join(ROOT, 'public/env');
const LICENSE_MD = path.join(ROOT, 'docs/asset-licenses.md');

fs.mkdirSync(PBR_DIR, { recursive: true });
fs.mkdirSync(ENV_DIR, { recursive: true });
fs.mkdirSync(path.dirname(LICENSE_MD), { recursive: true });

const HEADERS = { 'User-Agent': 'ElectricBellLabV3/1.0' };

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

async function fetchPolyHavenTexture(slug, targetDirName, maps = ['Diffuse', 'Rough', 'nor_gl', 'ao', 'arm']) {
  console.log(`\nFetching Poly Haven CC0 texture: ${slug}`);
  const files = await fetchJson(`https://api.polyhaven.com/files/${slug}`);
  const outDir = path.join(PBR_DIR, targetDirName);
  fs.mkdirSync(outDir, { recursive: true });

  const downloaded = [];
  for (const mapKey of maps) {
    const entry = files[mapKey]?.['1k'];
    if (!entry) continue;
    const fmt = entry.png ? 'png' : entry.jpg ? 'jpg' : Object.keys(entry)[0];
    const url = entry[fmt]?.url;
    if (!url) continue;
    const dest = path.join(outDir, `${mapKey}.${fmt}`);
    await downloadFile(url, dest);
    downloaded.push({ mapKey, fmt, url });
  }
  return { slug, license: 'CC0 1.0 Universal (Poly Haven)', sourceUrl: `https://polyhaven.com/a/${slug}`, downloaded };
}

async function fetchPolyHavenHdri(slug) {
  console.log(`\nFetching Poly Haven CC0 Studio HDRI: ${slug}`);
  const files = await fetchJson(`https://api.polyhaven.com/files/${slug}`);
  const hdrUrl = files?.hdri?.['1k']?.hdr?.url;
  if (!hdrUrl) throw new Error(`No 1k HDR found for ${slug}`);
  const destPublic = path.join(ENV_DIR, 'studio.hdr');
  const destSrc = path.join(PBR_DIR, `${slug}_1k.hdr`);
  await downloadFile(hdrUrl, destSrc);
  fs.copyFileSync(destSrc, destPublic);
  console.log(`  [copied] ${path.relative(ROOT, destPublic)}`);
  return { slug, license: 'CC0 1.0 Universal (Poly Haven)', sourceUrl: `https://polyhaven.com/a/${slug}`, url: hdrUrl };
}

async function main() {
  const manifest = [];

  // 1. Real scanned Studio Softbox HDRI (clean Apple-style neutral product photography lighting)
  manifest.push(await fetchPolyHavenHdri('studio_small_09'));

  // 2. Real scanned American Walnut wood (for instrument baseplate)
  manifest.push(await fetchPolyHavenTexture('american_walnut_veneer', 'walnut', ['Diffuse', 'Rough', 'nor_gl', 'arm']));

  // 3. Real scanned Bare Industrial Metal Plate (micro-scratches, machining streaks, organic roughness variation)
  manifest.push(await fetchPolyHavenTexture('metal_plate', 'metal_plate', ['Diffuse', 'Rough', 'nor_gl', 'arm']));

  // 4. Real scanned Brushed/Worn Metal Plate 02 (secondary brushed grain + subtle patina for steel/brass variation)
  manifest.push(await fetchPolyHavenTexture('metal_plate_02', 'metal_plate_02', ['Diffuse', 'Rough', 'nor_gl', 'arm']));

  // 5. Real scanned Dark Rubber / Polymer micro-grain (for bakelite insulation, rubber feet & cable jackets)
  manifest.push(await fetchPolyHavenTexture('rubber_tiles', 'rubber', ['Rough', 'nor_gl']));

  // Write authoritative CC0 License & Attribution Manifest
  let md = `# V3 真实扫描 PBR 材质与棚拍 HDRI 授权清单\n\n`;
  md += `本项目中用于 V3 三维资产写实升级的所有外部扫描 PBR 贴图与棚拍环境贴图均来自合法开源材质库 **Poly Haven**，全部采用 **CC0 1.0 Universal (Public Domain)** 协议，可免费用于商业与教育项目。\n\n`;
  md += `| 资产 ID | 类别 | 用途 | 许可证 | 来源链接 |\n|---|---|---|---|---|\n`;
  const roles = {
    studio_small_09: '棚拍 HDRI 环境光（Blender Cycles 与 Three.js WebGL2 统一光源）',
    american_walnut_veneer: '实木核桃木底座（真实木纹漫反射、微观木孔法线与粗糙度变化）',
    metal_plate: '冷轧钢 / 软铁衔铁 / U形铁芯 / 黄铜微划痕与真实机加工粗糙度调制',
    metal_plate_02: '拉丝黄铜铃碗 / 弹簧钢 / 接触螺钉轻微使用痕迹与局部氧化粗糙度变化',
    rubber_tiles: '橡胶底座脚垫、绝缘电木与导线外皮微观颗粒法线/粗糙度细节',
  };
  for (const item of manifest) {
    const kind = item.slug === 'studio_small_09' ? 'HDRI (1K .hdr)' : 'PBR 贴图集 (1K)';
    md += `| \`${item.slug}\` | ${kind} | ${roles[item.slug] || ''} | **${item.license}** | ${item.sourceUrl} |\n`;
  }
  md += `\n所有贴图均由自动化脚本 \`assets/scripts/fetch-pbr-assets.mjs\` 下载并缓存于 \`assets/source/pbr/\`，并在 Blender Headless 中经过色彩空间校准、法线烘焙与 ORM 通道打包后导出至生产 GLB。\n`;

  fs.writeFileSync(LICENSE_MD, md, 'utf8');
  console.log(`\nLicense manifest written -> ${path.relative(ROOT, LICENSE_MD)}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
