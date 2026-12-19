// npm run assets:all -- --exp electromagnetic-induction
// node scripts/test-induction.mjs
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';

const server = await createServer({
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const close = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a - b) < epsilon, `${a} ≠ ${b}`);
try {
  const src = '/src/experiments/electromagnetic-induction/';
  const { InductionPhysics, INDUCTION } = await server.ssrLoadModule(src + 'physics.ts');
  const { cableBow } = await server.ssrLoadModule(src + 'topology.ts');
  const { createElectromagneticInductionExperiment } = await server.ssrLoadModule(src + 'index.ts');
  const advance = (p, seconds) => {
    const steps = Math.ceil(seconds * 60);
    for (let i = 0; i < steps; i++) p.update(seconds / steps);
  };
  const p = new InductionPhysics();
  const peak = (INDUCTION.halfStrokeX * Math.PI) / 2;
  const emf = 0.24 * 0.032 * peak;
  const imax = (1000 * emf) / 40;
  // Waiting for a student costs no frames. The free drag must be two-dimensional
  // and emf depends only on the component perpendicular to B and the rod.
  assert.equal(p.motion, 'free');
  assert.equal(p.playing, false);
  assert.equal(p.update(0.04), false);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    p.reset();
    p.drag(0.5 + x * 0.08, 0.5 + z * 0.15);
    advance(p, 0.025);
    assert.equal(Math.sign(p.vx), x);
    assert.equal(Math.sign(p.vz), z);
    close(p.vx / p.vz, (x * 2.88) / (z * 2.55));
    close(p.currentUA, p.vx * 0.24 * 0.032 * 1000 / 40);
    assert.equal(p.stage, x === 1 ? 1 : 2);
    advance(p, 1);
    close(p.x, x * 2.88);
    close(p.z, z * 2.55);
    assert.equal(p.update(0.04), false);
    close(p.pointerDeg, 0);
  }
  p.reset();
  p.drag(0.5, 1);
  advance(p, 0.04);
  assert.ok(p.vz > 0);
  close(p.currentUA, 0);
  close(p.pointerDeg, 0);
  p.setMotion('across');
  const z0 = p.z;
  p.drag(1, 0);
  advance(p, 0.03);
  assert.ok(p.vx > 0);
  close(p.z, z0);
  p.setMotion('along');
  const x0 = p.x;
  p.drag(0, 1);
  advance(p, 0.04);
  assert.ok(p.vz < 0);
  close(p.x, x0);
  close(p.emfMv, 0);
  close(p.currentUA, 0);
  p.reset();
  p.drag(0.9, 0.9);
  advance(p, 0.025);
  const rising = p.pointerDeg;
  assert.ok(rising > 0 && rising < 15);
  advance(p, 0.075);
  assert.ok(p.pointerDeg > rising && p.pointerDeg <= INDUCTION.maxAngleDeg);
  advance(p, 0.2);
  close(p.currentUA, 0);
  assert.ok(p.pointerDeg > 1);
  advance(p, 0.1);
  assert.ok(p.pointerDeg < 0 && p.pointerDeg > -3); // slight damped overshoot
  advance(p, 0.6);
  close(p.pointerDeg, 0);
  assert.equal(p.update(0.04), false);
  // One full back and forth: current changes sign with vx and is zero
  // at BOTH turning points. Compare slow motion using physical time.
  const readings = [];
  for (const speed of [2, 1, 0.2, 0.1, 0.05]) {
    p.reset();
    p.setSpeed(speed);
    p.setPlaying(true);
    close(p.simSpeed, speed);
    let quarter = 0;
    for (const [x, v, stage] of [
      [18, 0, 0],
      [0, -peak, 2],
      [-18, 0, 0],
      [0, peak, 1],
    ]) {
      advance(p, 1 / speed);
      close(p.x, x);
      close(p.vx, v);
      close(p.emfMv, v * 0.24 * 0.032);
      close(p.currentUA, (1000 * p.emfMv) / 40);
      assert.equal(p.stage, stage);
      // The needle lags the current at a reversal. Fixed physical time
      // produces the same mechanical response at each playback speed.
      if (v === 0) assert.ok(p.pointerDeg * x > 0 && Math.abs(p.pointerDeg) < 3);
      else assert.ok(p.pointerDeg * v > 0 && Math.abs(p.pointerDeg) > 16);
      if (speed === 2) readings.push(p.pointerDeg);
      else close(p.pointerDeg, readings[quarter]);
      quarter++;
    }
  }
  // A whole turn may end a few ulps short of 2π. The next quarter must
  // still stop at +X rather than waiting forever for an unreachable 450°.
  for (const drive of [0.5, 0.8, 1]) {
    p.reset();
    p.setSlider('drive', drive);
    p.setPlaying(true);
    advance(p, 4 / drive);
    p.singleStep();
    advance(p, 1.1 / drive);
    assert.equal(p.playing, false);
    close(p.x, 18);
  }
  // Single-step snapshots freeze a complete physical state, not a moving
  // wire with an asynchronously zeroed pointer.
  p.reset();
  for (const [stage, i] of [
    [0, 0],
    [2, -imax],
    [0, 0],
    [1, imax],
  ]) {
    p.singleStep();
    advance(p, 1.2);
    assert.equal(p.playing, false);
    assert.equal(p.stage, stage);
    close(p.currentUA, i);
    const elapsed = p.elapsed;
    const pointerDeg = p.pointerDeg;
    advance(p, 0.3);
    close(p.elapsed, elapsed);
    close(p.pointerDeg, pointerDeg);
  }
  const right = p.pointerDeg;
  p.toggleSwitch();
  advance(p, 0.04);
  assert.equal(p.closed, false);
  close(p.currentUA, 0);
  assert.ok(p.pointerDeg > 0 && p.pointerDeg < right);
  advance(p, 0.9);
  close(p.pointerDeg, 0);
  close(p.emfMv, emf);
  close(p.switchAngle, INDUCTION.openAngle);
  p.toggleSwitch();
  advance(p, 1);
  assert.equal(p.closed, true);
  const steady = imax * INDUCTION.maxAngleDeg / INDUCTION.fullScaleUA;
  close(p.pointerDeg, steady);
  p.flip();
  advance(p, 0.4);
  assert.equal(p.exchanging, true);
  close(p.currentUA, 0);
  advance(p, 1.4);
  close(p.pointerDeg, -steady);
  p.setSlider('field', 0.5);
  close(p.currentUA, -imax * 0.5);
  p.setSlider('field', 0);
  close(p.currentUA, 0);
  assert.equal(p.stage, -1);
  p.setSlider('field', 1);
  p.setFault('broken');
  assert.equal(p.closed, false);
  close(p.emfMv, -emf);
  close(p.currentUA, 0);
  p.setFault('stuck');
  close(p.currentUA, -imax);
  close(p.pointerDeg, 0);
  p.setFault('normal');
  advance(p, 1.0);
  close(p.pointerDeg, -steady);
  p.setPlaying(true);
  p.setMotion('along');
  assert.equal(p.playing, true);
  advance(p, 0.8);
  assert.ok(Math.abs(p.vz) > 0);
  close(p.emfMv, 0);
  close(p.pointerDeg, 0);
  p.setMotion('across');
  advance(p, 0.1);
  assert.ok(p.vx > 0 && p.vz === 0);
  p.startDrag(); // Taking hold stops the drive, even before the first move
  assert.equal(p.playing, false);
  for (const strength of [0, 0.5, 1, 1.5]) {
    p.setSlider('field', strength);
    advance(p, 0.5);
    close(p.currentUA, 0);
    close(p.velocity, 0);
  }
  p.reset();
  p.setSlider('drive', 1.5);
  p.setPlaying(true);
  advance(p, 4 / 1.5);
  close(p.currentUA, imax * 1.5 * Math.cos((p.elapsed * 1.5 * Math.PI) / 2));
  p.reset();
  p.drag(0);
  advance(p, 0.1);
  assert.ok(p.currentUA < 0);
  advance(p, 0.3);
  close(p.x, -18);
  close(p.currentUA, 0);
  p.drag(1);
  advance(p, 0.1);
  assert.ok(p.currentUA > 0);
  advance(p, 1.1);
  close(p.x, 18);
  close(p.currentUA, 0);
  assert.equal(p.update(0.04), false);

  // Swept jacket length on the entire combined X/Z stroke. Sample more
  // densely than the 40-section CAD tube for an independent bound.
  function length(x, z) {
    const bow = cableBow(x, z);
    const curve = new THREE.CubicBezierCurve3(
      new THREE.Vector3(-9, -26, 25.5),
      new THREE.Vector3(-9, -60 - bow, 25.5),
      new THREE.Vector3(-54 + x, -62 - bow, 46 + z),
      new THREE.Vector3(-54 + x, -30.4, 46 + z),
    );
    return curve.getLength();
  }
  const rest = length(0, 0);
  for (let x = -18; x <= 18; x += 1) for (const z of [-8.5, 0, 8.5]) close(length(x, z), rest, 0.025);
  // Decode the actual meshopt GLB and mount its physical groups without
  // requiring DOM image decoders or a WebGL context. Probe the two sleeves.
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read('public/models/electromagnetic-induction.glb');
  const load = n => {
    const prim = n.getMesh()?.listPrimitives()[0];
    const o = prim
      ? new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial())
      : new THREE.Group();
    if (prim) {
      for (const name of ['position', 'normal', 'tangent']) {
        const src = prim.getAttribute(name.toUpperCase());
        if (src)
          o.geometry.setAttribute(
            name,
            new THREE.BufferAttribute(src.getArray(), src.getElementSize(), src.getNormalized()),
          );
      }
    }
    o.name = n.getName();
    o.position.fromArray(n.getTranslation());
    o.quaternion.fromArray(n.getRotation());
    o.scale.fromArray(n.getScale());
    for (const c of n.listChildren()) o.add(load(c));
    return o;
  };
  const model = new THREE.Group();
  for (const n of doc.getRoot().listScenes()[0].listChildren()) model.add(load(n));
  const exp = createElectromagneticInductionExperiment();
  const noop = () => {};
  let drag;
  const scene = new THREE.Scene();
  await exp.mount({
    scene,
    loadGltf: async () => model,
    disposeGltf: noop,
    requestRender: noop,
    invalidateShadows: noop,
    registerFadeBuckets: noop,
    useClassroomStudio: noop,
    setSwitchHitbox: noop,
    setLabels: noop,
    setPickableMeshes: noop,
    setDragHandle: spec => {
      drag = spec;
    },
  });
  const sync = frames => {
    for (let i = 0; i < frames; i++) {
      exp.updatePhysics(1 / 60);
      exp.syncVisuals(1 / 60, { morphValue: i / frames, showCurrent: true, showMagnet: true });
    }
    scene.updateMatrixWorld(true);
  };
  const state = exp.getDebugApi().getState;
  close(
    model.getObjectByName('moving_pointer').position.y,
    0.052 - 0.017 * Math.sin((32 * Math.PI) / 180),
    1e-6,
  );
  const probes = ['wire_flex_a', 'wire_flex_b'].map(name => {
    const mesh = model.getObjectByName(name);
    const attr = mesh.geometry.attributes.position;
    const point = i => new THREE.Vector3().fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld);
    const samples = Array.from({ length: attr.count }, (_, i) => point(i));
    const moving = samples.findIndex(
      v => Math.abs(v.y - 0.046) < 0.0011 && Math.abs(Math.abs(v.z + 0.008) - 0.0384) < 0.0001,
    );
    const fixed = samples.findIndex(
      v => Math.abs(v.y - 0.0255) < 0.0011 && Math.abs(Math.abs(v.z + 0.008) - 0.034) < 0.0001,
    );
    assert.ok(moving >= 0 && fixed >= 0);
    return () => {
      const delta = point(moving).sub(samples[moving]);
      close(delta.x, state().x * 0.001, 1e-6);
      close(delta.y, state().z * 0.001, 1e-6);
      close(point(fixed).distanceTo(samples[fixed]), 0, 1e-6);
      for (const kind of ['normal', 'tangent']) {
        const a = mesh.geometry.getAttribute(kind);
        for (let i = 0; i < a.count; i += 13)
          close(new THREE.Vector3().fromBufferAttribute(a, i).length(), 1, 0.02);
      }
    };
  });
  assert.equal(drag.secondaryAxis.axisDir.y, 1);
  for (const [t,u] of [[0, 0], [1, 1], [0, 1], [1, 0]]) {
    drag.onStart();
    drag.onChange(t, u);
    sync(75);
    close(state().x, (2 * t - 1) * 18);
    close(state().z, (2 * u - 1) * 8.5);
    for (const check of probes) check();
    assert.equal(exp.getTelemetry().hasActiveVisuals, false);
  }
  for (const [axis, id] of [['x', 'across'], ['y', 'along']]) {
    exp.triggerAction(id);
    assert.equal(drag.componentId, 'rod');
    close(drag.axisDir[axis], 1);
    assert.equal(drag.secondaryAxis, undefined);
    for (const t of [1, 0, 0.44]) {
      drag.onChange(t);
      sync(75);
      for (const check of probes) check();
      assert.equal(exp.getTelemetry().hasActiveVisuals, false);
    }
  }
  const parts = new Map();
  const svg = {
    set innerHTML(raw) {
      for (const [, part] of raw.matchAll(/data-part="([^"]+)"/g)) {
        parts.set(part, {
          dataset: { part },
          style: {},
          setAttribute(key, value) {
            this[key] = value;
          },
        });
      }
      this.firstChild = true;
    },
    querySelectorAll() {
      return [...parts.values()];
    },
  };
  const checkDirection = positive => {
    exp.syncDiagram(svg);
    assert.equal(parts.get('flow').textContent, positive ? 'a → b' : 'b → a');
    assert.equal(parts.get('away').style.display, positive ? '' : 'none');
    assert.equal(parts.get('toward').style.display, positive ? 'none' : '');
    assert.equal(parts.get('needle').transform, 'rotate(' + state().pointerDeg + ' 320 105)');
    // On the active bar T.z decreases from the front a end to the rear b end.
    let marks = 0;
    const transform = new THREE.Matrix4();
    scene.traverse(o => {
      if (!o.isInstancedMesh || !o.visible || o.count !== 32) return;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, transform);
        const at = new THREE.Vector3().setFromMatrixPosition(transform);
        if (Math.abs(at.x - (-54 + state().x) / 1000) > 1e-5 || Math.abs(at.z + 0.008) > 0.024) continue;
        const v = new THREE.Vector3().setFromMatrixColumn(transform, 1);
        close(v.z, positive ? -1 : 1);
        marks++;
      }
    });
    assert.ok(marks > 0);
  };
  exp.reset();
  drag.onChange(0.56, 0.56);
  sync(2);
  checkDirection(true);
  const { vx, vz } = state();
  assert.equal(parts.get('motion').transform, 'rotate(' + Math.atan2(-vz, vx) * 180 / Math.PI + ' 0 0)');
  assert.equal(parts.get('direction').textContent, '斜向切割');
  let arrowCount = 0;
  scene.traverse(o => {
    if (!o.isInstancedMesh || !o.visible || o.count !== 2) return;
    const matrix = new THREE.Matrix4();
    o.getMatrixAt(0, matrix);
    const direction = new THREE.Vector3().setFromMatrixColumn(matrix, 1);
    close(direction.x / direction.y, vx / vz, 1e-5);
    arrowCount++;
  });
  assert.equal(arrowCount, 1);
  exp.reset();
  exp.togglePlay();
  sync(30);
  checkDirection(true);
  assert.ok(state().currentUA > 0 && model.getObjectByName('moving_pointer').quaternion.y < 0);
  exp.triggerAction('flip-magnet');
  sync(75);
  checkDirection(false);
  assert.ok(state().currentUA < 0 && model.getObjectByName('moving_pointer').quaternion.y > 0);
  exp.dispose();
  assert.equal(scene.children.length, 0);
  console.log(
    'PASS electromagnetic-induction · free/axis drag, split velocity, damped needle, pause, 5 speeds, 4 stops, open/closed, reversal, field, faults, GLB leads, arrows',
  );
} finally {
  await server.close();
}
