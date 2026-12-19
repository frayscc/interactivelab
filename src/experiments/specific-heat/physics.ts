/** Classroom values, ideal heat transfer with identical 60 W immersion heaters.
 * Oil is represented by an illustrative constant, not a universal property. */
export const heat = { kg: 0.1, initial: 20, power: 60, water: 4200, oil: 2000, end: 210 } as const;
export interface HeatReading {
  seconds: number;
  water: number;
  oil: number;
}
const ticksPerSecond = 1600;

export class Heating {
  private ticks = 0;
  private fraction = 0;
  playing = false;
  enabled = false;
  speed = 1;
  accelerated = true;
  get elapsed() {
    return this.ticks / ticksPerSecond;
  }
  get done() {
    return this.elapsed >= heat.end;
  }
  get energy() {
    return this.elapsed * heat.power;
  }
  get water() {
    return heat.initial + this.energy / (heat.water * heat.kg);
  }
  get oil() {
    return heat.initial + this.energy / (heat.oil * heat.kg);
  }
  read(): HeatReading {
    return { seconds: this.elapsed, water: this.water, oil: this.oil };
  }
  setPlaying(run: boolean) {
    if (run && this.done) this.reset();
    if (run) this.enabled = true;
    this.playing = run;
  }
  togglePower() {
    if (this.enabled) this.enabled = this.playing = false;
    else this.setPlaying(true);
  }
  private advance(ticks: number) {
    this.ticks = Math.min(ticks, heat.end * ticksPerSecond);
    if (this.done) this.enabled = this.playing = false;
  }
  step() {
    if (this.done) return;
    this.playing = false;
    this.enabled = true;
    this.fraction = 0;
    this.advance((Math.floor(this.elapsed / 30) + 1) * 30 * ticksPerSecond);
  }
  update(dt: number) {
    if (!this.playing || !this.enabled || dt <= 0) return false;
    const time = this.fraction + dt * ticksPerSecond * this.speed * (this.accelerated ? 10 : 1);
    const whole = Math.floor(time + 1e-9);
    this.fraction = time - whole;
    this.advance(this.ticks + whole);
    return whole > 0;
  }
  reset() {
    this.ticks = this.fraction = 0;
    this.playing = this.enabled = false;
  }
}
