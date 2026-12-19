// Run with node scripts/test-acoustics.mjs. Uses the shipped experiments,
// not a second implementation of their state or teaching controls.
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false },
});
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b);
try {
  for (const id of ['loudspeaker', 'dynamic-microphone']) {
    const mic = id === 'dynamic-microphone';
    const module = await server.ssrLoadModule('/src/experiments/' + id + '/index.ts');
    const e = mic ? module.createDynamicMicrophoneExperiment() : module.createLoudspeakerExperiment();
    const p = e.getDebugApi().physics;
    const advance = (seconds) => {
      const n = Math.ceil(seconds * 61);
      for (let i = 0; i < n; i++) e.updatePhysics(seconds / n);
    };
    const state = () => e.getTelemetry();
    const quarter = (i, speed) => {
      const x = [0, 1, 0, -1][i];
      const v = [1, 0, -1, 0][i] * (p.source / 220);
      close(p.displacement, x);
      close(p.velocity, v);
      close(p.current, mic ? -v : x);
      close(p.force, p.current);
      close(p.signal, mic ? v : x);
      close(p.trace(p.cursor, false), p.displacement);
      close(p.trace(p.cursor, true), p.signal / (mic ? 2 : 1));
      if (mic) assert.ok(p.force * v <= 0, 'Lenz force must oppose motion');
      assert.equal(state().activeStage, p.running ? 4 : i);
      assert.equal(state().simSpeed, speed);
    };
    assert.equal(e.meta.id, id);
    assert.equal(state().switchClosed, false);
    assert.equal(e.updatePhysics(1), false);
    assert.equal(p.source, 'music');
    e.toggleSwitch();
    for (const t of [0.003, 0.1112, 0.5, 1.1453, 3.45, 6.5, 7.99997, 8.004]) {
      assert.ok(p.step(0.01, t));
      close(p.time, t % 8);
      close(p.displacement, p.wave.at(t));
      close(p.velocity, p.wave.velocityAt(t));
      close(p.current, mic ? -p.velocity : p.displacement);
      close(p.trace(1, false), p.displacement);
      close(p.trace(1, true), p.signal / (mic ? p.wave.velocityPeak : 1));
    }
    // The input speaker still emits sound when the mic is mechanically
    // blocked or a lead is broken. A failed microphone produces no feedback.
    if (mic) {
      const original = p.sourceExcursionMm;
      assert.ok(Math.abs(original) > 0);
      for (const f of ['blocked', 'open', 'weak-field']) {
        e.setFault(f);
        close(p.sourceExcursionMm, original);
        close(p.current, 0);
      }
      e.setFault('normal');
    } else {
      const tape = p.transport;
      p.step(0.01, 0.014);
      close(p.transport, tape + 0.01);
    }
    e.togglePlay();
    const stopped = p.time;
    advance(0.5);
    close(stopped, p.time);
    for (let n = 0; n < 100; n++) {
      const old = p.time;
      e.triggerSingleStep();
      assert.notEqual(old, p.time);
      assert.ok(Math.min(Math.abs(p.displacement), Math.abs(p.velocity)) < 1e-5);
      assert.ok(Math.max(Math.abs(p.displacement), Math.abs(p.velocity)) > 0.018);
    }
    for (const speed of [1, 0.2, 0.1, 0.05, 2]) {
      for (const hz of [220, 440]) {
        e.reset();
        e.setSpeed(speed);
        e.triggerAction('pitch');
        if (hz === 440) e.triggerAction('pitch');
        close(p.source, hz);
        e.toggleSwitch();
        assert.equal(p.sound, true);
        quarter(0, speed);
        for (const i of [1, 2, 3, 0]) {
          advance(1 / hz / 4 / speed);
          quarter(i, speed);
          e.togglePlay();
          assert.equal(e.updatePhysics(1), false);
          quarter(i, speed);
          e.togglePlay();
        }
        e.toggleSwitch();
        assert.equal(p.sound, false);
        assert.equal(state().hasActiveVisuals, false);
        for (const v of [p.current, p.force, p.velocity, p.displacement, p.signal]) close(v, 0);
      }
    }
    e.reset();
    e.triggerAction('pitch');
    for (const i of [1, 2, 3, 0]) {
      e.triggerSingleStep();
      quarter(i, 1);
      assert.equal(state().playing, false);
      assert.equal(e.updatePhysics(0.8), false);
      quarter(i, 1);
    }
    if (!mic) e.triggerSingleStep();
    e.triggerAction('amplitude');
    close(Math.abs(p.signal), 0.48);
    e.triggerAction('amplitude');
    for (const fault of e.meta.faults) {
      e.setFault(fault.id);
      assert.equal(state().faultId, fault.id);
      if (fault.id === 'open') {
        close(p.current, 0);
        close(Math.abs(p.emf), mic ? 1 : 0);
      } else if (fault.id === 'blocked') {
        close(p.velocity, 0);
        close(p.displacement, 0);
        close(p.emf, 0);
        if (!mic) close(p.force, 1);
      } else if (fault.id === 'weak-field') {
        close(p.force, 0);
        close(p.emf, 0);
        if (mic) close(p.velocity, 1);
        else close(p.current, 1);
      }
      assert.equal(p.sound, mic || fault.id === 'normal');
    }
    e.reset();
    e.toggleSwitch();
    e.triggerAction('drive');
    if (mic) {
      assert.equal(p.dc, false);
      assert.equal(p.sound, true);
    } else {
      assert.equal(p.dc, true);
      close(p.current, 1);
      close(p.displacement, 1);
      close(p.velocity, 0);
      assert.equal(p.sound, false);
      assert.equal(e.updatePhysics(1), false);
      assert.equal(state().hasActiveVisuals, false);
      e.triggerAction('drive');
      assert.equal(p.sound, true);
    }
    e.reset();
    assert.equal(state().faultId, 'normal');
    assert.equal(state().switchClosed, false);
    assert.equal(state().activeStage, -1);
    // Compare the visual stroke to the shared driver section in millimetres.
    e.toggleSwitch();
    for (let i = 0; i < 3200; i++) {
      e.updatePhysics(1 / 1600);
      const dx = p.excursionMm;
      assert.ok(-6.1 + dx > -10.25, 'former reaches back plate');
      assert.ok(12.5 + dx > 7.4, 'membrane reaches S pole');
    }
    console.log(
      id,
      'passed. Music, 100 sampled steps, both pitches, five speeds, all quadrants, stepping, power, DC, faults and full stroke.',
    );
  }
} finally {
  await server.close();
}
