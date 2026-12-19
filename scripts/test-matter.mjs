// Fixed-step seeking, concentration conservation, clamp & load clearances,
// spring calibration, contact, pull-off and controls on an empty vessel.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
const eq = (x, y, tolerance = 1e-8) => assert.ok(Math.abs(x - y) < tolerance, x + ' ≠ ' + y);
try {
  const { MatterPhysics } = await server.ssrLoadModule('/src/experiments/matter/physics.ts');
  const { MicroParticles } = await server.ssrLoadModule('/src/experiments/matter/particles.ts');
  for (const [id, name] of [
    ['diffusion', 'createDiffusionExperiment'],
    ['lead-cohesion', 'createLeadCohesionExperiment'],
    ['water-adhesion', 'createWaterAdhesionExperiment'],
  ]) {
    const component = await server.ssrLoadModule('/src/experiments/' + id + '/index.ts');
    const exp = component[name]();
    const api = exp.getDebugApi();
    const p = api.physics;
    assert.equal(exp.meta.id, id);
    assert.equal(exp.getTelemetry().playing, false);
    assert.equal(exp.updatePhysics(0.5), false);
    exp.toggleSwitch();
    assert.equal(exp.getTelemetry().switchClosed, true);
    exp.togglePlay();
    exp.setSpeed(0.05);
    for (let i = 0; i < 300; i++) exp.updatePhysics(1 / 60);
    eq(p.elapsed, 0.25);
    exp.togglePlay();
    exp.updatePhysics(1);
    eq(p.elapsed, 0.25);
    exp.reset();
    assert.equal(p.elapsed, 0);
    assert.equal(exp.getTelemetry().switchClosed, false);
    for (const stage of [1, 2, 3, 3]) {
      exp.triggerSingleStep();
      assert.equal(p.stage, stage);
      assert.equal(p.playing, false);
    }
    assert.ok(p.complete);
    exp.togglePlay();
    assert.equal(p.elapsed, 0);
    assert.ok(p.playing);
    exp.updatePhysics(60);
    assert.ok(!p.playing && p.complete);
    exp.dispose();
  }
  const d = new MatterPhysics('diffusion');
  const particles = new MicroParticles('diffusion');
  particles.sync(d, true);
  const first = particles.mesh.instanceMatrix.array.slice();
  assert.equal(particles.mesh.count, 464);
  d.setPlaying(true);
  for (let i = 0; i < 160; i++) {
    d.update(0.1);
    assert.ok(d.separator === 1 || d.upperJarDrop === 0);
    if (!d.open) eq(d.gasMix, 0);
    for (const medium of ['solid', 'liquid', 'gas']) {
      let previous = 1;
      for (let j = -50; j <= 50; j++) {
        const c = d.concentration(j / 50, medium);
        assert.ok(c >= 0 && c <= 1 && c <= previous + 0.0001);
        eq(d.concentration(-j / 50, medium) + c, 1);
        previous = c;
      }
    }
    assert.ok(d.gasMix >= d.liquidMix && d.liquidMix >= d.solidMix);
    particles.sync(d, true);
    const atoms = particles.mesh.instanceMatrix.array;
    for (let n = 0; n < 320; n++) {
      const j = n * 16 + 12;
      const liquid = n < 160;
      const x = atoms[j] * 1000 - (liquid ? 0 : 87);
      const depth = atoms[j + 2] * 1000;
      const z = atoms[j + 1] * 1000 - (liquid ? 72 : 72.5);
      assert.ok(Math.hypot(x, depth) + 1.3 < 17.6);
      if (!d.open) assert.equal(z > 0, n % 2 === 1, 'no transport through a barrier');
    }
  }
  for (let start = 0; start < 320; start += 160) {
    const positions = particles.mesh.instanceMatrix.array;
    let mixed = 0;
    for (let i = start; i < start + 160; i++) {
      const dz = positions[i * 16 + 13] * 1000 - (start === 0 ? 72 : 72.5);
      if (dz > 0 !== (i % 2 === 1)) mixed++;
    }
    assert.ok(mixed > 48 && mixed < 112, 'particles mix both ways');
  }
  assert.ok(d.concentration(0.95, 'solid') < 0.00001);
  assert.ok(d.concentration(0.01, 'solid') > 0.3);
  eq(d.concentration(0.9, 'gas'), 0.5, 0.005);
  eq(d.concentration(0.9, 'liquid'), 0.5, 0.005);
  d.reset();
  particles.sync(d, true);
  assert.deepEqual(particles.mesh.instanceMatrix.array, first, 'reset restores the same initial positions');
  particles.dispose();

  const lead = new MatterPhysics('lead-cohesion');
  for (const fault of ['normal', 'dirty']) {
    lead.setFault(fault);
    lead.setPlaying(true);
    for (let i = 0; i < 16000; i++) {
      lead.update(1 / 1600);
      const armHeight = Math.hypot(21, 6.6) * Math.sin(Math.atan2(6.6, 21) + lead.scissorRotation);
      eq(23 - lead.trayDrop / 2 - armHeight - 0.6, 15.8);
      eq(23 - lead.trayDrop / 2 + armHeight + 0.6, 30.2 - lead.trayDrop);
      // Left edge of the abrasive assembly passes the cylinder. The 9 mm
      // opening can never close until the entire lap has left that gap.
      if (lead.lap + 28.5 > 47 - 11.5) eq(lead.slugLift, 0);
      if (lead.massTravel > 0) {
        assert.ok(lead.bonded);
        eq(lead.forkLift, 0);
        eq(lead.slugLift, 9);
        // 3 mm radius bail goes over the hook tip while sliding into place.
        if (lead.massTravel < 87) assert.ok(65 - 3 > 50 + lead.slugLift + 2.2);
        assert.ok(44 - lead.massDrop < 40 + lead.slugLift - 2);
      }
      if (lead.loaded) {
        eq(lead.massTravel, 87);
        eq(65 - lead.massDrop - 3, 40 + lead.slugLift + 2);
        assert.ok(lead.trayDrop > lead.massDrop);
      }
    }
    if (fault === 'normal') {
      assert.ok(lead.loaded);
      eq(lead.trayDrop - lead.massDrop, 2);
    } else {
      assert.ok(!lead.loaded && !lead.bonded);
      eq(lead.slugLift, 0);
    }
  }
  const water = new MatterPhysics('water-adhesion');
  for (const fault of ['normal', 'dry']) {
    water.setFault(fault);
    water.setPlaying(true);
    let min = 1,
      max = 0;
    for (let i = 0; i < 16000; i++) {
      water.update(1 / 1600);
      eq(140 + water.plateTravel, 164 + water.crosshead - 60 * water.force);
      assert.ok(60 + water.plateTravel >= 42);
      if (water.contact) eq(60 + water.plateTravel, 42 + water.film);
      if (water.elapsed > 7.25) min = Math.min(min, water.force);
      max = Math.max(max, water.force);
    }
    eq(max, fault === 'normal' ? 0.56 : 0.4);
    assert.equal(min < 0.39, fault === 'normal');
    eq(water.force, 0.4);
    eq(water.plateTravel, 0);
  }
  console.log('Matter labs: transport, load clearance, scale response, dry/dirty controls and replay passed.');
} finally {
  await server.close();
}
