// Deterministic clock replay, separate from real browser measurements.
import { nextDraw } from "./classroom-pacer.ts";
import assert from "node:assert/strict";

for (const hz of [30, 59.94, 60, 60.0024, 75, 90, 120, 144, 165]) {
  let due = 0;
  const gaps = [];
  let last = 0;
  for (let n = 0; n <= hz * 180; n++) {
    const t = 10 + Math.round((n * 10000) / hz) / 10;
    const next = nextDraw(t, due);
    if (next === due) continue;
    if (last) gaps.push(t - last);
    last = t;
    due = next;
  }
  const fps = (1000 * gaps.length) / (last - 10);
  const maximum = Math.max(...gaps);
  assert.ok(Math.abs(fps - 30) < 0.05);
  if (Math.abs(hz / 30 - Math.round(hz / 30)) < 0.01)
    assert.ok(maximum < 34 && Math.min(...gaps) > 33);
  else assert.ok(maximum < 1000 / 30 + 1000 / hz + 0.2);
  assert.ok(nextDraw(last + 500, due) > last + 532);
  console.log(
    hz,
    "Hz",
    fps.toFixed(2),
    "FPS, max gap",
    maximum.toFixed(2),
    "ms",
  );
}
