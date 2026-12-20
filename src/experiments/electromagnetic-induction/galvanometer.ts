/** Shared moving-coil movement, updated on the same 1,600 Hz clock as its source. */
export const movement = { maxAngleDeg: 50, needleOmega: 16, dampingRatio: 0.74 } as const;
const { maxAngleDeg, needleOmega, dampingRatio } = movement;
const DT = 1 / 1600;
export class Galvanometer {
  pointerDeg = 0;
  private needleSpeed = 0;
  settling = false;
  reset() {
    this.pointerDeg = this.needleSpeed = 0;
    this.settling = false;
  }
  tick(target: number) {
    // Jθ'' + cθ' + kθ = K I. Semi-implicit Euler with physical end stops.
    const w = needleOmega;
    this.needleSpeed += (w * w * (target - this.pointerDeg) - 2 * dampingRatio * w * this.needleSpeed) * DT;
    this.pointerDeg += this.needleSpeed * DT;
    if (Math.abs(this.pointerDeg) >= maxAngleDeg) {
      this.pointerDeg = Math.sign(this.pointerDeg) * maxAngleDeg;
      this.needleSpeed = 0;
    }
    const rest = Math.max(-maxAngleDeg, Math.min(maxAngleDeg, target));
    this.settling = Math.abs(this.pointerDeg - rest) > 0.005 || Math.abs(this.needleSpeed) > 0.08;
    if (!this.settling) {
      this.pointerDeg = rest;
      this.needleSpeed = 0;
    }
  }
}
