// node scripts/test-joule.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

const server = await createServer({
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const close = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) <= tol, a + ' ≠ ' + b);

try {
  const { JoulePhysics, KIT } = await server.ssrLoadModule('/src/experiments/joule/physics.ts');
  // Every cubic of the displayed current path must coincide with a physical
  // cable. On the negative side of the bypass current travels end-to-start.
  const { leadPaths } = await server.ssrLoadModule('/src/experiments/joule/overlays.ts');
  const cables =
    (await readFile('assets/shared/sculta/joule-wires.sculta', 'utf8')) +
    (await readFile('assets/experiments/joule-current/model.sculta', 'utf8'));
  const paths = leadPaths(false);
  const curves = paths.flatMap(path => path.curves).filter(c => c.isCubicBezierCurve3);
  let count = 0;
  for (const match of cables.matchAll(/bezier\(\[(.*?)\]/g)) {
    const points = Array.from(match[1].matchAll(/\((.*?)\)/g), ([, xyz]) => {
      const [x, y, z] = xyz.split(',').map(Number);
      return [x / 1000, z / 1000, -y / 1000];
    });
    const fits = (list, curve) =>
      list.every((xyz, i) => xyz.every((v, j) => Math.abs(v - curve['v' + i].getComponent(j)) < 1e-8));
    assert.ok(
      curves.some(curve => fits(points, curve) || fits(points.toReversed(), curve)),
      match[1],
    );
    count++;
  }
  assert.equal(count, 11);
  assert.equal(curves.length, count);
  for (const [main, jar, outside, back] of [paths, leadPaths(true)]) {
    close(main.getPoint(1).distanceTo(jar.getPoint(0)), 0);
    close(jar.getPoint(0).distanceTo(outside.getPoint(0)), 0);
    close(jar.getPoint(1).distanceTo(outside.getPoint(1)), 0);
    close(jar.getPoint(1).distanceTo(back.getPoint(0)), 0);
  }
  for (const mode of ['current', 'resistance']) {
    const parallel = mode === 'current';
    const main = parallel ? 0.4 : 0.2;
    const branch = parallel ? 0.2 : 0;
    const q = [parallel ? 16 : 4, parallel ? 4 : 8];
    const p = new JoulePhysics(mode);
    assert.equal(p.update(1), false);
    assert.equal(p.switchClosed, false);
    assert.equal(p.closed, false);
    p.toggleSwitch();
    p.update(0.12);
    assert.ok(!p.closed && p.switchAngle > 0);
    close(p.heatLeft, 0);
    p.update(0.03);
    assert.ok(p.closed);
    close(p.elapsed, 0);
    close(p.currentLeft, main);
    close(p.currentRight, 0.2);
    close(p.currentShunt, branch);
    close(p.currentRight + p.currentShunt, main);
    close(p.currentLeft * 5 + p.currentRight * p.rightOhm, 3);
    p.update(2);
    p.setPlaying(false);
    assert.equal(p.update(3), false);
    close(p.elapsed, 2);
    p.toggleSwitch();
    p.update(6);
    assert.equal(p.closed, false);
    close(p.currentLeft, 0);
    close(p.elapsed, 2);
    p.toggleSwitch();
    p.update(3.15);
    close(p.elapsed, 5);
    close(p.heatLeft, q[0] / 4);
    close(p.heatRight, q[1] / 4);
    p.update(25);
    assert.equal(p.complete, true);
    assert.ok(!p.playing && !p.closed && !p.switchClosed);
    assert.equal(p.update(1), false);
    close(p.heatLeft, q[0]);
    close(p.heatRight, q[1]);
    close(p.heatShunt, parallel ? 4 : 0);
    close(p.heatShunt + p.heatRight + p.heatLeft, KIT.voltage * main * p.elapsed);
    for (const [d, energy] of [
      [p.riseLeft, p.heatLeft],
      [p.riseRight, p.heatRight],
    ]) {
      assert.ok(d > 0 && d < 30, 'keep both menisci in the printed scale');
      const pressure = KIT.pressurePa + (2 * KIT.waterWeightDensity * d) / 1000;
      const volume = KIT.gasVolumeM3 + (KIT.boreAreaM2 * d) / 1000;
      const temperature = KIT.ambientK + energy / KIT.heatCapacity;
      close((pressure * volume) / temperature, (KIT.pressurePa * KIT.gasVolumeM3) / KIT.ambientK);
    }
    for (const speed of [0.05, 0.1, 0.2, 0.5, 1]) {
      p.reset();
      p.setSpeed(speed);
      p.setPlaying(true);
      for (let frame = 0; frame < 600; frame++) p.update(1 / 60);
      close(p.elapsed, 10 * speed - 0.15);
      close(p.heatLeft, p.elapsed * main ** 2 * KIT.leftOhm);
    }
    p.reset();
    for (const [step, t] of [5, 10, 20].entries()) {
      p.singleStep();
      assert.equal(p.stage, step + 1);
      assert.equal(p.playing, false);
      close(p.elapsed, t);
      close(p.heatRight, (q[1] * t) / 20);
      p.update(0.2);
      close(p.elapsed, t);
    }
    p.singleStep();
    close(p.elapsed, 5);
    p.setFault('broken');
    p.toggleSwitch();
    p.update(10);
    assert.ok(p.switchClosed && !p.closed && !p.playing);
    close(p.heatRight + p.heatLeft, 0);
    assert.equal(p.update(1), false);
    p.setFault('vent');
    p.toggleSwitch();
    p.update(5);
    assert.ok(p.heatRight > 0 && p.riseRight === 0 && p.riseLeft > 0);
    if (parallel) {
      p.setFault('shunt-open');
      p.setPlaying(true);
      p.update(1);
      close(p.currentShunt, 0);
      close(p.currentLeft, 0.3);
      close(p.currentRight, 0.3);
      close(p.riseLeft, p.riseRight);
      close(p.heatLeft, p.heatRight);
    }
    p.reset();
    close(p.elapsed + p.heatLeft + p.heatRight + p.heatShunt, 0);
    assert.equal(p.fault, 'normal');

    const module = await server.ssrLoadModule('/src/experiments/joule-' + mode + '/index.ts');
    const exp = parallel ? module.createJouleCurrentExperiment() : module.createJouleResistanceExperiment();
    assert.equal(exp.meta.id, 'joule-' + mode);
    exp.triggerSingleStep();
    exp.syncVisuals(0, { showCurrent: true, showMagnet: false, morphValue: 0 });
    assert.ok(exp.getDebugApi().getState().arrows > 20);
    exp.toggleSwitch();
    exp.syncVisuals(0, { showCurrent: true, showMagnet: false, morphValue: 1 });
    assert.equal(exp.getDebugApi().getState().arrows, 0);
    exp.dispose();

    const bytes = await readFile('public/models/joule-' + mode + '.glb');
    const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    const required = name => {
      const node = gltf.nodes.find(n => n.name === name);
      assert.ok(node, 'missing ' + name);
      return node;
    };
    for (const side of ['left', 'right']) {
      for (const arm of ['air', 'open']) {
        const node = required('moving_' + side + '_' + arm);
        const x = (side === 'left' ? -1 : 1) * (arm === 'air' ? 0.03 : 0.01);
        close(node.translation[0], x);
        close(node.translation[1], KIT.bendMm / 1000);
        close(node.translation[2], -0.025);
      }
    }
    required('shared_scale');
    required('shared_glass');
    required('switch_lever');
    assert.equal(
      gltf.nodes.some(n => n.name === 'shared_shunt'),
      parallel,
    );
    console.log(exp.meta.id, '20 s →', ...q, 'J. Heat, circuit, control and pivot tests passed.');
  }
} finally {
  await server.close();
}
