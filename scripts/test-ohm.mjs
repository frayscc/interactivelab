// Regression for the two control-of-variables experiments. No WebGL required.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as T from 'three';

const server = await createServer({
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const close = (actual, expected, tolerance = 1e-9) =>
  assert(Math.abs(actual - expected) < tolerance, actual + ' ≠ ' + expected);
const advance = (exp, seconds = 1.5, fps = 60) => {
  const n = Math.ceil(seconds * fps);
  for (let i = 0; i < n; i++) exp.updatePhysics(seconds / n);
};

// Read the actual exported positions. A reversed axis or a pivot in local
// coordinates can otherwise pass every circuit test while misreading both dials.
async function verifyDials(exp) {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read('public/models/' + exp.meta.id + '.glb');
  const node = n => {
    const pos = n.getMesh()?.listPrimitives()[0].getAttribute('POSITION');
    const o = pos ? new T.Mesh(new T.BufferGeometry(), new T.MeshStandardMaterial()) : new T.Group();
    if (pos) {
      o.geometry.setAttribute('position', new T.BufferAttribute(pos.getArray(), 3, pos.getNormalized()));
      if (n.getName() === 'load_value') o.material.map = new T.Texture();
    }
    o.name = n.getName();
    o.position.fromArray(n.getTranslation());
    o.quaternion.fromArray(n.getRotation());
    o.scale.fromArray(n.getScale());
    for (const child of n.listChildren()) o.add(node(child));
    return o;
  };
  const model = new T.Group();
  for (const root of doc.getRoot().listScenes()[0].listChildren()) model.add(node(root));
  const scene = new T.Scene();
  const noop = () => {};
  let drag;
  await exp.mount({
    scene, loadGltf: async () => model, disposeGltf: noop, requestRender: noop,
    invalidateShadows: noop, registerFadeBuckets: noop, useClassroomStudio: noop,
    setSwitchHitbox: noop, setLabels: noop, setPickableMeshes: noop,
    setDragHandle: spec => { drag = spec; },
  });
  const theta = 27 * Math.PI / 180;
  const up = new T.Vector3(0, Math.sin(theta), -Math.cos(theta));
  const normal = new T.Vector3(0, Math.cos(theta), Math.sin(theta));
  const verify = (name, x, reading) => {
    const pivot = model.getObjectByName('moving_' + name).position;
    close(pivot.x, x, 1e-6);
    close(pivot.y, 0.043 - 0.017 * up.y + 0.00144 * normal.y, 1e-6);
    close(pivot.z, -0.041 - 0.017 * up.z + 0.00144 * normal.z, 1e-6);
    const pointer = model.getObjectByName(name + '_pointer');
    const points = pointer.geometry.getAttribute('position');
    const tip = new T.Vector3();
    for (let i = 0; i < points.count; i++) {
      const v = new T.Vector3().fromBufferAttribute(points, i).applyMatrix4(pointer.matrixWorld).sub(pivot);
      if (v.lengthSq() > tip.lengthSq()) tip.copy(v);
      // Card at -1.44 mm, glazing at +2.56 mm from the axle.
      assert(Math.abs(v.dot(normal)) < 0.00045);
    }
    close(tip.length(), 0.0366, 0.00003);
    close(Math.atan2(tip.x, tip.dot(up)) * 180 / Math.PI, -46 + 92 * reading, 0.02);
  };
  exp.toggleSwitch();
  const arrows = scene.children.find(item => item.isInstancedMesh);
  assert(arrows, 'missing current overlay');
  for (const t of [0, 0.42, 0.8, 1]) {
    drag.onChange(t);
    advance(exp);
    exp.syncVisuals(0, { morphValue: 0, showCurrent: true, showMagnet: false });
    scene.updateMatrixWorld(true);
    const reading = exp.getReading();
    verify('current', -0.006, reading.current / 0.6);
    verify('voltage', -0.090, reading.voltage / 3);
    for (const part of ['rheostat_wiper', 'schem_rheostat_wiper'])
      close(model.getObjectByName(part).position.x, 0.0045 + 0.027 * t);
    for (const morphValue of [0, 1]) {
      exp.syncVisuals(0, { morphValue, showCurrent: true, showMagnet: false });
      assert(arrows.visible);
      const matrix = new T.Matrix4();
      let entering = 0;
      for (let i = 0; i < arrows.count; i++) {
        arrows.getMatrixAt(i, matrix);
        assert(matrix.elements.every(Number.isFinite));
        const point = new T.Vector3().setFromMatrixPosition(matrix);
        const direction = new T.Vector3().setFromMatrixColumn(matrix, 1);
        // Through the series resistor the conventional current always travels right to left.
        if (Math.abs(point.z - 0.043) < 1e-5 && point.x > -0.099 && point.x < -0.066) {
          assert(direction.x < -0.95, 'backwards arrow on resistance coil');
          entering++;
        }
      }
      assert(entering > 0);
    }
  }
  exp.toggleSwitch();
  advance(exp);
  exp.syncVisuals(0, { morphValue: 0, showCurrent: true, showMagnet: false });
  scene.updateMatrixWorld(true);
  verify('voltage', -0.090, 0);
  verify('current', -0.006, 0);
  assert(!arrows.visible);
  exp.dispose();
  assert.equal(scene.children.length, 0);
}
try {
  const load = id => server.ssrLoadModule('/src/experiments/' + id + '/index.ts');
  const { createCurrentVoltageExperiment } = await load('current-voltage');
  const { createCurrentResistanceExperiment } = await load('current-resistance');

  for (const factory of [createCurrentVoltageExperiment, createCurrentResistanceExperiment]) {
    await verifyDials(factory());
    const exp = factory();
    const { physics: p } = exp.getDebugApi();
    assert(!p.closed);
    assert(exp.getReading().issue);
    close(p.wiperX, 4.5);
    exp.toggleSwitch();
    advance(exp, 0.10);
    assert(p.switchClosed && !p.closed && p.switchAngle > 0 && p.switchAngle < 0.96);
    close(p.current, 0);
    advance(exp, 0.10);
    assert(p.closed && !p.steady);
    assert(p.ammeter.deflection > 0 && p.ammeter.deflection < p.current / 0.6);
    assert(exp.getReading().issue);
    exp.setPlaying(false);
    const frozen = exp.getDebugApi().getState();
    advance(exp);
    assert.deepEqual(exp.getDebugApi().getState(), frozen);
    exp.togglePlay();
    advance(exp);
    assert(p.steady);
    close(p.ammeter.deflection, p.current / 0.6);
    close(p.voltmeter.deflection, p.voltage / 3);
    const series = p.current;
    exp.setFault('volt-open');
    advance(exp);
    close(p.current, series);
    close(p.voltmeter.deflection, 0);
    assert(exp.getReading().issue);
    exp.setFault('broken');
    assert(!p.closed && p.switchClosed);
    advance(exp);
    close(p.ammeter.deflection, 0);
    exp.setFault('normal');
    advance(exp);
    close(p.current, series);
    exp.toggleSwitch();
    close(p.current, 0);
    advance(exp, 0.04);
    assert(p.ammeter.deflection > 0 && p.ammeter.deflection < series / 0.6);
    advance(exp);
    assert(!p.playing && p.steady && !exp.updatePhysics(0.04));
    close(p.ammeter.deflection, 0);
    exp.reset();
    assert(!p.playing && p.rheostat === 50 && !p.switchClosed && p.fault === 'normal');
    exp.triggerSingleStep();
    advance(exp);
    assert(p.closed && !p.playing && p.steady);
    exp.triggerSingleStep();
    advance(exp);
    assert(!p.playing && !p.issue);
    close(p.rheostat, p.constantVoltage ? 5 : 20);
    exp.setSliderValue('rheostat', NaN);
    close(p.rheostat, p.constantVoltage ? 5 : 20);
    exp.dispose();
  }
  const iu = createCurrentVoltageExperiment();
  iu.setPlaying(true);
  for (const [r, u] of [[50, 0.5], [20, 1], [10, 1.5], [5, 2], [2, 2.5], [0, 3]]) {
    iu.setSliderValue('rheostat', r);
    advance(iu);
    const reading = iu.getReading();
    assert.equal(reading.issue, '');
    close(reading.voltage, u);
    close(reading.current, u / 10);
    close(reading.resistance, 10);
  }
  close(iu.getDebugApi().physics.wiperX, 31.5);
  for (const [speed, fps] of [[0.05, 30], [0.1, 60], [0.2, 60], [1, 30], [2, 120]]) {
    iu.reset();
    iu.setSpeed(speed);
    iu.toggleSwitch();
    advance(iu, 0.25 / speed, fps);
    const test = iu.getDebugApi().getState();
    iu.reset();
    iu.toggleSwitch();
    advance(iu, 0.25);
    assert.deepEqual(iu.getDebugApi().getState(), test);
  }
  const ir = createCurrentResistanceExperiment();
  for (const r of [5, 10, 15, 20, 25]) {
    assert(!ir.getTelemetry().switchClosed);
    ir.toggleSwitch();
    advance(ir);
    assert(ir.getReading().issue);
    ir.setSliderValue('rheostat', r - 0.1);
    advance(ir);
    assert(ir.getReading().issue);
    ir.setSliderValue('rheostat', r);
    assert(ir.getReading().issue);
    advance(ir);
    const reading = ir.getReading();
    assert.equal(reading.issue, '');
    close(reading.resistance, r);
    close(reading.voltage, 1.5);
    close(reading.current, 1.5 / r);
    ir.triggerAction('replace');
    advance(ir);
    close(ir.getDebugApi().physics.rheostat, 50);
  }
  ir.triggerAction('balance');
  advance(ir, 0.32);
  const sliding = ir.getDebugApi().physics.rheostat;
  assert(sliding < 50 && sliding > 5 && ir.getReading().issue);
  ir.setPlaying(false);
  advance(ir);
  close(ir.getDebugApi().physics.rheostat, sliding);
  ir.togglePlay();
  advance(ir);
  close(ir.getReading().resistance, 5);
  close(ir.getReading().current, 0.3);
  assert.equal(ir.getReading().issue, '');
  ir.dispose();
  iu.dispose();
  console.log('Ohm bench OK · 6 voltages, 5 loads, damping, faults, pause/step/reset, 5 speeds, GLB pointers and current arrows.');
} finally {
  await server.close();
}
