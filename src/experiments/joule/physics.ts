/**
 * Two matched, sealed air chambers. All Q, I and t values refer to actual
 * elements in the circuit, including the resistor dissipating heat outside.
 * Short classroom trial, ideal 3 V supply and fixed R. Heat loss during
 * the trial is neglected. A leaky chamber vents without affecting its I.
 */
export type JouleMode = 'current' | 'resistance';
export type JouleFault = 'normal' | 'broken' | 'vent' | 'shunt-open';

export const KIT = {
  voltage: 3,
  leftOhm: 5,
  shuntOhm: 5,
  seconds: 20,
  ticksPerSecond: 1600,
  leverAngle: 0.96,
  leverTicks: 240,
  // Illustrative thermal calibration, not a measured instrument constant.
  heatCapacity: 5, // Effective J/K of each chamber, air and heater
  ambientK: 293.15,
  pressurePa: 101325,
  gasVolumeM3: 109e-6,
  boreAreaM2: Math.PI * 0.0025 ** 2,
  waterWeightDensity: 1000 * 9.81,
  zeroMm: 78,
  bendMm: 39,
} as const;

const LAST = KIT.seconds * KIT.ticksPerSecond;
const delta = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Equilibrium displacement d of ONE arm. The open column rises by d
 * while the sealed column falls by d. The air expands into the space
 * vacated by the water, so solve the gas law and hydrostatics jointly:
 * (p0 + 2ρgd)(V0 + A d) = p0 V0 (1 + Q / (C T0)).
 */
export function riseMm(joules: number) {
  const ratio = KIT.boreAreaM2 / KIT.gasVolumeM3;
  const a = 2 * KIT.waterWeightDensity * ratio;
  const b = 2 * KIT.waterWeightDensity + KIT.pressurePa * ratio;
  const c = (KIT.pressurePa * joules) / (KIT.heatCapacity * KIT.ambientK);
  return (2000 * c) / (b + Math.sqrt(b * b + 4 * a * c));
}

export class JoulePhysics {
  playing = false;
  switchClosed = false;
  fault: JouleFault = 'normal';
  simSpeed = 1;
  private ticks = 0;
  private lever: number = KIT.leverTicks;
  private timeFraction = 0;

  constructor(readonly mode: JouleMode) {}

  get parallel() {
    return this.mode === 'current';
  }
  get rightOhm() {
    return this.parallel ? 5 : 10;
  }
  get shunting() {
    return this.parallel && this.fault !== 'shunt-open';
  }
  get rightEquivalent() {
    return this.shunting ? 1 / (1 / this.rightOhm + 1 / KIT.shuntOhm) : this.rightOhm;
  }
  get trialCurrent() {
    return this.fault === 'broken' ? 0 : KIT.voltage / (KIT.leftOhm + this.rightEquivalent);
  }
  get trialRight() {
    return (this.trialCurrent * this.rightEquivalent) / this.rightOhm;
  }
  get switchAngle() {
    const x = delta(this.lever / KIT.leverTicks);
    return KIT.leverAngle * x * x * (3 - 2 * x);
  }
  get closed() {
    return this.switchClosed && this.lever === 0 && this.fault !== 'broken';
  }
  get currentLeft() {
    return this.closed ? this.trialCurrent : 0;
  }
  get currentRight() {
    return this.closed ? this.trialRight : 0;
  }
  get currentShunt() {
    return this.currentLeft - this.currentRight;
  }
  get elapsed() {
    return this.ticks / KIT.ticksPerSecond;
  }
  get heatLeft() {
    return this.trialCurrent ** 2 * KIT.leftOhm * this.elapsed;
  }
  get heatRight() {
    return this.trialRight ** 2 * this.rightOhm * this.elapsed;
  }
  get heatShunt() {
    return (this.trialCurrent - this.trialRight) ** 2 * KIT.shuntOhm * this.elapsed;
  }
  get riseLeft() {
    return riseMm(this.heatLeft);
  }
  get riseRight() {
    return this.fault === 'vent' ? 0 : riseMm(this.heatRight);
  }
  get complete() {
    return this.ticks === LAST;
  }
  get stage() {
    if (this.complete) return 3;
    if (this.elapsed >= 10) return 2;
    if (this.elapsed >= 5) return 1;
    return 0;
  }

