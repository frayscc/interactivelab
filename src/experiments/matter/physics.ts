/**
 * Each experiment has an ordered set of exact event times on a 1600 Hz grid.
 * The motion laws are closed form, so a step can seek directly to its event.
 * These are classroom time scales. Diffusion and pull-off are illustrative,
 * not fitted experimental data.
 */
export type MatterKind = 'diffusion' | 'lead-cohesion' | 'water-adhesion';
const rate = 1600;
const stops = {
  diffusion: [1.25, 5.5, 11, 16],
  'lead-cohesion': [3.5, 5.25, 7.5, 10],
  'water-adhesion': [2.5, 4.25, 7, 10],
} as const;
export const clamp = (t: number) => Math.max(0, Math.min(1, t));
const blend = (t: number, start: number, end: number) => {
  const u = clamp((t - start) / (end - start));
  return u * u * (3 - 2 * u);
};
export class MatterPhysics {
  private ticks = 0;
  private fractions = 0;
  private readonly events;
  playing = false;
  simSpeed = 1;
  fault: 'normal' | 'dirty' | 'dry' = 'normal';
  constructor(readonly kind: MatterKind) {
    this.events = stops[kind];
  }
  get elapsed() {
    return this.ticks / rate;
  }
  get complete() {
    return this.elapsed === this.events[3];
  }
  get stage() {
    if (this.elapsed < this.events[0]) return 0;
    if (this.elapsed < this.events[1]) return 1;
    return this.elapsed < this.events[2] ? 2 : 3;
  }
  private rewind() {
    this.playing = false;
    this.fractions = this.ticks = 0;
  }
  reset() {
    this.rewind();
    this.fault = 'normal';
    this.simSpeed = 1;
  }
  setFault(id: string) {
    const fault =
      id === 'dirty' && this.kind === 'lead-cohesion'
        ? id
        : id === 'dry' && this.kind === 'water-adhesion'
          ? id
          : 'normal';
    if (fault === this.fault) return;
    this.fault = fault;
    this.rewind();
  }
  setSpeed(value: number) {
    if (Number.isFinite(value)) this.simSpeed = Math.max(0.05, Math.min(2, value));
  }
  setPlaying(value: boolean) {
    if (value && this.complete) this.rewind();
    this.playing = value;
  }
  update(dt: number) {
    if (!this.playing || !Number.isFinite(dt) || dt <= 0) return false;
    const exact = this.fractions + dt * rate * this.simSpeed;
    const steps = Math.floor(exact + 1e-8);
    this.fractions = exact - steps;
    if (steps === 0) return false;
    this.ticks = Math.min(this.events[3] * rate, this.ticks + steps);
    if (this.complete) this.playing = false;
    return true;
  }
  singleStep() {
    if (this.complete) this.rewind();
    this.playing = false;
    this.fractions = 0;
    this.ticks = this.events[this.stage] * rate;
  }

  // Three independently accelerated observations. The vertical coordinate h
  // runs from -1 (bottom) to +1 (top). The odd eigenmodes have no flux at
  // either wall, and the two halves always sum to one.
  get separator() {
    return blend(this.elapsed, 0, 1);
  }
  get upperJarDrop() {
    return 2 * blend(this.elapsed, 1, 1.25);
  }
  get open() {
    return this.elapsed >= 1.25;
  }
  get gasMix() {
    return clamp((this.elapsed - 1.25) / 4.25);
  }
  get liquidMix() {
    return clamp((this.elapsed - 1.25) / 9.75);
  }
  get solidMix() {
    return clamp((this.elapsed - 1.25) / 14.75);
  }
  concentration(h: number, medium: 'gas' | 'liquid' | 'solid') {
    const f = medium === 'gas' ? this.gasMix : medium === 'liquid' ? this.liquidMix : this.solidMix;
    if (!f) return h > 0 ? 0 : h < 0 ? 1 : 0.5;
    // An artificially enlarged interfacial region in the solid. Years pass
    // while only the layers closest to the interface appreciably change.
    if (medium === 'solid') return 0.5 - 0.5 * Math.tanh((12 * h) / Math.sqrt(f));
    if (f < 0.025) return 0.5 - 0.5 * Math.tanh(h / (2 * Math.sqrt(f * f * 2)));
    let c = 0.5;
    for (let n = 1; n <= 57; n += 2) {
      const weight = Math.exp(-5 * n * n * f * f);
      if (weight < 1e-7) break;
      c -= (2 / (Math.PI * n)) * Math.sin((n * Math.PI * h) / 2) * weight;
    }
    return clamp(c);
  }

