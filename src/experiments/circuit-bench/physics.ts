import { Movement } from '../ohm/physics';
import { solve, type Wire, type Branch, type Solution } from './solver';
import type { Lesson } from './lessons';

export const pairs = ['BC', 'AC', 'AD', 'BD', 'AB', 'CD'];
export const samples = [
  // length and area are scaled on the sample stand. R is the equivalent sample
  // resistance in this teaching model, not inferred from the size on screen.
  { material: '镍铬', length: 1, area: 1, r: 10 },
  { material: '镍铬', length: 0.5, area: 1, r: 5 },
  { material: '镍铬', length: 1, area: 2, r: 5 },
  { material: '锰铜', length: 1, area: 1, r: 4 },
  { material: '钨丝', length: 1, area: 1, r: 6 },
  { material: '钨丝 · 热', length: 1, area: 1, r: 18 },
  { material: '玻璃', length: 1, area: 1, r: 1e8 },
  { material: '玻璃 · 热', length: 1, area: 1, r: 30 },
];
const H = 1 / 1600,
  OPEN = 0.96;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const has = (w: Wire[], t: string) => w.some((e) => e.includes(t));
export const wireKey = (w: Wire) => [...w].sort().join('/');
export class Circuit {
  readonly ammeter = new Movement(17.2);
  readonly voltmeter = new Movement(15.8);
  wires: Wire[] = [];
  result!: Solution;
  switchClosed = false;
  angle = OPEN;
  sides = [true, true];
  sideAngles = [0, 0];
  playing = false;
  speed = 1;
  phase = 0;
  motorRotation = 0;
  // Slide fraction measured from the left A end.
  slide = 0;
  pair = 0;
  graphite = false;
  parallel = false;
  point = 0;
  variant = 0;
  high = false;
  reverse = false;
  fault = 'normal';
  custom = false;
  revision = 0;
  private elapsed = 0;
  private settling = false;
  private pulse = 0;
  private travel?: { from: number; to: number; tick: number };
  constructor(readonly id: Lesson) {
    this.high = this.meterLesson || id === 'resistance-factors';
    this.preset();
  }
  get meterLesson() {
    return this.id === 'ammeter' || this.id === 'voltmeter';
  }
  get law() {
    return this.id === 'current-law' || this.id === 'voltage-law';
  }
  get regulator() {
    return ['rheostat', 'resistance-measurement', 'lamp-power'].includes(this.id);
  }
  get hasA() {
    return this.regulator || ['current-law', 'ammeter', 'resistance-factors'].includes(this.id);
  }
  get hasV() {
    return this.regulator || ['voltage-law', 'voltmeter'].includes(this.id);
  }
  get sample() {
    return samples[this.variant];
  }
  get measuringR() {
    return this.id === 'resistance-measurement';
  }
  get resistor() {
    return !this.graphite && (this.measuringR || this.id === 'rheostat') && this.variant === 0;
  }
  get load() {
    if (this.id === 'resistance-factors') return 'sample';
    if (this.resistor) return 'resistor';
    if (this.id === 'circuit-states') return ['lamp', 'motor', 'buzzer'][this.variant];
    return 'lamp';
  }
  get dual() {
    return (
      this.law ||
      this.id === 'series-parallel-circuit' ||
      (this.id === 'circuit-states' && this.variant === 0)
    );
  }
  get branches() {
    return this.id === 'series-parallel-circuit';
  }
  get third() {
    return this.id === 'lamp-power' && this.variant === 1;
  }
  get supply() {
    return this.third ? 4.5 : 3;
  }
  get lamp() {
    return this.id === 'ammeter' && this.variant === 1
      ? { volts: 3, amps: 0.75 }
      : this.third
        ? { volts: 3.8, amps: 1.2 / 3.8 }
        : this.regulator
          ? { volts: 2.5, amps: 0.3 }
          : { volts: 3, amps: 0.25 };
  }
  get aRange() {
    return has(this.wires, 'AH') ? 3 : 0.6;
  }
  get vRange() {
    return has(this.wires, 'VH') ? 15 : 3;
  }
  get a() {
    return this.result.current.A ?? 0;
  }
  get v() {
    return this.result.drop.V ?? 0;
  }
  get aGoal() {
    return clamp(this.a / this.aRange, -0.016, 1.016);
  }
  get vGoal() {
    return clamp(this.v / this.vRange, -0.016, 1.016);
  }
  get live() {
    return this.switchClosed && this.angle === 0 && !this.result.short;
  }
  get energised() {
    return Object.values(this.result.current).some((i) => Math.abs(i) > 1e-5);
  }
  get overload() {
    return this.a > this.aRange + 1e-5 || this.v > this.vRange + 1e-5;
  }
  get backwards() {
    return this.a < -1e-5 || this.v < -1e-5;
  }
  get steady() {
    return (
      !this.travel &&
      this.angle === (this.switchClosed ? 0 : OPEN) &&
      this.sides.every((s, i) => this.sideAngles[i] === (s ? 0 : OPEN)) &&
      this.ammeter.settled(this.aGoal) &&
      this.voltmeter.settled(this.vGoal)
    );
  }
  get effective() {
    const left = has(this.wires, 'A'),
      right = has(this.wires, 'B');
    if (!has(this.wires, 'C') && !has(this.wires, 'D') && !(left && right)) return 0;
    return left && right ? 50 : left ? 50 * this.slide : right ? 50 * (1 - this.slide) : 0;
  }
  get targetCount() {
    return this.id === 'voltmeter' ? 2 : this.id === 'voltage-law' ? 4 : 3;
  }
  get pointLabel() {
    return this.id === 'voltmeter'
      ? ['灯泡', '电源'][this.point]
      : this.id === 'voltage-law'
        ? ['L₁', 'L₂', '电源', '单节'][this.point]
        : ['A', 'B', 'C'][this.point];
  }
  get issue() {
    if (this.result.short) return '电源被短接，模拟保护已切断电流。请断开开关，检查导线和电流表。';
    if (this.backwards) return '指针反偏，请断开开关并对调电表引线。';
    if (this.overload) return '指针超过满刻度，请先断开开关，改用更大量程。';
    if (this.custom && this.hasV && this.v > 0.01 && !this.energised && this.switchClosed)
      return '电压表可能串入干路，检查它是否并接在被测元件两端。';
    if (!this.switchClosed) return '请先闭合开关';
    if (!this.steady) return '等待指针稳定';
    if (!this.energised && this.id !== 'resistance-factors') return '电路未接通，请检查断点';
    return '';
  }
  // All preset connections go through the same editable terminal graph as student wires.
  preset() {
    const w: Wire[] = [['P', 'SI']];
    const lead = (a: string, b: string) => {
      w.push([a, b]);
    };
    const attach = (meter: 'A' | 'V', from: string, to: string) => {
      const plus =
        meter +
        ((this.meterLesson && this.high) ||
        (meter === 'A' && this.id === 'resistance-factors') ||
        (meter === 'V' && this.third)
          ? 'H'
          : 'L');
      const minus = meter + '0';
      if (this.reverse && this.meterLesson) {
        lead(from, minus);
        lead(plus, to);
      } else {
        lead(from, plus);
        lead(minus, to);
      }
    };
    const connect = (a: string, b: string, position: number) => {
      if (this.id === 'current-law' && position === this.point) attach('A', a, b);
      else lead(a, b);
    };
    if (this.regulator) {
      const [input, output] = pairs[this.pair];
      lead('SO', input);
      attach('A', output, 'R1');
      lead('L1', 'N');
      attach('V', 'R1', 'L1');
    } else if (this.dual) {
      let first = 'R1',
        second = 'R2';
      if (this.branches) {
        lead('K1', 'R1');
        lead('K2', 'R2');
        first = 'J1';
        second = 'J2';
      }
      if (this.parallel) {
        // For a main-lead measurement the negative ammeter post is the junction.
        const joint = this.id === 'current-law' && this.point === 0 ? 'A0' : 'SO';
        if (joint === 'A0') lead('SO', 'AL');
        connect(joint, first, 1);
        connect(joint, second, 2);
        lead('L1', 'L2');
        lead('L2', 'N');
      } else {
        connect('SO', second, 0);
        connect('L2', first, 1);
        connect('L1', 'N', 2);
      }
    } else {
      if (this.hasA) attach('A', 'SO', 'R1');
      else lead('SO', 'R1');
      lead('L1', 'N');
    }
    if (this.hasV && !this.regulator) {
      const points: Wire[] =
        this.id === 'voltmeter'
          ? [
              ['R1', 'L1'],
              ['P', 'N'],
            ]
          : [
              ['R1', 'L1'],
              ['R2', 'L2'],
              ['P', 'N'],
              ['Tap', 'N'],
            ];
      attach('V', ...points[this.point]);
    }
    if (this.fault === 'open') w.splice(0, 1);
    if (this.fault === 'bypass') lead('R1', 'L1');
    if (this.fault === 'short') lead('SO', 'N');
    this.wires = w;
    this.custom = false;
    this.solve();
  }
  edit(wires: Wire[]) {
    this.switchClosed = false;
    this.playing = false;
    this.travel = undefined;
    this.wires = wires;
    this.custom = true;
    this.fault = 'normal';
    if (this.meterLesson) this.high = has(wires, this.hasA ? 'AH' : 'VH');
    this.solve();
  }
  solve() {
    const b: Branch[] = this.wires.map(([a, c], i) => ({ name: 'w' + i, a, b: c, ohms: 0.0001 }));
    const edge = (name: string, a: string, c: string, ohms = 0.0001, lamp?: Branch['lamp']) =>
      b.push({ name, a, b: c, ohms, lamp });
    if (this.angle === 0 && this.switchClosed) edge('S', 'SI', 'SO');
    if (this.branches)
      this.sides.forEach((s, i) => {
        if (s && !this.sideAngles[i]) edge('S' + (i + 1), 'J' + (i + 1), 'K' + (i + 1));
      });
    if (this.graphite) edge('left', 'A', 'C', this.slide * 50);
    else if (this.regulator) {
      edge('left', 'A', 'C', this.slide * 50);
      edge('right', 'C', 'B', (1 - this.slide) * 50);
      edge('rod', 'C', 'D');
    }
    // The two red terminals are alternative taps, not separate instruments.
    if (this.hasA) edge('A', this.aRange === 3 ? 'AH' : 'AL', 'A0', 0.001);
    if (this.hasV) edge('V', this.vRange === 15 ? 'VH' : 'VL', 'V0', 1e6);
    const bulb = this.load === 'lamp' ? this.lamp : undefined;
    const r = bulb
      ? bulb.volts / bulb.amps
      : this.load === 'sample'
        ? this.sample.r
        : this.resistor
          ? 10
          : this.load === 'motor'
            ? 15
            : 30;
    edge('load', 'R1', 'L1', r, bulb);
    if (this.dual) {
      const l2 = { volts: 3, amps: this.variant === 1 ? 0.15 : 0.25 };
      edge('lamp2', 'R2', 'L2', 3 / l2.amps, l2);
    }
    this.result = solve(b, this.supply);
    this.revision++;
    this.settling = true;
  }
  setSwitch(value: boolean) {
    this.pulse = 0;
    this.switchClosed = value;
    this.playing = value;
    this.solve();
  }
  setSide(i: number) {
    this.sides[i] = !this.sides[i];
    this.solve();
  }
  setSlide(t: number) {
    this.slide = clamp(t, 0, 1);
    this.travel = undefined;
    this.solve();
  }
  automatic(to: number) {
    this.travel = { from: this.slide, to, tick: 0 };
    this.settling = true;
  }
  adjustRated() {
    const { amps, volts } = this.lamp;
    this.automatic(1 - (this.supply - volts) / amps / 50);
  }
  action(id: string) {
    if (id === 'pulse') {
      this.setSwitch(true);
      this.pulse = 0.55;
      return;
    }
    if (id === 'rated') {
      this.adjustRated();
      return;
    }
    if (id === 'side1' || id === 'side2') {
      this.setSide(id === 'side1' ? 0 : 1);
      return;
    }
    if (id === 'graphite') {
      this.graphite = !this.graphite;
      this.pair = this.graphite ? 1 : 0;
      this.slide = this.graphite ? 1 : 0;
      this.variant = 1;
    }
    if (id === 'baseline') this.variant = 0;
    if (id === 'heat') this.variant = this.variant < 4 ? 4 : this.variant ^ 1;
    if (id === 'mode') this.parallel = !this.parallel;
    if (id === 'range') this.high = !this.high;
    if (id === 'reverse') this.reverse = !this.reverse;
    if (this.custom && this.meterLesson && (id === 'range' || id === 'reverse')) {
      const name = this.hasA ? 'A' : 'V',
        red = name + (this.high ? 'H' : 'L'),
        other = name + (id === 'range' ? (this.high ? 'L' : 'H') : '0');
      const swap = (t: string) => (t === red ? other : t === other ? red : t);
      this.wires = this.wires.map(([a, b]) => [swap(a), swap(b)]);
      this.solve();
      return;
    }
    if (id === 'point') this.point = (this.point + 1) % this.targetCount;
    if (this.graphite && (id === 'pair' || id === 'variant')) return;
    if (id === 'pair') {
      this.pair = (this.pair + 1) % pairs.length;
      this.slide = pairs[this.pair][0] === 'A' ? 1 : 0;
    }
    if (id === 'variant') {
      const count = this.id === 'circuit-states' ? 3 : this.id === 'resistance-factors' ? samples.length : 2;
      this.variant = (this.variant + 1) % count;
      if (this.id === 'circuit-states' && this.fault === 'bypass') this.fault = 'normal';
      if (this.regulator) this.slide = pairs[this.pair][0] === 'A' ? 1 : 0;
      if (this.custom && this.id !== 'circuit-states') {
        this.solve();
        return;
      }
    }
    this.travel = undefined;
    this.preset();
  }
  step() {
    if (!this.switchClosed) this.setSwitch(true);
    else if (this.custom) {
      if (this.regulator) this.automatic(this.slide >= 0.999 ? 0 : Math.min(1, this.slide + 0.2));
    } else if (this.id === 'current-law' || (this.hasV && !this.regulator)) this.action('point');
    else if (this.regulator) this.automatic(this.slide >= 0.999 ? 0 : Math.min(1, this.slide + 0.2));
    else if (this.id === 'ammeter') this.action('range');
    else if (this.branches) this.setSide(0);
    else if (this.id === 'circuit-states') this.setFault(this.fault === 'normal' ? 'bypass' : 'normal');
    else this.action('variant');
    this.playing = false;
  }
  setFault(id: string) {
    if (id === 'bypass') this.variant = 0;
    this.fault = id;
    this.preset();
  }
  update(dt: number) {
    if (!Number.isFinite(dt) || dt <= 0) return false;
    const time = Math.min(0.1, dt) * this.speed;
    if (this.playing) {
      this.phase = (this.phase + time * 0.35) % 1;
      if (this.load === 'motor') this.motorRotation += time * 40 * this.result.current.load;
    }
    if (!this.settling && !this.pulse) return false;
    this.elapsed += time;
    const count = Math.floor(this.elapsed / H + 1e-9);
    this.elapsed -= count * H;
    for (let k = 0; k < count; k++) {
      if (this.pulse > 0 && (this.pulse -= H) <= 0) this.setSwitch(false);
      if (this.travel) {
        // Solve the slider at 160 Hz, independent of the display refresh rate.
        const s = this.travel;
        const t = Math.min(1, ++s.tick * H * 3);
        if (s.tick % 10 === 0 || t === 1) {
          this.slide = s.from + (s.to - s.from) * t * t * (3 - 2 * t);
          if (t === 1) this.travel = undefined;
          this.solve();
        }
      }
      const angle = (a: number, c: boolean) => clamp(a + (c ? -1 : 1) * H * 6, 0, OPEN);
      const old = this.angle;
      this.angle = angle(old, this.switchClosed);
      if (old && this.angle === 0) this.solve();
      if (this.branches)
        for (let i = 0; i < 2; i++) {
          const oldSide = this.sideAngles[i];
          this.sideAngles[i] = angle(oldSide, this.sides[i]);
          if (oldSide && this.sideAngles[i] === 0) this.solve();
        }
      this.ammeter.tick(this.aGoal);
      this.voltmeter.tick(this.vGoal);
      if (this.steady) {
        this.settling = false;
        if (!this.pulse) break;
      }
    }
    return true;
  }
  reset() {
    const previous = this.revision;
    Object.assign(this, new Circuit(this.id));
    this.revision = previous + 1;
  }
}
