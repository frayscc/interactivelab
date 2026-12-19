// The camera hook exists only inside a routed Playwright response. Neither
// the production UI nor the lab's default presets are changed for the review.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const base = process.env.LAB_URL || 'http://localhost:5183';
const folder = 'docs/instruments/';
const tag = process.argv.includes('--before') ? 'before' : 'after';
const views = {
  'electric-bell': { battery: [-94, -32.5, 24.8], plate: [76.5, -62.5, 14], knife: [-94, 14, 26] },
  'electromagnetic-relay': {
    battery: [-102, -34, 24.8],
    plate: [-4, -68, 14],
    knife: [-102, 22, 26],
    relay: [-3, 6, 43],
    lamps: [91, 16, 32],
  },
  'ampere-force': {
    battery: [78, 38, 28.3],
    plate: [-54, -67, 14],
    knife: [84, -22, 26],
    rod: [-52, 8, 43],
    slide: [18, -48, 29],
  },
  'coil-in-magnetic-field': {
    battery: [76, 36, 28.3],
    plate: [-62, -68.5, 14],
    knife: [74, -34, 26],
    joint: [-42, -28, 41],
    magnet: [-42, 10, 51],
  },
};
const vector = {
  battery: [21, -54, 84],
  plate: [1, -16, 51],
  knife: [30, -55, 70],
  relay: [47, -87, 69],
  lamps: [31, -88, 98],
  rod: [58, -118, 78],
  slide: [28, -79, 58],
  joint: [12, -52, 48],
  magnet: [32, -103, 72],
};
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const report = { browser: browser.version(), views, vector, errors: [] };
try {
  await mkdir(folder, { recursive: true });
  for (const [id, presets] of Object.entries(views)) {
    if (process.env.ONLY && !process.env.ONLY.includes(id)) continue;
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    p.on('pageerror', (e) => report.errors.push(e.message));
    p.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 220));
      if (m.type() === 'error') report.errors.push(m.text().slice(0, 400));
    });
    await p.route(/\/assets\/index-[^/]+\.js$/, async (r) => {
      const response = await r.fetch();
      const text = await response.text();
      const body = text.replace(/getDiagnostics:\(\)=>(\w+)\.getDiagnostics\(\)/, 'host:$1,$&');
      await r.fulfill({ response, body });
    });
    await p.goto(base + '/?exp=' + id);
    await p.waitForFunction(() => {
      const a = window.__INTERACTIVE_LAB;
      return a?.host && a.getDiagnostics().studio && (!a.getBellQuality || a.getBellQuality() === 'ready');
    });
    await p.waitForTimeout(1400);
    const light = await p.evaluate(() => {
      const found = [];
      window.__INTERACTIVE_LAB.host.scene.traverse((o) => {
        if (o.userData.studio) found.push(o.userData.studio);
      });
      return found;
    });
    console.log(id, light);
    if (tag === 'after' && id !== 'electric-bell') {
      assert.ok(light[0]?.staticReceivers > 0 && light[0].liveProbes === 3, 'Studio incomplete: ' + id);
    }
    await p.evaluate(() => {
      const click = (k) => document.getElementById(k).click();
      click('btn-reset');
      if (document.querySelector('#btn-play').textContent.includes('暂停')) click('btn-play');
      for (const n of ['current', 'magnet', 'labels']) click('toggle-' + n);
    });
    await p.addStyleTag({
      content: 'body>*:not(#stage-container),#labels-layer{visibility:hidden!important}',
    });
    for (const [key, xyz] of Object.entries({ overview: null, ...presets })) {
      if (xyz)
        await p.evaluate(
          ({ xyz, v }) => {
            const world = ([x, y, z]) => [x / 1000, z / 1000, -y / 1000];
            window.__INTERACTIVE_LAB.host.setCameraPoseImmediate({
              pos: world(xyz.map((c, i) => c + v[i])),
              target: world(xyz),
            });
          },
          { xyz, v: vector[key] },
        );
      await p.waitForTimeout(440);
      await p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
      const out = folder + id + '-' + tag + '-' + key + '.webp';
      await sharp(await p.screenshot())
        .resize(1440)
        .webp({ quality: 94 })
        .toFile(out);
      console.log(out);
    }
    await p.close();
  }
  assert.deepEqual(report.errors, []);
  if (!process.env.ONLY) await writeFile(folder + tag + '.json', JSON.stringify(report, null, 2) + '\n');
} finally {
  await browser.close();
}
