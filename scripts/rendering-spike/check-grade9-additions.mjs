// Run against a production preview. Only the page controls change state.
// LAB_URL selects the preview and LAB_OUTPUT the WebP and JSON evidence directory.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';

const base = process.env.LAB_URL || 'http://127.0.0.1:5207/';
const out = process.env.LAB_OUTPUT || 'docs/grade9-additions';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(16000);
const report = { browser: browser.version(), shots: [], idleFrames: {}, errors: [], warnings: [] };
page.on('pageerror', (e) => report.errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || /fallback lighting|live studio fill|WebGL: INVALID/i.test(m.text()))
    report.errors.push(m.text());
  else if (m.type() === 'warning' && !report.warnings.includes(m.text())) report.warnings.push(m.text());
});
page.on('response', (r) => {
  if (r.status() >= 400) report.errors.push(r.status() + ' ' + r.url());
});
const click = async (selector) => {
  await page.locator(selector).click();
  await page.mouse.move(1, 1);
};
const action = (id) => click('[data-action="' + id + '"]');
const idle = () => page.waitForFunction(() => window.__INTERACTIVE_LAB.getDiagnostics().isIdle);
const frames = () => page.evaluate(() => window.__INTERACTIVE_LAB.getDiagnostics().frames);
async function atRest(id) {
  await idle();
  const start = await frames();
  await page.waitForTimeout(500);
  report.idleFrames[id] = (await frames()) - start;
  assert.equal(report.idleFrames[id], 0, id + ' still rendering');
}
async function go(id) {
  const url = new URL(base);
  url.searchParams.set('lab', 'legacy');
  url.searchParams.set('exp', id);
  await page.goto(url.href);
  await page.waitForFunction((id) => {
    const app = window.__INTERACTIVE_LAB;
    return app?.experimentId === id && app.getDiagnostics().studio;
  }, id);
  await idle();
}
async function shot(name) {
  await idle();
  const state = await page.evaluate(() => {
    const app = window.__INTERACTIVE_LAB;
    if (app.getState) return app.getState();
    const p = app.physics;
    return {
      load: p.load,
      angle: p.degrees,
      needle: p.meter.pointerDeg,
      led: p.ledColor,
      current: p.current,
    };
  });
  report.shots.push({ name, ...state });
  await sharp(await page.screenshot())
    .webp({ quality: 94 })
    .toFile(join(out, name + '.webp'));
  console.log(name);
  return state;
}
const jump = async (n = 1) => {
  while (n-- > 0) await click('#btn-step');
};
async function rows(count) {
  await page.waitForFunction(
    (n) => document.querySelectorAll('#notebook tbody tr[data-row]').length === n,
    count,
  );
}

async function heat() {
  await go('specific-heat');
  await shot('heat-initial');
  await action('comparison');
  await click('#btn-notebook');
  await jump(4);
  await rows(0);
  const input = async (values) => {
    await click('#record-reading');
    const fields = page.locator('#notebook tbody tr:last-child input');
    for(const [j,value] of values.entries()){
      assert.equal(await fields.nth(j).inputValue(),'');
      await fields.nth(j).fill(String(value));
    }
  };
  const oil = await shot('oil-stop');
  assert.ok(oil.seconds === 100 && oil.oil === 50 && oil.water < 50 && oil.oilEnergy === 6000);
  await jump(4);
  await rows(0);
  await input([209.9,100.1]);
  await click('#plot-readings');
  const water = await shot('water-stop');
  assert.ok(
    water.oilTime === 100 &&
      water.seconds === 210 &&
      water.energy === 12600 &&
      water.water === 50 &&
      water.done,
  );
  assert.equal(await page.locator('#reading-chart rect').count(), 2);
  await click('#btn-diagram');
  await shot('heat-diagram');
  await action('comparison');
  await jump(3);
  await click('#btn-notebook');
  await rows(0);
  for (const row of [[0,20,20],[30,24,29],[60,29,38],[90,33,47]]) await input(row);
  await rows(4);
  await click('#plot-readings');
  assert.equal(await page.locator('#reading-chart circle').count(), 8);
  await shot('heat-manual');
  // The other trial must keep its readings, even while the notebook is closed.
  await click('#btn-notebook');
  await action('comparison');
  await click('#btn-notebook');
  await rows(1);
  await click('#notebook tbody tr:last-child button');
  await rows(0);
  await action('comparison');
  await rows(4);
  await shot('heat-back');
  await atRest('specific-heat');
}

async function ink() {
  await go('diffusion');
  await shot('diffusion');
  await action('temperature');
  await shot('drops');
  await click('#btn-play');
  await page.waitForFunction(() => window.__INTERACTIVE_LAB.getState().elapsed >= 3.5);
  await click('#btn-play');
  const spread = await shot('diffusing');
  assert.ok(spread.open && !spread.playing);
  await click('#btn-diagram');
  await shot('ink-diagram');
  const opacity = await page
    .locator('[data-layer]')
    .evaluateAll((layers) => layers.map((l) => Number(l.getAttribute('opacity'))));
  assert.equal(opacity.length, 100);
  assert.ok(opacity[0] > opacity[50] && opacity[89] > opacity[39]);
  await click('#btn-switch');
  assert.equal((await shot('ink-micro')).particles, 288);
  await click('#btn-diagram');
  await click('#mode-schem');
  await idle();
  await jump(2);
  await shot('ink-schem');
  await click('#mode-real');
  await shot('ink-late');
  await action('temperature');
  await click('#btn-diagram');
  const back = await shot('return');
  assert.equal(back.elapsed, 0);
  assert.equal(await page.locator('[data-layer]').count(), 0);
  await atRest('diffusion');
}

async function generator() {
  await go('ac-generator');
  await shot('ac');
  await action('load');
  await click('#btn-diagram');
  await action('drive');
  await page.waitForFunction(() => window.__INTERACTIVE_LAB.physics.meter.pointerDeg < -10);
  await click('#btn-play');
  await shot('meter');
  await click('#btn-reset');
  await action('load');
  await jump();
  await click('[data-cam="load"]');
  const a = await shot('meter-detail');
  assert.equal(a.angle, 0);
  assert.equal(a.needle, -23);
  await action('reverse');
  const b = await shot('meter-reverse');
  assert.equal(b.angle, a.angle);
  assert.equal(b.needle, 23);
  await action('load');
  assert.equal((await shot('led')).led, 'red');
  await action('reverse');
  assert.equal((await shot('led2')).led, 'green');
  await click('#mode-schem');
  await click('[data-cam="overview"]');
  await shot('led-schem');
  await action('load');
  assert.equal((await shot('lamp-schem')).load, 'lamp');
  await click('#mode-real');
  await click('#btn-reset');
  await shot('ac-reset');
  await atRest('ac-generator');
}

try {
  await heat();
  await ink();
  await generator();
  assert.deepEqual(report.errors, []);
  console.log('PASS grade 9 additions', report.idleFrames);
} finally {
  await browser.close();
  await writeFile(join(out, 'grade9-additions.json'), JSON.stringify(report, null, 2) + '\n');
}
