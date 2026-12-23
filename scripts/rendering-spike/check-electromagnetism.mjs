// Run against the production preview. Install Playwright in this script's
// package first. LAB_OUTPUT overrides the capture folder. --quick skips performance sampling.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { kits, checkKit } from './check-extensions.mjs';
import { benches, checkBench } from './check-electricity.mjs';

const base = process.env.LAB_URL || 'http://127.0.0.1:5197/';
const extended = process.argv.includes('--extensions');
const electricity = process.argv.includes('--electricity');
const dir = process.env.LAB_OUTPUT || (extended ? 'docs/extensions' : electricity ? 'docs/electricity' : 'docs/electromagnetism');
const projector = process.argv.includes('--projector');
const quick = process.argv.includes('--quick');
const apple = process.platform === 'darwin' && process.arch === 'arm64';
const selected = process.argv.filter((arg) => arg.startsWith('--exp=')).map((s) => s.slice(6));
const newIds = ['dc-motor', 'loudspeaker', 'electromagnetic-induction', 'ac-generator', 'dynamic-microphone'];
const ids = selected.length ? selected : extended ? kits : electricity ? benches : [...newIds, 'coil-in-magnetic-field'];
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: apple ? ['--use-angle=metal'] : [] });
const viewport = { width: 1920, height: 1080 };
const p = await browser.newPage({ viewport, deviceScaleFactor: 1 });
const report = { browser: browser.version(), viewport, scenes: {}, errors: [] };
const click = async (sel) => {
  await p.locator(sel).click({ timeout: 5500 });
  await p.mouse.move(1, 1);
};
const action = (id) => click('[data-action="' + id + '"]');
const wait = (ms) => p.waitForTimeout(ms);
const stats = () => p.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics());
const idle = () =>
  p.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle, null, { timeout: 10000 });
const snap = async (id, tag) => {
  const image = await p.screenshot({ timeout: 10000 });
  await sharp(image)
    .webp({ quality: 90 })
    .toFile(join(dir, id + '-' + tag + '.webp'));
};
const error = (msg) => {
  report.errors.push(msg);
  console.error(msg);
};
p.on('pageerror', (e) => error(e.message));
p.on('response', (r) => {
  if (r.status() >= 400) error([r.status(), r.url()]);
});
p.on('console', (m) => {
  if (
    m.type() === 'error' ||
    /fallback lighting|live studio fill|WebGL: INVALID|topology mismatch/i.test(m.text())
  )
    error(m.text().slice(0, 500));
});

async function measure() {
  await wait(2000);
  await p.evaluate(() => {
    let prev = 0;
    const data = (window.logged = []);
    function record() {
      const d = window.__INTERACTIVE_LAB.getDiagnostics();
      if (d.frames !== prev) {
        data.push([performance.timeOrigin + d.lastFrameTime, d.dpr, d.level]);
        prev = d.frames;
      }
      window.tracking = requestAnimationFrame(record);
    }
    record();
  });
  let gpu;
  if (apple && !process.env.FPS_ONLY) {
    const { stdout } = await promisify(execFile)('python3', ['scripts/rendering-spike/gpu-power.py', '6']);
    gpu = JSON.parse(stdout);
  } else {
    await wait(6000);
  }
  const times = await p.evaluate(() => {
    cancelAnimationFrame(window.tracking);
    return window.logged;
  });
  const logs = times.filter(([t]) => !gpu || (t >= gpu.startEpochMs && t < gpu.endEpochMs));
  assert(logs.length > 15, 'no motion');
  const intervals = logs.slice(1).map(([t], i) => +(t - logs[i][0]).toFixed(2));
  const fps = (1000 * intervals.length) / (logs.at(-1)[0] - logs[0][0]);
  const p95 = intervals.toSorted((a, b) => a - b)[Math.ceil(intervals.length * 0.95) - 1];
  console.log('fps', fps.toFixed(2), 'p95', p95, 'gpu W', gpu?.gpuWatts.toFixed(2));
  return { gpu, fps, p95, dpr: [...new Set(logs.map((v) => v[1]))], intervals, active: await stats() };
}

async function select(id, first) {
  if (first) await p.goto(base + '?lab=legacy&exp=' + id);
  else {
    await click('#btn-exp-switcher');
    await click('[data-exp-id="' + id + '"]');
  }
  await p.waitForFunction(
    (id) => {
      const lab = window.__INTERACTIVE_LAB;
      return lab?.experimentId === id && lab.getDiagnostics().studio;
    },
    id,
    { timeout: 18000 },
  );
  await wait(850);
  assert.equal(await p.locator('.exp-menu-item:not([disabled])').count(), 26 + kits.length);
}

