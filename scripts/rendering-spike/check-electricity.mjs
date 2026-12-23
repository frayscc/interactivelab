// Uses the same production renderer, frame sampling, projector tests and
// error handling as check-electromagnetism. Controls go through the shell.
import assert from 'node:assert/strict';
export const benches = [
  'oersted',
  'solenoid-field',
  'ampere-rule',
  'joule-resistance',
  'joule-current',
  'current-voltage',
  'current-resistance',
];

export async function checkBench(id, { p, report, click, action, stats, snap, wait, measure, idle, quick }) {
  const scene = (report.scenes[id] = { initial: await stats() });
  const capture = (tag) => snap(id, tag);
  const state = () => p.evaluate(() => window.__INTERACTIVE_LAB.getState());
  const preset = async (name) => {
    await click('[data-cam="' + name + '"]');
    await wait(1100);
  };
  const ohm = id.startsWith('current-');
  const thermal = id.startsWith('joule-');
  const grip = id === 'ampere-rule';
  await capture('bench');
  await click('#btn-switch');
  await wait(1150);
  if (!quick) scene.performance = await measure();
  await capture('running');
  if (ohm) {
    const fixedU = id === 'current-resistance';
    await click('#btn-notebook');
    await wait(150);
    assert.equal(await p.locator('#notebook input').count(),0);
    const values = fixedU ? [5, 10, 15, 20, 25] : [50, 20, 10, 5, 0];
    for (const [i, value] of values.entries()) {
      if (i && fixedU) {
        await action('replace');
        assert(!(await state()).switchClosed);
        await wait(240);
        await click('#btn-switch');
      }
      await p.locator('[data-slider="rheostat"]').evaluate((el, v) => {
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
      await p.waitForFunction(() => !window.__INTERACTIVE_LAB.getState().issue);
      await click('#record-reading');
      const fields = p.locator('#notebook tbody tr:last-child input');
      const entry = fixedU ? [value, 1.5, (1.5/value).toFixed(3)] : [[.5,1,1.5,2,3][i],[.05,.1,.15,.2,.3][i]];
      for (const [index, reading] of entry.entries()) {
        assert.equal(await fields.nth(index).inputValue(),'');
        await fields.nth(index).fill(String(reading));
      }
      if (i === 0) {
        await click('#plot-readings');
        assert.equal(await p.locator('#reading-chart circle').count(), 1);
        assert.equal(await p.locator('#reading-chart path.fit').count(), 0);
      }
    }
    const rows = (scene.rows = await p
      .locator('#notebook tbody tr')
      .evaluateAll((list) => list.map((tr) => [...tr.querySelectorAll('input')].map((el) => Number(el.value)))));
    if (!fixedU) rows.forEach(row => row.unshift(10));
    assert.equal(rows.length, 5);
    for (const [r, u, i] of rows) {
      assert.equal(fixedU ? u : r, fixedU ? 1.5 : 10);
      assert.ok(Math.abs(i - u / r) < 0.00051);
    }
    assert.equal(await p.locator('#reading-chart circle').count(), 5);
    assert.equal(await p.locator('#reading-chart path.fit').count(), 0);
    await click('#fit-readings');
    assert.equal(await p.locator('#reading-chart path.fit').count(), 1);
    await wait(350);
    await capture('plot');
    await p.setViewportSize({ width: 1280, height: 720 });
    await wait(450);
    await capture('projector-plot');
    assert(
      await p.locator('#notebook').evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      'chart was clipped',
    );
    await p.setViewportSize({ width: 1920, height: 1080 });
    await click('[data-delete="1"]');
    assert.equal(await p.locator('#reading-chart circle').count(), 4);
    await click('#notebook-close');
    await preset('meters');
    await capture('meters');
    await click('#btn-diagram');
    await preset('load');
  } else if (thermal) {
    await click('#btn-reset');
    for (const t of [5, 10, 20]) {
      await click('#btn-step');
      await wait(300);
      assert.equal((await state()).elapsed, t);
    }
    const s = (scene.end = await state());
    assert(!s.switchClosed && !s.playing);
    assert(Math.abs(s.heatLeft / s.heatRight - (id === 'joule-current' ? 4 : 0.5)) < 1e-8);
    await capture('comparison');
    await preset('scale');
    await capture('scale');
    await click('#btn-diagram');
    await preset(id === 'joule-current' ? 'shunt' : 'heaters');
  } else if (grip) {
    await click('#btn-reset');
    const cases = (scene.grips = []);
    // Use the two independent toggles to traverse all four cases.
    for (const operation of [null, 'reverse', 'wind', 'reverse']) {
      if (operation) {
        await action(operation);
        await wait(100);
      }
      for (let j = 0; j < 3; j++) {
        await click('#btn-step');
        await wait(240);
        if (!operation && j < 2) await capture(j ? 'curl' : 'reach');
      }
      const item = await p.evaluate(() => {
        const { grip, north, polarity, winding } = window.__INTERACTIVE_LAB.physics;
        return { grip, north, polarity, winding };
      });
      assert.equal(item.grip, 1);
      assert.equal(item.north, item.polarity * item.winding);
      cases.push(item);
      await wait(600);
      await capture('case-' + cases.length);
    }
    assert.equal(new Set(cases.map((k) => k.polarity + ',' + k.winding)).size, 4);
    await click('#btn-diagram');
    await preset('rear');
  } else {
    await action('reverse');
    await wait(2450);
    await capture('reversed');
    await click('#btn-diagram');
    const second = await p.locator('#cam-group [data-cam]').nth(1).getAttribute('data-cam');
    await preset(second);
  }
  await wait(200);
  await capture('detail');
  assert((await p.locator('#schem-svg').innerHTML()).length > 120);
  await click('#diagram-close');
  await preset('overview');
  await click('#mode-schem');
  await wait(950);
  await capture('principle');
  await click('#mode-real');
  await wait(950);
  await click('#btn-tray');
  await click('#toggle-pip');
  await wait(350);
  await capture('panel');
  await click('#toggle-pip');
  const faults = (scene.faults = await p
    .locator('#fault-select option')
    .evaluateAll((list) => list.map((o) => o.value)));
  for (const f of faults.slice(1)) {
    await p.selectOption('#fault-select', f);
    await wait(180);
    assert.equal(await p.evaluate(() => window.__INTERACTIVE_LAB.physics.fault), f);
  }
  await click('#btn-tray');
  await click('#btn-reset');
  await wait(950);
  await idle();
  const a = await stats();
  await wait(600);
  scene.idleFrames = (await stats()).frames - a.frames;
  assert.equal(scene.idleFrames, 0);
}
