import { chromium } from 'playwright';
import sharp from 'sharp';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const dir = process.env.LAB_OUTPUT || 'docs/engine-tour';
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const wait = (ms) => page.waitForTimeout(ms);
const state = () => page.evaluate(() => window.__INTERACTIVE_LAB.getState());
const report = { browser: browser.version(), shots: [], errors: [] };
const click = async (sel) => {
  await page.locator(sel).click({ timeout: 4000 });
  await page.mouse.move(2, 2);
};
const idle = () =>
  page.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle, null, { timeout: 9000 });
const snap = async (name) => {
  await wait(420);
  const s = await state();
  report.shots.push({ name, ...s });
  console.log(name, s.tour, s.angle);
  await sharp(await page.screenshot())
    .webp({ quality: 94 })
    .toFile(join(dir, name + '.webp'));
};
page.on('pageerror', (e) => report.errors.push(e.message));
page.on('console', (m) => {
  if (
    m.type() === 'error' ||
    /fallback lighting|unavailable|live studio fill|WebGL: INVALID/i.test(m.text())
  ) {
    report.errors.push(m.text());
    console.error(m.text().slice(0, 550));
  }
});
page.on('response', (r) => {
  if (r.status() >= 400) report.errors.push(r.url());
});
try {
  await page.goto((process.env.LAB_URL || 'http://127.0.0.1:5197/') + '?lab=legacy&exp=four-stroke-engine');
  await page.waitForFunction(() => window.__INTERACTIVE_LAB?.getDiagnostics().studio, null, {
    timeout: 14000,
  });
  await idle();
  const names = ['01-car', '02-hood', '03-engine', '04-block', '05-four', '06-one', '07-section'];
  for (let i = 0; i < names.length; i++) {
    if (i) await click('#btn-step');
    await snap(names[i]);
    const s = await state();
    if (i === 6) assert.equal(s.tour, null);
    else assert.equal(s.tour.index, i);
    assert(!s.playing);
  }
  await click('#btn-step');
  assert.equal((await state()).angle, 90);
  await click('[data-action="tour"]');
  await wait(300);
  const seek = async (n) =>
    page.locator('#intro-range').evaluate((el, v) => {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, String(n));
  for (const value of [122, 255, 413, 435, 570, 768, 914, 943]) {
    await seek(value);
    await snap('transition-' + value);
  }
  await click('#btn-reset');
  await idle();
  assert.equal((await state()).tour.seconds, 0);
  const info = () => page.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics());
  // A stopped scene should not keep submitting frames.
  const frames = (await info()).frames;
  await wait(600);
  report.idleFrames = (await info()).frames - frames;
  assert.equal(report.idleFrames, 0);
  await click('#stage-4');
  assert.equal((await state()).tour.index, 4);
  await click('#btn-play');
  await wait(250);
  await page.mouse.move(853, 425);
  await page.mouse.down();
  await page.mouse.move(1234, 397, { steps: 12 });
  await page.mouse.up();
  const paused = await state();
  assert(!paused.playing && paused.tour.seconds > 10);
  await wait(250);
  assert.deepEqual(await state(), paused);
  await click('#btn-play');
  await wait(350);
  assert((await state()).tour.seconds > paused.tour.seconds);
  await click('[data-action="tour"]');
  assert.equal((await state()).tour, null);
  assert(!(await state()).playing);
  await click('#mode-schem');
  await wait(920);
  await click('[data-action="tour"]');
  await idle();
  assert.equal((await state()).tour.index, 0);
  await page.keyboard.press('3');
  await wait(200);
  assert.equal((await state()).tour.index, 2);
  await click('#btn-reset');
  await idle();
  // Measure actual desktop frame submissions during one uninterrupted run, without screenshots.
  const measurePlayback = () =>
    page.evaluate(async () => {
      const lab = window.__INTERACTIVE_LAB;
      const gl = document.querySelector('#webgl-canvas').getContext('webgl2');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      let previous = lab.getDiagnostics().frames;
      const start = performance.now();
      const times = [],
        resolutions = new Set(),
        stops = new Set();
      document.querySelector('#btn-play').click();
      while (lab.getState().tour) {
        if (performance.now() - start > 35000) throw new Error('Never reached cylinder');
        stops.add(lab.getState().tour.index);
        await new Promise(requestAnimationFrame);
        const d = lab.getDiagnostics();
        if (d.frames !== previous) {
          times.push(d.lastFrameTime);
          resolutions.add(d.dpr);
          previous = d.frames;
        }
      }
      const intervals = times
        .slice(1)
        .map((t, i) => t - times[i])
        .sort((a, b) => a - b);
      const round = (n) => Math.round(n * 100) / 100;
      return {
        device: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        width: innerWidth,
        height: innerHeight,
        dpr: [...resolutions],
        stops: [...stops],
        durationMs: round(performance.now() - start),
        frames: times.length,
        fps: round((1000 * intervals.length) / (times.at(-1) - times[0])),
        p95ms: round(intervals[Math.ceil(intervals.length * 0.95) - 1]),
        maxIntervalMs: round(intervals.at(-1)),
        over50ms: intervals.filter((ms) => ms > 50).length,
      };
    });
  report.playback = await measurePlayback();
  console.log(report.playback);
  if (process.argv.includes('--repeat')) {
    report.replays = [];
    for (let repeat = 0; repeat < 2; repeat++) {
      await click('[data-action="tour"]');
      await idle();
      const sample = await measurePlayback();
      report.replays.push(sample);
      assert.deepEqual(sample.stops, [0, 1, 2, 3, 4, 5]);
      console.log(sample);
    }
  }
  assert.deepEqual(report.playback.stops, [0, 1, 2, 3, 4, 5]);
  await wait(320);
  assert((await state()).playing && (await state()).angle > 0);
  await click('#btn-play');
  await page.locator('[data-slider="angle"]').evaluate((el) => {
    el.value = 355;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await snap('08-spark');
  assert((await state()).spark);
  await click('#btn-reset');
  await click('#btn-tray');
  await click('#toggle-pip');
  await click('#btn-tray');
  await click('[data-action="tour"]');
  await wait(320);
  assert(!(await page.locator('#pip-frame').isVisible()));
  await click('#stage-6');
  await wait(320);
  assert(await page.locator('#pip-frame').isVisible());
  await click('[data-action="tour"]');
  for (const exp of ['engine-comparison', 'four-stroke-engine']) {
    await click('#btn-exp-switcher');
    await click('[data-exp-id="' + exp + '"]');
    await page.waitForFunction(
      (id) =>
        window.__INTERACTIVE_LAB.experimentId === id && window.__INTERACTIVE_LAB.getDiagnostics().studio,
      exp,
    );
    await idle();
    assert.equal(await page.locator('#intro-range').isVisible(), exp === 'four-stroke-engine');
    assert.equal(await page.locator('#mode-schem').isVisible(), exp === 'engine-comparison');
    await wait(350);
  }
  assert.equal((await state()).tour.index, 0);
  assert.deepEqual(report.errors, []);
} catch (error) {
  await page.screenshot({ path: join(dir, 'failed.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
await writeFile(join(dir, 'check.json'), JSON.stringify(report, null, 2) + '\n');

// Reproduce the contact sheet from the browser frames without UI bars.
const sequence = [
  '01-car',
  '02-hood',
  '03-engine',
  '04-block',
  '05-four',
  '06-one',
  'transition-914',
  '08-spark',
];
const w = 560,
  h = 292,
  gap = 6;
const tiles = await Promise.all(
  sequence.map(async (name, i) => {
    const frame = sharp(join(dir, name + '.webp'));
    const input = await frame
      .extract({ left: 0, top: 79, width: 1920, height: 798 })
      .resize(w, h, { fit: 'cover' })
      .toBuffer();
    return { input, left: (i % 4) * (w + gap), top: Math.floor(i / 4) * (h + gap) };
  }),
);
await sharp({ create: { width: 4 * w + 3 * gap, height: 2 * h + gap, channels: 3, background: 'white' } })
  .composite(tiles)
  .webp({ quality: 95 })
  .toFile(join(dir, 'overview.webp'));

// Align identical inspection stops from the original and revised models.
if (dir === 'docs/engine-tour') {
  for (const name of ['03-engine', '05-four']) {
    const pair = await Promise.all(
      ['previous', ''].map(async (from, i) => ({
        input: await sharp(join(dir, from, name + '.webp'))
          .extract({ left: 435, top: 85, width: 1050, height: 795 })
          .resize(840, 636)
          .toBuffer(),
        left: i * 846,
        top: 0,
      })),
    );
    await sharp({ create: { width: 1686, height: 636, channels: 3, background: 'white' } })
      .composite(pair)
      .webp({ quality: 96 })
      .toFile(join(dir, 'compare-' + name + '.webp'));
  }
}
