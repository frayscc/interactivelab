import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
const server = await createServer({
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
const load = (id, file = 'index') => server.ssrLoadModule('/src/experiments/' + id + '/' + file + '.ts');
const run = (p, seconds, fps = 40) => {
  for (let i = 0; i < Math.round(seconds * fps); i++) p.advance(1 / fps);
};
const close = (a, b, epsilon = 1e-7) => assert.ok(Math.abs(a - b) < epsilon, a + ' ≠ ' + b);
function checkPivots(id, pivots) {
  // The optimizer can consolidate geometry. The animation still needs each
  // rigid root and its CAD pivot in the shipped, Y-up asset.
  const b = readFileSync(new URL('../public/models/' + id + '.glb', import.meta.url));
  const gltf = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12)));
  for (const [name, mm] of Object.entries(pivots)) {
    const n = gltf.nodes.find((n) => n.name === name);
    assert(n?.translation, id + ' missing pivot ' + name);
    mm.forEach((v, i) => close(n.translation[i] * 1000, v, 0.001));
  }
}

try {
  const { createElectroscopeExperiment } = await load('electroscope');
  const { createLedPolarityExperiment } = await load('led-polarity');
  const { createStaticElectricityExperiment } = await load('static-electricity');
  const { freeGap } = await load('static-electricity', 'physics');
  checkPivots('led-polarity', { battery_polarity_unit: [-80, 24.8, 51], switch_lever: [68, 27, 64] });
  checkPivots('electroscope', {
    moving_leaf_0: [-65.94, 91, -10],
    moving_leaf_1: [-64.06, 91, -10],
    moving_leaf_2: [64.06, 91, -10],
    moving_leaf_3: [65.94, 91, -10],
    moving_probe: [-65, 164, 14],
    moving_bridge: [0, 161, -10],
  });
  checkPivots('static-electricity', {
    moving_bob_0: [-26, 154, -12],
    moving_bob_1: [26, 154, -12],
    moving_cloth_0: [-82.5, 73.5, -12],
    moving_cloth_1: [82.5, 73.5, -12],
    moving_slide_0: [-104, 23, -12],
    moving_slide_1: [104, 23, -12],
  });
  for (const factory of [
    createLedPolarityExperiment,
    createElectroscopeExperiment,
    createStaticElectricityExperiment,
  ]) {
    const e = factory(),
      { physics: p, getState } = e.getDebugApi();
    assert.equal(e.getTelemetry().playing, false);
    assert.ok(!e.updatePhysics(1 / 60));
    const firstMicro = getState().micro;
    e.triggerAction('micro');
    assert.notEqual(getState().micro, firstMicro);
    e.togglePlay();
    e.setSpeed(0.2);
    run(p, 2);
    close(p.time, 0.4);
    e.setPlaying(false);
    const paused = getState();
    run(p, 2);
    assert.deepEqual(getState(), paused, 'pause');
    e.triggerSingleStep();
    assert.ok(!p.playing);
    assert.notDeepEqual(getState(), paused, 'single step');
    e.reset();
    assert.equal(getState().micro, firstMicro);
    close(p.time, 0);
    assert.equal(p.simSpeed, 1);
    assert.equal(e.getTelemetry().activeStage, 0);
    assert.equal(p.fault, 'normal');
    e.dispose();
  }

  const led = createLedPolarityExperiment(),
    lp = led.getDebugApi().physics;
  led.toggleSwitch();
  run(lp, 0.1);
  close(lp.current, 0);
  run(lp, 1);
  close(lp.current, 0.01);
  const forward = lp.depletion;
  assert.equal(lp.stage, 2);
  led.triggerAction('reverse');
  run(lp, 0.3);
  assert.ok(lp.exchanging);
  close(lp.current, 0);
  run(lp, 1);
  assert.ok(!lp.exchanging);
  close(lp.current, 0);
  assert.ok(lp.depletion > forward && lp.stage === 3);
  assert.equal(lp.advance(0.02), false, 'steady reverse must sleep');
  led.triggerAction('reverse');
  run(lp, 1);
  close(lp.current, 0.01);
  led.toggleSwitch();
  run(lp, 1);
  close(lp.current, 0);
  assert.equal(lp.advance(0.02), false);
  led.setFault('broken');
  led.toggleSwitch();
  run(lp, 1);
  close(lp.current, 0);
  led.reset();
  for (const stage of [1, 2, 0]) {
    led.triggerSingleStep();
    assert.equal(lp.stage, stage);
  }
  led.dispose();

  const meter = createElectroscopeExperiment(),
    mp = meter.getDebugApi().physics;
  for (const sign of [-1, 1]) {
    meter.reset();
    if (sign > 0) meter.triggerAction('polarity');
    meter.toggleSwitch();
    run(mp, 1);
    assert.ok(mp.leftAngle > 0 && !mp.contact && !mp.left && !mp.right, 'polarisation with no net charge');
    for (let i = 0; i < 180; i++) {
      mp.advance(1 / 60);
      close(mp.source + mp.left + mp.right, 12 * sign);
      if (!mp.contact && mp.time < 1.2) close(mp.left, 0);
      close(mp.right, 0);
    }
    assert.equal(mp.time, 4);
    assert.equal(mp.advance(0.02), false);
    const peak = mp.leftAngle;
    assert.ok(peak > 0.6);
    meter.triggerAction('bridge');
    for (let i = 0; i < 270; i++) {
      mp.advance(1 / 60);
      close(mp.source + mp.left + mp.right, 12 * sign);
      if (mp.time < 4.9) close(mp.right, 0);
      if (mp.time > 6.9) close(mp.right, 4 * sign);
      assert.ok(mp.rightAngle >= 0 && mp.rightAngle < 0.51);
    }
    assert.ok(!mp.connected && mp.leftAngle < peak);
    close(mp.rightAngle, mp.leftAngle);
    close(mp.left, 4 * sign);
    close(mp.right, 4 * sign);
  }
  for (const fault of ['neutral', 'insulator']) {
    meter.setFault(fault);
    meter.triggerAction('bridge');
    run(mp, 9);
    close(mp.right, 0);
    close(mp.left, fault === 'neutral' ? 0 : -8);
  }
  meter.dispose();

  const rubbing = createStaticElectricityExperiment(),
    rp = rubbing.getDebugApi().physics;
  let peak = 0;
  for (const pair of [
    [-1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    rubbing.toggleSwitch();
    run(rp, 0.6);
    close(rp.transfer, 0);
    run(rp, 1);
    assert.ok(rp.transfer > 0 && rp.transfer < 1);
    close(rp.padX, 41);
    for (let i = 0; i < 360; i++) {
      rp.advance(1 / 60);
      const { chargeL, chargeR, clothL, clothR } = rp.snapshot();
      close(chargeL + clothL, 0);
      close(chargeR + clothR, 0);
      if (rp.time <= 4.4) close(rp.angle, 0);
      assert.ok(freeGap(rp.angle) > 0, 'rods must not cross');
      const outerEdge = 26 + 108 * Math.sin(rp.angle) + 10 * Math.cos(rp.angle);
      peak = Math.max(peak, outerEdge);
      assert.ok(outerEdge <= 77.001 - rp.padX, 'cloth must clear rod');
    }
    assert.deepEqual([rp.chargeL, rp.chargeR], pair);
    const settled = rp.angle;
    assert.equal(Math.sign(settled), pair[0] * pair[1]);
    assert.equal(rp.advance(0.02), false);
    rubbing.toggleSwitch();
    run(rp, 8, 25);
    close(rp.angle, settled);
    rubbing.triggerAction('materials');
  }
  rubbing.setFault('damp');
  rubbing.toggleSwitch();
  run(rp, 8);
  close(rp.angle, 0);
  close(rp.transfer, 0);
  rubbing.dispose();
  console.log(
    'LED bias, detector charge conservation, two-rod gaps and three material pairs verified. Minimum post-release pad clearance (mm)',
    (77 - peak).toFixed(2),
  );
} finally {
  await server.close();
}
