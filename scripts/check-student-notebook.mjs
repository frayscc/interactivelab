// LAB_URL=http://127.0.0.1:5173/ node scripts/check-student-notebook.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
const browser = await chromium.launch({
  channel: 'chrome',
  args: process.platform === 'darwin' ? ['--use-angle=metal'] : [],
});
const base = process.env.LAB_URL || 'http://127.0.0.1:5173/';
const out = process.env.LAB_OUTPUT;
const errors = [];
try {
  if (out) await mkdir(out, { recursive: true });
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  p.setDefaultTimeout(6000);
  const go = async (id) => {
    await p.goto(new URL('?exp=' + id, base).href);
    await p.waitForFunction((id) => window.__INTERACTIVE_LAB?.experimentId === id, id);
    await p.click('#btn-notebook');
    assert.equal(await p.locator('#notebook input').count(), 0);
    console.log(id);
  };
  const fill = async (values) => {
    await p.click('#record-reading');
    const cells = p.locator('#notebook tbody tr:last-child input');
    assert.equal(await cells.count(), values.length);
    for (const [j, value] of values.entries()) {
      assert.equal(await cells.nth(j).inputValue(), '');
      await cells.nth(j).fill(value);
    }
  };
  const shot = async (name) => {
    if (out) await p.screenshot({ path: out + '/' + name + '.png' });
  };
  await go('current-voltage');
  await p.click('#btn-switch');
  await p.waitForFunction(() => !window.__INTERACTIVE_LAB.getState().issue);
  const state = () => p.evaluate(() => window.__INTERACTIVE_LAB.getState());
  const before = await state();
  await fill(['1.50', '']);
  assert(await p.isDisabled('#plot-readings'));
  const current = p.locator('#notebook input').nth(1);
  await current.fill('0.8');
  assert.match(await p.innerText('#reading-hint'), /量程/);
  await current.fill('0.160');
  await fill(['1.50', '0.160']);
  await fill(['1.80', '0.19']);
  await fill(['2.00', '0.22']);
  await p.click('#plot-readings');
  assert.equal(await p.locator('#reading-chart circle').count(), 4);
  assert.equal(await p.locator('#reading-chart .fit').count(), 0);
  await p.click('#fit-readings');
  const fit = () => p.getAttribute('#reading-chart .fit', 'd');
  const initial = await fit();
  await current.fill('0.1670');
  assert.notEqual(await fit(), initial);
  await p.click('#notebook .reading-tools button:first-child');
  await shot('ohm');
  await p.click('#notebook-close');
  await p.click('#btn-notebook');
  assert(!(await p.isVisible('#notebook .reading-reference')));
  const [download] = await Promise.all([p.waitForEvent('download'), p.getByText('导出本组').click()]);
  assert.match(await readFile(await download.path(), 'utf8'), /"1.50","0.1670"/);
  assert.equal(await current.inputValue(), '0.1670');
  assert.equal((await state()).current, before.current);
  assert.equal((await state()).voltage, before.voltage);
  await p.click('#notebook [data-delete="3"]');
  assert.equal(await p.locator('#reading-chart circle').count(), 3);
  assert.equal(await p.locator('#reading-chart .fit').count(), 0);
  p.once('dialog', (d) => d.accept());
  await p.getByText('清空本组').click();
  assert.equal(await p.locator('#notebook input').count(), 0);
  await go('specific-heat');
  await p.click('#btn-step');
  assert.equal(await p.locator('#notebook input').count(), 0);
  await fill(['0', '20', '20']);
  await fill(['30', '24', '29.25']);
  await p.click('#plot-readings');
  assert.equal(await p.locator('#reading-chart circle').count(), 4);
  await shot('thermal');
  await p.click('[data-action=comparison]');
  await p.waitForFunction(() => document.querySelector('#record-constant').textContent.includes('同升'));
  for (let i = 0; i < 4; i++) await p.click('#btn-step');
  assert.equal(await p.locator('#notebook input').count(), 0);
  await fill(['207', '101']);
  await p.click('#plot-readings');
  assert.equal(await p.locator('#reading-chart rect').count(), 2);
  await p.click('[data-action=comparison]');
  await p.waitForFunction(() => document.querySelectorAll('#notebook input').length === 6);
  assert.equal(await p.locator('#notebook input').last().inputValue(), '29.25');
  for (const [id, values] of Object.entries({
    'current-resistance': ['5', '1.3', '0.26'],
    'lamp-power': ['1.8', '0.2', '偏暗', '0.36'],
    'resistance-measurement': ['1.5', '0.15', '10.0'],
    'resistance-factors': ['镍铬', '长度', '0.33'],
    ammeter: ['干路', '0.6', '0.02', '0.22'],
    voltmeter: ['灯泡', '3', '0.1', '2.9'],
    'current-law': ['A', '0.20'],
    'voltage-law': ['灯泡', '1.7'],
    rheostat: ['AB', '向左', '示数不变'],
  })) {
    await go(id);
    await fill(values);
    if (id === 'rheostat') assert(!(await p.isVisible('#plot-readings')));
    else {
      await p.click('#plot-readings');
      assert(await p.isVisible('#reading-chart'));
    }
    if (id === 'current-law') {
      await p.click('[data-action=mode]');
      await p.waitForFunction(() => document.querySelectorAll('#notebook input').length === 0);
      await p.click('[data-action=mode]');
      await p.waitForFunction(() => document.querySelectorAll('#notebook input').length === 2);
      assert.equal(await p.locator('#notebook input').last().inputValue(), '0.20');
    }
    if (id === 'resistance-measurement') {
      await fill(['1.5', '0', '']);
      assert.match(await p.innerText('#reading-hint'), /不能计算/);
      await fill(['1.5', '0.16', '9']);
      await fill(['1.5', '0.18', '8']);
      assert.match(await p.innerText('#reading-chart figcaption'), /9\.00/);
    }
    if (id === 'ammeter' || id === 'lamp-power') await shot(id);
  }
  assert.deepEqual(errors, []);
  console.log('PASS manual readings, independent groups, graph, fit, edits, reference and export');
} finally {
  await browser.close();
}
