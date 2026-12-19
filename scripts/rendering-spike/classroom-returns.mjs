// Pose history test using the classroom app and the real simulation clock.
// Disable only UI and teaching overlays to compare the rendered apparatus.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import sharp from 'sharp';

const base = process.env.LAB_URL || 'http://localhost:5181';
const out = process.env.LAB_OUTPUT || 'docs/classroom/';
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const viewport = { width: 1920, height: 1080 };
const report = {
  browser: browser.version(),
  viewport,
  base,
  method:
    'Raw 8-bit RGB from browser canvas PNGs at settled poses with labels, current and field overlays hidden',
  results: {},
  errors: [],
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function compare(a, b) {
  let pixels = 0,
    max = 0;
  for (let i = 0; i < a.length; i += 3) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d > 0) pixels++;
    max = Math.max(max, d);
  }
  return { pixels, max };
}
async function run(id) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  p.on('pageerror', (e) => report.errors.push(id + ': ' + e.message));
  p.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(id + ': ' + m.text().slice(0, 300));
  });
  try {
    // Read the real drawing buffer immediately after StageHost submits a
    // resting frame. OS compositing can dither screenshots by one RGB level.
    await p.addInitScript(() => {
      const raf = window.requestAnimationFrame.bind(window);
      let seen = 0;
      window.requestAnimationFrame = (fn) =>
        raf((t) => {
          fn(t);
          const d = window.__INTERACTIVE_LAB?.getDiagnostics();
          if (!d || d.frames === seen || !d.studio) return;
          seen = d.frames;
          if (d.moving) return;
          const canvas = document.querySelector('#webgl-canvas');
          window.__capture = { frame: d.frames, png: canvas.toDataURL('image/png').split(',')[1] };
        });
    });
    await p.goto(base + '/?exp=' + id);
    await p.waitForFunction(() => window.__INTERACTIVE_LAB?.getDiagnostics().studio, null, {
      timeout: 15000,
    });
    await p.addStyleTag({
      content: 'body>*:not(#stage-container),#labels-layer{visibility:hidden!important}',
    });
    await p.evaluate(() => {
      for (const name of ['current', 'magnet', 'labels']) document.querySelector('#toggle-' + name).click();
    });
    const results = (report.results[id] = {});
    const frames = () => p.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics().frames);
    async function take(selector) {
      const prior = selector ? await frames() : 0;
      if (selector) await p.evaluate((s) => document.querySelector(s).click(), selector);
      await p.waitForFunction(
        (n) => {
          const d = window.__INTERACTIVE_LAB.getDiagnostics();
          return d.isIdle && d.frames > n && !d.moving;
        },
        prior,
        { timeout: 12000 },
      );
      const frame = await frames();
      const pose = await p.evaluate(() => {
        const api = window.__INTERACTIVE_LAB;
        const v = api.getSnapshot?.() ?? api.physics;
        const canvas = document.querySelector('#webgl-canvas');
        return {
          size: [canvas.width, canvas.height],
          closed: v.switchClosed,
          theta: v.theta,
          x: v.xOffsetMm,
          roll: v.rollAngleRad,
          battery: v.batteryFlipT,
          magnet: v.magnetFlipT,
          switchPose: v.switchAngle ?? v.switchAnim ?? v.switchAngleRad,
          light: v.topology?.activeWorkBranch,
        };
      });
      assert.deepEqual(pose.size, [viewport.width, viewport.height]);
      const image = await p.evaluate(() => window.__capture);
      assert.equal(image.frame, frame);
      const rgb = await sharp(Buffer.from(image.png, 'base64')).removeAlpha().raw().toBuffer();
      assert.equal(rgb.length, viewport.width * viewport.height * 3);
      assert.equal(frame, await frames(), 'unexpected draw while idle');
      return { frame, pose, rgb };
    }
    const first = await take();
    results.start = { pose: first.pose, frame: first.frame, sha256: hash(first.rgb) };
    async function cycle(label, away, back = away) {
      const mid = await take(away);
      const end = await take(back);
      const departure = compare(first.rgb, mid.rgb);
      const returned = compare(first.rgb, end.rgb);
      results[label] = {
        frames: [mid.frame, end.frame],
        intermediate: mid.pose,
        after: end.pose,
        departure,
        returned,
        sha256: hash(end.rgb),
      };
      console.log(id, label, departure, returned);
      assert.ok(departure.pixels > 100, 'expected visible change');
      assert.equal(returned.pixels, 0, id + ' ' + label + ' returned a different frame');
      for (const [key, v] of Object.entries(first.pose)) {
        if (key === 'roll' && v != null) assert.ok(Math.abs(end.pose.roll - v) < 1e-10);
        else assert.deepEqual(end.pose[key], v);
      }
    }
    if (id === 'coil-in-magnetic-field') {
      await cycle('equilibrium', '[data-action=preset-yi]', '[data-action=preset-jia]');
      await cycle('beyond', '[data-action=preset-bing]', '[data-action=preset-jia]');
      await p.evaluate(() => document.querySelector('#btn-switch').click());
      await p.waitForFunction(() => window.__INTERACTIVE_LAB.physics.thetaDeg > 100);
      await cycle('interrupt', '[data-action=preset-bing]', '[data-action=preset-jia]');
    } else {
      await cycle('switch', '#btn-switch');
      if (id === 'ampere-force') {
        await cycle('battery', '[data-action=flip-current]');
        await cycle('magnet', '[data-action=flip-magnet]');
      }
    }
    await cycle('cutaway', '#mode-cutaway', '#mode-real');
    await cycle('schematic', '#mode-schem', '#mode-real');
  } finally {
    await p.close();
  }
}
try {
  for (const id of ['electromagnetic-relay', 'ampere-force', 'coil-in-magnetic-field']) await run(id);
  assert.deepEqual(report.errors, []);
  await mkdir(out, { recursive: true });
  await writeFile(out + 'returns.json', JSON.stringify(report, null, 2) + '\n');
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2000).unref())]);
}
process.exit(0);
