import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const list = {
  'electric-bell': 'hammer',
  'electromagnetic-relay': 'magnet',
  'ampere-force': 'magnet-rod',
  'coil-in-magnetic-field': 'coil-magnet',
};
const folder = 'docs/classroom/';
const before = process.argv.includes('--before');
const tag = before ? 'before' : 'after';
const base = process.env.LAB_URL || 'http://localhost:' + (before ? 5182 : 5181);
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  const records = { browser: browser.version(), viewport: [1920, 1080], errors: [], runs: {} };
  await mkdir(folder, { recursive: true });
  for (const [id, preset] of Object.entries(list)) {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    p.on('pageerror', (e) => records.errors.push(id + ': ' + String(e)));
    p.on('console', (m) => {
      if (m.type() === 'error') records.errors.push(id + ': ' + m.text().slice(0, 320));
    });
    await p.goto(base + '/?exp=' + id);
    await p.waitForFunction(() => window.__INTERACTIVE_LAB);
    if (!before)
      await p.waitForFunction(() => {
        const a = window.__INTERACTIVE_LAB;
        return a.getDiagnostics().studio && (!a.getBellQuality || a.getBellQuality() === 'ready');
      });
    await p.waitForTimeout(2200);
    // Freeze the same initial pose before the next physics tick.
    await p.evaluate(() => {
      const button = (id) => document.getElementById(id).click();
      button('btn-reset');
      if (document.querySelector('#btn-play').textContent.includes('暂停')) button('btn-play');
      for (const n of ['current', 'magnet', 'labels']) button('toggle-' + n);
    });
    await p.addStyleTag({
      content: 'body>*:not(#stage-container),#labels-layer{visibility:hidden!important}',
    });
    const r = (records.runs[id] = {});
    for (const view of ['overview', preset]) {
      if (view !== 'overview') await p.evaluate((v) => window.__INTERACTIVE_LAB.flyTo(v), view);
      await p.waitForTimeout(1600);
      const stats = await p.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics());
      assert.equal(stats.dpr, 1);
      r[view] = stats;
      await sharp(await p.screenshot())
        .webp({ quality: 94 })
        .toFile(folder + id + '-' + tag + '-' + view + '.webp');
      console.log(id, view, stats.triangles, stats.isIdle);
    }
    await p.close();
  }
  console.log(records.errors);
  assert.deepEqual(records.errors, []);
  await writeFile(folder + tag + '.json', JSON.stringify(records, null, 2) + '\n');
  if (!before)
    for (const close of [false, true]) {
      const width = close ? 768 : 864,
        height = close ? 432 : 486;
      const layers = [];
      for (const [index, [id, preset]] of Object.entries(list).entries()) {
        for (const [col, phase] of ['before', 'after'].entries()) {
          const f = folder + id + '-' + phase + '-' + (close ? preset : 'overview') + '.webp';
          const input = await sharp(f).resize(width, height, { fit: 'cover' }).png().toBuffer();
          layers.push({ input, left: col * (width + 4), top: index * (height + 4) });
        }
      }
      await sharp({
        create: { width: width * 2 + 4, height: height * 4 + 12, channels: 3, background: '#fff' },
      })
        .composite(layers)
        .webp({ quality: 94 })
        .toFile(folder + (close ? 'details' : 'overview') + '.webp');
    }
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000).unref())]);
}
process.exit(0);