  // Two abrasive sheets held 9 mm apart by the sliding lap. Only after it
  // retracts can the lower chuck move through the same 9 mm.
  get lap() {
    if (this.fault === 'dirty') return 0;
    const t = this.elapsed;
    if (t < 0.65) return 47 * blend(t, 0, 0.65);
    if (t > 2.85) return 47 * (1 - blend(t, 2.85, 3.5));
    return 47 + 12 * Math.sin(((t - 0.65) * Math.PI * 6) / 2.2) ** 3;
  }
  get polish() {
    return this.fault === 'dirty' ? 0 : blend(this.elapsed, 0.61, 2.85);
  }
  get forkLift() {
    return 9 * (blend(this.elapsed, 3.5, 4.8) - blend(this.elapsed, 5.25, 6.2));
  }
  get slugLift() {
    return this.fault === 'dirty' ? this.forkLift : 9 * blend(this.elapsed, 3.5, 4.8);
  }
  get bonded() {
    return this.fault !== 'dirty' && this.elapsed >= 4.8;
  }
  get massTravel() {
    return this.bonded ? 87 * blend(this.elapsed, 6.2, 7.5) : 0;
  }
  get trayDrop() {
    return this.bonded ? 13 * blend(this.elapsed, 7.5, 9.35) : 0;
  }
  get massDrop() {
    return Math.min(11, this.trayDrop);
  }
  get scissorRotation() {
    const halfSpan = Math.hypot(21, 6.6);
    return Math.asin((6.6 - this.trayDrop / 2) / halfSpan) - Math.atan2(6.6, 21);
  }
  get loaded() {
    return this.trayDrop > 11;
  }

  // Quasi-static rod travel in mm = 60 mm/N * extra force + meniscus height.
  // After breakaway use an underdamped free response for the 0.40 N assembly.
  get wet() {
    return this.fault !== 'dry';
  }
  get contact() {
    return this.wet && this.elapsed >= 2.5 && this.elapsed < 7.25;
  }
  get pull() {
    return blend(this.elapsed, 3.25, 7);
  }
  get crosshead() {
    return -18 * blend(this.elapsed, 0.5, 2.5) + 12.1 * this.pull + 5.9 * blend(this.elapsed, 7.25, 9.5);
  }
  get film() {
    return this.contact ? this.pull * 2.5 : 0;
  }
  get extension() {
    if (!this.wet || this.elapsed < 2.5) return 0;
    if (this.contact) return 9.6 * this.pull;
    const t = this.elapsed - 7.25;
    return (
      9.6 *
      Math.exp(-3.8 * t) *
      (Math.cos(19.85 * t) + (3.8 / 19.85) * Math.sin(19.85 * t)) *
      (1 - blend(t, 2, 2.75))
    );
  }
  get plateTravel() {
    return this.crosshead - this.extension;
  }
  get force() {
    return 0.4 + this.extension / 60;
  }

  get caption() {
    if (this.kind === 'diffusion') {
      if (!this.open) return '密度较大的气体和溶液放在下层。抽去气瓶隔板，比较三个界面。各组按不同比例快放。';
      if (this.stage === 1) return '红棕色二氧化氮向上扩散，空气也进入下瓶。微观放大后，可见粒子无规则运动。';
      if (this.stage === 2) return '蓝色硫酸铜溶液与清水的界面逐渐模糊。液体实验需更长时间，这里按天快放。';
      return '金片与铅片紧压多年，只有界面附近的原子少量互渗。微观图放大了渗入深度。';
    }
    if (this.kind === 'lead-cohesion') {
      if (this.fault === 'dirty')
        return this.elapsed < 5.25
          ? '对照组跳过打磨。凹凸和污染物使两柱难以充分接近，试着直接压紧。'
          : '托叉下降，下柱随之分离。没有形成可靠结合，停止挂重。';
      if (this.stage === 0) return '双面磨片往复打磨，去除表面杂质并减小凹凸。这里是虚拟演示。';
      if (this.stage === 1) return '下柱上升并压紧。足够多的表面原子靠近到很小的距离，铅柱结合。';
      if (!this.loaded) return '托叉离开后下柱仍悬着。将砝码移到挂钩上方，缓慢降低托盘。';
      return '托盘已经离开。两根铅柱仍能悬挂 250 g 砝码，说明粒子间存在引力。';
    }
    if (!this.wet) return '空盘对照。水平玻璃板在空气中缓慢升降，测力计示数近似保持 0.40 N。';
    if (this.elapsed < 2.5) return '先读出玻璃板及附件在空气中的重力，再缓慢下降，让板底水平接触水面。';
    if (this.contact && this.stage === 1) return '水润湿玻璃板。慢慢提起测力计，观察玻璃板下方的水膜和指针。';
    if (this.contact) return '水分子间的引力使水膜保持连续。提板时，液桥对板有向下的拉力，示数增大。';
    return '水膜断开后，额外的拉力消失，指针振动后回到约 0.40 N。示数为模拟值。';
  }
}
