// Verify the animated transforms against the released meshopt geometry.
import assert from 'node:assert/strict';
import { Box3 } from 'three';
import { createServer } from 'vite';
import { sceneFor } from './load-classroom-kit.mjs';

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
const eq = (a, b, epsilon = 0.03) => assert(Math.abs(a - b) < epsilon, a + ' vs ' + b + ' mm');
const sync = (exp) => exp.syncVisuals(0, { morphValue: 0, showCurrent: false, showMagnet: false });
async function fixture(id, name) {
  const factory = (await vite.ssrLoadModule('/src/experiments/' + id + '/index.ts'))[name];
  const exp = factory();
  const { obj } = await sceneFor(exp);
  const box = (name) => {
    obj(name).updateWorldMatrix(true, true);
    const b = new Box3().setFromObject(obj(name), true);
    b.min.multiplyScalar(1000);
    b.max.multiplyScalar(1000);
    return b;
  };
  const p = exp.getDebugApi().physics;
  exp.setPlaying(true);
  const frame = (dt) => {
    exp.updatePhysics(dt);
    sync(exp);
  };
  return { box, exp, p, frame, obj };
}
try {
  if (!process.argv.includes('--water')) {
    const { box, exp, p, frame } = await fixture('diffusion', 'createDiffusionExperiment');
    eq(box('column_clear').min.y, box('column_blue').max.y);
    for (let i = 0; i < 128; i++) {
      const red = box('red_gas'),
        air = box('air_gas'),
        stop = box('separator');
      eq(air.min.y - red.max.y, 2 - p.upperJarDrop);
      if (p.upperJarDrop === 0) {
        eq(red.max.y, stop.min.y);
        eq(air.min.y, stop.max.y);
      } else assert(stop.max.z < -23);
      frame(1 / 100);
    }
    exp.dispose();
    console.log('Diffusion: both jar mouths seat after the separator clears the neck');
  }
  // Prepare a canvas stub for the optional micrographic lens. No pixels are
  // used in these checks: browser captures cover actual drawing and lighting.
  const noop = () => {};
  const ink = { createRadialGradient: () => ({ addColorStop: noop }), beginPath: noop, arc: noop, fill: noop };
  globalThis.document = { createElement: () => ({ getContext: () => ink }) };
  {
    const { box, exp, p, frame, obj } = await fixture('water-adhesion', 'createWaterAdhesionExperiment');
    for (let i = 0; i <= 400; i++) {
      const needle = box('needle'),
        dial = box('dial_card'),
        glass = box('plate');
      eq((needle.min.y + needle.max.y) / 2, dial.max.y - 14 - 60 * p.force);
      eq(glass.max.y, box('sucker').min.y);
      eq(box('spring').max.y, 174 + p.crosshead + 0.54 * (1 + p.extension / 33), 0.05);
      if (obj('moving_film').visible) {
        const bridge = box('meniscus');
        eq(bridge.min.y, 42);
        eq(bridge.max.y, glass.min.y);
      }
      frame(0.025);
    }
    exp.dispose();
    console.log('Water: 401 plate, liquid bridge, needle and dial poses agree');
  }
  if (!process.argv.includes('--water') && !process.argv.includes('--skip-lead')) {
    const { box, exp, p, frame } = await fixture('lead-cohesion', 'createLeadCohesionExperiment');
    for (let i = 0; i <= 400; i++) {
      const tray = box('moving_tray'),
        weight = box('mass_body'),
        elevator = box('moving_carriage');
      const lap = box('moving_lap'),
        fork = box('fork_slide'),
        neck = box('lower_seat');
      eq(box('moving_arm').max.x, lap.min.x);
      eq(box('upper_slug').min.y - box('lower_slug').max.y, 9 - p.slugLift);
      // The plate is 3 mm thick. Its hexagonal boss passes through the fork slot.
      const supportGap = neck.max.y - 3 - (fork.max.y - 6);
      eq(supportGap, p.slugLift - p.forkLift);
      eq(elevator.min.y, 15);
      for (const side of ['moving_front', 'moving_rear']) {
        const arm = box(side);
        eq(arm.max.y, tray.min.y);
        eq(arm.min.y, elevator.max.y);
      }
      eq(tray.max.y - weight.min.y, p.massDrop - p.trayDrop);
      if (p.loaded) {
        eq(supportGap, 9);
        eq(weight.max.y - 6, box('hook').min.y + 4, 0.1);
      }
      frame(0.025);
    }
    exp.dispose();
    console.log('Lead: 401 lap, sample, scissor, weight and hook poses agree');
  }
} finally {
  delete globalThis.document;
  await vite.close();
}
