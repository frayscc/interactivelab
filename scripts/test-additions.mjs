// Grade-nine extensions: drive the same experiments and delivered meshopt models as the classroom.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import validator from 'gltf-validator';
import { createServer } from 'vite';
import { sceneFor } from './load-classroom-kit.mjs';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const load = (path) => vite.ssrLoadModule('/src/experiments/' + path + '.ts');
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, a + ' ≠ ' + b);
const sync = (exp, morphValue = 0) =>
  exp.syncVisuals(0, { morphValue, showCurrent: true, showMagnet: false });

async function verify(id) {
  const bytes = await readFile('public/models/' + id + '.glb');
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0, id);
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const tris = doc.meshes
    .flatMap((m) => m.primitives)
    .reduce((s, p) => s + doc.accessors[p.indices ?? p.attributes.POSITION].count / 3, 0);
  assert.ok(bytes.length < 3_500_000 && tris <= 80_000, id);
  console.log(id, bytes.length, 'bytes', tris, 'triangles, validator clean');
}

async function heat() {
  const { createSpecificHeatExperiment } = await load('specific-heat/index');
  const { heatGraph } = await load('specific-heat/notebook');
  const exp = createSpecificHeatExperiment(),
    p = exp.getHeatLog();
  const { obj } = await sceneFor(exp);
  exp.triggerAction('comparison');
  assert.ok(p.automatic && p.equalRise);
  for (const t of [30, 60, 90, 100]) {
    exp.triggerSingleStep();
    sync(exp);
    assert.equal(p.elapsed, t);
  }
  const oilY = obj('moving_oil_column').scale.y;
  assert.equal(p.oil, 50);
  assert.equal(p.oilEnergy, 6000);
  assert.ok(p.water < 50 && p.enabled && !p.playing);
  assert.equal(exp.updatePhysics(1), false);
  exp.setPlaying(true);
  exp.updatePhysics(30);
  sync(exp);
  assert.deepEqual(
    p.records.map((r) => r.seconds),
    [0, 30, 60, 90, 100, 120, 150, 180, 210],
  );
  assert.equal(p.energy, 12600);
  assert.equal(p.water, 50);
  assert.equal(p.oilTime, 100);
  near(obj('moving_oil_column').scale.y, oilY);
  near(obj('moving_water_column').scale.y, oilY);
  assert.ok(p.done && !p.enabled && !p.playing && !sync(exp));
  assert.equal(heatGraph(p.records).match(/data-row=/g).length, 18);
  const svg = {};
  exp.syncDiagram(svg);
  assert.match(svg.innerHTML, /100\.0 s/);
  assert.match(svg.innerHTML, /12600 J/);
  const history = p.records;
  exp.triggerAction('comparison');
  assert.equal(p.records.length, 0);
  exp.triggerAction('sensor');
  exp.setSpeed(0.2);
  exp.setPlaying(true);
  exp.updatePhysics(15);
  assert.equal(p.elapsed, 30);
  exp.toggleSwitch();
  exp.updatePhysics(10);
  assert.equal(p.elapsed, 30);
  exp.toggleSwitch();
  exp.updatePhysics(100);
  assert.deepEqual(
    p.records.map((r) => r.seconds),
    [0, 30, 60, 90, 120, 150, 180, 210],
  );
  assert.equal(p.oil, 83);
  exp.triggerAction('comparison');
  assert.equal(p.records, history);
  exp.reset();
  exp.triggerSingleStep();
  assert.equal(history.length, 9);
  exp.dispose();
}

async function ink() {
  const { InkProfile } = await load('diffusion/ink');
  // Annulus volume ∝ (r+1)^2-r^2. Neither wall nor surface can leak dye.
  function depth(profile, t) {
    profile.seek(t);
    let mass = 0,
      second = 0;
    for (let z = 0; z < 50; z++)
      for (let r = 0; r < 24; r++) {
        const amount = profile.value(r, z) * (2 * r + 1);
        assert.ok(amount >= 0);
        mass += amount;
        second += amount * z * z;
      }
    near(mass, 1);
    return second;
  }
  const cold = new InkProfile(0),
    hot = new InkProfile(1);
  near(depth(cold, 1.25), depth(hot, 1.25));
  const first = depth(cold, 3);
  for (const t of [3, 5.5, 11, 16]) assert.ok(depth(cold, t) < depth(hot, t));
  near(first, depth(cold, 3));
  const { createDiffusionExperiment } = await load('diffusion/index');
  const exp = createDiffusionExperiment(),
    { obj } = await sceneFor(exp);
  const state = exp.getDebugApi().getState;
  assert.equal(obj('moving_ink_left').visible, false);
  exp.setSpeed(0.2);
  exp.triggerAction('temperature');
  sync(exp);
  assert.equal(exp.getTelemetry().simSpeed, 0.2);
  assert.ok(
    obj('moving_ink_left').visible && obj('moving_ink_right').visible && !obj('moving_solution').visible,
  );
  const drops = obj('moving_ink_drops'),
    y = drops.position.y;
  exp.setPlaying(true);
  exp.updatePhysics(5);
  sync(exp);
  assert.ok(drops.visible && drops.position.y < y);
  exp.setPlaying(false);
  exp.triggerSingleStep();
  sync(exp);
  near(state().elapsed, 1.25);
  assert.ok(!drops.visible);
  exp.toggleSwitch();
  sync(exp);
  assert.equal(state().particles, 288);
  exp.setPlaying(true);
  exp.updatePhysics(100);
  sync(exp);
  assert.ok(state().complete && !sync(exp));
  const opacity = [];
  const svg = {
    firstElementChild: {},
    querySelectorAll: () =>
      Array.from({ length: 100 }, (_, i) => ({ setAttribute: (_, v) => (opacity[i] = Number(v)) })),
  };
  exp.syncDiagram(svg);
  assert.match(svg.innerHTML, /60 ℃/);
  assert.ok(opacity[0] > opacity[50] && opacity[99] > opacity[49]);
  exp.reset();
  sync(exp);
  assert.ok(drops.visible && state().particles === 0);
  near(drops.position.y, y);
  exp.triggerAction('temperature');
  sync(exp);
  assert.ok(!obj('moving_ink_left').visible && obj('moving_solution').visible && !sync(exp));
  exp.dispose();
}

