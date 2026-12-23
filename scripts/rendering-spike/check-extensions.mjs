// Production WebGL interactions. Drive the public controls, sample the physics
// only through the same debug view used by the existing classroom smoke test.
import assert from 'node:assert/strict';
export const kits = [
  'potentiometer',
  'resistance-box',
  'fuel-gauge',
  'led-polarity',
  'electroscope',
  'static-electricity',
  'four-stroke-engine',
  'engine-comparison',
  'diffusion',
  'specific-heat',
  'lead-cohesion',
  'water-adhesion',
];

export async function checkKit(id, { p, report, click, action, stats, snap, wait, measure, idle, quick }) {
  const state = () => p.evaluate(() => window.__INTERACTIVE_LAB.getState());
  const point = (x, y, z) => p.evaluate((v) => window.__INTERACTIVE_LAB.project(...v), [x, y, z]);
  const scene = (report.scenes[id] = { initial: await stats(), before: await state() });
  const step = async (n = 1) => {
    while (n-- > 0) await click('#btn-step');
    await wait(250);
  };
  const slide = async (name, value) => {
    await p.locator('[data-slider="' + name + '"]').evaluate((input, n) => {
      input.value = String(n);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    await wait(330);
  };
  const camera = async (name) => {
    await click('[data-cam="' + name + '"]');
    await wait(1200);
  };
  const reset = async () => {
    await click('#btn-reset');
    await wait(900);
  };
  if (id === 'four-stroke-engine') {
    assert.equal(scene.before.tour?.index, 0);
    await action('tour');
    await wait(700);
    assert.equal((await state()).tour, null);
  }
  await snap(id, 'bench');
  if (!quick && id === 'resistance-box') {
    // The automatic lesson deliberately waits between detents. Exercise the
    // rotating contact instead of benchmarking those reading pauses.
    await click('#btn-switch');
    await p.evaluate(() => {
      const input = document.querySelector('[data-slider="digit"]');
      let upper = true;
      window.dialSweep = setInterval(() => {
        input.value = upper ? '9' : '0';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        upper = !upper;
      }, 620);
    });
    try {
      scene.performance = await measure();
    } finally {
      await p.evaluate(() => clearInterval(window.dialSweep));
    }
    await reset();
  } else if (!quick) {
    if (['static-electricity', 'electroscope', 'lead-cohesion', 'diffusion', 'water-adhesion'].includes(id))
      await click('[data-speed="0.20"]');
    if (id === 'led-polarity') await action('micro');
    if (id === 'diffusion' || id === 'water-adhesion' || id === 'lead-cohesion') await click('#btn-switch');
    await click('#btn-play');
    scene.performance = await measure();
    await reset();
    await click('[data-speed="1.0"]');
  }
  switch (id) {
    case 'potentiometer': {
      await click('#btn-switch');
      await slide('volume', 0);
      assert.equal((await state()).gain, 0);
      await slide('volume', 78);
      await camera('rotor');
      const a = await state();
      assert(a.cutaway && a.rAW === 7800 && a.rWB === 2200 && a.gain > 0);
      await snap(id, 'wiper');
      await camera('contacts');
      break;
    }
    case 'resistance-box': {
      assert.equal(scene.before.resistance, 2093);
      await camera('digits');
      await snap(id, 'dials');
      const dial = await point(-0.031, 0.06, 0.016);
      await p.mouse.click(dial.x, dial.y);
      await wait(540);
      scene.dialClick = await state();
      assert.equal(scene.dialClick.resistance, 3093);
      await click('#btn-switch');
      await slide('digit', 4);
      await wait(530);
      const a = await state();
      assert(a.inside);
      assert.equal(a.resistance, 4093);
      await camera('inner');
      break;
    }
    case 'fuel-gauge': {
      const from = await point(-0.096, 0.048, 0.03);
      const to = await point(-0.096, 0.066, 0.03);
      await p.mouse.move(from.x, from.y);
      await p.mouse.down();
      await p.mouse.move(to.x, to.y, { steps: 15 });
      await p.mouse.up();
      scene.floatDrag = await state();
      assert(scene.floatDrag.level >= 80 && scene.floatDrag.level <= 95);
      if (await p.locator('#btn-switch.off').count()) await click('#btn-switch');
      await slide('level', 10);
      await wait(1400);
      scene.low = await state();
      await snap(id, 'low');
      await slide('level', 90);
      await wait(1600);
      assert((await state()).current > scene.low.current);
      break;
    }
    case 'led-polarity': {
      await click('#btn-switch');
      if (!(await state()).micro) await action('micro');
      await camera('junction');
      assert((await state()).current > 0);
      await snap(id, 'forward');
      await action('reverse');
      await p.waitForFunction(() => window.__INTERACTIVE_LAB.getState().stage === 3, null, {
        timeout: 20000,
      });
      assert.equal((await state()).current, 0);
      break;
    }
    case 'electroscope': {
      await step(5);
      const a = await state();
      assert(a.leftAngle > 0 && a.rightAngle === 0);
      await snap(id, 'charged');
      await action('bridge');
      await click('#btn-play');
      await step(2);
      assert((await state()).connected);
      await snap(id, 'bridge');
      await step(2);
      const b = await state();
      assert(b.left === b.right && b.left !== 0 && b.leftAngle < a.leftAngle);
      break;
    }
    case 'static-electricity': {
      await step(2);
      await snap(id, 'rub');
      await step(6);
      const a = await state();
      await snap(id, 'pair');
      await action('materials');
      await step(8);
      const b = await state();
      assert(a.angle * b.angle < 0);
      break;
    }
    case 'four-stroke-engine':
    case 'engine-comparison': {
      await camera('front');
      for (const [k, deg] of [90, 270, 355, 450, 630].entries()) {
        await step();
        const a = await state();
        assert.equal(a.angle, deg);
        if (k === 2) {
          assert(a.spark);
          assert.equal(a.injecting, id === 'engine-comparison');
        }
        await snap(id, ['intake', 'compression', 'spark', 'power', 'exhaust'][k]);
      }
      await slide('angle', 355);
      await click('#btn-switch');
      assert(!(await state()).spark);
      await click('#btn-switch');
      await camera('head');
      break;
    }
    case 'specific-heat': {
      await click('#btn-notebook');
      for (let i = 0; i <= 7; i++) {
        if (i) await step();
        await click('#record-reading');
        const fields = p.locator('#notebook tbody tr:last-child input');
        const row = [30*i,[20,24,29,33,37,41,46,50][i],20+9*i];
        for (const [j,n] of row.entries()) {
          assert.equal(await fields.nth(j).inputValue(),'');
          await fields.nth(j).fill(String(n));
        }
      }
      assert.equal((await state()).water, 50);
      assert.equal((await state()).oil, 83);
      await click('#plot-readings');
      await wait(500);
      assert.equal(await p.locator('#reading-chart circle').count(), 16);
      await snap(id, 'record');
      await click('#notebook [data-delete="3"]');
      assert.equal(await p.locator('#reading-chart circle').count(), 14);
      await click('#notebook-close');
      await camera('read');
      break;
    }
    case 'diffusion':
    case 'lead-cohesion':
    case 'water-adhesion': {
      await step();
      await snap(id, 'first');
      await step(2);
      await snap(id, 'third');
      await click('#btn-switch');
      await wait(420);
      const a = await state();
      assert(a.micro && a.particles > 0);
      await snap(id, 'micro');
      await step();
      const b = await state();
      assert(b.complete);
      if (id === 'water-adhesion') assert(a.force > b.force);
      if (id === 'lead-cohesion') assert(b.loaded && b.bonded);
      if (id === 'diffusion') assert(b.gas > 0 && b.liquid > 0 && b.solid > 0);
      break;
    }
  }
  scene.after = await state();
  await wait(350);
  await snap(id, 'action');
  await camera('overview');
  await click('#mode-schem');
  await wait(950);
  await click('#btn-diagram');
  await wait(340);
  assert((await p.locator('#schem-svg > *').count()) > 0);
  await snap(id, 'diagram');
  await click('#diagram-close');
  await click('#mode-real');
  await wait(960);
  await click('#btn-tray');
  await click('#toggle-pip');
  await wait(460);
  await snap(id, 'panel');
  const options = await p.locator('#fault-select option').evaluateAll((opts) => opts.map((o) => o.value));
  for (const f of [...options.slice(1), ...options.slice(0, 1)]) {
    await p.selectOption('#fault-select', f);
    await wait(200);
    const data = await state();
    const active = data.fault ?? data.faultId;
    if (active) assert.equal(active, f);
  }
  scene.faults = options;
  await click('#toggle-pip');
  await click('#btn-tray');
  await reset();
  await idle();
  const a = await stats();
  await wait(700);
  scene.idleFrames = (await stats()).frames - a.frames;
  assert.equal(scene.idleFrames, 0);
}
