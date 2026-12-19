import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { sceneFor } from './load-classroom-kit.mjs';
import * as T from 'three';

const server = await createServer({
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const close = (a, b, t = 1e-8) => assert(Number.isFinite(a) && Math.abs(a - b) <= t, a + ' != ' + b);
function run(exp, seconds, rate = 60) {
  const n = Math.ceil(seconds * rate);
  for (let i = 0; i < n; i++) exp.updatePhysics(seconds / n);
}
const ssr = (id) => server.ssrLoadModule('/src/experiments/' + id + '/index.ts');
const state = (exp) => exp.getDebugApi().getState();
const sync = (exp, morphValue = 0) =>
  exp.syncVisuals(0, { morphValue, showCurrent: true, showMagnet: false });

// Measure the actual compressed mesh, including glTF's quantization transform.
function center(mesh) {
  mesh.updateWorldMatrix(true, false);
  const pos = mesh.geometry.getAttribute('position');
  const vertices = new T.Box3();
  for (let i = 0; i < pos.count; i++)
    vertices.expandByPoint(new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
  return vertices.getCenter(new T.Vector3());
}

try {
  const { createPotentiometerExperiment } = await ssr('potentiometer');
  const { createResistanceBoxExperiment } = await ssr('resistance-box');
  const { createFuelGaugeExperiment } = await ssr('fuel-gauge');
  const pot = createPotentiometerExperiment();
  // Verify that the applied audio gain follows the voltage divider and that
  // mute, an open wiper and pause actually silence the transport.
  const samples = [];
  const follow = pot.audio.sync.bind(pot.audio);
  pot.audio.sync = (...args) => {
    samples.push(args);
    return follow(...args);
  };
  close(state(pot).gain, 0);
  pot.toggleSwitch();
  for (const volume of [0, 25, 50, 75, 100]) {
    pot.setSliderValue('volume', volume);
    close(state(pot).rAW + state(pot).rWB, 10000);
    close(state(pot).gain, volume / 100);
    assert.equal(samples.at(-1)[0], 'music');
    close(samples.at(-1)[3], volume / 100);
    assert.equal(samples.at(-1)[5], true);
    close(state(pot).angle, Math.PI * (0.75 - (1.5 * volume) / 100));
  }
  pot.setFault('open');
  close(samples.at(-1)[3], 0);
  assert.equal(samples.at(-1)[5], true);
  close(state(pot).gain, 0);
  pot.setFault('normal');
  close(state(pot).gain, 1);
  pot.setSpeed(0.2);
  run(pot, 1);
  close(state(pot).time, 0.2);
  pot.togglePlay();
  close(samples.at(-1)[3], 0);
  assert.equal(samples.at(-1)[5], false);
  run(pot, 1);
  close(state(pot).time, 0.2);
  pot.triggerSingleStep();
  assert(!state(pot).playing);
  close(state(pot).level, 0);
  pot.toggleSwitch();
  close(state(pot).time, 0);
  pot.reset();

  const box = createResistanceBoxExperiment();
  close(state(box).resistance, 2093);
  box.triggerAction('zero');
  run(box, 1);
  close(state(box).resistance, 0);
  for (const [i, mult] of [1000, 100, 10, 1].entries()) {
    for (let n = 0; n < 10; n++) {
      box.setSliderValue('digit', n);
      run(box, 0.9);
      close(state(box).resistance, 9 * [0, 1000, 1100, 1110][i] + n * mult);
    }
    box.triggerAction('next');
  }
  close(state(box).resistance, 9999);
  box.onComponentClick('unit');
  run(box, 1);
  close(state(box).resistance, 9990);
  box.setFault('broken');
  assert.equal(state(box).resistance, null);
  box.reset();
  box.toggleSwitch();
  assert.equal(state(box).switchClosed, true);
  for (const expected of [2000, 2000, 2090, 2093]) {
    box.triggerSingleStep();
    run(box, 1);
    close(state(box).resistance, expected);
  }
  box.togglePlay();
  run(box, 6);
  close(state(box).resistance, 2093);
  assert(!state(box).playing);
  box.reset();

  const fuel = createFuelGaugeExperiment();
  close(state(fuel).current, 0);
  fuel.toggleSwitch();
  run(fuel, 0.17);
  assert(state(fuel).read > 0 && state(fuel).read < 0.2);
  run(fuel, 1);
  close(state(fuel).read, 0.2);
  let last = 0;
  for (let level = 0; level <= 100; level++) {
    fuel.setSliderValue('level', level);
    run(fuel, 0.85, 30);
    const s = state(fuel);
    assert(s.steady && s.current > last);
    last = s.current;
    close(s.read, s.current);
    close(s.current * (5 + s.r), 3);
    close(s.z, 112 - 64 * Math.sin(s.theta) - 64);
    close(s.floatX, -32 - 64 * Math.cos(s.theta));
    assert(Math.abs(s.floatX + 96) + 12.5 < 29.5);
    assert(s.z >= 23 && s.z <= 72);
    if (level === 0) close(s.read, 0.12);
  }
  close(state(fuel).read, 0.6);
  fuel.triggerAction('drain');
  run(fuel, 0.85);
  const frozen = state(fuel).level;
  fuel.setPlaying(false);
  run(fuel, 1);
  close(state(fuel).level, frozen);
  fuel.setPlaying(true);
  run(fuel, 4);
  close(state(fuel).read, 0.12);
  fuel.setFault('broken');
  run(fuel, 1);
  close(state(fuel).read, 0);
  fuel.setFault('normal');
  run(fuel, 1);
  close(state(fuel).read, 0.12);
  fuel.toggleSwitch();
  run(fuel, 1);
  close(state(fuel).read, 0);
  assert(!fuel.updatePhysics(1 / 30));
  fuel.reset();
  fuel.triggerSingleStep();
  run(fuel, 1);
  close(state(fuel).read, 0.2);
  fuel.triggerSingleStep();
  run(fuel, 2);
  close(state(fuel).read, 0.12);
  fuel.reset();
  fuel.setSpeed(0.2);
  fuel.toggleSwitch();
  run(fuel, 0.4);
  assert(state(fuel).angle > 0);
  fuel.reset();

  // Also exercise real optimized pivot frames and drag coordinates.
  if (!process.argv.includes('--physics-only')) {
    const { drag, obj } = await sceneFor(pot);
    pot.setSliderValue('volume', 50);
    const ray = (x, z) => new T.Ray(new T.Vector3(x, 0.2, z), new T.Vector3(0, -1, 0));
    drag.onStart(ray(-0.067, -0.037));
    drag.onMove(ray(-0.05, -0.02));
    sync(pot, 1);
    assert.equal(state(pot).level, 83);
    close(obj('moving_wiper').rotation.y, obj('moving_knob').rotation.y);
    close(obj('moving_wiper').position.x, -0.067, 1e-6);
    assert(state(pot).cutaway);
    assert(!obj('realistic_cables').visible);
    for (const volume of [0, 25, 50, 75, 100]) {
      pot.setSliderValue('volume', volume);
      sync(pot, 1);
      const pointer = center(obj('pot_line')).sub(obj('moving_knob').position);
      const contacts = center(obj('pot_contacts')).sub(obj('moving_wiper').position);
      const rotation = state(pot).angle;
      close(pointer.x, -0.007 * Math.sin(rotation), 1e-5);
      close(pointer.z, -0.007 * Math.cos(rotation), 1e-5);
      close(contacts.x, -0.02025 * Math.sin(rotation), 1e-5);
      close(contacts.z, -0.02025 * Math.cos(rotation), 1e-5);
    }
    sync(pot, 0.5);
    assert(obj('realistic_cables').visible);

    const b = await sceneFor(box);
    const parts = ['kilo', 'hundred', 'ten', 'unit'];
    box.toggleSwitch();
    sync(box);
    assert(!b.obj('moving_lid').visible);
    for (const [i, id] of parts.entries()) {
      const wheel = b.obj('moving_' + id + '_wheel');
      const arm = b.obj('moving_' + id + '_arm');
      close(wheel.position.distanceTo(arm.position), 0);
      close(wheel.rotation.y, arm.rotation.y);
      close(arm.rotation.y, (Math.PI * state(box).digits[i]) / 5);
      const brush = center(b.obj(id + '_brush')).sub(arm.position);
      close(brush.x, 0.019 * Math.sin(arm.rotation.y), 1e-5);
      close(brush.z, 0.019 * Math.cos(arm.rotation.y), 1e-5);
      const geo = b.obj('shared_' + id).children[0].geometry;
      const colors = geo.getAttribute('color');
      assert(colors && colors.count > 20);
      const active = Array.from(colors.array).filter((v) => v < 0.05).length;
      close(active / colors.count, state(box).digits[i] / 9, 0.01);
    }
    sync(box, 1);
    box.toggleSwitch();
    sync(box, 1);
    assert(b.obj('moving_lid').visible);
    sync(box, 0);
    assert(b.obj('moving_lid').visible);
    const f = await sceneFor(fuel);
    const flow = f.scene.children.find((o) => o.isInstancedMesh);
    assert(!flow.visible);
    fuel.toggleSwitch();
    for (const v of [0, 0.5, 1]) {
      f.drag.onChange(v);
      run(fuel, 1);
      for (const morph of [0, 1]) {
        sync(fuel, morph);
        f.scene.updateMatrixWorld(true);
        const stem = f.obj('moving_float'),
          arm = f.obj('moving_sender');
        const hole = arm.localToWorld(new T.Vector3(-0.064, 0, 0));
        close(hole.x, stem.position.x, 1e-6);
        close(hole.y, stem.position.y + 0.064, 1e-6);
        const brush = center(f.obj('sender_brush'));
        close(brush.y, 0.112 + 0.045 * Math.sin(state(fuel).theta), 1e-5);
        close(brush.x, -0.032 + 0.045 * Math.cos(state(fuel).theta), 1e-5);
        close(f.obj('moving_liquid').scale.y * 0.032 + 0.016, stem.position.y, 1e-6);
        assert(flow.visible && flow.instanceMatrix.array.every(Number.isFinite));
      }
    }
    fuel.toggleSwitch();
    run(fuel, 1);
    sync(fuel);
    assert(!flow.visible);
    assert(!sync(fuel));
    console.log('Shipped dial, slider, liquid, lever and chevron tests passed');
  }
  for (const exp of [pot, box, fuel]) {
    const svg = { setAttribute() {} };
    exp.syncDiagram(svg);
    assert(!/NaN|undefined/.test(svg.innerHTML));
    exp.dispose();
  }
  console.log('Potentiometer, four decades, 101 fuel levels, faults and pause/reset passed');
} finally {
  await server.close();
}
