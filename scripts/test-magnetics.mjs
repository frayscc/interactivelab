import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as T from 'three';

const server = await createServer({
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
const close = (x, y, epsilon = 1e-7) => assert(Math.abs(x - y) < epsilon, x + ' ≠ ' + y);
const run = (p, duration, fps = 50) => {
  for (let i = 0; i < Math.round(duration * fps); i++) p.advance(1 / fps);
};

try {
  const root = '/src/experiments/magnetics/';
  const { MagneticPhysics, COMPASSES } = await server.ssrLoadModule(root + 'physics.ts');
  const { helix } = await server.ssrLoadModule(root + 'overlays.ts');
  const { fieldMeta } = await server.ssrLoadModule(root + 'meta.ts');
  const { createOerstedExperiment } = await server.ssrLoadModule('/src/experiments/oersted/index.ts');
  const { createSolenoidFieldExperiment } = await server.ssrLoadModule(
    '/src/experiments/solenoid-field/index.ts',
  );
  const { createAmpereRuleExperiment } = await server.ssrLoadModule('/src/experiments/ampere-rule/index.ts');

  for (const make of [createOerstedExperiment, createSolenoidFieldExperiment, createAmpereRuleExperiment]) {
    const e = make(),
      p = e.getDebugApi().physics;
    assert(!e.getTelemetry().playing);
    assert(!e.updatePhysics(0.02));
    e.toggleSwitch();
    run(p, 0.08);
    assert.equal(p.current, 0, 'open jaw must not conduct');
    run(p, 4);
    assert.equal(p.current, 1);
    assert(!p.advance(0.03, false), 'settled with current arrows hidden');
    e.togglePlay();
    const paused = JSON.stringify(e.getDebugApi().getState());
    run(p, 1);
    assert.equal(JSON.stringify(e.getDebugApi().getState()), paused);
    e.togglePlay();
    e.triggerAction('reverse');
    run(p, 0.4);
    assert(p.exchanging);
    assert.equal(p.current, 0);
    run(p, 2);
    assert.equal(p.current, -1);
    e.toggleSwitch();
    run(p, 4);
    assert(!e.updatePhysics(0.02), 'must stop when released');
    assert.equal(p.visibleGrip, 0);
    for (const n of p.needles) close(n.angle, 0);
    for (const f of e.meta.faults.slice(1)) {
      e.reset();
      e.setFault(f.id);
      e.toggleSwitch();
      run(p, 3);
      if (f.id === 'broken') {
        assert.equal(p.current, 0);
        assert.equal(p.visibleGrip, 0);
      } else {
        assert.equal(p.current, 1);
        for (const n of p.needles) close(n.angle, 0);
      }
      e.setFault('normal');
      run(p, 4);
      assert.equal(p.current, 1);
      if (p.needles.length) assert(Math.abs(p.needles[0].angle) > 0.1);
    }
    e.reset();
    assert.equal(p.current, 0);
    for (let i = 1; i <= 3; i++) {
      e.triggerSingleStep();
      assert.equal(p.stage, i === 3 && p.needles.length ? 0 : i);
      assert(!p.playing);
      assert(!e.updatePhysics(0.02));
    }
    e.dispose();
  }

  for (const speed of [0.05, 0.1, 0.2, 0.5, 1]) {
    const a = new MagneticPhysics('oersted');
    a.setPlaying(true);
    a.simSpeed = speed;
    run(a, 0.3 / speed);
    const n = a.needles[0];
    assert(n.speed > 0 && n.angle > 0 && n.angle < n.target);
    run(a, 2 / speed);
    close(n.angle, Math.atan(1.85));
    a.act('reverse');
    run(a, 3 / speed);
    close(n.angle, -Math.atan(1.85));
  }
  for (const winding of [1, -1])
    for (const polarity of [1, -1]) {
      const expected = winding * polarity;
      const p = new MagneticPhysics('solenoid-field');
      const hand = new MagneticPhysics('ampere-rule');
      for (const item of [p, hand]) {
        if (winding < 0) item.act('wind');
        if (polarity < 0) item.act('reverse');
        item.setPlaying(true);
        run(item, 5);
        assert.equal(item.north, expected);
        assert(item.revealPoles);
      }
      // Confirm independently from a front-facing CAD tangent: positive
      // Sculta Z is upwards. The right hand's four fingers go DOWN for +X.
      for (const id of ['solenoid-field', 'ampere-rule']) {
        const curve = helix(id, winding);
        const front = winding === 1 ? 18 : 6;
        const dz = curve[front + 1].y - curve[front - 1].y;
        assert.equal(Math.sign(dz * polarity), -expected);
        close(curve[0].x, -0.076);
        close(curve.at(-1).x, 0.076);
        close(curve.at(-1).z, curve[0].z);
      }
      // At both axial ends the field points along N. Along both flanks it
      // points back towards S. At the four corners verify transverse signs.
      for (const [i, [x, y]] of COMPASSES.entries()) {
        const a = p.needles[i].angle;
        assert.equal(Math.sign(-Math.sin(a)), Math.abs(x) > 86 ? expected : -expected);
        if (Math.abs(x) === 94) assert.equal(Math.sign(Math.cos(a)), Math.sign(x) * expected);
      }
      close(hand.visibleGrip, 1);
      hand.act('hand');
      close(hand.visibleGrip, 0);
      hand.act('replay');
      assert(!hand.revealPoles);
      run(hand, 1);
      assert(hand.visibleGrip > 0 && hand.visibleGrip < 0.5);
      hand.toggleSwitch();
      assert(!hand.revealPoles);
      assert.equal(hand.visibleGrip, 0);
    }
  // A slower display cannot change the trajectory in simulation time.
  const atRate = (fps) => {
    const p = new MagneticPhysics('solenoid-field');
    p.setPlaying(true);
    run(p, 0.4, fps);
    return p.needles.map((n) => n.angle);
  };
  const at30 = atRate(30),
    at120 = atRate(120);
  at30.forEach((angle, i) => close(angle, at120[i], 0.009));

  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const v = new T.Vector3(),
    d = new T.Vector3(),
    xyz = [];
  for (const id of ['oersted', 'solenoid-field', 'ampere-rule', 'ampere-rule-hand']) {
    const hand = id.endsWith('-hand');
    const meta = fieldMeta(hand ? 'ampere-rule' : id);
    const [lo, hi] = meta.overviewBounds;
    const view = meta.cameraPresets[0];
    const camera = new T.PerspectiveCamera(34, 16 / 9, 0.005, 4);
    camera.position.fromArray(view.pos);
    camera.lookAt(...view.target);
    camera.updateMatrixWorld();
    const model = await io.read('public/models/' + id + '.glb');
    let top = Infinity,
      bottom = -Infinity;
    // Projection is fractional-linear along every morph segment, hence
    // testing all keyframes covers intermediate grip poses as well.
    for (const node of model.getRoot().listNodes()) {
      const transform = new T.Matrix4().fromArray(node.getWorldMatrix());
      for (const prim of node.getMesh()?.listPrimitives() ?? []) {
        const pos = prim.getAttribute('POSITION');
        for (const frame of [null, ...prim.listTargets()]) {
          const offset = frame?.getAttribute('POSITION');
          for (let i = 0; i < pos.getCount(); i++) {
            v.fromArray(pos.getElement(i, xyz));
            if (offset) v.add(d.fromArray(offset.getElement(i, xyz)));
            v.applyMatrix4(transform);
            if (hand) v.y += 0.13;
            for (let k = 0; k < (hand ? 2 : 1); k++) {
              d.copy(v);
              if (k) {
                d.x *= -1;
                d.z *= -1;
              }
              const row = (1 - d.project(camera).y) / 2;
              top = Math.min(top, row);
              bottom = Math.max(bottom, row);
            }
          }
        }
      }
    }
    assert(top >= lo && bottom <= hi, id + ' out of overview ' + [top, bottom]);
  }
  console.log(
    'Field experiments: straight wire, ten needles, four right-hand cases, faults, single steps, idle and GLB framing passed.',
  );
} finally {
  await server.close();
}
