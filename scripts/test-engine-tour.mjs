import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createServer } from 'vite';
import { sceneFor } from './load-classroom-kit.mjs';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const load = (file) => vite.ssrLoadModule('/src/experiments/four-stroke-engine/' + file + '.ts');
const near = (a, b) => assert(Math.abs(a - b) < 1e-6, a + ' vs ' + b);
const origin = (node) => node.localToWorld(new Vector3());
const aligned = (a, b) => near(a.distanceTo(b), 0);

try {
  const { TourClock } = await load('tour');
  for (const fps of [24, 30, 60, 144]) {
    for (const speed of [1, 0.5, 0.2, 0.1, 0.05]) {
      const clock = new TourClock();
      clock.playing = true;
      for (let n = 0; n < fps; n++) clock.advance(1 / fps, speed);
      near(clock.time, speed);
      clock.playing = false;
      assert.equal(clock.advance(1, speed), false);
      near(clock.time, speed);
      for (const [i, stop] of [0, 2.5, 5.3, 7.5, 10, 13, 15].entries()) {
        if (i) clock.step();
        else clock.goTo(0);
        near(clock.time, stop);
        assert.equal(clock.active, stop < 15);
        assert(!clock.playing);
      }
      clock.goTo(3);
      assert.equal(clock.index, 3);
      clock.seek(-1);
      assert.equal(clock.time, 0);
    }
  }

  // Only the spark marker needs a canvas. The pivots come from both shipped GLBs.
  const { createFourStrokeEngineExperiment } = await load('index');
  const noop = () => {};
  const ctx = {
    createRadialGradient: () => ({ addColorStop: noop }),
    fillRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
  };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  const exp = createFourStrokeEngineExperiment();
  const { scene, obj } = await sceneFor(exp);
  const sync = () => exp.syncVisuals(0, { morphValue: 0, showCurrent: true, showMagnet: false });
  const tour = exp.introduction;
  assert(tour?.active);
  const get = (key) => scene.getObjectByName('moving_engine_' + key);
  const body = get('crank').parent;
  const bench = obj('moving_g_crank').parent;
  assert(body.visible && !bench.visible);
  assert.equal(sync(), false);

  // Faded geometry must not write depth or leave a shadow over the exposed mechanism.
  const checkLayer = (id, expected) => {
    const part = body.getObjectByName(id);
    let surfaces = 0;
    part.traverse((mesh) => {
      if (!mesh.isMesh) return;
      surfaces++;
      assert.equal(mesh.visible, expected !== 'hidden', id);
      if (expected !== 'solid') {
        assert(!mesh.castShadow && !mesh.material.depthWrite, id);
        if (expected === 'ghost') {
          assert(mesh.material.transparent && mesh.material.opacity > 0 && mesh.material.opacity < 1, id);
        }
      } else {
        assert.equal(mesh.material.opacity, 1, id);
        assert(mesh.castShadow && mesh.material.depthWrite, id);
      }
    });
    assert(surfaces, id);
  };
  const car = 'realistic_car_body';
  const block = 'realistic_engine_block';
  for (const [i, outer, inner] of [
    [0, 'solid', 'solid'],
    [1, 'ghost', 'solid'],
    [2, 'hidden', 'solid'],
    [3, 'hidden', 'ghost'],
    [4, 'hidden', 'hidden'],
    [5, 'hidden', 'hidden'],
  ]) {
    if (i) exp.triggerSingleStep();
    sync();
    assert.equal(exp.getTelemetry().activeStage, i);
    checkLayer(car, outer);
    checkLayer(block, inner);
    for (const name of ['damper', 'pump', 'alt']) checkLayer('moving_accessory_' + name, inner);
    checkLayer('moving_section_window', i === 5 ? 'ghost' : 'hidden');
    checkLayer('moving_engine_piston_1', 'solid');
    checkLayer('moving_engine_piston_2', i === 5 ? 'hidden' : 'solid');
  }

  // Sample both revolutions in world coordinates while the camera, scale and yaw change.
  const cylinders = [1, 2, 3, 4].map((n) => ({
    shaft: get(n === 1 ? 'throw_1' : 'crank'),
    rod: get('rod_' + n),
    piston: get('piston_' + n),
    pin: new Vector3((n - 2.5) * 0.096, n === 1 || n === 4 ? 0.045 : -0.045, 0),
  }));
  for (let step = 0; step <= 1440; step++) {
    tour.seek((5.3 + (7.7 * step) / 1440) / 15);
    sync();
    const crank = get('crank').rotation.x;
    const spin = (id) => scene.getObjectByName('moving_accessory_' + id).rotation.x;
    near(spin('pump'), crank);
    near(spin('damper'), crank);
    near(spin('alt') * 32, 55 * crank);
    const heights = cylinders.map(({ shaft, rod, piston, pin }) => {
      aligned(shaft.localToWorld(pin.clone()), origin(rod));
      aligned(rod.localToWorld(new Vector3(0, 0.135, 0)), origin(piston));
      near(piston.position.x, pin.x);
      near(piston.position.z, 1.32);
      return piston.position.y;
    });
    near(heights[0], heights[3]);
    near(heights[1], heights[2]);
    near(heights[0] - heights[1], 0.09 * Math.cos((tour.angle * Math.PI) / 180));
  }
  near(tour.time, 13);
  near(tour.angle, 720);
  const checkHandoff = () => {
    aligned(origin(cylinders[0].rod), origin(obj('moving_g_rod')));
    aligned(origin(cylinders[0].piston), origin(obj('moving_g_piston')));
  };
  checkHandoff();
  exp.setPlaying(true);
  for (let i = 0; i < 60; i++) {
    exp.updatePhysics(1 / 30);
    sync();
    checkHandoff();
    const wall = origin(scene.getObjectByName('moving_section_window'));
    if (wall.x > 1e-6) assert(wall.z > 0.046 * 0.4, 'Front sleeve must lift clear before translation');
  }
  assert(!tour.active && !body.visible && bench.visible);
  assert(exp.getTelemetry().playing);
  exp.updatePhysics(1);
  sync();
  near(exp.getDebugApi().getState().angle, 90);
  exp.triggerAction('tour');
  sync();
  assert(tour.active && body.visible && !bench.visible);
  assert(!exp.getTelemetry().playing);
  tour.seek(0.95);
  sync();
  assert(body.visible && bench.visible);
  exp.reset();
  sync();
  assert(body.visible && !bench.visible);
  checkLayer(car, 'solid');
  checkLayer(block, 'solid');
  near(tour.time, 0);
  exp.triggerAction('tour');
  sync();
  assert(!tour.active && !body.visible && bench.visible);
  assert(!exp.getTelemetry().playing);
  checkHandoff();
  exp.dispose();
  assert(!body.parent && !bench.parent);
  console.log(
    'Engine tour verified at 4 frame rates, 5 speeds and 1441 inline-four poses including cutaway handoff',
  );
} finally {
  delete globalThis.document;
  await vite.close();
}
