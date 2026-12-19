import { ease, Timeline, hz } from '../charge/timeline';
const steps = [0.8, 1.6, 2.4, 3.2, 4.4, 4.63, 5.2, 7.5];
// Minimum gap at the bottom of two inward-tilted 10 mm radius rods, 108 mm
// below pivots spaced 52 mm apart. Keep a small optical gap at contact.
export const freeGap = (a: number) => 52 + 216 * Math.sin(a) - 20 * Math.cos(a);
const stop = Math.atan2(10, 108) - Math.asin((26 - 0.2) / Math.hypot(108, 10));
export class Friction extends Timeline {
  mode = 0;
  angle = 0;
  private v = 0;
  get end() {
    return 7.5;
  }
  get marks() {
    return steps;
  }
  get stage() {
    return this.time < 0.8 ? 0 : this.time < 3.2 ? 1 : this.time < 4.4 ? 2 : 3;
  }
  get left() {
    return this.mode === 2 ? 1 : -1;
  }
  get right() {
    return this.mode === 0 ? -1 : 1;
  }
  get alike() {
    return this.left === this.right;
  }
  get padX() {
    return 41 * (ease(this.time, 0, 0.8) - ease(this.time, 3.2, 4.4));
  }
  get padZ() {
    return this.stage === 1 ? 12 * Math.sin((this.time - 0.8) * Math.PI * 2.5) ** 3 : 0;
  }
  get transfer() {
    return this.fault === 'damp' ? 0 : ease(this.time, 0.8, 3.2);
  }
  get chargeL() {
    return this.transfer * this.left;
  }
  get chargeR() {
    return this.transfer * this.right;
  }
  integrate() {
    if (this.time <= 4.4 || !this.transfer) {
      this.angle = this.v = 0;
      return;
    }
    // The carriers are held during rubbing. After withdrawal release both
    // together, using a symmetric damped pendulum with a centre-force model.
    const d = 52 + 161 * Math.sin(this.angle);
    const force = this.chargeL * this.chargeR * 0.73 * (52 / d) ** 2;
    this.v += (65 * (force * Math.cos(this.angle) - Math.sin(this.angle)) - 5.4 * this.v) / hz;
    this.angle += this.v / hz;
    if (this.angle <= stop) {
      this.angle = stop;
      this.v = 0;
    }
  }
  act(id: string) {
    if (id === 'materials') {
      this.mode = (this.mode + 1) % 3;
      this.rewind();
    }
  }
  reset() {
    Object.assign(this, new Friction());
  }
  snapshot() {
    const { time, stage, angle, chargeL, chargeR, padX, padZ } = this;
    return { time, stage, angle, chargeL, chargeR, clothL: -chargeL, clothR: -chargeR, padX, padZ };
  }
}
