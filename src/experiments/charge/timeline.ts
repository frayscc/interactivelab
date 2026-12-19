// Exact tick counts make the demonstrations reproducible across refresh rates.
// The deliberately expanded transfer times are for teaching, not RC estimates.
export const hz = 1200;
export const ease = (t: number, start = 0, end = 1) => {
  const a = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return a * a * (3 - 2 * a);
};

export abstract class Timeline {
  playing = false;
  simSpeed = 1;
  fault = 'normal';
  private tick = 0;
  private remainder = 0;
  get time() {
    return this.tick / hz;
  }
  abstract get end(): number;
  abstract get marks(): readonly number[];
  abstract get stage(): number;
  abstract act(action: string): void;
  abstract integrate(): void;
  abstract reset(): void;
  abstract snapshot(): Record<string, unknown>;
  get switchClosed() {
    return this.time > 0 || this.playing;
  }

  protected rewind() {
    this.tick = this.remainder = 0;
    this.playing = false;
    this.integrate();
  }
  setPlaying(play: boolean) {
    if (play && this.time >= this.end) this.rewind();
    this.playing = play;
  }
  toggleSwitch() {
    this.rewind();
    this.setPlaying(true);
  }
  protected run(n: number) {
    const target = Math.min(this.tick + n, Math.round(this.end * hz));
    while (this.tick < target) {
      this.tick++;
      this.integrate();
    }
    if (this.time >= this.end) this.playing = false;
  }
  advance(dt: number, _animate = true) {
    if (!this.playing) return false;
    this.remainder += Math.min(dt, 0.1) * this.simSpeed * hz;
    const n = Math.floor(this.remainder);
    this.remainder -= n;
    this.run(n);
    return n > 0;
  }
  singleStep() {
    this.playing = false;
    this.remainder = 0;
    const mark = this.marks.find((m) => m > this.time && m <= this.end);
    if (mark === undefined) this.rewind();
    else this.run(Math.round(mark * hz) - this.tick);
  }
}