  get caption() {
    if (this.fault === 'broken') return '干路导线断开。即使合上闸刀，两罐中的电阻丝也都不发热。';
    if (this.fault === 'vent') return '右罐漏气，内部气压保持为大气压。右侧液面不动，能说明电阻丝没有发热吗？';
    if (this.fault === 'shunt-open') return '外接电阻断路。两罐中 5 Ω 电阻丝串联，电流相同，两侧液面差相等。';
    if (this.complete)
      return this.parallel
        ? '20 秒后自动断开。两罐电阻相同，左罐电流是右罐的 2 倍，产生的热量是 4 倍。'
        : '20 秒后自动断开。两罐电流相同，右罐电阻是左罐的 2 倍，产生的热量也是 2 倍。';
    if (!this.elapsed && !this.switchClosed)
      return this.parallel
        ? '右罐的 5 Ω 电阻外并联了一个 5 Ω 电阻。合上闸刀，哪一罐内的电流更大？'
        : '两罐密封等量空气。合上闸刀，让相同电流通过 5 Ω 和 10 Ω 电阻丝，比较液面差。';
    if (!this.switchClosed) return '闸刀已断开，停止计时。可继续合闸累计通电时间，短时忽略散热。';
    if (this.stage === 0)
      return this.parallel
        ? '左罐通过 0.40 A，右罐和外接电阻各通过 0.20 A。外接电阻在罐外放热。'
        : '两个电阻串联，电流都是 0.20 A。每秒产生的热量，左罐 0.20 J，右罐 0.40 J。';
    if (this.stage === 1) return '空气受热膨胀，压低与罐相连一侧的液面。比较两支 U 形管各自的液面高度差。';
    return this.parallel
      ? '电阻相同，通电时间相同。左罐的液面差更大，试用 Q = I²Rt 验证。'
      : '电流相同，通电时间相同。右罐的液面差更大，试用 Q = I²Rt 验证。';
  }

  reset() {
    this.simSpeed = 1;
    this.fault = 'normal';
    this.newTrial();
  }
  private newTrial() {
    this.playing = this.switchClosed = false;
    this.ticks = this.timeFraction = 0;
    this.lever = KIT.leverTicks;
  }
  setFault(id: string) {
    const next = id === 'broken' || id === 'vent' || (id === 'shunt-open' && this.parallel) ? id : 'normal';
    if (this.fault === next) return;
    // Changing the setup starts with both vessels at the ambient temperature.
    this.fault = next;
    this.newTrial();
  }
  setSpeed(value: number) {
    if (Number.isFinite(value)) this.simSpeed = Math.max(0.05, Math.min(2, value));
  }
  setPlaying(run: boolean) {
    if (run) {
      if (this.complete) this.newTrial();
      this.switchClosed = true;
    }
    this.playing = run && this.fault !== 'broken';
  }
  toggleSwitch() {
    if (!this.switchClosed) return this.setPlaying(true);
    this.switchClosed = this.playing = false;
  }
  singleStep() {
    if (this.complete) this.newTrial();
    this.playing = false;
    this.timeFraction = 0;
    this.switchClosed = true;
    this.lever = 0;
    if (!this.closed) return;
    // Identical to ticking to the next comparison point at constant power.
    this.ticks = (this.elapsed < 5 ? 5 : this.elapsed < 10 ? 10 : 20) * KIT.ticksPerSecond;
    if (this.complete) this.switchClosed = false;
  }
  update(dt: number) {
    if (!Number.isFinite(dt) || dt <= 0) return false;
    const target = this.switchClosed ? 0 : KIT.leverTicks;
    if (!this.playing && this.lever === target) return false;
    const exact = this.timeFraction + dt * this.simSpeed * KIT.ticksPerSecond;
    let ticks = Math.floor(exact + 1e-8);
    this.timeFraction = exact - ticks;
    if (!ticks) return false;
    // Batch whole 1/1600 s ticks between the contact and timer events.
    const controlTicks = Math.min(ticks, Math.abs(target - this.lever));
    this.lever += Math.sign(target - this.lever) * controlTicks;
    ticks -= controlTicks;
    if (this.playing && this.closed) {
      const heating = Math.min(ticks, LAST - this.ticks);
      this.ticks += heating;
      if (this.complete) {
        this.playing = this.switchClosed = false;
        this.lever = Math.min(ticks - heating, KIT.leverTicks);
      }
    }
    return true;
  }
}
