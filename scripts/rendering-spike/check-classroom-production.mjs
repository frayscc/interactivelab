// Start a production build with npm run preview -- --port 5183 --strictPort.
// Observe frames after real WebGL submission, never count skipped rAF callbacks.
import { kits } from './check-extensions.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const base = process.env.LAB_URL || 'http://localhost:5183';
const ids = ['electric-bell', 'electromagnetic-relay', 'ampere-force', 'coil-in-magnetic-field'];
const apple = process.platform === 'darwin' && process.arch === 'arm64';
const fast = process.argv.includes('--cycle');
if (fast && (process.argv.includes('--all') || process.argv.includes('--em'))) {
  ids.push('dc-motor', 'loudspeaker', 'electromagnetic-induction', 'ac-generator', 'dynamic-microphone');
}
if (fast && process.argv.includes('--all')) {
  ids.push('oersted', 'solenoid-field', 'ampere-rule', 'joule-resistance', 'joule-current', 'current-voltage', 'current-resistance', ...kits);
}
const schematic = process.argv.includes('--schematic');
const browser = await chromium.launch({ channel: 'chrome', args: apple ? ['--use-angle=metal'] : [] });
const viewport = { width: 1920, height: 1080 };
const p = await browser.newPage({ viewport, deviceScaleFactor: 1 });
const out = process.env.LAB_OUTPUT || 'docs/classroom/';
const report = { browser: browser.version(), viewport, measurements: {}, switching: [], errors: [] };
p.on('console', (m) => {
  if (m.type() === 'error') report.errors.push(m.text().slice(0, 500));
});
p.on('pageerror', (e) => report.errors.push(String(e)));
p.on('response', (r) => {
  if (r.status() >= 400) report.errors.push([r.status(), r.url()]);
});
const click = async (sel) => {
  await p.locator(sel).click();
  await p.mouse.move(1, 1);
};
const stats = () => p.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics());
const ui = async (id, s) =>
  sharp(await p.screenshot())
    .webp({ quality: 87 })
    .toFile(out + id + '-ui-' + s + '.webp');
const waitIdle = () =>
  p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle, null, { timeout: 12000 });
