import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
try {
  const { Circuit, samples, pairs } = await server.ssrLoadModule('/src/experiments/circuit-bench/physics.ts');
  const { lessons } = await server.ssrLoadModule('/src/experiments/circuit-bench/lessons.ts');
  const { Observations } = await server.ssrLoadModule('/src/experiments/circuit-bench/records.ts');
  const { EXPERIMENT_REGISTRY: entries } = await server.ssrLoadModule('/src/core/ExperimentRegistry.ts');
  assert.equal(new Set(entries.map((e) => e.id)).size, 38);
  assert(entries.every((e, i) => !i || Number(e.section) >= Number(entries[i - 1].section)));
  for (const [id, [section, title]] of Object.entries(lessons)) {
    const entry = entries.find((e) => e.id === id);
    assert.equal(entry?.section, section);
    assert.equal(entry?.title, title);
  }
  function advance(p, s = 1.5) {
    for (let i = 0; i < Math.ceil(60 * s); i++) p.update(1 / 60);
  }
  function near(a, b, tol = 0.002) {
    assert.ok(Math.abs(a - b) < tol, a + ' != ' + b);
  }
  function preset(id) {
    const p = new Circuit(id);
    p.setSwitch(true);
    advance(p);
    return p;
  }
  for (const id of Object.keys(lessons)) {
    const p = preset(id);
    console.log(id, p.a.toFixed(3), p.v.toFixed(2), p.result.current.S?.toFixed(3));
    assert(p.steady && p.live && !p.issue);
    p.setSwitch(false);
    advance(p);
    assert(!p.energised);
    p.step();
    advance(p);
    assert(!p.playing && p.steady);
    p.reset();
    assert(!p.switchClosed && !p.playing);
    p.setFault('open');
    p.setSwitch(true);
    advance(p);
    assert(!p.energised);
  }
  const states = preset('circuit-states');
  states.setFault('bypass');
  near(states.result.current.load, 0);
  near(states.result.current.lamp2, 0.25);
  states.setFault('short');
  assert(states.result.short && !states.energised);
  const lamp = preset('series-parallel-circuit');
  lamp.setSide(0);
  advance(lamp);
  near(lamp.result.current.lamp2, 0);
  lamp.action('mode');
  near(lamp.result.current.lamp2, 0.25);
  lamp.setSide(0);
  advance(lamp);
  near(lamp.result.current.S, 0.5);
  for (const id of ['ammeter', 'voltmeter']) {
    const p = preset(id);
    p.action('range');
    advance(p);
    assert(p.steady);
    p.action('reverse');
    advance(p);
    assert(p.backwards && p.steady);
    p.action('reverse');
    p.action('pulse');
    advance(p);
    assert(!p.switchClosed && p.steady);
  }
  for (const id of ['current-law', 'voltage-law']) {
    const p = preset(id);
    for (let k = 0; k < 2; k++) {
      for (let j = 0; j < 2; j++) {
        const values = [];
        for (let i = 0; i < p.targetCount; i++) {
          advance(p);
          assert(p.steady && !p.issue);
          values.push(p.hasA ? p.a : p.v);
          p.action('point');
        }
        const [a, b, c, d] = values;
        if (id === 'current-law' && p.parallel) near(a, b + c);
        else if (id === 'voltage-law' && !p.parallel) near(a + b, c);
        else {
          near(a, b);
          near(b, c);
        }
        if (!p.hasA) near(d, 1.5);
        p.action('variant');
      }
      p.action('mode');
    }
  }
  const f = preset('resistance-factors');
  for (const s of samples) {
    near(f.a, 3 / s.r);
    f.action('variant');
  }
  const r = preset('rheostat');
  for (const pair of pairs) {
    assert.equal(pairs[r.pair], pair);
    r.setSlide(0.2);
    const i = r.a;
    r.setSlide(0.8);
    if (pair === 'AB' || pair === 'CD') near(r.a, i);
    else assert.equal(r.a > i, pair[0] === 'B');
    r.action('pair');
  }
  const ohms = preset('resistance-measurement');
  for (const t of [0, 0.4, 0.7, 1]) {
    ohms.setSlide(t);
    near(ohms.v / ohms.a, 10);
  }
  ohms.action('variant');
  const cold = ohms.v / ohms.a;
  ohms.setSlide(1);
  assert(ohms.v / ohms.a > cold);
  const power = preset('lamp-power');
  for (const volts of [2.5, 3.8]) {
    power.action('rated');
    advance(power);
    near(power.v, volts);
    near(power.a * power.v, volts === 2.5 ? 0.75 : 1.2);
    power.action('variant');
  }
  const free = preset('ammeter');
  free.edit([
    ['P', 'AL'],
    ['A0', 'N'],
  ]);
  assert(free.result.short);
  free.edit([
    ['P', 'SI'],
    ['SO', 'AL'],
    ['A0', 'R1'],
    ['L1', 'N'],
  ]);
  free.setSwitch(true);
  advance(free);
  near(free.a, 0.25);
  free.action('range');
  assert(free.custom);
  assert.equal(free.aRange, 3);
  near(free.a, 0.25);
  free.action('reverse');
  assert(free.backwards);
  near(free.a, -0.25);
  const v = preset('voltmeter');
  v.edit([['P', 'VH']]);
  near(v.v, 0, 0.00001);
  v.edit([
    ['P', 'VL'],
    ['V0', 'R1'],
    ['L1', 'N'],
  ]);
  v.setSwitch(true);
  advance(v);
  assert.match(v.issue, /串入/);
  const amp = preset('ammeter');
  amp.action('variant');
  near(amp.a, 0.75);
  amp.action('range');
  assert(amp.overload);
  const obs = new Observations(ohms);
  ohms.reset();
  obs.record();
  assert.equal(obs.snapshot().rows.length, 0);
  ohms.setSwitch(true);
  for (const t of [0, 0.25, 0.75]) {
    ohms.setSlide(t);
    advance(ohms);
    obs.record();
    obs.record();
  }
  assert.equal(obs.snapshot().rows.length, 3);
  assert.match(obs.snapshot().summary, /平均值约为 10.00/);
  obs.remove(2);
  assert.equal(obs.snapshot().rows.length, 2);
  ohms.action('variant');
  advance(ohms);
  assert.match(obs.snapshot().summary, /不能/);
  r.action('graphite');
  assert(r.graphite);
  near(r.effective, 50);
  const dim = r.a;
  r.setSlide(0.2);
  near(r.effective, 10);
  assert(r.a > dim);
  r.action('graphite');
  assert(!r.graphite);
  for (const id of ['current-law', 'voltage-law']) {
    const p = preset(id),
      log = new Observations(p);
    p.action('mode');
    p.action('variant');
    for (let i = 0; i < 3; i++) {
      advance(p);
      log.record();
      p.action('point');
    }
    assert.match(log.snapshot().summary, /支路/);
    assert.equal(log.snapshot().rows.length, 3);
    p.action('mode');
    assert.doesNotMatch(log.snapshot().summary, /支路/);
  }
  const trials = [20, 30, 60, 120].map((hz) => {
    const lamp = preset('lamp-power');
    lamp.action('rated');
    for (let i = 0; i < hz / 5; i++) lamp.update(1 / hz);
    return [lamp.slide, lamp.v, lamp.ammeter.deflection, lamp.voltmeter.deflection];
  });
  trials.forEach((row) => row.forEach((x, i) => near(x, trials[0][i], 1e-9)));
  console.log('Bench physics, catalog, fixed-step motion and observation groups passed');
} finally {
  await server.close();
}
