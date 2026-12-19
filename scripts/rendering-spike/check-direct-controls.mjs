// Run against a Vite preview. All positions come from CAD coordinates projected
// through the active camera. Only DOM pointer/keyboard events change the scene.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';

const base = process.env.LAB_URL || 'http://127.0.0.1:5197/';
const dir = process.env.LAB_OUTPUT || 'docs/electromagnetism';
await mkdir(dir, { recursive: true });
const apple = process.platform === 'darwin' && process.arch === 'arm64';
const browser = await chromium.launch({ channel: 'chrome', args: apple ? ['--use-angle=metal'] : [] });
const viewport = { width: 1920, height: 1080 };
const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
const report = { browser: browser.version(), viewport, errors: [] };
page.on('pageerror', (e) => report.errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || /fallback lighting|live studio fill|WebGL: INVALID/i.test(m.text()))
    report.errors.push(m.text().slice(0, 500));
});
page.on('response', (r) => {
  if (r.status() >= 400) report.errors.push(r.status() + ' ' + r.url());
});

const wait = (ms) => page.waitForTimeout(ms);
const near = (a, b, tol = 1e-5) => assert.ok(Math.abs(a - b) <= tol, a + ' ≠ ' + b);
const project = (point) => page.evaluate((v) => window.__INTERACTIVE_LAB.project(...v), point);
const state = () => page.evaluate(() => window.__INTERACTIVE_LAB.getState());
const frames = () => page.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics().frames);
async function idle() {
  await page.mouse.move(1, 1);
  await wait(700);
  const start = await frames();
  await wait(300);
  const extra = (await frames()) - start;
  assert.equal(extra, 0, 'WebGL continued drawing after release');
  return extra;
}
async function open(id) {
  console.log('Direct controls:', id);
  await page.goto(base + '?exp=' + id);
  await page.waitForFunction(
    (id) => {
      const lab = window.__INTERACTIVE_LAB;
      return lab?.experimentId === id && lab.getDiagnostics().studio;
    },
    id,
    { timeout: 18000 },
  );
  await wait(850);
}
async function focus(id) {
  await page.click('[data-cam="' + id + '"]');
  await page.mouse.move(1, 1);
  await wait(950);
}
async function pick(point) {
  const { x, y } = await project(point);
  await page.mouse.move(x, y);
  await page.mouse.down();
}
async function slide(from, to) {
  await pick(from);
  const a = await project(from),
    b = await project(to);
  for (let i = 1; i <= 14; i++) {
    await page.mouse.move(a.x + ((b.x - a.x) * i) / 14, a.y + ((b.y - a.y) * i) / 14);
    await wait(20);
  }
  await page.mouse.up();
}

const crankState = () =>
  page.evaluate(() => {
    const { theta, omega, emf, current, brightness, handCranking, playing } =
      window.__INTERACTIVE_LAB.physics;
    return { theta, omega, emf, current, brightness, handCranking, playing };
  });
const grip = (a) => [-0.042 + 0.021 * Math.cos(a), 0.054 + 0.021 * Math.sin(a), -0.066375];
async function turn(sign, steps = 36) {
  const start = (await crankState()).theta;
  await pick(grip(start));
  assert.equal((await crankState()).handCranking, true, 'failed to grip the crank');
  const samples = [];
  for (let i = 1; i <= steps; i++) {
    const a = start + (sign * i * Math.PI) / 18;
    const { x, y } = await project(grip(a));
    await page.mouse.move(x, y);
    if (i % 9 === 0 || i === steps) {
      const s = await crankState();
      near(s.theta, a);
      assert.equal(Math.sign(s.omega), sign);
      near(s.current, s.emf);
      if (i % 18 === 0) assert.equal(Math.sign(s.current), i === 18 ? sign : -sign);
      samples.push(s);
    }
    if (i !== steps) await wait(19);
  }
  return samples;
}
async function generator() {
  await open('ac-generator');
  const overview = await turn(1);
  await wait(300);
  const held = await crankState();
  assert.equal(held.handCranking, true);
  near(held.omega, 0);
  near(held.current, 0);
  await page.mouse.up();
  await focus('crank');
  const rear = await turn(-1);
  await page.mouse.up();
  const released = await crankState();
  near(released.theta, 0);
  near(released.omega, 0);
  near(released.current, 0);
  assert.equal(released.handCranking, false);
  const idleFrames = await idle();
  // Freeze one point while the grip is held so arrows and lamp state are
  // captured together, independently of how long a screenshot takes.
  await turn(1, 15);
  await page.keyboard.press('Space');
  await page.mouse.up();
  await page.mouse.move(1, 1);
  await wait(370);
  const paused = await crankState();
  assert.equal(paused.playing, false);
  assert.ok(paused.current > 0);
  await sharp(await page.screenshot())
    .webp({ quality: 90 })
    .toFile(join(dir, 'ac-generator-crank.webp'));
  report.generator = { overview, held, rear, released, idleFrames, paused };
}