async function select(id, first = false) {
  if (first) await p.goto(base + '/?lab=legacy&exp=' + id);
  else {
    await click('#btn-exp-switcher');
    await click('[data-exp-id="' + id + '"]');
  }
  await p.waitForFunction((id) => {
    const a = window.__INTERACTIVE_LAB;
    return (
      a?.experimentId === id &&
      a.getDiagnostics().studio &&
      (!a.getBellQuality || a.getBellQuality() === 'ready')
    );
  }, id);
  await p.waitForTimeout(fast ? 600 : 1500);
  const s = await stats();
  report.switching.push({ id, geometries: s.geometries, textures: s.textures });
  console.log(id, s.geometries, s.textures);
}
async function measure(id) {
  if (await p.locator('#btn-switch.off').count()) await click('#btn-switch');
  await p.waitForTimeout(2000);
  await p.evaluate(() => {
    const a = window.__INTERACTIVE_LAB;
    let prev = a.getDiagnostics().frames;
    window.times = [];
    const track = () => {
      const d = a.getDiagnostics();
      if (d.frames !== prev) {
        window.times.push([performance.timeOrigin + d.lastFrameTime, d.dpr, d.level]);
        prev = d.frames;
      }
      window.stopTrack = requestAnimationFrame(track);
    };
    track();
  });
  let hw = null;
  if (apple && !process.env.FPS_ONLY) {
    hw = JSON.parse(
      (await promisify(execFile)('python3', ['scripts/rendering-spike/gpu-power.py', '6'])).stdout,
    );
  } else await p.waitForTimeout(6000);
  const all = await p.evaluate(() => {
    cancelAnimationFrame(window.stopTrack);
    return window.times;
  });
  const rows = all.filter(([t]) => !hw || (t >= hw.startEpochMs && t < hw.endEpochMs));
  assert.ok(rows.length > 5, id + ' did not run');
  const intervals = rows.slice(1).map(([t], i) => +(t - rows[i][0]).toFixed(2));
  const fps = (1000 * intervals.length) / (rows.at(-1)[0] - rows[0][0]);
  const p95 = [...intervals].sort((a, b) => a - b)[Math.ceil(intervals.length * 0.95) - 1];
  const s = await stats();
  const m = (report.measurements[id] = {
    hw,
    frames: rows.length,
    intervals,
    fps,
    p95,
    dpr: [...new Set(rows.map((r) => r[1]))],
    levels: [...new Set(rows.map((r) => r[2]))],
    active: s,
  });
  console.log(id, 'active', fps.toFixed(2), p95, hw?.gpuBusyPct.toFixed(1), hw?.gpuWatts.toFixed(2), m.dpr);
  await ui(id, 'active');
  await click('#btn-switch');
  await p.waitForTimeout(1500);
  await ui(id, 'open');
  m.afterSwitch = await stats();
  if (id === 'electromagnetic-relay') {
    // The green-lamp work circuit is still live. Hide only its current arrows.
    await click('#btn-tray');
    await click('#toggle-current');
    await click('#btn-tray');
  }
  await waitIdle();
  const start = await stats();
  await p.waitForTimeout(1800);
  m.idleStart = start.frames;
  m.stopped = await stats();
  assert.equal(m.stopped.frames, start.frames, id + ' kept drawing');
  assert.equal(m.stopped.dpr, 1);
  await click('#btn-tray');
  await click('#toggle-pip');
  await p.waitForTimeout(400);
  await ui(id, 'panel');
  assert.ok((await stats()).pipEnabled);
  await click('#toggle-pip');
  await click('#btn-tray');
  await captureSchematic(id);
  await click('#mode-real');
  await p.waitForTimeout(350);
  await waitIdle();
  if (id === 'electromagnetic-relay') {
    await click('#btn-tray');
    await click('#toggle-current');
    await click('#btn-tray');
  }
  await click('#btn-switch');
  await p.waitForTimeout(500);
  assert.ok((await stats()).frames > start.frames);
}
async function captureSchematic(id) {
  await click('#mode-schem');
  await p.waitForTimeout(350);
  await waitIdle();
  await ui(id, 'schematic');
}
try {
  await mkdir(out, { recursive: true });
  for (const [i, id] of ids.entries()) {
    await select(id, i === 0);
    if (schematic) {
      if (!(await p.locator('#btn-switch.off').count())) await click('#btn-switch');
      if (id === 'electromagnetic-relay') {
        await click('#btn-tray');
        await click('#toggle-current');
        await click('#btn-tray');
      }
      await waitIdle();
      await captureSchematic(id);
      await click('#mode-real');
      await p.waitForTimeout(350);
      await waitIdle();
    } else if (!fast) await measure(id);
  }
  report.renderer = await p.evaluate(() => {
    const gl = document.querySelector('#webgl-canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
  });
  if (!schematic) {
    for (let index = 0; index < (fast ? 3 : 1); index++) for (const id of ids) await select(id);
    await select(ids[0]);
  }
  assert.deepEqual(report.errors, []);
  if (fast) {
    // Ignore the first warm-up lap. In a stable view the same experiment
    // should not own more and more buffer geometries or GL textures.
    for (const id of ids) {
      const samples = report.switching.filter((item) => item.id === id).slice(1);
      for (const sample of samples.slice(1)) {
        assert.ok(sample.geometries <= samples[0].geometries + 1, id + ' geometry growth');
        assert.ok(sample.textures <= samples[0].textures + 1, id + ' texture growth');
      }
    }
    await writeFile(out + 'switching.json', JSON.stringify(report, null, 2) + '\n');
  }
  if (!fast && !schematic) await writeFile(out + 'production.json', JSON.stringify(report, null, 2) + '\n');
} catch (e) {
  console.error(await stats(), report.errors);
  throw e;
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 2800).unref())]);
}
process.exit(0);
