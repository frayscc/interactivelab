// LAB_URL=http://127.0.0.1:5207/ LAB_OUTPUT=/tmp/wiring node scripts/rendering-spike/check-free-wiring.mjs
// Only UI actions edit the circuit. The debug API supplies read-only measurements.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';

const base = process.env.LAB_URL || 'http://127.0.0.1:5207/';
const out = process.env.LAB_OUTPUT || 'docs/free-wiring';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(15000);
const report = { browser: browser.version(), shots: [], errors: [] };
page.on('pageerror', (e) => report.errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || /fallback lighting|live studio fill|WebGL: INVALID/i.test(m.text()))
    report.errors.push(m.text());
});
page.on('response', (r) => {
  if (r.status() >= 400) report.errors.push(r.status() + ' ' + r.url());
});

const click = (selector) => page.locator(selector).click();
const action = (key) => click('[data-action="' + key + '"]');
const patch = (key) => click('[data-patch="' + key + '"]');
const post = (key) => '[data-post="' + key + '"]';
const read = () => page.evaluate(() => window.__INTERACTIVE_LAB.getCircuit());
const wiring = (wires) => wires.map((pair) => [...pair].sort().join('/')).sort();
const connected = async (...wires) => assert.deepEqual(wiring((await read()).wires), wiring(wires));
async function idle() {
  // Give the host time to notice a newly requested camera flight or a
  // ResizeObserver notification before testing its previous frame's state.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await page.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
}
const stable = () => page.waitForFunction(() => window.__INTERACTIVE_LAB.getCircuit().steady);

async function go(id) {
  const url = new URL(base);
  url.searchParams.set('exp', id);
  await page.goto(url.href);
  await page.waitForFunction((id) => {
    const app = window.__INTERACTIVE_LAB;
    return app?.experimentId === id && app.getDiagnostics().studio;
  }, id);
  await idle();
}

async function shot(name) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(230); // Let controls finish the stage and hover transitions.
  const { wires, closed, current, deflection, issue, result } = await read();
  report.shots.push({ name, wires, closed, current, deflection, issue, short: result.short });
  await sharp(await page.screenshot())
    .webp({ quality: 93 })
    .toFile(join(out, name + '.webp'));
  console.log(name, wiring(wires).join(' '), issue);
}

async function inspectPosts() {
  const checks = await page.evaluate(() => {
    const app = window.__INTERACTIVE_LAB;
    const ports = app.getCircuit().ports;
    return Object.entries(ports).map(([id, t]) => {
      const button = document.querySelector('[data-post="' + id + '"]');
      const expected = app.project(t.x * 0.001, t.z * 0.001, -t.y * 0.001);
      if (!button) return { id, missing: true };
      const r = button.getBoundingClientRect(),
        x = r.x + r.width / 2,
        y = r.y + r.height / 2;
      // A neighbouring label may be stepped up to avoid overlap.
      return {
        id,
        dx: Math.abs(x - expected.x),
        dy: expected.y - y,
        valid:
          document.elementFromPoint(x, y) === button &&
          r.left >= 0 &&
          r.right <= innerWidth &&
          r.top > document.querySelector('#top-bar').getBoundingClientRect().bottom &&
          r.bottom < document.querySelector('#bottom-dock').getBoundingClientRect().top,
      };
    });
  });
  for (const r of checks) assert(r.valid && r.dx <= 1 && r.dy >= -1 && r.dy <= 85, JSON.stringify(r));
}

async function enter() {
  await action('wiring');
  await page.waitForSelector('.patch-layer [data-post]');
  await idle();
  assert.equal((await read()).closed, false);
  for (const panel of ['#diagram-card', '#notebook', '#cam-group', '#labels-layer', '.segmented-control'])
    assert(!(await page.isVisible(panel)), panel + ' obscures wiring');
  await inspectPosts();
}

async function done() {
  await patch('done');
  await page.waitForSelector('.patch-layer', { state: 'detached' });
  assert(await page.isVisible('#cam-group'));
}

async function pair(a, b) {
  await click(post(a));
  assert.equal(await page.getAttribute(post(a), 'aria-pressed'), 'true');
  await click(post(b));
}

