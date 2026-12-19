import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { Vector3, Box3, ShaderLib } from 'three';
import { sceneFor } from './load-classroom-kit.mjs';

// Only the spark sprite texture needs a canvas in this CPU transform test.
const noop = () => {};
const context = {
  createRadialGradient: () => ({ addColorStop: noop }),
  fillRect: noop,
  beginPath: noop,
  moveTo: noop,
  lineTo: noop,
  stroke: noop,
};
const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const sync = (exp) => exp.syncVisuals(0, { morphValue: 0, showCurrent: true, showMagnet: false });
const load = (id) => vite.ssrLoadModule('/src/experiments/' + id + '/index.ts');
const eq = (a, b, eps = 1e-6) => assert(Math.abs(a - b) < eps, a + ' vs ' + b);
try {
  const { createSpecificHeatExperiment } = await load('specific-heat');
  const trial = createSpecificHeatExperiment();
  const { obj } = await sceneFor(trial);
  // The studio arrives asynchronously. Its PCSS filter must not replace the
  // beaker's Fresnel highlights when a student opens the reading preset.
  const { softenReceiver } = await vite.ssrLoadModule('/src/core/ClassroomLighting.ts');
  const wall = obj('oil_glass').material;
  const liquid = obj('oil_liquid').material;
  softenReceiver(wall);
  softenReceiver(liquid);
  assert.notEqual(wall.customProgramCacheKey(), liquid.customProgramCacheKey());
  const shader = { ...ShaderLib.standard };
  wall.onBeforeCompile(shader, null);
  assert.match(shader.vertexShader, /wallHeight =/);
  assert.match(shader.fragmentShader, /smoothstep\(.094, .096, wallHeight\)/);
  assert.doesNotMatch(shader.fragmentShader, /#include <shadowmap_pars_fragment>/);
  for (let i = 0; i <= 7; i++) {
    if (i) trial.triggerSingleStep();
    sync(trial);
    const r = trial.getHeatReading();
    eq(r.seconds, 30 * i);
    for (const fluid of ['water', 'oil']) {
      const b = new Box3().setFromObject(obj('moving_' + fluid + '_column'), true);
      eq(b.min.y, 0.039);
      eq(b.max.y, 0.044 + r[fluid] * 0.001, 2e-5);
    }
  }
  trial.dispose();
  console.log('Both thermometer menisci match the notebook at 8 trial times');
  const { Engine } = await load('four-stroke-engine');
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  for (const pair of [false, true]) {
    if (pair && process.argv.includes('--single')) continue;
    const exp = new Engine(pair);
    const { obj } = await sceneFor(exp);
    for (let a = 0; a < 720; a += 0.5) {
      exp.setSliderValue('angle', a);
      sync(exp);
      for (const id of pair ? ['g', 'd'] : ['g']) {
        const group = (part) => obj('moving_' + id + '_' + part);
        const pin = group('crank').localToWorld(new Vector3(0, 0.018, 0));
        const foot = group('rod').localToWorld(new Vector3());
        const wrist = group('rod').localToWorld(new Vector3(0, 0.054, 0));
        const piston = group('piston').localToWorld(new Vector3());
        eq(pin.distanceTo(foot), 0);
        eq(wrist.distanceTo(piston), 0);
        eq(piston.x, pair ? (id === 'g' ? -0.063 : 0.063) : 0);
        const charge = new Box3().setFromObject(group('gas'), true);
        eq(charge.min.y, piston.y + 0.01, 2e-5);
        for (const v of ['in', 'out']) {
          const valve = group(v).position;
          assert(valve.y - piston.y > 0.011);
          const seat = group(v + '_spring').localToWorld(new Vector3(0, 0.014, 0));
          eq(seat.y, valve.y + 0.035);
        }
      }
    }
    exp.dispose();
    console.log('Verified 1440 GLB engine poses', exp.meta.id);
  }
} finally {
  delete globalThis.document;
  await vite.close();
}