async function verify(id) {
  const scene = (report.scenes[id] = { initial: await stats() });
  const original = id === 'coil-in-magnetic-field';
  const generator = id === 'ac-generator';
  const induction = id === 'electromagnetic-induction';
  const acoustic = id === 'loudspeaker' || id === 'dynamic-microphone';
  const motor = id === 'dc-motor';
  await snap(id, 'bench');
  if (generator) await action('drive');
  else if (induction) await click('#btn-play');
  else if (await p.locator('#btn-switch.off').count()) await click('#btn-switch');
  await wait(850);
  if (!quick && !original) scene.performance = await measure();
  await snap(id, 'running');
  if (original) {
    await action('preset-jia');
    await click('[data-speed="0.10"]');
    await click('#btn-switch');
    await wait(1200);
    await click('#btn-play');
    await click('[data-cam="coil-magnet"]');
    await wait(1100);
    await snap(id, 'direction');
    return;
  }

  // Pause the same state for the mechanical detail and its linked diagram.
  if (motor) await action('commutate');
  else if ((await p.locator('#play-label').innerText()) === '暂停') await click('#btn-play');
  await click('#btn-diagram');
  const camera = acoustic ? 'coil' : induction ? 'meter' : 'collector';
  await click('[data-cam="' + camera + '"]');
  await wait(1250);
  await idle();
  await snap(id, 'detail');
  const before = await p.locator('#schem-svg').innerHTML();
  assert(before.trim().length > 120);
  await click('#btn-step');
  await wait(400);
  await idle();
  assert.notEqual(await p.locator('#schem-svg').innerHTML(), before, 'static diagram ' + id);
  await snap(id, 'step');
  if (motor) {
    assert.equal(await p.evaluate(() => window.__INTERACTIVE_LAB.physics.connection), 0);
    await click('#btn-step');
    await wait(350);
    await idle();
    assert.equal(await p.evaluate(() => window.__INTERACTIVE_LAB.physics.connection), -1);
    await snap(id, 'reversed');
  }
  await click('#diagram-close');
  await click('[data-cam="overview"]');
  await click('#mode-schem');
  await wait(1200);
  await idle();
  await snap(id, 'principle');
  await click('#mode-real');
  await wait(1100);
  if (await p.locator('#btn-switch:not(.off)').count()) await click('#btn-switch');
  await wait(600);
  await snap(id, 'off');
  await click('#btn-tray');
  await click('#toggle-pip');
  await wait(350);
  await snap(id, 'panel');
  const faults = await p.locator('#fault-select option').evaluateAll((opts) => opts.map((o) => o.value));
  assert(faults.length > 1);
  for (const value of [...faults.slice(1), 'normal']) {
    await p.selectOption('#fault-select', value);
    await wait(120);
    assert.equal(await p.evaluate(() => window.__INTERACTIVE_LAB.physics.fault), value);
  }
  scene.faults = faults;
  await click('#toggle-pip');
  await click('#btn-tray');
  await click('#btn-reset');
  await click('[data-speed="0.05"]');
  await wait(130);
  assert.equal(await p.locator('#slider-speed').inputValue(), '0.05');
  await click('[data-speed="1.0"]');
  if (induction) {
    await action('along');
    await click('#btn-play');
    await wait(420);
    assert.equal(await p.evaluate(() => window.__INTERACTIVE_LAB.getState().currentUA), 0);
    await click('#btn-reset');
  }
  await wait(800);
  await idle();
  const a = await stats();
  await wait(700);
  scene.idleFrames = (await stats()).frames - a.frames;
  assert.equal(scene.idleFrames, 0);
}

// Check text and button bounds on common classroom projectors. Also exercise
// controls with the widest labels, the nested menu and the spinning rundown.
async function projection(id) {
  const result = (report.scenes[id] = {});
  if (id === 'ac-generator') {
    for (const key of ['drive', 'fast', 'reverse']) await action(key);
  } else if (await p.locator('#btn-switch.off:visible').count()) await click('#btn-switch');
  for (const [width, height] of [
    [1366, 768],
    [1280, 720],
    [1024, 768],
  ]) {
    await p.setViewportSize({ width, height });
    await wait(450);
    result[width] = await p.evaluate(() => {
      const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
      const colliding = [];
      for (const sel of ['#top-bar button:not(.exp-menu-item)', '#bottom-dock button, #bottom-dock input']) {
        const items = [...document.querySelectorAll(sel)].filter((el) => el.offsetWidth);
        for (const [i, el] of items.entries()) {
          const a = el.getBoundingClientRect();
          if (a.x < 0 || a.top < 0 || a.right > innerWidth + 1 || a.bottom > innerHeight + 1)
            colliding.push(el.id || el.innerText);
          for (const b of items.slice(i + 1).map((other) => other.getBoundingClientRect()))
            if (a.right > b.left + 1 && a.left + 1 < b.right && a.bottom > b.top + 1 && a.top + 1 < b.bottom)
              colliding.push(el.id || el.innerText);
        }
      }
      if (bounds('#live-status-pill').right > bounds('.segmented-control').left + 1) colliding.push('status');
      return { colliding, clearHeight: bounds('#bottom-dock').top - bounds('#top-bar').bottom };
    });
    console.log(id, width, result[width]);
    if (width === 1280) await snap(id, 'projector');
  }
  if (id === 'dc-motor') {
    await click('#btn-switch');
    await idle();
    const a = await stats();
    await wait(500);
    assert.equal((await stats()).frames, a.frames);
    result.runDown = 'idle';
  }
  await click('#btn-reset');
  await p.setViewportSize(viewport);
}

try {
  for (const [i, id] of ids.entries()) {
    console.log('Checking', id);
    await select(id, i === 0);
    if (!i)
      report.renderer = await p.evaluate(() => {
        const gl = document.querySelector('#webgl-canvas').getContext('webgl2');
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      });
    if (projector) await projection(id);
    else if (kits.includes(id)) await checkKit(id, {p,report,click,action,stats,snap,wait,measure,idle,quick});
    else if (benches.includes(id)) await checkBench(id, {p,report,click,action,stats,snap,wait,measure,idle,quick});
    else await verify(id);
  }
  assert.deepEqual(report.errors, []);
  const kind = projector ? 'projectors' : quick ? 'quick' : 'webgl';
  const filename = selected.length ? kind + '-partial.json' : kind + '.json';
  await writeFile(join(dir, filename), JSON.stringify(report, null, 2) + '\n');
  if (projector)
    for (const scene of Object.values(report.scenes)) {
      for (const view of Object.values(scene)) if (view.colliding) assert.deepEqual(view.colliding, []);
    }
} catch (e) {
  await snap('failed', 'frame').catch(() => {});
  console.error(report.errors);
  throw e;
} finally {
  await browser.close();
}
