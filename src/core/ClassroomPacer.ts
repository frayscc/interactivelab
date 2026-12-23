// This gate controls WebGL submission only. Physics, UI and input keep their
// own clocks. A skipped draw must never consume the last dirty frame.
// On integrated GPUs shed shading work without sacrificing text or wire detail.
export function nextDraw(now: number, due: number, period = 1000 / 30): number {
  const delta = now - due;
  if (delta < -1) return due;
  // Re-anchor small refresh-clock errors before they produce 50/16 ms pairs.
  return (!due || Math.abs(delta) <= 1 || delta > period ? now : due) + period;
}

export class ClassroomPacer {
  public smooth = false;
  get targetFps(): number { return this.smooth ? 60 : 30; }
  public moving = false;
  public level = 0;
  private due = 0;
  private lastMotion = -Infinity;
  private windowStart = 0;
  private samples = 0;
  private lastTick = 0;
  private longestPause = 0;
  private lastChange = 0;
  private retryDelay = 8000;
  private lastUpgrade = -Infinity;

  // Fixed pixel budgets avoid reducing already-small classroom windows.
  // Leave a margin above the old 540p floor even during sustained overload.
  pixelRatio(width: number, height: number, device: number): number {
    if (!this.smooth) return this.dpr;
    const lines = !this.moving ? 1080 : [900, 810, 720][this.level];
    return Math.min(device, Math.sqrt((lines * lines * 16 / 9) / (width * height)));
  }

  get dpr(): number {
    if (this.smooth) return 1;
    if (!this.moving || this.level < 3) return 1;
    return this.level === 3 ? 0.85 : 0.72;
  }

  reset(): void {
    this.moving = false;
    this.lastUpgrade = -Infinity;
    this.retryDelay = 8000;
    this.lastMotion = -Infinity;
    this.due = this.samples = this.windowStart = this.level = this.lastChange = 0;
  }

  shouldDraw(t: number, motion: boolean, dirty: boolean): boolean {
    if (motion) this.lastMotion = t;
    const moving = t - this.lastMotion < 150;
    if (moving !== this.moving) {
      this.moving = moving;
      this.windowStart = t + 600; // Skip first-frame shader compilation.
      this.samples = this.due = this.longestPause = 0;
      this.lastTick = this.windowStart;
      dirty = true; // Always restore the full-quality frame before idle.
    }
    if (!dirty || !moving) return dirty;
    // Ignore at most one isolated stall per window, e.g. compiling a
    // newly visible shader. Sustained missed frames still reduce shading cost.
    if (this.smooth && t >= this.windowStart) {
      this.longestPause = Math.max(this.longestPause, t - this.lastTick - 1000 / 60);
      this.lastTick = t;
    }
    const elapsed = t - this.windowStart - this.longestPause;
    if (motion && elapsed >= (this.smooth ? 800 : 1200)) {
      const fps = (1000 * this.samples) / elapsed;
      const prev = this.level;
      if (this.smooth) {
        // Back off if higher quality immediately causes missed frames.
        if (fps < 57) {
          const drop = fps < 40 ? 2 : 1;
          this.level = Math.min(2, prev + drop);
          if (t - this.lastUpgrade < 2200) {
            this.retryDelay = Math.min(60000, this.retryDelay * 2);
            this.lastUpgrade = -Infinity;
          }
        } else if (prev && fps > 59 && t - this.lastChange > this.retryDelay) {
          this.level--;
          this.lastUpgrade = t;
        }
      } else if (fps < 27.5) this.level = Math.min(4, prev + 1);
      else if (fps > 29.5 && t - this.lastChange > 8000) this.level = Math.max(0, prev - 1);
      if (prev !== this.level) this.lastChange = t;
      this.samples = this.longestPause = 0;
      this.windowStart = t;
    }

    // Keep the 60 Hz deadline phase through small scheduling jitters. A late
    // callback followed by an early one must not cost an entire refresh.
    const period = 1000 / this.targetFps;
    const next = this.smooth
      ? (t + 3 < this.due ? this.due : (this.due && t - this.due < period ? this.due : t) + period)
      : nextDraw(t, this.due, period);
    if (next === this.due) return false;
    this.due = next;
    if (t >= this.windowStart) this.samples++;
    return true;
  }
}
