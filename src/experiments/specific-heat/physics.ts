/** Ideal immersion heaters. Compare at equal heat input or equal temperature rise.
 * After a channel trips, both its energy and its thermometer reading stay fixed.
 * This classroom model intentionally omits heat losses. */
export const heat = { kg: 0.1, initial: 20, power: 60, water: 4200, oil: 2000, end: 210, rise: 30 } as const;
export interface HeatReading {
  seconds: number;
  water: number;
  oil: number;
}
const ticksPerSecond = 1600;
const trip = (c: number) => (heat.rise * heat.kg * c) / heat.power;

export class Heating {
  private ticks = 0;
  private fraction = 0;
  playing = false;
  enabled = false;
  speed = 1;
  accelerated = true;
  equalRise = false;
  get elapsed() {
    return this.ticks / ticksPerSecond;
  }
  get done() {
    return this.elapsed >= heat.end;
  }
  get waterTime() {
    return this.elapsed;
  }
  get oilTime() {
    return this.equalRise ? Math.min(trip(heat.oil), this.elapsed) : this.elapsed;
  }
  get oilStopped() {
    return this.equalRise && this.elapsed >= trip(heat.oil);
  }
  get energy() {
    return this.waterTime * heat.power;
  }
  get oilEnergy() {
    return this.oilTime * heat.power;
  }
  get water() {
    return heat.initial + this.energy / (heat.water * heat.kg);
  }
  get oil() {
    return heat.initial + this.oilEnergy / (heat.oil * heat.kg);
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
  setMode(equalRise: boolean) {
    this.equalRise = equalRise;
    this.reset();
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
    const next = (Math.floor(this.elapsed / 30) + 1) * 30;
    this.advance(
      (this.equalRise && !this.oilStopped ? Math.min(trip(heat.oil), next) : next) * ticksPerSecond,
    );
  }
  update(dt: number) {
    if (!this.playing || !this.enabled || dt <= 0 || !Number.isFinite(dt)) return false;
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
