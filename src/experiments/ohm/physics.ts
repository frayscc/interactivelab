import type { ExperimentReading } from '../../core/types';

export type Mode = 'current-voltage' | 'current-resistance';
export const LOADS = [5, 10, 15, 20, 25] as const;
const H = 1 / 1600;
const OPEN = 0.96;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Normalised moving-coil movement. Independent pointer inertia, identical
 *  30-division scale. The end stops are just past the first and last ticks. */
export class Movement {
  deflection = 0;
  velocity = 0;
  constructor(private readonly omega: number) {}
  tick(target: number) {
    const acceleration = this.omega ** 2 * (target - this.deflection) - 2 * 0.73 * this.omega * this.velocity;
    this.velocity += H * acceleration;
    this.deflection = clamp(this.deflection + H * this.velocity, -0.016, 1.016);
    if (Math.abs(this.velocity) < 0.004 && Math.abs(this.deflection - target) < 0.0007) {
      this.deflection = target;
      this.velocity = 0;
    }
  }
  settled(target: number) {
    return this.deflection === target && this.velocity === 0;
  }
}

/** Two 1.5 V cells, ideal meters, B (right end) and C (top) connected.
 *  An open V branch leaves the series path intact. */
export class OhmBench {
  readonly ammeter = new Movement(17.2);
  readonly voltmeter = new Movement(15.8);
  switchClosed = false;
  switchAngle = OPEN;
  rheostat = 50;
  loadIndex: number;
  playing = false;
  simSpeed = 1;
  fault = 'normal';
  phase = 0;
  private accumulator = 0;
  private sliding = false;
  private travel?: { start: number; target: number; time: number };
  private settling = false;

  constructor(readonly mode: Mode) {
    this.loadIndex = this.constantVoltage ? 0 : 1;
  }

  get constantVoltage() {
    return this.mode === 'current-resistance';
  }
  get resistance() {
    return LOADS[this.loadIndex];
  }
  get closed() {
    return this.switchClosed && this.switchAngle === 0 && this.fault !== 'broken';
  }
  get current() {
    return this.closed ? 3 / (this.rheostat + this.resistance) : 0;
  }
  get voltage() {
    return this.current * this.resistance;
  }
  get meterVoltage() {
    return this.fault === 'volt-open' ? 0 : this.voltage;
  }
  get wiperX() {
    return 18 + 13.5 * (1 - this.rheostat / 25);
  }
  get steady() {
    return (
      !this.travel &&
      this.switchAngle === (this.switchClosed ? 0 : OPEN) &&
      this.ammeter.settled(this.current / 0.6) &&
      this.voltmeter.settled(this.meterVoltage / 3)
    );
  }
  get balanced() {
    return !this.constantVoltage || this.rheostat === this.resistance;
  }
  get stage() {
    if (!this.switchClosed) return 0;
    if (!this.closed || this.fault !== 'normal') return 1;
    if (!this.steady) return this.sliding ? 2 : 1;
    return this.balanced ? 3 : 2;
  }
  get issue() {
    if (!this.switchClosed) return '先闭合开关';
    if (this.fault !== 'normal') return '请先排除电路故障';
    if (!this.steady) return '等待指针稳定';
    if (!this.balanced) return '请把电阻两端电压调至 1.50 V';
    return '';
  }
  get caption() {
    if (!this.switchClosed) {
      if (this.rheostat < 50) return '先把滑片移到最左端，使接入电路的电阻最大，再合闸。';
      return this.constantVoltage
        ? '合闸后，调节滑片使电压表读数为 1.50 V，记录电流后再换电阻。'
        : '定值电阻保持 10 Ω。合闸后拖动滑片，记录多组电压和电流。';
    }
    if (this.switchAngle > 0) return '闸刀正在闭合，观察两只表的偏转。';
    if (this.fault === 'broken') return '干路导线内部断路，两只表都没有示数。';
    if (this.fault === 'volt-open') return '电压表支路断路。电流表仍有示数，电压表指针回零。';
    if (this.travel) return '观察滑片移动时两只表的指针如何偏转。';
    if (!this.steady) return '等指针稳定。电流表读内圈，每格 0.02 A。电压表读内圈，每格 0.1 V。';
    if (!this.balanced)
      return this.voltage < 1.5
        ? '电压偏低，向右移动滑片，减小变阻器接入的电阻，使电压升到 1.50 V。'
        : '电压偏高，向左移动滑片，增大变阻器接入的电阻，使电压降到 1.50 V。';
    return this.constantVoltage
      ? '电压已调到 1.50 V。记录数据，再断开开关换电阻，比较电流的变化。'
      : '记录数据，再拖动滑片改变电压。比较各次的电压与电流之比。';
  }
  reading(): ExperimentReading {
    return { current: this.current, voltage: this.meterVoltage, resistance: this.resistance, issue: this.issue };
  }

