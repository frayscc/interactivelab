// Run against a production preview, using only the normal classroom controls.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';

const out = process.env.LAB_OUTPUT || join(tmpdir(), 'interactive-lab-bench');
const base = process.env.LAB_URL || 'http://127.0.0.1:5207/';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(11000);
const report = { browser: browser.version(), shots: [], idle: {}, errors: [], warnings: [] };
page.on('pageerror', (e) => report.errors.push(e.message));
page.on('response', (r) => {
  if (r.status() >= 400) report.errors.push(r.status() + ' ' + r.url());
});
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' || /fallback lighting|live studio fill|WebGL: INVALID/i.test(t))
    report.errors.push(t);
  else if (m.type() === 'warning' && !report.warnings.includes(t)) report.warnings.push(t);
});
const click = async (s) => {
  await page.locator(s).click();
  await page.mouse.move(0, 0);
};
const action = (id) => click('[data-action="' + id + '"]');
const wait = (n) => page.waitForTimeout(n);
const state = () => page.evaluate(() => window.__INTERACTIVE_LAB.getCircuit());
const diagnostics = () => page.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics());
const ready = (id) =>
  page.waitForFunction(
    (id) => window.__INTERACTIVE_LAB?.experimentId === id && window.__INTERACTIVE_LAB.getDiagnostics().studio,
    id,
  );
