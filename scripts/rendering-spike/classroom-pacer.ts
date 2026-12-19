// A 60 Hz clock rounded to 0.1 ms can be slightly faster than 60 Hz.
// Never let sub-millisecond drift accumulate to a 50/16.7 ms frame pair.
// Preserve the fractional deadline on non-integer refresh ratios (e.g. 144 Hz).
const period = 1000 / 30;
export function nextDraw(now: number, due: number) {
  const delta = now - due;
  if (delta < -1) return due;
  return (!due || Math.abs(delta) <= 1 || delta > period ? now : due) + period;
}
