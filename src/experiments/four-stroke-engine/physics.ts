/** A slow, externally turned teaching model with ideal valve timing.
 * Dimensions in mm, angles in crank degrees. The clearance volumes in this
 * model give geometric compression ratios 10 and 17 (ignoring valve relief). */
export const strokes = ['吸气', '压缩', '做功', '排气'] as const;
export const chamber = (diesel: boolean) => (diesel ? 2.25 : 4);
const ticksPerDegree = 10;
const cycle = 720 * ticksPerDegree;
const rate = 900; // One 4-stroke cycle in 8 s at classroom speed.

export class Cycle {
  private ticks = 0;
  private fraction = 0;
  playing = false;
  firing = true;
  speed = 1;
  get degrees() {
    return this.ticks / ticksPerDegree;
  }
  get stage() {
    return Math.floor(this.ticks / 1800);
  }
  get radians() {
    return (this.degrees * Math.PI) / 180;
  }
  get phase() {
    return (this.ticks % 1800) / 1800;
  }
  get crankX() {
    return 18 * Math.sin(this.radians);
  }
  get crankZ() {
    return 60 + 18 * Math.cos(this.radians);
  }
  get tilt() {
    return Math.asin(this.crankX / 54);
  }
  get pinZ() {
    return this.crankZ + Math.sqrt(54 ** 2 - this.crankX ** 2);
  }
  get travel() {
    return 132 - this.pinZ;
  }
  get lift() {
    return 5.8 * Math.sin(Math.PI * this.phase) ** 2;
  }
  get inlet() {
    return this.stage === 0 ? this.lift : 0;
  }
  get exhaust() {
    return this.stage === 3 ? this.lift : 0;
  }
  get spark() {
    return this.firing && this.degrees >= 351 && this.degrees < 364;
  }
  get injecting() {
    return this.firing && this.degrees >= 345 && this.degrees < 379;
  }
  get burning() {
    return this.firing && this.stage === 2;
  }
  get gas() {
    if (!this.firing) return '空气';
    return ['混合气', '混合气', '高温燃气', '废气'][this.stage];
  }
  caption(pair: boolean) {
    if (!this.firing) return '外力带转，停止供油。气门和活塞仍联动，缸内没有燃烧做功。';
    if (this.injecting && pair) {
      if (this.degrees < 351) return '右缸开始向压缩后的高温空气中喷入柴油，左缸仍在压缩混合气。';
      if (this.burning) return '高温燃气开始膨胀做功。右缸仍在喷油，柴油在高温空气中燃烧。';
      return '左缸火花塞放电点燃混合气，右缸喷入的柴油在高温空气中自行着火。';
    }
    if (this.spark) return '压缩末期，火花塞放电点燃混合气，气体温度和压强迅速上升。';
    return [
      pair
        ? '进气门打开，活塞下行。左侧吸入汽油和空气的混合物，右侧只吸入空气。'
        : '进气门打开，排气门关闭。活塞下行，汽油和空气的混合物进入气缸。',
      pair
        ? '两气门关闭，活塞上行。右缸压缩比更大，空气温度升得更高。'
        : '两气门关闭，活塞上行压缩混合气，机械能转化为内能。',
      pair
        ? '两种发动机都靠高温燃气膨胀推动活塞下行，经连杆带动曲轴。'
        : '两气门关闭，高温燃气膨胀，推动活塞向下做功，内能转化为机械能。',
      '排气门打开，活塞上行排出废气。曲轴转两周，完成四个冲程，做功一次。',
    ][this.stage];
  }
  update(dt: number) {
    if (!this.playing || dt <= 0) return false;
    const elapsed = this.fraction + dt * rate * this.speed;
    const n = Math.floor(elapsed + 1e-9);
    this.fraction = elapsed - n;
    this.ticks = (this.ticks + n) % cycle;
    return n !== 0;
  }
  seek(degrees: number) {
    this.playing = false;
    this.fraction = 0;
    this.ticks = Math.min(cycle - 1, Math.max(0, Math.round(degrees * ticksPerDegree)));
  }
  step() {
    // Include the brief charge ignition window as its own stop.
    this.seek([90, 270, 355, 450, 630].find((v) => this.degrees < v) ?? 0);
  }
  reset() {
    this.seek(0);
    this.firing = true;
  }
}
