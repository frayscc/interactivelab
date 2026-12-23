// Build and serve dist locally. Run with node scripts/benchmark-studio.mjs [baseline|studio|optimized|adaptive|efficient|reference]...
// LAB_URL / BASELINE_URL point to the two builds. REF_URL is optional and must point
// to the user's separately served collection. No reference code or media is saved.
// LAB_EXP limits the run to one id. LAB_SECONDS controls each sampling window.
// LAB_APPLE_GPU=1 additionally samples the whole Apple GPU, including other apps.
// LAB_OUTPUT selects the JSON output directory. Leave it unset to use the OS temp dir.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const env = process.env;
const out = env.LAB_OUTPUT || join(tmpdir(), 'interactivelab-studio');
const base = env.LAB_URL || 'http://127.0.0.1:4173/';
const builds = { baseline: env.BASELINE_URL || base, studio: base, optimized: base, adaptive: base, efficient: base, reference: env.REF_URL };
const ids = { 'current-voltage': 'iu', 'coil-in-magnetic-field': 'coil', 'electric-bell': null };
const groups = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(builds).filter(k => builds[k]);
const seconds = Number(env.LAB_SECONDS || 5);
assert(Number.isFinite(seconds) && seconds >= 2 && seconds <= 600);
if (env.LAB_EXP) assert(Object.hasOwn(ids, env.LAB_EXP), 'Unknown LAB_EXP id');
for (const group of groups) assert(Object.hasOwn(builds, group) && builds[group], 'Unknown group or missing REF_URL');
await mkdir(out, { recursive: true });

// Count the actual GL submissions, including nested shadow/reflection passes and instancing.
// Keep rAF frequency separate: an idle page can receive 60 callbacks without any draws.
function instrument() {
  const stats = window.bench = { calls: 0, triangles: 0 };
  for (const op of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    const proto = WebGL2RenderingContext.prototype;
    const draw = proto[op];
    const count = op.startsWith('drawArrays') ? 2 : 1;
    const instanced = op.endsWith('Instanced');
    proto[op] = function (...args) {
      if (stats.calls++ === 0) {
        stats.start = performance.now();
        stats.canvas = this.canvas;
      }
      if (args[0] === this.TRIANGLES) stats.triangles += args[count] / 3 * (instanced ? args.at(-1) : 1);
      return draw.apply(this, args);
    };
  }
}

async function sample({ mode, seconds, reference }) {
  const stats = window.bench;
  const rows = [];
  const sizes = new Set();
  const canvas = stats.canvas;
  const origin = document.elementFromPoint(120, 812);
  const nextFrame = () => new Promise(requestAnimationFrame);
  await nextFrame();
  const initialFrames = window.__INTERACTIVE_LAB?.getDiagnostics().frames;
  stats.calls = stats.triangles = 0;
  let ticks = 0, elapsed = 0;
  const start = performance.now();
  do {
    const wave = Math.sin(elapsed * Math.PI / 1000);
    if (mode === 'orbit') {
      origin.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        button: -1, buttons: 1, clientX: 120 + 85 * wave, clientY: 812,
      }));
    } else if (mode === 'slide') {
      const fraction = .5 + .4 * wave;
      if (reference) window.lab.act({ type: 'slide', value: fraction });
      else window.__INTERACTIVE_LAB.physics.setRheostat(50 * (1 - fraction), true);
    }
    await nextFrame();
    ticks++;
    if (stats.calls) {
      rows.push([stats.start, stats.calls, stats.triangles]);
      stats.calls = stats.triangles = 0;
    }
    sizes.add(canvas.width + '×' + canvas.height);
    elapsed = performance.now() - start;
  } while (elapsed < seconds * 1000);
  const frames = rows.length;
  const dt = rows.slice(1).map(([t], i) => t - rows[i][0]).sort((a, b) => a - b);
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  const round = x => +x.toFixed(2);
  const host = window.__INTERACTIVE_LAB?.getDiagnostics();
  return {
    elapsedMs: round(elapsed), callbackHz: round(1000 * ticks / elapsed), buffers: [...sizes],
    frames, hostFrames: host ? host.frames - initialFrames : undefined,
    fps: round(frames * 1000 / elapsed),
    meanMs: dt.length ? round(avg(dt)) : null,
    p95Ms: dt.length ? round(dt[Math.ceil(dt.length * .95) - 1]) : null,
    calls: round(avg(rows.map(r => r[1]))), triangles: Math.round(avg(rows.map(r => r[2]))),
    targetFps: host?.targetFps, lastCache: frames ? host?.cache : undefined,
  };
}

