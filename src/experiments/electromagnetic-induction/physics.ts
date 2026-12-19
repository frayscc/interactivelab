/** Motional emf in a steady, vertical 32 mm wide gap. Changing B or
 * swapping magnets selects a new trial rather than inducing a transformer
 * emf. The centre-zero meter's moving coil has inertia and viscous damping.
 */
export const INDUCTION = {
  gapM: 0.032,
  bTesla: 0.24,
  resistanceOhm: 40,
  fullScaleUA: 15,
  maxAngleDeg: 50,
  halfStrokeX: 18,
  halfStrokeZ: 8.5,
  openAngle: 0.96,
  needleOmega: 16, // natural angular frequency, rad/s (illustrative meter)
  dampingRatio: 0.74,
} as const;

const P = INDUCTION;
const QUARTER = Math.PI / 2;
const TAU = 2 * Math.PI;
const DT = 1 / 1600;
const clip = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
const advance = (x: number, to: number, step: number) => x + clip(to - x, -step, step);
export type Motion = 'free' | 'across' | 'along';
export type Fault = 'normal' | 'broken' | 'stuck';

export class InductionPhysics {
  playing = false;
  switchClosed = true;
  switchAngle = 0;
  motion: Motion = 'free';
  fault: Fault = 'normal';
  field = 1;
  drive = 1;
  simSpeed = 1;
  x = 0;
  z = 0;
  flipT = 0;
  flipped = false;
  elapsed = 0;
  pointerDeg = 0;
  private needleSpeed = 0;
  private settling = false;
  private speedX = 0;
  private speedZ = 0;
  private phase = 0;
  private toPhase: number | null = null;
  private tracking = false;
  private targetX = 0;
  private targetZ = 0;
  private accumulator = 0;
  private controlsClock = 0;

  get exchanging() {
    return this.flipT !== Number(this.flipped);
  }
  get closed() {
    return this.switchClosed && this.switchAngle === 0 && this.fault !== 'broken';
  }
  get bTesla() {
    return P.bTesla * this.field * (this.flipped ? -1 : 1);
  }
  get vx() {
    return this.exchanging ? 0 : this.speedX;
  }
  get vz() {
    return this.exchanging ? 0 : this.speedZ;
  }
  get velocity() {
    return Math.hypot(this.vx, this.vz);
  }
  // Positive vx (mm/s) with B downward drives positive charge toward b, +Y.
  // The parallel component vz contributes nothing, even on a diagonal drag.
  get emfMv() {
    return this.vx * this.bTesla * P.gapM;
  }
  get currentUA() {
    return this.closed ? (this.emfMv * 1000) / P.resistanceOhm : 0;
  }
  get halfStroke() {
    return this.motion === 'along' ? P.halfStrokeZ : P.halfStrokeX;
  }
  get peakSpeed() {
    return this.drive * QUARTER * this.halfStroke;
  }
  get stage() {
    if (this.exchanging || this.field === 0) return -1;
    if (!this.vx) return this.vz ? 3 : 0;
    return this.vx > 0 ? 1 : 2;
  }
  get caption() {
    if (this.exchanging) return '正在更换磁极，暂不读数。换好后再比较同一运动方向下的电流。';
    if (this.field === 0) return '移走磁体后，导体棒运动也没有感应电流。';
    if (!this.velocity) {
      if (this.pointerDeg) return '导体棒此刻静止，电流为零。表针受惯性和阻尼影响，回零需要时间。';
      const hint = this.motion === 'along' ? '上下拖动' : this.motion === 'across' ? '左右拖动' : '向任意方向拖动';
      return '按住导体棒 a 端' + hint + '，观察表针。点「开始」可自动往复。';
    }
    if (!this.vx) return '导体棒沿磁感线运动，没有切割磁感线，感应电流为零。';
    if (!this.closed) {
      if (this.switchAngle !== 0 && this.switchClosed) return '闸刀正在闭合，等待触点接通。';
      return this.switchClosed
        ? '导线内部断路。虽然切割磁感线产生了感应电动势，回路中仍没有电流。'
        : '断开开关，即便切割磁感线，棒两端也只有感应电动势，没有持续电流。';
    }
    const direction = this.currentUA > 0 ? 'a → b' : 'b → a';
    if (this.fault === 'stuck')
      return '表针被卡住了，实际电流沿 ' + direction + '。不能只凭指针不动就判断没有电流。';
    if (Math.abs(this.currentUA) > P.fullScaleUA)
      return '棒中电流 ' + direction + '，瞬时电流超出表盘量程。试着慢一些拖动。';
    if (this.vz) return '斜向运动时，只有水平方向的分速度使导体切割磁感线。棒中电流 ' + direction + '。';
    return (this.vx > 0 ? '向右' : '向左') + '切割磁感线，闭合回路中产生感应电流。棒中电流 ' + direction + '。';
  }