const steady = async () => {
  await page.waitForFunction(() => window.__INTERACTIVE_LAB.getCircuit().steady);
  return state();
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.003, a + ' vs ' + b);
let id = '';
async function snap(name) {
  await wait(380);
  const { current, voltage, issue, inside } = await state();
  const file = name + '.webp';
  await sharp(await page.screenshot())
    .webp({ quality: 88 })
    .toFile(join(out, file));
  report.shots.push({ file, id, current, voltage, issue, inside, diagnostics: await diagnostics() });
}
async function atRest() {
  await page.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
  const before = await diagnostics();
  await wait(340);
  report.idle[id] = (await diagnostics()).frames - before.frames;
  assert.equal(report.idle[id], 0);
}
async function selectFault(fault) {
  await click('#btn-tray');
  await page.selectOption('#fault-select', fault);
  if (await page.isVisible('#secondary-tray')) await click('#btn-tray');
  return steady();
}
async function slide(percent) {
  const el = page.locator('[data-slider=slide]');
  const b = await el.boundingBox();
  await page.mouse.click(b.x + 8 + ((b.width - 16) * percent) / 100, b.y + b.height / 2);
  const s = await steady();
  assert.ok(Math.abs(s.slide - percent / 100) < 0.08);
  return s;
}
async function record(count, entries) {
  await steady();
  await click('#record-reading');
  const fields = page.locator('#notebook tbody tr:last-child input');
  for (const [index, value] of entries.entries()) {
    assert.equal(await fields.nth(index).inputValue(),'');
    await fields.nth(index).fill(String(value));
  }
  await page.waitForFunction((n) => document.querySelectorAll('#notebook [data-delete]').length === n, count);
}
async function frameSample() {
  return page.evaluate(async () => {
    const lab = window.__INTERACTIVE_LAB;
    const gl = document.getElementById('webgl-canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const start = performance.now(),
      first = lab.getDiagnostics(),
      gaps = [];
    let last = start,
      frames = first.frames;
    while (last - start < 3000) {
      await new Promise(requestAnimationFrame);
      const now = performance.now(),
        n = lab.getDiagnostics().frames;
      if (n > frames) {
        gaps.push(now - last);
        last = now;
        frames = n;
      }
      if (now - start > 4500) break;
    }
    gaps.sort((a, b) => a - b);
    return {
      width: innerWidth,
      height: innerHeight,
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
      seconds: (last - start) / 1000,
      frames: frames - first.frames,
      fps: (1000 * (frames - first.frames)) / (last - start),
      p95: gaps[Math.ceil(gaps.length * 0.95) - 1],
      dpr: lab.getDiagnostics().dpr,
    };
  });
}
try {
  const tests = [
    'circuit-states',
    'series-parallel-circuit',
    'ammeter',
    'current-law',
    'voltmeter',
    'voltage-law',
    'resistance-factors',
    'resistance-measurement',
    'lamp-power',
    'rheostat',
  ];
  await page.goto(new URL('?lab=legacy&exp=' + tests[0], base).href);
  for (id of tests) {
    console.log('Testing', id);
    if (id !== tests[0]) {
      await click('#btn-exp-switcher');
      await click('[data-exp-id="' + id + '"]');
    }
    await ready(id);
    await wait(320);
    if (id === tests[0]) {
      await click('#btn-exp-switcher');
      const groups = await page
        .locator('.exp-chapter')
        .evaluateAll((rows) => rows.map((r) => r.querySelectorAll('button').length));
      assert.deepEqual(groups, [4, 2, 7, 7, 3, 3, 12]);
      await page.selectOption('.exp-chapter-select', '2');
      await snap('chapters');
      await click('#btn-exp-switcher');
    }
    await click('#btn-switch');
    let s = await steady();
    assert(s.closed && !s.issue, id + ' ' + s.issue);
    await snap(id);
    if (id === 'circuit-states') {
      s = await selectFault('bypass');
      near(s.result.current.load, 0);
      near(s.result.current.lamp2, 0.25);
      await click('#btn-diagram');
      await snap('bypass');
      s = await selectFault('short');
      assert.ok(s.result.short);
      await snap('short');
      s = await selectFault('open');
      near(s.result.current.lamp2, 0);
      await selectFault('normal');
      await click('#btn-diagram');
      await action('variant');
      await snap('motor');
      await action('variant');
      await snap('buzzer');
      await action('variant');
    } else if (id === 'series-parallel-circuit') {
      await action('side1');
      s = await steady();
      near(s.result.current.lamp2, 0);
      await action('mode');
      s = await steady();
      near(s.result.current.load, 0);
      near(s.result.current.lamp2, 0.25);
      await click('#btn-diagram');
      await snap('parallel');
      await click('#btn-diagram');
    } else if (id === 'ammeter' || id === 'voltmeter') {
      const a = id === 'ammeter';
      await action('range');
      s = await steady();
      near(a ? s.current : s.voltage, a ? 0.25 : 3);
      await action('practice');
      await page.fill('[data-reading-input]', a ? '0.25' : '3');
      await click('[data-reading-check]');
      await page.waitForSelector('.reading-result [data-state=correct]');
      await snap(id + '-practice');
      await action('practice');
      await action('inside');
      await page.waitForFunction(() => window.__INTERACTIVE_LAB.getCircuit().inside);
      await wait(600);
      await snap(id + '-inside');
      await action('spring');
      await wait(550);
      await snap(id + '-spring');
      await action('reverse');
      s = await steady();
      assert.match(s.issue, /反偏/);
      await action('reverse');
      await action('inside');
      await page.waitForFunction(() => !window.__INTERACTIVE_LAB.getCircuit().inside);
      if (a) {
        await action('variant');
        s = await steady();
        assert.match(s.issue, /满刻度/);
        await snap('overrange');
        await action('range');
        await steady();
        await action('pulse');
        await page.waitForFunction(() => !window.__INTERACTIVE_LAB.getCircuit().closed);
        await click('#btn-switch');
      } else await action('point');
    } else if (id.endsWith('-law')) {
      await action('mode');
      await action('variant');
      await click('#btn-notebook');
      for (let i = 0; i < 3; i++) {
        if (i) await action('point');
        await record(i + 1, id === 'current-law' ? ['ABC'[i],[.4,.25,.15][i]] : [['L1','L2','电源'][i],3]);
      }
      await click('#plot-readings');
      await snap(id + '-table');
      await click('#btn-notebook');
      if (id === 'voltage-law') {
        await action('point');
        near((await steady()).voltage, 1.5);
      }
    } else if (id === 'resistance-factors') {
      await action('variant');
      near((await steady()).current, 0.6);
      await action('baseline');
      await action('heat');
      const cold = (await steady()).current;
      await action('heat');
      s = await steady();
      assert(s.current < cold);
      await snap('heated');
    } else if (id === 'resistance-measurement') {
      await click('#btn-notebook');
      await record(1, [.5,.05,10]);
      for (const [i, t] of [48, 85].entries()) {
        s = await slide(t);
        near(s.voltage / s.current, 10);
        await record(i + 2, i ? [1.7,.17,10] : [.8,.08,10]);
      }
      await click('#plot-readings');
      await snap('ohms-table');
      assert.match(await page.innerText('#notebook'), /平均/);
      await click('#btn-notebook');
    } else if (id === 'lamp-power') {
      await action('rated');
      s = await steady();
      near(s.voltage, 2.5);
      near(s.current * s.voltage, 0.75);
      await snap('rated');
      report.lamp = await frameSample();
      assert(report.lamp.frames > 0);
      await action('variant');
      await action('rated');
      s = await steady();
      near(s.voltage, 3.8);
      near(s.current * s.voltage, 1.2);
      await click('#btn-notebook');
      await record(1, [3.8,.32,'正常',1.22]);
      await snap('rated-38');
      await click('#btn-notebook');
    } else if (id === 'rheostat') {
      await action('pair');
      await slide(40);
      await click('#btn-diagram');
      await snap('rheostat-ac');
      await click('#btn-diagram');
      await action('graphite');
      await slide(60);
      await snap('graphite');
      await action('graphite');
    }
    await steady();
    await click('#mode-schem');
    await wait(900);
    await snap(id + '-schematic');
    await click('#mode-real');
    await click('#btn-switch');
    await steady();
    await atRest();
    await click('#btn-step');
    await steady();
    await click('#btn-reset');
    await steady();
    assert(!(await state()).closed);
    assert.deepEqual(report.errors, []);
  }
  console.log('PASS', report.shots.length, 'screenshots', report.lamp);
} catch (e) {
  console.error(id, report.errors, await state().catch(() => null));
  await page.screenshot({ path: join(out, 'failure.png') });
  throw e;
} finally {
  await writeFile(join(out, 'validation.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
