// Synthetic clocks are for scheduling regressions, not hardware results.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const { ClassroomPacer } = await vite.ssrLoadModule('/src/core/ClassroomPacer.ts');
  for (const hz of [30, 59.94, 60, 60.0024, 75, 90, 120, 144, 165]) {
    const controller = new ClassroomPacer();
    const samples = [];
    for (let n = 0; n < 120 * hz; n++) {
      const now = 20 + Math.round(n / hz * 10000) / 10;
      if (controller.shouldDraw(now, true, true)) samples.push(now);
    }
    const fps = (samples.length - 1) * 1000 / (samples.at(-1) - samples[0]);
    assert.ok(Math.abs(fps - 30) < 0.05);
    assert.equal(controller.level, 0);
    if (Math.abs(hz / 30 - Math.round(hz / 30)) < 0.01) {
      const gaps = samples.slice(1).map((x, i) => x - samples[i]);
      assert.ok(Math.max(...gaps) < 34 && Math.min(...gaps) > 33);
    }
  }
  for (const hz of [59.94, 60, 75, 90, 120, 144, 165]) {
    const controller = new ClassroomPacer();
    controller.smooth = true;
    const samples = [];
    for (let n = 0; n < 60 * hz; n++) {
      const now = 20 + Math.round(n / hz * 10000) / 10;
      if (controller.shouldDraw(now, true, true)) samples.push(now);
    }
    const fps = (samples.length - 1) * 1000 / (samples.at(-1) - samples[0]);
    assert.ok(Math.abs(fps - 60) < 0.1, hz + ' Hz produced ' + fps);
    assert.equal(controller.level, 0);
  }
  const jitter = new ClassroomPacer();
  jitter.smooth = true;
  for (let n = 0; n < 600; n++) {
    const now = 20 + n * 1000 / 60 + (n % 2 ? -1.25 : 1.25);
    assert.ok(jitter.shouldDraw(now, true, true), 'missed a jittered 60 Hz refresh');
  }
  for (const [level, width, height] of [[0,1600,900], [1,1440,810], [2,1280,720]]) {
    jitter.level = level;
    for (const zoom of [1, 1.25, 1.5]) {
      const ratio = jitter.pixelRatio(1920 / zoom, 1080 / zoom, zoom);
      assert.equal(Math.floor(1920 / zoom * ratio), width);
      assert.equal(Math.floor(1080 / zoom * ratio), height);
    }
    assert.equal(jitter.pixelRatio(1280, 720, 1), 1);
  }
  jitter.reset();
  assert.equal(jitter.pixelRatio(1920, 1080, 1), 1);
  const hitch = new ClassroomPacer();
  hitch.smooth = true;
  for (let n = 0; n < 300; n++) {
    hitch.shouldDraw(n * 1000 / 60 + (n >= 66 ? 400 : 0), true, true);
  }
  assert.equal(hitch.level, 0, 'one shader stall should not lower sustained quality');
  const smooth = new ClassroomPacer();
  smooth.smooth = true;
  for (let t = 0; t < 5000; t += 35) smooth.shouldDraw(t, true, true);
  assert.equal(smooth.level, 2);
  assert.equal(smooth.dpr, 1);
  for (let t = 5000; t < 16000; t += 1000 / 60) smooth.shouldDraw(t, true, true);
  assert.ok(smooth.level < 2);
  assert.equal(smooth.dpr, 1);
  assert.equal(smooth.shouldDraw(16200, false, false), true);
  assert.equal(smooth.dpr, 1);
  assert.equal(smooth.shouldDraw(16220, false, false), false);
  const p = new ClassroomPacer();
  for (let n = 0; n < 170; n++) p.shouldDraw(n * 50, true, true);
  assert.equal(p.dpr, 0.72);
  // After a GPU stall, one full frame is still required with no new input.
  assert.equal(p.shouldDraw(8700, false, false), true);
  assert.equal(p.dpr, 1);
  assert.equal(p.shouldDraw(8720, false, false), false);
  assert.equal(p.shouldDraw(8800, false, true), true);
  p.reset();
  assert.equal(p.level, 0);
  assert.equal(p.shouldDraw(8900, true, true), true);
  assert.equal(p.shouldDraw(8916, true, true), false);
  console.log('30/60 FPS scheduling, low-throughput fallback, full resolution recovery and wake passed');
} finally {
  await vite.close();
}
