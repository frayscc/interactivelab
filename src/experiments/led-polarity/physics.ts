import { Timeline, hz } from '../charge/timeline';

// Red LED in series with 120 Ω across two 1.5 V cells. Piecewise-linear
// classroom approximation, ignoring leakage below reverse breakdown.
export class Led extends Timeline {
  polarity = 1;
  lever = 0.72;
  cell = 0;
  phase = 0;
  private closed = false;
  private paused = false;
  get marks() {
    return [];
  }
  get end() {
    return Infinity;
  }
  get exchanging() {
    return this.cell !== Number(this.polarity < 0);
  }
  get switchClosed() {
    return this.closed;
  }
  get biased() {
    return this.closed && !this.lever && !this.exchanging && this.fault === 'normal';
  }
  get current() {
    return this.biased && this.polarity > 0 ? (3 - 1.8) / 120 : 0;
  }
  get stage() {
    return !this.biased ? 0 : this.polarity < 0 ? 3 : this.phase < 0.65 ? 1 : 2;
  }
  get depletion() {
    return !this.biased ? 0.26 : this.polarity > 0 ? 0.1 : 0.5;
  }
  integrate() {
    const diff = Math.sign(Number(this.polarity < 0) - this.cell);
    this.cell = Math.min(1, Math.max(0, this.cell + diff / (hz * 0.88)));
    this.lever = Math.min(0.72, Math.max(0, this.lever + (this.closed ? -5 : 5) / hz));
    this.phase = this.current ? this.phase + 1 / hz : 0;
  }
  setPlaying(v: boolean) {
    this.playing = v;
    this.paused = !v;
    if (v) this.closed = true;
  }
  toggleSwitch() {
    this.closed = !this.closed;
    this.paused = false;
    this.playing = this.closed;
    this.phase = 0;
  }
  act(id: string) {
    if (id !== 'reverse') return;
    this.polarity *= -1;
    this.phase = 0;
    this.paused = false;
    this.playing = this.closed;
  }
  advance(dt: number, animate = true) {
    if (
      this.paused ||
      (!this.exchanging &&
        this.lever === (this.closed ? 0 : 0.72) &&
        (!this.current || (!animate && this.phase >= 0.65)))
    )
      return false;
    const playing = this.playing;
    this.playing = true;
    const changed = super.advance(dt);
    this.playing = playing;
    return changed;
  }
  singleStep() {
    this.setPlaying(false);
    this.cell = Number(this.polarity < 0);
    if (!this.closed || this.lever) {
      this.closed = true;
      this.lever = this.phase = 0;
    } else if (this.current && this.phase < 0.65) this.run(0.85 * hz);
    else {
      this.closed = false;
      this.lever = 0.72;
      this.phase = 0;
    }
  }
  reset() {
    Object.assign(this, new Led());
  }
  snapshot() {
    const { stage, polarity, current, lever, cell, phase, depletion } = this;
    return { stage, polarity, current, lever, cell, phase, depletion };
  }
}
