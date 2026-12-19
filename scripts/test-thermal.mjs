import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const eq = (x, y, tol = 1e-8) => assert(Math.abs(x - y) < tol, x + ' vs ' + y);
try {
  const load = (id) => vite.ssrLoadModule('/src/experiments/' + id + '.ts');
  const { Cycle, chamber } = await load('four-stroke-engine/physics');
  const { Heating } = await load('specific-heat/physics');
  const { heatMeasurement, heatGraph } = await load('specific-heat/notebook');
  const p = new Cycle();
  for (let tick = 0; tick < 7200; tick++) {
    p.seek(tick / 10);
    eq(p.crankX - 54 * Math.sin(p.tilt), 0);
    eq(p.crankZ + 54 * Math.cos(p.tilt), p.pinZ);
    assert(p.pinZ >= 96 && p.pinZ <= 132);
    assert(!(p.inlet && p.exhaust));
    assert(p.stage === 0 || p.inlet === 0);
    assert(p.stage === 3 || p.exhaust === 0);
    assert.equal(p.burning, tick >= 3600 && tick < 5400);
    for (const diesel of [false, true]) {
      const v = chamber(diesel);
      eq((36 + v) / v, diesel ? 17 : 10);
      assert(v + p.travel - 0.8 - p.lift > 1.4);
      assert(v + p.travel > (diesel ? 0.9 : 2.7));
    }
  }
  p.reset();
  for (const v of [90, 270, 355, 450, 630, 0]) {
    p.step();
    eq(p.degrees, v);
    assert(!p.update(1));
    assert.equal(p.spark, v === 355);
    assert.equal(p.injecting, v === 355);
  }
  p.firing = false;
  p.seek(355);
  assert(!p.injecting && !p.spark);
  p.seek(400);
  assert(!p.burning);
  for (const hz of [24, 30, 60, 120]) {
    p.reset();
    p.playing = true;
    p.speed = 0.2;
    for (let i = 0; i < 20 * hz; i++) p.update(1 / hz);
    eq(p.degrees, 360);
    p.speed = 1;
    p.update(4);
    eq(p.degrees, 0);
  }
  const trial = new Heating(),
    rows = [];
  assert(!trial.update(3));
  rows.push(heatMeasurement(trial.read(), rows));
  trial.togglePower();
  trial.speed = 0.1;
  trial.update(3);
  eq(trial.energy, 180);
  trial.setPlaying(false);
  assert(!trial.update(3));
  trial.togglePower();
  assert(!trial.enabled);
  for (let i = 1; i <= 7; i++) {
    trial.step();
    eq(trial.elapsed, 30 * i);
    eq((trial.water - 20) * 420, trial.energy);
    eq((trial.oil - 20) * 200, trial.energy);
    rows.push(heatMeasurement(trial.read(), rows));
    assert.equal(typeof heatMeasurement(trial.read(), rows), 'string');
  }
  assert.equal(trial.done, true);
  eq(trial.water, 50);
  eq(trial.oil, 83);
  const graph = heatGraph(rows.reverse());
  assert.equal(graph.match(/<circle /g).length, 16);
  assert(!/NaN|undefined/.test(graph));
  trial.setPlaying(true);
  assert(!trial.done);
  eq(trial.elapsed, 0);
  trial.accelerated = false;
  trial.speed = 1;
  trial.update(10);
  eq(trial.elapsed, 10);
  trial.reset();
  eq(trial.energy, 0);
  console.log(
    '7200 crank angles, both chambers, valve clearance, stop/start, ignition, equal energy, heat records and graphs passed',
  );
} finally {
  await vite.close();
}
