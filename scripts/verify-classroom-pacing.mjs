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
  console.log('30 FPS scheduling, low-throughput fallback, full resolution recovery and wake passed');
} finally {
  await vite.close();
}