  setRheostat(value: number, dragging = false) {
    if (!Number.isFinite(value)) return;
    // A hand drag on the short track can snap to the control voltage.
    // The precision slider and keyboard still permit 0.1 Ω increments.
    this.travel = undefined;
    const raw = clamp(value, 0, 50);
    this.sliding = this.closed;
    this.rheostat =
      dragging && this.constantVoltage && Math.abs(raw - this.resistance) < 0.8
        ? this.resistance
        : Math.round(raw * 10) / 10;
    this.settling = true;
  }
  private moveTo(target: number) {
    if (target === this.rheostat) return this.setRheostat(target);
    this.travel = { start: this.rheostat, target, time: 0 };
    this.sliding = this.settling = true;
  }
  balance() {
    if (!this.constantVoltage || this.fault !== 'normal') return;
    if (!this.switchClosed) this.toggleSwitch();
    this.moveTo(this.resistance);
  }
  setFault(id: string) {
    this.fault = id === 'broken' || id === 'volt-open' ? id : 'normal';
    this.settling = true;
  }
  setSpeed(value: number) {
    if (Number.isFinite(value)) this.simSpeed = clamp(value, 0.05, 2);
  }
  setPlaying(run: boolean) {
    if (run && !this.switchClosed) this.switchClosed = true;
    this.playing = run;
    this.settling = run;
  }
  toggleSwitch() {
    this.travel = undefined;
    this.sliding = false;
    this.switchClosed = !this.switchClosed;
    this.playing = this.switchClosed;
    this.settling = true;
  }
  replace() {
    if (!this.constantVoltage) return;
    if (this.switchClosed) this.toggleSwitch();
    this.setRheostat(50);
    this.loadIndex = (this.loadIndex + 1) % LOADS.length;
  }
  /** Single step advances to a complete observation, then leaves it still. */
  singleStep() {
    if (!this.switchClosed) this.toggleSwitch();
    else if (this.steady && this.fault === 'normal') {
      if (!this.constantVoltage) {
        this.moveTo([20, 10, 5, 2, 0].find((r) => r < this.rheostat) ?? 50);
      } else if (!this.balanced) this.balance();
      else this.replace();
    }
    this.playing = false;
    this.settling = true;
  }
  reset() {
    Object.assign(this, new OhmBench(this.mode));
  }
  update(dt: number) {
    if ((!this.playing && !this.settling) || !Number.isFinite(dt) || dt <= 0) return false;
    const moved = !this.steady;
    this.accumulator += Math.min(dt, 0.1) * this.simSpeed;
    const steps = Math.floor(this.accumulator / H + 1e-10);
    this.accumulator -= steps * H;
    // Once settled only the phase of the optional current overlay advances.
    let n = 0;
    while (n < steps && !this.steady) {
      this.switchAngle = clamp(this.switchAngle + (this.switchClosed ? -1 : 1) * H * 6, 0, OPEN);
      const slide = this.travel;
      if (slide && !this.switchAngle) {
        const t = Math.min(1, (slide.time += H) / 0.38);
        this.rheostat = slide.start + (slide.target - slide.start) * t * t * (3 - 2 * t);
        if (t === 1) this.setRheostat(slide.target);
      }
      this.ammeter.tick(this.current / 0.6);
      this.voltmeter.tick(this.meterVoltage / 3);
      if (this.closed) this.phase += H * (0.045 + this.current * 0.27);
      n++;
    }
    if (this.steady) this.settling = false;
    if (this.closed && this.playing) this.phase += H * (steps - n) * (0.045 + this.current * 0.27);
    this.phase %= 1;
    return moved;
  }
}
