export type FieldId = 'oersted' | 'solenoid-field' | 'ampere-rule';
export type Direction = 1 | -1;
export const COMPASSES = [
  [-120, 15],
  [-94, 56],
  [-50, 67],
  [0, 69],
  [50, 67],
  [94, 56],
  [120, 15],
  [50, -27],
  [0, -27],
  [-50, -27],
] as const;
export const AXIS = { 'solenoid-field': [15, 55], 'ampere-rule': [0, 130] } as const;

// Outside a long magnetised core, use two effective end poles. Coordinates
// are relative to the axis in its horizontal plane. The same field orients
// the compasses and provides streamlines for the field overlay.
export function externalField(x: number, y: number) {
  const rN = Math.hypot(x - 86, y) ** -3;
  const rS = Math.hypot(x + 86, y) ** -3;
  return [(x - 86) * rN - (x + 86) * rS, y * (rN - rS)] as const;
}

const FIELD = COMPASSES.map(([x, y]) => externalField(x, y - 15));
const h = 1 / 1600;
const duration = 3.35;
const openAngle = 0.72;
const marks = [0, 0.25, 0.65, 1] as const;

export class MagneticPhysics {
  playing = false;
  switchClosed = false;
  simSpeed = 1;
  elapsed = 0;
  fault = 'normal';
  winding: Direction = 1;
  polarity: Direction = 1;
  lever = openAngle;
  cell = 0;
  grip = 0;
  hideHand = false;
  readonly needles: { angle: number; speed: number; target: number }[];
  private rest = 0;
  private settling = false;
  private paused = false;
  private lastCurrent = 0;

  constructor(readonly id: FieldId) {
    const count = id === 'oersted' ? 1 : id === 'ampere-rule' ? 0 : COMPASSES.length;
    this.needles = Array.from({ length: count }, () => ({ angle: 0, speed: 0, target: 0 }));
  }

  get exchanging() {
    return this.cell !== Number(this.polarity < 0);
  }
  get current() {
    return this.switchClosed && this.lever === 0 && !this.exchanging && this.fault !== 'broken'
      ? this.polarity
      : 0;
  }
  get north(): Direction {
    return this.polarity === this.winding ? 1 : -1;
  }
  get stage() {
    if (!this.current) return 0;
    if (this.id === 'ampere-rule') return this.grip === 1 ? 3 : this.grip >= marks[2] ? 2 : 1;
    return this.settling ? 1 : 2;
  }
  get visibleGrip() {
    return this.id === 'ampere-rule' && !this.hideHand && this.current ? this.grip : 0;
  }
  get revealPoles() {
    return !!this.current && this.id !== 'oersted' && (this.id !== 'ampere-rule' || this.grip >= 0.96);
  }
  toggleSwitch() {
    this.switchClosed = !this.switchClosed;
    this.grip = 0;
    this.paused = false;
    this.playing = this.switchClosed;
  }
  setPlaying(value: boolean) {
    this.paused = !value;
    this.playing = value;
    if (value) {
      this.switchClosed = true;
      if (this.grip === 1) this.grip = 0;
    }
  }
  setFault(id: string) {
    if (id !== 'normal' && id !== 'broken' && (id !== 'stuck' || !this.needles.length)) return;
    this.fault = id;
    this.lastCurrent = NaN;
    this.grip = 0;
  }
  act(id: string) {
    if (id === 'reverse') this.polarity = this.polarity > 0 ? -1 : 1;
    else if (id === 'wind' && this.id !== 'oersted') this.winding = this.winding > 0 ? -1 : 1;
    else if (id === 'hand' && this.id === 'ampere-rule') {
      this.hideHand = !this.hideHand;
      return;
    } else if (id === 'replay' && this.id === 'ampere-rule') {
      this.hideHand = false;
      this.switchClosed = true;
    } else return;
    this.lastCurrent = NaN;
    this.grip = 0;
    this.paused = false;
    this.playing = this.switchClosed;
  }
  reset() {
    Object.assign(this, new MagneticPhysics(this.id));
  }

  private aim(i: number) {
    if (!this.current) return 0;
    // Angle measured CCW from +Y as seen from above. For a wire along
    // +Y with a compass BELOW, B points along +Y × -Z = -X (west).
    // Earth = (0, 1), illustrative relative field strengths, not a teslameter.
    if (this.id === 'oersted') return Math.atan2(1.85 * this.current, 1);
    const [bx, by] = FIELD[i];
    return Math.atan2(-this.north * bx, this.north * by + 1 / 110000);
  }

  private integrate() {
    const diff = Math.sign(Number(this.polarity < 0) - this.cell);
    if (diff) this.cell = Math.min(1, Math.max(0, this.cell + (diff * h) / 0.88));
    this.lever = Math.min(openAngle, Math.max(0, this.lever + (this.switchClosed ? -1 : 1) * h * 5));
    const current = this.current;
    if (this.lastCurrent !== current) {
      this.lastCurrent = current;
      this.settling = this.needles.length > 0 && this.fault !== 'stuck';
      for (let i = 0; i < this.needles.length; i++) {
        this.needles[i].target = this.aim(i);
        if (this.fault === 'stuck') this.needles[i].speed = 0;
      }
    }
    if (current) {
      this.elapsed += h;
      if (this.id === 'ampere-rule') this.grip = Math.min(1, this.grip + h / duration);
    }
    if (!this.settling) return;
    this.settling = false;
    for (const n of this.needles) {
      const delta = n.target - n.angle;
      const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
      if (Math.abs(arc) < 0.0008 && Math.abs(n.speed) < 0.009) {
        n.angle = n.target;
        n.speed = 0;
      } else {
        n.speed += (152 * Math.sin(arc) - 12 * n.speed) * h;
        n.angle += n.speed * h;
        this.settling = true;
      }
    }
  }

  advance(dt: number, animateCurrent = true) {
    if (this.paused) return false;
    if (
      !this.exchanging &&
      this.lever === (this.switchClosed ? 0 : openAngle) &&
      !this.settling &&
      this.lastCurrent === this.current &&
      (!this.current || (!animateCurrent && (this.id !== 'ampere-rule' || this.grip === 1)))
    )
      return false;
    this.rest += Math.min(dt, 0.05) * this.simSpeed;
    while (this.rest >= h) {
      this.rest -= h;
      this.integrate();
    }
    return true;
  }

  singleStep() {
    this.setPlaying(false);
    this.rest = 0;
    if (this.exchanging) this.cell = Number(this.polarity < 0);
    if (this.fault === 'broken') {
      this.switchClosed = true;
      this.lever = 0;
      this.integrate();
      return;
    }
    if (this.id === 'ampere-rule') {
      this.switchClosed = true;
      this.lever = 0;
      this.hideHand = false;
      const next = marks.find((m) => m > this.grip) ?? marks[0];
      this.integrate();
      this.grip = next;
      return;
    }
    // Open → initial deflection → equilibrium → release to terrestrial north.
    if (!this.current) {
      this.lever = 0;
      this.switchClosed = true;
      for (let i = 0; i < 180; i++) this.integrate();
    } else {
      if (!this.settling) {
        this.lever = openAngle;
        this.switchClosed = false;
      }
      this.integrate();
      for (let i = 0; this.settling && i < 5 / h; i++) this.integrate();
    }
  }
}
