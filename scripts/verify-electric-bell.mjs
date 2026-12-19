import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const { BellPhysics, BELL_KINEMATICS } = await vite.ssrLoadModule('/src/experiments/electric-bell/physics.ts');
  const { FAULT_DEFINITIONS } = await vite.ssrLoadModule('/src/experiments/electric-bell/topology.ts');
  const h = BELL_KINEMATICS.fixedStep;
  const advance = (bell, duration, observe = () => {}) => {
    for (let i = 0; i < Math.round(duration / h); i++) {
      bell.update(h);
      observe(bell.getSnapshot());
    }
    return bell.getSnapshot();
  };

  const stages = new Set();
  let contactBreaks = 0;
  let contactCloses = 0;
  let strikes = 0;
  let poleSeen = false;
  const normal = new BellPhysics({
    onContactBreak: () => contactBreaks++,
    onContactClose: () => contactCloses++,
    onStrike: () => strikes++,
  });
  const running = advance(normal, 1, s => {
    stages.add(s.stage);
    assert(s.theta >= 0 && s.theta <= s.thetaStrike);
    if (s.topology.leftPole === 'N') {
      assert.equal(s.topology.rightPole, 'S');
      poleSeen = true;
    }
  });
  assert.deepEqual([...stages].sort(), [0, 1, 2, 3, 4]);
  assert(poleSeen && strikes >= 5 && contactBreaks >= strikes && contactCloses >= 5);
  assert.equal(running.strikeCount, strikes);
  console.log('Normal cycle:', { stages: [...stages], strikes, contactBreaks, contactCloses });

  normal.setSwitch(false);
  const stopped = advance(normal, 1);
  assert.equal(stopped.stage, -1);
  assert.equal(stopped.switchAngle, BELL_KINEMATICS.switchOpenAngleRad);
  assert.equal(stopped.theta, 0);
  assert.equal(stopped.currentLevel, 0);
  assert.equal(stopped.magnetism, 0);
  assert.equal(stopped.strikeCount, running.strikeCount);
  console.log('Switch open/settling: OK');

  const stepped = new BellPhysics();
  stepped.setPlaying(false);
  stepped.reset();
  for (const target of [1, 2, 3, 4, 0]) {
    assert.equal(stepped.stepToNextStage(), target);
    for (let i = 0; i < 600 && stepped.getSnapshot().isStepping; i++) stepped.update(1 / 60);
    const snapshot = stepped.getSnapshot();
    assert.equal(snapshot.stage, target);
    assert.equal(snapshot.playing, false);
    assert.equal(snapshot.isStepping, false);
    const held = advance(stepped, 0.3);
    assert.equal(held.stage, target);
    assert.equal(held.theta, snapshot.theta);
    assert.equal(held.magnetism, snapshot.magnetism);
  }
  stepped.reset();
  const reset = stepped.getSnapshot();
  assert.equal(reset.theta, 0);
  assert.equal(reset.magnetism, 0);
  assert.equal(reset.bellVib, 0);
  assert.equal(reset.stage, 0);
  assert.equal(reset.mechanicalContactClosed, true);
  console.log('All five step stops, pause retention and reset: OK');

  for (const speed of [0.2, 0.1, 0.05]) {
    const slow = new BellPhysics();
    slow.setSpeed(speed);
    const result = advance(slow, 1 / speed);
    assert.equal(result.strikeCount, strikes);
    console.log(speed + '× fixed-step playback: OK');
  }

  for (const { id } of FAULT_DEFINITIONS.filter(f => f.id !== 'none')) {
    const bell = new BellPhysics();
    bell.setFaultMode(id);
    let maxMagnetism = 0;
    const snapshot = advance(bell, 2, s => { maxMagnetism = Math.max(maxMagnetism, s.magnetism); });
    if (id === 'screw_too_tight') {
      assert.equal(snapshot.strikeCount, 1);
      assert.equal(snapshot.mechanicalState, 'latched');
      assert.equal(snapshot.circuitClosed, true);
    } else {
      assert.equal(snapshot.strikeCount, 0);
      if (id === 'weak_battery') assert(maxMagnetism > 0 && maxMagnetism < 0.31);
      else if (id === 'contact_oxidized') assert(maxMagnetism < 0.05);
      else assert.equal(maxMagnetism, 0);
    }
    console.log(id + ': OK', { strikes: snapshot.strikeCount, maxMagnetism });
  }
} finally {
  await vite.close();
}
