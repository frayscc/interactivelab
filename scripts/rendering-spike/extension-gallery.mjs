// Collect the actual Chrome renders, without replacing their backgrounds or the
// 3D labels. Each crop is defined in 1920×1080 CSS pixels in the full report.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import { kits } from './check-extensions.mjs';

const dir = process.env.LAB_OUTPUT || 'docs/extensions';
const path = (name) => join(dir, name);
const read = async (file) => JSON.parse(await readFile(file, 'utf8'));
const observations = await read(path('webgl.json'));
const assets = await read('docs/classroom/asset-checks.json');
const scenes = [
  ['电位器', 'bench', 955, 472, 1400],
  ['电阻箱的内部结构', 'action', 960, 477, 1452],
  ['油量表的原理', 'bench', 960, 474, 1430],
  ['发光二极管的单向导电性', 'forward', 960, 463, 1370],
  ['验电器', 'bridge', 945, 465, 1350],
  ['摩擦起电与电荷作用', 'pair', 960, 475, 1330],
  ['四冲程汽油机', 'power', 960, 452, 1340],
  ['汽油机与柴油机', 'action', 960, 457, 1410],
  ['扩散现象', 'micro', 960, 475, 1440],
  ['比较不同物质的比热容', 'bench', 960, 486, 1450],
  ['铅柱间的作用力', 'action', 960, 470, 1400],
  ['玻璃板与水面', 'micro', 960, 465, 1410],
];

assert.equal(scenes.length, kits.length);
assert.deepEqual(observations.errors, []);
const width = 528,
  height = 292,
  gap = 12,
  caption = 52;
const tiles = [];
const rows = [
  '# 12 个实验的实机采样',
  '',
  '使用 ' +
    observations.renderer +
    '，Chrome ' +
    observations.browser +
    '，视口 ' +
    observations.viewport.width +
    ' × ' +
    observations.viewport.height +
    '。尺寸按十进制 MB 计算，三角面计入实例。DPR 为测试期间实际渲染的像素比。',
  '',
  '| 实验 | GLB / MB | 三角面 | FPS | P95 / ms | DPR | GPU 忙碌 / % | GPU 功率 / W | 静止新增帧 |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
];
const digits = (n) => (Number.isFinite(n) ? n.toFixed(2) : '未测');
for (const [i, id] of kits.entries()) {
  const { performance, idleFrames } = observations.scenes[id];
  const { gpu, fps, p95, dpr } = performance;
  const model = assets.experiments[id].models[0];
  const [title, tag, x, y, crop] = scenes[i];
  rows.push(
    '| ' +
      [
        '[' + title + '](' + id + '-bench.webp)',
        digits(model.bytes / 1e6),
        model.trianglesWithInstances.toLocaleString('en-US'),
        digits(fps),
        digits(p95),
        dpr.map(digits).join(' / '),
        digits(gpu?.gpuBusyPct),
        digits(gpu?.gpuWatts),
        idleFrames,
      ].join(' | ') +
      ' |',
  );
  const h = Math.round((crop * height) / width);
  const tile = await sharp(path(id + '-' + tag + '.webp'))
    .extract({ left: x - Math.floor(crop / 2), top: y - Math.floor(h / 2), width: crop, height: h })
    .resize(width, height)
    .png()
    .toBuffer();
  const left = gap + (width + gap) * (i % 3);
  const top = gap + (height + gap + caption) * Math.floor(i / 3);
  const name = await sharp({
    text: {
      text:
        '<span foreground="#1468ba">' +
        String(i + 1).padStart(2, '0') +
        '</span>   <span foreground="#172534">' +
        title +
        '</span>',
      font: process.env.LAB_FONT || 'PingFang SC Semibold 23',
      rgba: true,
    },
  })
    .png()
    .toBuffer();
  tiles.push({ input: tile, left, top }, { input: name, left: left + 10, top: top + height + 15 });
}
rows.push(
  '',
  '每组先运行 2 秒，再采样约 6 秒。只统计 WebGL 提交的帧。GPU 忙碌率、功率为整机 GPU 同期读数，包含其他进程。静止新增帧在复位并进入空闲后计数 700 毫秒。详见[原始数据](webgl.json)及[实验操作与测量口径](README.md)。',
  '',
);
await writeFile(path('performance.md'), rows.join('\n'));
await sharp({
  create: {
    width: 3 * (width + gap) + gap,
    height: 4 * (height + caption + gap) + gap,
    channels: 3,
    background: '#ffffff',
  },
})
  .composite(tiles)
  .webp({ quality: 94 })
  .toFile(path('preview.webp'));
