import { ease, Timeline, hz } from '../charge/timeline';

const steps = [0.93, 1.3, 1.93, 2.65, 4, 4.9, 5.85, 6.9, 8.5];
export class Electroscope extends Timeline {
  sign = -1;
  advanced = false;
  leftAngle = 0;
  rightAngle = 0;
  private vl = 0;
  private vr = 0;

  get end() {
    return this.advanced ? 8.5 : 4;
  }
  get marks() {
    return steps;
  }
  get stage() {
    return this.time < 1.2 ? 0 : this.time < 2.6 ? 1 : this.time <= 4 ? 2 : this.time < 6.9 ? 3 : 4;
  }
  get approach() {
    return ease(this.time, 0, 1.2) - ease(this.time, 2.6, 3.6);
  }
  get contact() {
    return this.time >= 1.2 && this.time <= 2.6;
  }
  get bridge() {
    return ease(this.time, 4, 4.9) - ease(this.time, 7.4, 8.25);
  }
  get connected() {
    return this.time >= 4.9 && this.time <= 7.4;
  }
  get uptake() {
    return this.fault === 'neutral' ? 0 : ease(this.time, 1.2, 2.6);
  }
  get shared() {
    return this.advanced && this.fault !== 'insulator' ? ease(this.time, 4.9, 6.9) : 0;
  }
  // Relative charge units. Equal instruments and negligible rod capacitance.
  get source() {
    return this.fault === 'neutral' ? 0 : this.sign * (12 - 8 * this.uptake);
  }
  get right() {
    return this.sign * 4 * this.uptake * this.shared;
  }
  get left() {
    return this.sign * 8 * this.uptake - this.right;
  }
  // Before contact a neutral detector polarises. The two induced charges
  // cancel, but the like signs carried by the leaves still repel.
  get induction() {
    return this.fault === 'neutral' ? 0 : this.sign * 2 * this.approach ** 2 * (1 - this.uptake);
  }

  integrate() {
    if (!this.time) {
      this.leftAngle = this.rightAngle = this.vl = this.vr = 0;
      return;
    }
    // Qualitative, damped response; the spread is not a calibrated charge meter.
    const a = Math.abs(this.left + this.induction) * 0.086;
    const b = Math.abs(this.right) * 0.086;
    this.vl += (155 * (a - this.leftAngle) - 17 * this.vl) / hz;
    this.vr += (155 * (b - this.rightAngle) - 17 * this.vr) / hz;
    this.leftAngle += this.vl / hz;
    this.rightAngle += this.vr / hz;
    if (this.time === 4 || this.time === 8.5) {
      this.leftAngle = a;
      this.rightAngle = b;
      this.vl = this.vr = 0;
    }
  }
  act(id: string) {
    if (id === 'polarity') {
      this.sign *= -1;
      this.rewind();
    } else if (id === 'bridge') {
      if (this.time >= this.end && this.advanced) this.rewind();
      this.advanced = true;
      this.setPlaying(true);
    } else if (id === 'single') {
      this.advanced = false;
      this.rewind();
    }
  }
  reset() {
    Object.assign(this, new Electroscope());
  }
  snapshot() {
    const { sign, time, stage, left, right, source, leftAngle, rightAngle, connected, induction } = this;
    return { sign, time, stage, left, right, source, leftAngle, rightAngle, connected, induction };
  }
}