async function generator() {
  const { createAcGeneratorExperiment } = await load('ac-generator/index');
  const exp = createAcGeneratorExperiment(),
    p = exp.physics,
    { obj } = await sceneFor(exp);
  const frame = (ticks = 1) => {
    for (let i = 0; i < ticks; i++) exp.updatePhysics(1 / 100);
    sync(exp);
  };
  const visible = (name) => obj(name).children.every((child) => child.visible);
  assert.ok(visible('moving_lamp') && !visible('moving_galvanometer') && !visible('moving_diodes'));
  exp.triggerAction('load');
  sync(exp);
  assert.ok(visible('moving_pointer') && visible('schem_meter') && !visible('schem_load'));
  exp.triggerSingleStep();
  frame(100);
  assert.equal(p.theta, 0);
  assert.equal(p.current, 0.5);
  near(p.meter.pointerDeg, -23); // Brush A supplies the black terminal.
  exp.triggerAction('reverse');
  frame();
  assert.ok(p.current < 0 && p.meter.pointerDeg < 0); // Finite inertia.
  frame(99);
  near(p.meter.pointerDeg, 23);
  exp.triggerAction('drive');
  frame(100);
  assert.equal(p.meter.pointerDeg, 0);
  assert.equal(exp.updatePhysics(0.05), false);
  exp.triggerAction('drive');
  frame(25);
  assert.ok(p.meter.pointerDeg > 0 && obj('moving_pointer').quaternion.y < 0);
  near(obj('moving_galvanometer').rotation.z, 0);
  exp.toggleSwitch();
  frame(100);
  assert.equal(p.meter.pointerDeg, 0);
  exp.toggleSwitch();
  frame(20);
  exp.setPlaying(false);
  exp.triggerAction('load');
  sync(exp);
  assert.ok(!visible('moving_pointer') && visible('moving_diodes') && visible('schem_led'));
  assert.equal(p.meter.pointerDeg, 0);
  const check = (color) => {
    sync(exp);
    assert.equal(p.ledColor, color);
    for (const [name, id] of [
      ['red', 'r'],
      ['green', 'g'],
    ]) {
      for (const part of ['die', 'lens'])
        assert.equal(obj(id + '_' + part).material.emissiveIntensity > 0, name === color);
    }
    assert.equal(p.brightness, 0);
  };
  p.theta = 0;
  check('red');
  exp.triggerAction('reverse');
  check('green');
  p.theta = Math.PI / 2;
  check(null);
  near(p.emf, 0);
  p.theta = Math.acos(0.15);
  check(null);
  assert.ok(p.emf > 0);
  p.theta = Math.PI;
  check('red');
  exp.setFault('open');
  check(null);
  assert.ok(p.emf < 0);
  exp.setFault('jam');
  check(null);
  assert.equal(p.omega, 0);
  exp.setFault('normal');
  p.beginCrank();
  p.turnCrank(-0.1, 0.04);
  check('red');
  p.turnCrank(0.1, 0.04);
  check('green');
  p.endCrank();
  check(null);
  exp.triggerAction('load');
  sync(exp, 1);
  assert.ok(visible('schem_load') && !visible('schem_led') && !visible('schem_meter'));
  exp.reset();
  sync(exp);
  assert.equal(p.load, 'lamp');
  assert.equal(exp.updatePhysics(0.05), false);
  exp.dispose();
}

try {
  for (const id of ['specific-heat', 'diffusion', 'ac-generator']) await verify(id);
  await heat();
  await ink();
  await generator();
  console.log(
    'PASS E01 timed heating and sampling, E02 equal-dose diffusion, E10 generator loads and polarity',
  );
} finally {
  await vite.close();
}
