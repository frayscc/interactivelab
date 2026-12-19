// This gate controls WebGL submission only. Physics, UI and input keep their
// own clocks. A skipped draw must never consume the last dirty frame.
const period = 1000 / 30;
export function nextDraw(now: number, due: number): number {
  const delta = now - due;
  if (delta < -1) return due;
  // Re-anchor small refresh-clock errors before they produce 50/16 ms pairs.
  return (!due || Math.abs(delta) <= 1 || delta > period ? now : due) + period;
}

export class ClassroomPacer {
  public moving = false;
  public level = 0;
  private due = 0;
  private lastMotion = -Infinity;
  private windowStart = 0;
  private samples = 0;
  private lastChange = 0;

  get dpr(): number {
    if (!this.moving || this.level < 3) return 1;
    return this.level === 3 ? 0.85 : 0.72;
  }

  reset(): void {
    this.moving = false;
    this.lastMotion = -Infinity;
    this.due = this.samples = this.windowStart = this.level = this.lastChange = 0;
  }

  shouldDraw(t: number, motion: boolean, dirty: boolean): boolean {
    if (motion) this.lastMotion = t;
    const moving = t - this.lastMotion < 150;
    if (moving !== this.moving) {
      this.moving = moving;
      this.windowStart = t + 600; // Skip first-frame shader compilation.
      this.samples = this.due = 0;
      dirty = true; // Always restore the full-quality frame before idle.
    }
    if (!dirty || !moving) return dirty;
    if (motion && t - this.windowStart >= 1200) {
      const fps = (1000 * this.samples) / (t - this.windowStart);
      const prev = this.level;
      if (fps < 27.5) this.level = Math.min(4, prev + 1);
      else if (fps > 29.5 && t - this.lastChange > 8000) this.level = Math.max(0, prev - 1);
      if (prev !== this.level) this.lastChange = t;
      this.samples = 0;
      this.windowStart = t;
    }

    const next = nextDraw(t, this.due);
    if (next === this.due) return false;
    this.due = next;
    if (t >= this.windowStart) this.samples++;
    return true;
  }
}
