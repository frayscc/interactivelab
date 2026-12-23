// SSR regression of the three classroom experiments that share the studio.
// For real WebGL, see the separate browser tests. No display or GPU here.
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
const dt = 1 / 60;
function run(seconds, callback) {
  for (let n = 0; n < Math.round(seconds / dt); n++) callback(dt);
}
try {
  const load = (id, module) => vite.ssrLoadModule('/src/experiments/' + id + '/' + module + '.ts');
  const { RelayPhysics } = await load('electromagnetic-relay', 'physics');
  const { FAULT_DEFINITIONS } = await load('electromagnetic-relay', 'topology');
  const { AmpereForcePhysics } = await load('ampere-force', 'physics');
  const { AMPERE_DIMENSIONS } = await load('ampere-force', 'topology');
  const { CoilPhysics } = await load('coil-in-magnetic-field', 'physics');

  // The control switch is independent of the red and green lamp circuit.
  const lampBranches = {
    none: ['red', 'green'],
    low_control_battery: ['green', 'green'],
    coil_open: ['green', 'green'],
    spring_broken: ['red', 'red'],
    contact_c_oxidized: ['none', 'green'],
    work_power_off: ['none', 'none'],
  };
  for (const { id } of FAULT_DEFINITIONS) {
    const relay = new RelayPhysics();
    relay.setFaultMode(id);
    const branches = [true, false].map(closed => {
      relay.setSwitch(closed);
      run(1, h => {
        relay.update(h);
        assert(!(relay.contactAClosed && relay.contactCClosed));
      });
      assert.equal(relay.update(dt), false);
      return relay.getSnapshot().topology.activeWorkBranch;
    });
    assert.deepEqual(branches, lampBranches[id], id);
    assert.equal(relay.magnetism, 0);
  }
  const relay = new RelayPhysics();
  for (const stage of [1, 2, 3, 0]) {
    relay.triggerSingleStep();
    run(3, h => relay.update(h));
    assert.equal(relay.stage, stage);
    assert(!relay.getSnapshot().isStepping && !relay.playing);
  }
  console.log('Relay lamp circuits, all faults, step and hold passed');

  const rod = new AmpereForcePhysics();
  rod.setRheostatPos(0);
  run(1, h => rod.update(h));
  assert(rod.frictionLocked && rod.xOffsetMm === 0);
  rod.setRheostatPos(0.75);
  run(1, h => rod.update(h));
  assert.equal(rod.xOffsetMm, AMPERE_DIMENSIONS.rodMinOffsetMm);
  rod.toggleCurrentPolarity();
  run(2, h => rod.update(h));
  assert.equal(rod.xOffsetMm, AMPERE_DIMENSIONS.rodMaxOffsetMm);
  rod.toggleMagnetPolarity();
  run(2, h => rod.update(h));
  assert.equal(rod.xOffsetMm, AMPERE_DIMENSIONS.rodMinOffsetMm);
  rod.reset();
  for (const stage of [2, 3]) {
    rod.triggerSingleStep();
    run(2, h => rod.update(h));
    assert.equal(rod.getStage(), stage);
    assert(!rod.playing);
  }
  console.log('Rod friction threshold, both reversals, reset and step passed');

  for (const [preset, sign] of [['jia', 1], ['yi', 0], ['bing', -1]]) {
    const coil = new CoilPhysics();
    coil.setPreset(preset);
    coil.toggleSwitch();
    run(0.25, h => coil.step(h));
    assert.equal(Math.sign(coil.omega), sign);
    run(20, h => coil.step(h));
    assert(coil.settledAtBalance && coil.thetaDeg === 90 && coil.omega === 0);
    coil.reset();
    for (const stage of [2, 3]) {
      coil.triggerSingleStep();
      run(2, h => coil.step(h));
      assert.equal(coil.stageIndex, stage);
      assert(!coil.playing);
    }
  }
  // 乙 starts at the balance angle. A single step must still energize
  // both sides of the winding so their opposing forces can be inspected.
  for (const speed of [0.05, 0.1, 0.2, 1, 2]) {
    const coil = new CoilPhysics();
    coil.setPreset('yi');
    coil.setSpeed(speed);
    coil.triggerSingleStep();
    run(1, h => coil.step(h));
    assert(coil.switchClosed && coil.switchAnim === 1 && coil.currentNorm > 0.08);
    assert.equal(coil.stageIndex, 2);
    assert(!coil.playing);
    const current = coil.currentNorm;
    run(1, h => coil.step(h));
    assert.equal(coil.currentNorm, current);
    assert.equal(coil.thetaDeg, 90);
    assert.equal(coil.omega, 0);
    assert.equal(coil.torqueNorm, 0);
  }
  console.log('Coil torque direction, balance, reset and step passed');

  // Drive the same solver and overlay code as main.ts without mounting a GPU.
  const { createAmpereForceExperiment } = await load('ampere-force', 'index');
  const { createCoilInMagneticFieldExperiment } = await load('coil-in-magnetic-field', 'index');
  // Check the actual displayed directions. A scalar angular acceleration
  // alone cannot detect a mirrored rotor, reversed current arrows or labels.
  const { COIL_DIMENSIONS: D, s2t } = await load('coil-in-magnetic-field', 'topology');
  const direct = createCoilInMagneticFieldExperiment();
  const rotor = direct.movingCoilNode = new Group();
  const center = s2t(D.xCoilC, D.yCoilC, D.zAxis);
  const overlay = direct.overlays;
  const B = overlay.fluxCurves[0].getTangent(0);
  assert.ok(B.x < -0.999);
  for (const morphValue of [0, 1]) {
    for (const [preset, torque] of [['jia', 1], ['yi', 0], ['bing', -1]]) {
      direct.triggerAction('preset-' + preset);
      direct.toggleSwitch();
      run(0.2, h => direct.updatePhysics(h));
      direct.syncVisuals(dt, { morphValue, showMagnet: true, showCurrent: true });
      const path = morphValue ? overlay.cachedSchemLoop : overlay.cachedRealLoop;
      for (const [arrow, side] of [[overlay.forceAbGroup, -1], [overlay.forceCdGroup, 1]]) {
        const radius = new Vector3(side * D.rCoil / 1000, 0, 0).applyQuaternion(rotor.quaternion);
        const mid = center.clone().add(radius);
        assert(arrow.visible && mid.distanceTo(arrow.position) < 1e-7);
        const segment = path.curves.find(c => c.getPoint(0.5).distanceTo(mid) < 1e-7);
        assert(segment, 'missing active side through rotor midpoint');
        const current = segment.getTangent(0.5);
        assert(current.z * side < -0.999, 'expected d → c → b → a');
        const force = current.cross(B);
        assert(force.y * side > 0.999, 'ab down, cd up');
        assert(arrow.children[1].position.dot(force) > 0, 'arrow opposes I × B');
        const moment = radius.cross(force).z;
        assert.equal(Math.abs(moment) < 1e-8 ? 0 : Math.sign(moment), torque);
      }
      assert.equal(Math.sign(direct.physics.omega), torque);
      if (preset === 'jia') assert(rotor.rotation.z > 0 && direct.labelD.y > direct.labelA.y);
    }
  }
  direct.dispose();
  console.log('Coil mesh, labels, field, I × B, torque and both current paths agree');
  for (const exp of [createAmpereForceExperiment(), createCoilInMagneticFieldExperiment()]) {
    const tick = (show = true) => {
      const moved = exp.updatePhysics(dt);
      const active = exp.syncVisuals(dt, { morphValue: 0, showCurrent: show, showMagnet: show });
      assert.equal(exp.getTelemetry().hasActiveVisuals, active);
      return moved || active;
    };
    if (exp.meta.id === 'coil-in-magnetic-field') {
      exp.triggerAction('preset-yi');
      exp.toggleSwitch();
    }
    run(2, () => tick());
    assert(tick());
    run(1, () => assert(!tick(false)));
    exp.setPlaying(false);
    run(1, () => assert(!tick()));
    exp.setPlaying(true);
    assert(tick());
    exp.toggleSwitch();
    assert(tick());
    run(1, () => tick());
    run(1, () => assert(!tick()));
    exp.toggleSwitch();
    assert(tick());
    exp.dispose();
    console.log(exp.meta.id, 'overlay visibility, pause, open-circuit idle and wake passed');
  }
} finally {
  await vite.close();
}