  reset() {
    Object.assign(this, new InductionPhysics());
  }
  toggleSwitch() {
    this.switchClosed = !this.switchClosed;
    this.settling = true;
  }
  flip() {
    if (this.tracking) this.startDrag();
    this.flipped = !this.flipped;
    this.settling = true;
  }
  setFault(id: string) {
    this.fault = id === 'broken' || id === 'stuck' ? id : 'normal';
    if (this.fault === 'stuck') this.pointerDeg = this.needleSpeed = 0;
    this.settling = true;
  }
  setSlider(id: string, value: number) {
    if (!Number.isFinite(value)) return;
    if (id === 'drive') this.drive = clip(value, 0.5, 1.5);
    if (id === 'field') {
      this.field = clip(value, 0, 1.5);
      this.settling = true;
    }
  }
  setSpeed(value: number) {
    if (Number.isFinite(value)) this.simSpeed = clip(value, 0.05, 2);
  }
  setPlaying(run: boolean) {
    this.toPhase = null;
    if (this.tracking) this.startDrag();
    this.playing = run;
    // A pause freezes both the rod and the needle. Taking hold of the rod
    // instead stops the actual motion and lets the meter return naturally.
    this.settling = false;
  }
  private alignPhase() {
    const pos = this.motion === 'along' ? this.z : this.x;
    this.phase = Math.asin(clip(pos / this.halfStroke, -1, 1));
  }
  setMotion(motion: Motion) {
    if (motion === this.motion) return;
    const changeAxis = (motion === 'along') !== (this.motion === 'along');
    this.motion = motion;
    if (this.playing && !changeAxis) return;
    const auto = this.playing;
    this.startDrag();
    this.playing = auto;
  }
  singleStep() {
    this.setPlaying(true);
    this.toPhase = (Math.floor(this.phase / QUARTER + 1e-8) + 1) * QUARTER;
  }
  startDrag() {
    this.playing = this.tracking = false;
    this.settling = true;
    this.speedX = this.speedZ = this.accumulator = 0;
    this.toPhase = null;
    this.alignPhase();
  }
  drag(first: number, second?: number) {
    if (this.exchanging || !Number.isFinite(first) || (second !== undefined && !Number.isFinite(second))) return;
    if (!this.tracking) this.startDrag();
    this.tracking = true;
    const horizontal = this.motion === 'along' ? undefined : first;
    const vertical = this.motion === 'along' ? first : this.motion === 'free' ? second : undefined;
    this.targetX = horizontal === undefined ? this.x : (clip(horizontal, 0, 1) * 2 - 1) * P.halfStrokeX;
    this.targetZ = vertical === undefined ? this.z : (clip(vertical, 0, 1) * 2 - 1) * P.halfStrokeZ;
  }

  private tickDrag() {
    // Interpolate pointer samples over ~25 ms. Both components use the same
    // factor so a straight diagonal stays straight even for fast strokes.
    const dx = this.targetX - this.x;
    const dz = this.targetZ - this.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.002) {
      this.x = this.targetX;
      this.z = this.targetZ;
      this.startDrag();
      return;
    }
    const rate = Math.min(40, 180 / distance);
    this.speedX = dx * rate;
    this.speedZ = dz * rate;
    this.x += this.speedX * DT;
    this.z += this.speedZ * DT;
    this.elapsed += DT;
  }

  private tickAuto() {
    this.phase += DT * QUARTER * this.drive;
    if (this.toPhase !== null && this.phase >= this.toPhase - 1e-10) {
      this.phase = this.toPhase;
      this.toPhase = null;
      this.playing = false;
    }
    if (this.phase >= TAU - 1e-10) {
      this.phase = Math.max(0, this.phase - TAU);
      if (this.toPhase !== null) this.toPhase -= TAU;
    }
    const pos = this.halfStroke * Math.sin(this.phase);
    if (this.motion === 'along') this.z = pos;
    else this.x = pos;
    const v = this.peakSpeed * Math.cos(this.phase);
    const speed = Math.abs(v) < 1e-8 ? 0 : v;
    this.speedX = this.motion === 'along' ? 0 : speed;
    this.speedZ = this.motion === 'along' ? speed : 0;
    this.elapsed += DT;
  }

  private tickNeedle() {
    // Jθ'' + cθ' + kθ = K I. Semi-implicit Euler with physical end stops.
    const target = this.fault === 'stuck' ? 0 : (this.currentUA / P.fullScaleUA) * P.maxAngleDeg;
    const w = P.needleOmega;
    this.needleSpeed += (w * w * (target - this.pointerDeg) - 2 * P.dampingRatio * w * this.needleSpeed) * DT;
    this.pointerDeg += this.needleSpeed * DT;
    if (Math.abs(this.pointerDeg) >= P.maxAngleDeg) {
      this.pointerDeg = Math.sign(this.pointerDeg) * P.maxAngleDeg;
      this.needleSpeed = 0;
    }
    const rest = clip(target, -P.maxAngleDeg, P.maxAngleDeg);
    this.settling = Math.abs(this.pointerDeg - rest) > 0.005 || Math.abs(this.needleSpeed) > 0.08;
    if (!this.settling) {
      this.pointerDeg = rest;
      this.needleSpeed = 0;
    }
  }

  update(realSeconds: number) {
    const angle = this.switchClosed ? 0 : P.openAngle;
    if (!this.playing && !this.tracking && !this.settling && !this.exchanging && this.switchAngle === angle)
      return false;
    this.controlsClock += clip(realSeconds, 0, 0.1);
    let changed = false;
    while (this.controlsClock >= DT - 1e-12) {
      this.controlsClock -= DT;
      const control = this.exchanging || this.switchAngle !== angle;
      if (control) {
        this.flipT = advance(this.flipT, Number(this.flipped), DT / 0.86);
        this.switchAngle = advance(this.switchAngle, angle, DT * 7);
        changed = true;
      }
      if (this.playing && !this.exchanging) {
        this.accumulator += this.simSpeed;
        while (this.accumulator >= 1 - 1e-12) {
          this.accumulator -= 1;
          this.tickAuto();
          this.tickNeedle();
          changed = true;
          if (!this.playing) {
            this.accumulator = 0;
            this.settling = false;
            break;
          }
        }
      } else if (this.tracking || this.settling || control) {
        if (this.tracking) this.tickDrag();
        this.tickNeedle();
        changed = true;
      }
    }
    return changed;
  }
}