async function drag(a, b) {
  const center = (sel) =>
    page.locator(post(sel)).evaluate((e) => {
      const r = e.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
  const [x, y] = await center(a),
    [u, v] = await center(b);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(u, v, { steps: 10 });
  assert(await page.getAttribute('.patch-layer path', 'd'), 'drag must display a temporary wire');
  await page.mouse.up();
  assert.equal(await page.getAttribute('.patch-layer path', 'd'), null);
}

// Aim at the red jacket between the two lamps in an otherwise empty kit.
// The 3D ray picker, not the two posts, must remove this wire.
async function removeJacket() {
  await idle();
  const { x, y } = await page.evaluate(() => {
    const app = window.__INTERACTIVE_LAB;
    return app.project(-0.04, 0.015, 0.005);
  });
  const { data, info } = await sharp(await page.screenshot())
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const line = [];
  for (let i = Math.round(x) - 120; i <= Math.round(x) + 120; i++) {
    const k = (Math.round(y) * info.width + i) * info.channels;
    if (data[k] > 100 && data[k] > data[k + 1] * 1.65 && data[k] > data[k + 2] * 1.65) line.push(i);
  }
  assert(line.length > 1, 'No visible red wire between lamps');
  await page.mouse.click(line[Math.floor(line.length / 2)], Math.round(y));
  await connected();
}

async function lamps() {
  await go('circuit-states');
  const preset = (await read()).wires;
  await click('[data-cam="load"]');
  await click('#btn-diagram');
  await page.waitForSelector('#schem-svg [data-textbook]');
  await enter();
  await shot('wiring-kit');
  await patch('clear');
  await connected();
  await pair('L2', 'R1');
  await connected(['L2', 'R1']);
  await shot('wiring-one-lead');
  await removeJacket();
  await patch('undo');
  await connected(['L2', 'R1']);
  await pair('R1', 'L2');
  await connected();
  await page.locator(post('P')).press('Space');
  await page.locator(post('SI')).press('Enter');
  await connected(['P', 'SI']);
  assert.equal((await read()).closed, false, 'Keyboard connection must keep the switch open');
  await patch('undo');
  await drag('SO', 'R2');
  await connected(['SO', 'R2']);
  await patch('default');
  await connected(...preset);
  await patch('undo');
  await connected(['SO', 'R2']);
  await patch('default');
  await done();
  await click('#btn-switch');
  await stable();
  const on = await read();
  assert(on.closed && on.result.current.load > 0 && on.result.current.lamp2 > 0);
  await shot('wiring-restored');
  await enter();
  await patch('clear');
  await patch('undo');
  await connected(...preset);
  await done();
  await click('#btn-diagram');
  await page.waitForSelector('#schem-svg [data-textbook]');
  await click('#btn-reset');
  await stable();
  await connected(...preset);
}

async function ammeter() {
  await go('ammeter');
  await click('[data-cam="ammeter"]');
  await click('#btn-notebook');
  await page.waitForSelector('#notebook');
  await enter();
  await patch('clear');
  await pair('AL', 'AH');
  await connected();
  await drag('P', 'SI');
  await pair('SO', 'AH');
  await pair('AL', 'R1');
  await connected(['P', 'SI'], ['SO', 'AH']);
  await page.waitForFunction(() => window.__INTERACTIVE_LAB.getTelemetry().caption.includes('量程柱'));
  await pair('A0', 'N');
  await done();
  await click('#btn-switch');
  await stable();
  const bad = await read();
  assert(bad.closed && bad.result.short && bad.current === 0 && /短接/.test(bad.issue));
  await shot('wiring-meter-protection');
  await enter();
  await patch('clear');
  await pair('P', 'SI');
  await pair('SO', 'AH');
  await drag('A0', 'R1');
  await pair('L1', 'N');
  await connected(['P', 'SI'], ['SO', 'AH'], ['A0', 'R1'], ['L1', 'N']);
  await shot('wiring-meter-series');
  await done();
  await click('#btn-switch');
  await stable();
  const high = await read();
  assert(high.closed && !high.result.short && !high.issue && Math.abs(high.current - 0.25) < 0.001);
  assert(Math.abs(high.deflection[0] - high.current / 3) < 1e-6);
  await click('#btn-diagram');
  await page.waitForFunction(() => document.querySelector('#schem-svg')?.textContent.includes('实物接线'));
  await shot('wiring-meter-high');
  await click('#btn-switch');
  await stable();
  await action('range');
  await connected(['P', 'SI'], ['SO', 'AL'], ['A0', 'R1'], ['L1', 'N']);
  await click('#btn-switch');
  await stable();
  const low = await read();
  assert(Math.abs(low.current - high.current) < 0.001);
  assert(Math.abs(low.deflection[0] - 5 * high.deflection[0]) < 1e-5);
  await shot('wiring-meter-low');
  await click('#btn-reset');
  await idle();
  const reset = await read();
  assert(!reset.closed && reset.current === 0 && reset.deflection[0] === 0);
}

try {
  await lamps();
  await ammeter();
  assert.deepEqual(report.errors, []);
  console.log('Free wiring, removal, undo, preset, camera, protection and both meter ranges passed.');
} catch (error) {
  report.failure = String(error);
  await page.screenshot({ path: join(out, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await writeFile(join(out, 'free-wiring.json'), JSON.stringify(report, null, 2) + '\n');
}
