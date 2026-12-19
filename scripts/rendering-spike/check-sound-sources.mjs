// Run with node scripts/rendering-spike/check-sound-sources.mjs against the production preview.
// A read-only tap on the browser's own Web Audio source checks audio and GLB motion on the same frames.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';

const dir = process.env.LAB_OUTPUT || 'docs/electromagnetism';
const url = process.env.LAB_URL || 'http://127.0.0.1:5197/';
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const viewport = { width: 1920, height: 1080 };
const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
const report = { browser: browser.version(), viewport, errors: [] };
page.on('pageerror', (e) => report.errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || /fallback lighting|live studio fill|WebGL: INVALID/i.test(m.text()))
    report.errors.push(m.text().slice(0, 500));
});
await page.addInitScript(() => {
  const orig = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const tap = this.context.createAnalyser();
    tap.fftSize = 4096;
    this.connect(tap);
    window.voice = { source: this, tap, start: args[0], offset: args[1] };
    return orig.apply(this, args);
  };
});
const wait = (ms) => page.waitForTimeout(ms);
const click = async (sel) => {
  await page.locator(sel).click();
  await page.mouse.move(1, 1);
};
const point = async (pos) => {
  const { x, y } = await page.evaluate((v) => window.__INTERACTIVE_LAB.project(...v), pos);
  await page.mouse.click(x, y);
  await page.mouse.move(1, 1);
  await wait(300);
};
const shot = async (id, view) => {
  await click('[data-cam="' + view + '"]');
  await wait(1000);
  await sharp(await page.screenshot())
    .webp({ quality: 91 })
    .toFile(join(dir, id + '-' + view + '.webp'));
};
const driver = () => page.evaluate(() => window.__INTERACTIVE_LAB.getDriverState());
const rms = () =>
  page.evaluate(() => {
    const a = window.voice.tap;
    const samples = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);
  });
try {
  for (const id of ['loudspeaker', 'dynamic-microphone']) {
    console.log(id);
    const mic = id === 'dynamic-microphone';
    const key = mic ? [0.08, 0.1178, -0.002] : [0.059, 0.0415, 0.007];
    const volume = mic ? [0.099, 0.124, -0.022] : [0.108, 0.0426, 0.007];
    await page.goto(url + '?exp=' + id);
    await page.waitForFunction(() => window.__INTERACTIVE_LAB?.getDiagnostics().studio);
    await wait(650);
    await point(key);
    assert(await page.evaluate(() => window.__INTERACTIVE_LAB.physics.switchClosed), '3D play key');
    const before = await driver();
    assert(Math.abs(before.keyTravelMm - 1) < 1e-6);
    const info = (report[id] = await page.evaluate(async (mic) => {
      const { source } = window.voice;
      const audio = source.buffer.getChannelData(0);
      const lab = window.__INTERACTIVE_LAB;
      let previous = -1,
        maxError = 0,
        maxSourceError = 0,
        peak = 0,
        n = 0;
      const first = lab.getDriverState().sourceTime;
      const start = performance.now();
      while (performance.now() - start < 1350) {
        await new Promise(requestAnimationFrame);
        const frame = lab.getDiagnostics().frames;
        if (frame === previous) continue;
        previous = frame;
        const { sourceTime: t, excursionMm: x, sourceExcursionMm: y } = lab.getDriverState();
        const i = Math.round(t * source.buffer.sampleRate) % audio.length;
        const value = audio[i];
        maxError = Math.max(maxError, Math.abs(x - (mic ? 0.36 : 0.72) * value));
        if (mic) maxSourceError = Math.max(maxSourceError, Math.abs(y - 0.4 * value));
        peak = Math.max(peak, Math.abs(x));
        n++;
      }
      return {
        n,
        maxErrorMmVsNearestPCM: maxError,
        maxSourceErrorMmVsNearestPCM: maxSourceError,
        peakMm: peak,
        sampleRate: source.buffer.sampleRate,
        duration: source.buffer.duration,
        timeRatio: (lab.getDriverState().sourceTime - first) / ((performance.now() - start) * 0.001),
      };
    }, mic));
    info.analyserRms = await rms();
    console.log(info);
    assert(info.analyserRms > 0.005);
    assert(info.n > 8 && info.duration === 8 && Math.abs(info.timeRatio - 1) < 0.06);
    assert(
      info.peakMm > 0.015 && info.maxErrorMmVsNearestPCM < 0.065 && info.maxSourceErrorMmVsNearestPCM < 0.04,
    );
    if (!mic) {
      const after = await driver();
      const d = after.sourceTime - before.sourceTime;
      for (let i = 0; i < 2; i++)
        assert(Math.abs((after.reelAngles[i] - before.reelAngles[i]) * [16, 13][i] - d * 47.625) < 1e-5);
    }
    await shot(id, 'source');
    await point(volume);
    assert.equal(await page.evaluate(() => window.__INTERACTIVE_LAB.physics.loud), false, '3D volume knob');
    await point(volume);
    await shot(id, 'scope');
    await click('#btn-play');
    await wait(350);
    const still = await driver();
    await wait(200);
    assert.deepEqual(await driver(), still);
    info.pausedRms = await rms();
    assert(info.pausedRms < 1e-4);
    await click('#btn-play');
    await wait(150);
    await click('[data-speed="0.20"]');
    await wait(220);
    assert.equal(await page.evaluate(() => window.voice.source.playbackRate.value), Math.fround(0.2));
    await click('[data-speed="1.0"]');
    for (const hz of [220, 440]) {
      await click('[data-action="pitch"]');
      await wait(330);
      const detected = await page.evaluate(() => {
        const { tap, source } = window.voice;
        const data = new Float32Array(tap.fftSize);
        tap.getFloatTimeDomainData(data);
        const crossings = [];
        for (let i = 1; i < data.length; i++) if (data[i - 1] <= 0 && data[i] > 0) crossings.push(i);
        return (source.context.sampleRate * (crossings.length - 1)) / (crossings.at(-1) - crossings[0]);
      });
      assert(Math.abs(detected - hz) < 1);
      info['tone' + hz] = detected;
    }
    await click('[data-action="pitch"]');
    await click('#btn-switch');
    await wait(450);
    assert.equal((await driver()).keyTravelMm, 0);
    assert.equal((await driver()).excursionMm, 0);
    assert((await rms()) < 0.0001);
  }
  assert.deepEqual(report.errors, []);
  await writeFile(join(dir, 'sound-sources.json'), JSON.stringify(report, null, 2) + '\n');
} finally {
  await browser.close();
}