async function run(group, id) {
  const reference = group === 'reference';
  const url = new URL(builds[group]);
  if (reference) url.hash = ids[id];
  else {
    url.searchParams.set('exp', id);
    if (group === 'studio' || group === 'optimized' || group === 'adaptive' || group === 'efficient') url.searchParams.set('lab', 'studio');
    else url.searchParams.set('lab', 'legacy');
    if (group === 'optimized' || group === 'adaptive' || group === 'efficient') url.searchParams.set('perf', group);
  }
  const viewport = env.LAB_UHD ? {width:3758, height:2015} : env.LAB_HD ? { width: 2505, height: 1343 } : { width: 1920, height: 1080 };
  const p = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  const report = { group, id, url: url.href, viewport, browser: browser.version(), errors: [] };
  p.on('console', msg => { if (msg.type() === 'error') report.errors.push(msg.text().slice(0, 300)); });
  p.on('pageerror', err => report.errors.push(String(err)));
  p.on('response', res => { if (res.status() >= 400) report.errors.push([res.status(), res.url()]); });
  await p.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  await p.addInitScript(instrument);
  async function load() {
    if (p.url() === url.href) await p.reload();
    else await p.goto(url.href);
    if (reference) {
      await p.waitForFunction(() => window.lab?.available);
      // Auto promotes to supersampled HD on M4 mid-run. Pin the 1× preset.
      await p.evaluate(() => window.lab.setQuality('low'));
      if (id === 'current-voltage') await p.evaluate(() => window.lab.act({ type: 'demo' }));
    } else {
      await p.waitForFunction(id => window.__INTERACTIVE_LAB?.experimentId === id, id);
      assert.equal(await p.evaluate(() => document.body.classList.contains('studio')), group === 'studio' || group === 'optimized' || group === 'adaptive' || group === 'efficient',
        'Unexpected interface. Check which build is running.');
      if (id === 'electric-bell') {
        await p.waitForFunction(() => window.__INTERACTIVE_LAB.getBellQuality() === 'ready');
        if (await p.evaluate(() => window.__INTERACTIVE_LAB.getPhysics().switchClosed)) {
          await p.evaluate(() => document.getElementById('btn-switch').click());
        }
      }
    }
    await p.waitForTimeout(2000);
  }
  await load();
  const hardware = await p.evaluate(() => {
    const gl = window.bench.canvas.getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      contextAA: gl.getContextAttributes().antialias, deviceScaleFactor: devicePixelRatio,
      quality: window.lab?.quality,
    };
  });
  assert(hardware.renderer && !/SwiftShader|llvmpipe|software/i.test(hardware.renderer), 'Hardware WebGL required');
  report.hardware = hardware;
  const measure = async mode => {
    const counters = env.LAB_APPLE_GPU === '1'
      ? promisify(execFile)('python3', ['scripts/rendering-spike/gpu-power.py', String(seconds - .25)])
          .then(({ stdout }) => JSON.parse(stdout)).catch(err => ({ error: err.message }))
      : null;
    const stats = await p.evaluate(sample, { mode, seconds, reference });
    if (counters) {
      const gpu = await counters;
      stats.systemGPU = gpu.error || { busyPct: +gpu.gpuBusyPct.toFixed(2), watts: +gpu.gpuWatts.toFixed(3) };
    }
    report[mode] = stats;
    console.log(group, id, mode, stats);
    if (mode !== 'idle') assert(stats.frames > 10, 'Check input and animation state');
  };
  await measure('idle');
  await p.mouse.move(120, 812);
  await p.mouse.down();
  await measure('orbit');
  await p.mouse.up();
  await p.mouse.move(1, 1);
  // Orbit damping still changes the view matrix below the visible threshold.
  // Reload before measuring fixed-camera motion so it can use the static cache.
  await load();

  if (reference) await p.evaluate(() => window.lab.act({ type: 'switch' }));
  else await p.evaluate(() => document.getElementById('btn-switch').click());
  await p.waitForTimeout(600);
  const state = () => p.evaluate(() => {
    const api = window.__INTERACTIVE_LAB;
    const data = window.lab?.read() ?? api.getPhysics?.() ?? api.getState?.() ?? api.physics;
    return { switchClosed: data.switchClosed ?? data.closed, current: data.current ?? data.currentA ?? data.A,
      angle: data.thetaDeg ?? data.angleDeg, strikeCount: data.strikeCount, playing: data.playing };
  });
  report.before = await state();
  assert.equal(report.before.switchClosed, true, 'Switch did not close');
  if (id === 'current-voltage') assert(report.before.current > 0, 'Check wiring');
  await measure(id === 'current-voltage' ? 'slide' : 'running');
  report.after = await state();
  if (id === 'electric-bell') assert(report.after.strikeCount > report.before.strikeCount, 'Bell did not ring');
  if (id === 'coil-in-magnetic-field') assert.notEqual(report.after.angle, report.before.angle);
  report.resources = await p.evaluate(() => {
    const files = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
      .filter(r => r.name.startsWith('http') && r.decodedBodySize)
      .map(r => ({ name: new URL(r.name).pathname, bytes: r.decodedBodySize, encodedBytes: r.encodedBodySize }));
    // Vite preview may gzip the JS/CSS. Use decoded size for cross-server comparisons.
    return { totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
      encodedBytes: files.reduce((sum, f) => sum + f.encodedBytes, 0), files };
  });
  await p.close();
  await writeFile(join(out, group + '-' + id + '.json'), JSON.stringify(report, null, 2) + '\n');
  assert.deepEqual(report.errors, []);
}

const browser = await chromium.launch({
  channel: 'chrome', args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
try {
  for (const group of groups) {
    for (const id in ids) {
      if (group === 'reference' && !ids[id]) continue;
      if (!env.LAB_EXP || env.LAB_EXP === id) await run(group, id);
    }
  }
} finally {
  await browser.close();
}