// Collect actual simulation states once per animation frame, including the
// return of the pointer after the rod and circuit current have already stopped.
async function rodStroke(motion, dx, dz) {
  if (motion !== 'free') await page.click('[data-action="' + motion + '"]');
  const start = await state();
  assert.equal(start.motion, motion);
  const rod = (x, z) => [(x - 54) * 0.001, (46 + z) * 0.001, 0.023];
  await page.evaluate(() => {
    const begin = performance.now();
    const trace = (window.directTrace = []);
    function sample(t) {
      const { x, z, vx, vz, currentUA, pointerDeg } = window.__INTERACTIVE_LAB.getState();
      trace.push({ ms: Math.round(t - begin), x, z, vx, vz, currentUA, pointerDeg });
      window.directFrame = requestAnimationFrame(sample);
    }
    window.directFrame = requestAnimationFrame(sample);
  });
  await slide(rod(start.x, start.z), rod(start.x + dx, start.z + dz));
  await page.waitForFunction(
    () => {
      const s = window.__INTERACTIVE_LAB.getState();
      return !s.vx && !s.vz && !s.pointerDeg;
    },
    null,
    { timeout: 4000 },
  );
  const trace = await page.evaluate(() => {
    cancelAnimationFrame(window.directFrame);
    return window.directTrace;
  });
  const end = await state();
  if (motion === 'along') {
    assert.ok(trace.some((s) => s.vz < 0));
    assert.ok(trace.every((s) => !s.vx && !s.currentUA && !s.pointerDeg));
    near(end.x, start.x);
    assert.ok(end.z < start.z - 3);
  } else if (motion === 'across') {
    assert.ok(trace.some((s) => s.currentUA < 0 && s.pointerDeg < 0));
    assert.ok(trace.every((s) => !s.vz));
    near(end.z, start.z);
    assert.ok(end.x < start.x - 5);
  } else {
    assert.ok(trace.some((s) => s.vx > 0 && s.vz > 0 && s.currentUA > 0));
    assert.ok(end.x > start.x + 5 && end.z > start.z + 2);
    for (const s of trace) near(s.currentUA, (s.vx * start.bTesla * 0.032 * 1000) / 40);
    assert.ok(
      trace.some((s) => !s.currentUA && Math.abs(s.pointerDeg) > 0.1),
      'needle snapped to zero',
    );
  }
  near(end.currentUA, 0);
  near(end.pointerDeg, 0);
  return { start, end, trace };
}
async function induction() {
  await open('electromagnetic-induction');
  assert.equal((await state()).playing, false);
  report.induction = {
    free: await rodStroke('free', 12, 6),
    across: await rodStroke('across', -18, -6),
    along: await rodStroke('along', 12, -10),
    idleFrames: await idle(),
  };
}
async function rheostat() {
  await open('ampere-force');
  await focus('rheostat');
  const wiper = (t) => [0.018 + (2 * t - 1) * 0.0135, 0.038, 0.048];
  const start = (await state()).rheostatPos;
  await slide(wiper(start), wiper(0.1));
  await wait(150);
  const left = await state();
  assert.ok(left.rheostatPos < 0.25);
  await slide(wiper(left.rheostatPos), wiper(0.93));
  await wait(150);
  const right = await state();
  assert.ok(right.rheostatPos > 0.75 && right.currentAmp > left.currentAmp);
  // This older experiment opens with its circuit conducting and arrows moving.
  await page.click('#btn-switch');
  assert.equal((await state()).switchClosed, false);
  report.rheostat = { start, left, right, idleFrames: await idle() };
}

try {
  await generator();
  await induction();
  await rheostat();
  assert.deepEqual(report.errors, []);
  await writeFile(join(dir, 'direct-controls.json'), JSON.stringify(report, null, 2) + '\n');
} catch (e) {
  console.error(report.errors);
  throw e;
} finally {
  await browser.close();
}
