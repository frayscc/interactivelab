import { AMPERE_DIMENSIONS } from './topology';

export interface AmperePhysicsCallbacks {
  onEndStopHit?: (side: 'left' | 'right', velocityNorm: number) => void;
  onSwitchToggle?: (closed: boolean) => void;
  onPolarityFlip?: (kind: 'current' | 'magnet') => void;
  onStepBlocked?: (reason: string) => void;
}

export interface AmpereStageInfo {
  stage: number;
  caption: string;
}

const FIXED_DT = 1 / 1600;
const D = AMPERE_DIMENSIONS;

/**
 * Single-Source-of-Truth Fixed-Timestep Physics Engine for
 * Current-Carrying Conductor Rod in Magnetic Field (通电导体棒在磁场中运动).
 *
 * Left-Hand Rule (Sculta Z-up, right-handed):
 *   - Magnetic field B:
 *       magnetFlipped = false (Top=N, Bottom=S) -> B_dir = -Z (-1)
 *       magnetFlipped = true  (Top=S, Bottom=N) -> B_dir = +Z (+1)
 *   - Current I along rod ab (a = front -Y, b = back +Y):
 *       currentReversed = false (a -> b) -> I_dir = +Y (+1)
 *       currentReversed = true  (b -> a) -> I_dir = -Y (-1)
 *   - Ampere's Force F = I L x B:
 *       F_x_sign = (I_dir) * (B_dir)
 *         (+1) * (-1) = -1 -> LEFT  (-X, into horseshoe magnet)
 *         (-1) * (-1) = +1 -> RIGHT (+X, out of horseshoe magnet)
 *         (+1) * (+1) = +1 -> RIGHT (+X, out of horseshoe magnet)
 *         (-1) * (+1) = -1 -> LEFT  (-X, into horseshoe magnet)
 */
export class AmpereForcePhysics {
  // Core classroom switches
  public playing = true;
  public switchClosed = true;
  public currentReversed = false; // false: a -> b (+Y); true: b -> a (-Y)
  public magnetFlipped = false;   // false: Top N / Bottom S (-Z); true: Top S / Bottom N (+Z)
  public simSpeed = 0.25;

  // Electrical & mechanical state
  public currentAmp = 0;          // Signed current: +1.6 A (a->b) or -1.6 A (b->a)
  public forceDir: -1 | 0 | 1 = 0; // -1: Left (-X), +1: Right (+X), 0: None
  public xOffsetMm = 0;           // Displacement from xRod0 in [-20.5, +20.5] mm
  public velocityMmPerSec = 0;    // Rolling velocity along X (mm/s)
  public rollAngleRad = 0;        // Cumulative rolling angle around Y-axis
  public atLeftStop = false;
  public atRightStop = false;

  // Smooth kinematic animation states (0..1)
  public switchAngleRad = 0;      // 0 = closed, 0.66 rad = open
  public batteryFlipT = 0;        // 0 = normal (+ right), 1 = reversed (+ left)
  public magnetFlipT = 0;         // 0 = Top N / Bottom S, 1 = Top S / Bottom N

  // Diagnostics & single-step
  public endStopHitCount = 0;
  private stepMode = false;
  private stepTargetStage: number | null = null;
  private accumulator = 0;
  private callbacks: AmperePhysicsCallbacks;

  constructor(callbacks: AmperePhysicsCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getForceSign(): -1 | 0 | 1 {
    if (!this.switchClosed) return 0;
    const iDir = this.currentReversed ? -1 : 1;
    const bDir = this.magnetFlipped ? 1 : -1;
    return (iDir * bDir) as -1 | 1;
  }

  public getStage(): number {
    if (!this.switchClosed && Math.abs(this.velocityMmPerSec) < 0.5) return 0;
    if (this.atLeftStop || this.atRightStop) return 3;
    if (Math.abs(this.velocityMmPerSec) > 3.0 || Math.abs(this.xOffsetMm) > 1.2) return 2;
    if (this.switchClosed) return 1;
    return 0;
  }

  public getStageInfo(): AmpereStageInfo {
    const stage = this.getStage();
    const curLabel = this.currentReversed ? 'b → a' : 'a → b';
    const magLabel = this.magnetFlipped ? '上 S 下 N（磁场向上）' : '上 N 下 S（磁场向下）';
    const fSign = this.getForceSign();
    const dirWord = fSign < 0 ? '向左（进入磁体）' : fSign > 0 ? '向右（滚出磁体）' : '无安培力';

    switch (stage) {
      case 0:
        return {
          stage: 0,
          caption: `开关 S 断开：回路中无电流，导体棒 ab 不受安培力，静止在导轨上（当前磁极：${magLabel}）。`,
        };
      case 1:
        return {
          stage: 1,
          caption: `开关 S 闭合：电流方向 ${curLabel}，${magLabel}，通电导体棒 ab 即将受安培力启动。`,
        };
      case 2:
        return {
          stage: 2,
          caption: `安培力驱动：由左手定则，电流 ${curLabel} 与磁场共同作用，导体棒 ab 受力${dirWord}加速滚动！`,
        };
      default:
        return {
          stage: 3,
          caption: `已达导轨限位：导体棒 ab 已受力滚至${this.atLeftStop ? '左端' : '右端'}限位处。点击「电源对调」或「磁极对调」观察反向运动！`,
        };
    }
  }

  public toggleSwitch(): void {
    this.switchClosed = !this.switchClosed;
    this.stepMode = false;
    this.stepTargetStage = null;
    this.callbacks.onSwitchToggle?.(this.switchClosed);
  }

  public toggleCurrentPolarity(): void {
    this.currentReversed = !this.currentReversed;
    this.stepMode = false;
    this.stepTargetStage = null;
    // Unlatch stops so the rod responds immediately if switch is closed
    if (this.switchClosed) {
      this.atLeftStop = false;
      this.atRightStop = false;
    }
    this.callbacks.onPolarityFlip?.('current');
  }

  public toggleMagnetPolarity(): void {
    this.magnetFlipped = !this.magnetFlipped;
    this.stepMode = false;
    this.stepTargetStage = null;
    if (this.switchClosed) {
      this.atLeftStop = false;
      this.atRightStop = false;
    }
    this.callbacks.onPolarityFlip?.('magnet');
  }

  public togglePlay(): void {
    this.playing = !this.playing;
    if (!this.playing) {
      this.stepMode = false;
      this.stepTargetStage = null;
    }
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
    if (!playing) {
      this.stepMode = false;
      this.stepTargetStage = null;
    }
  }

  public setSpeed(speed: number): void {
    this.simSpeed = Math.max(0.05, Math.min(1.0, speed));
  }

  public triggerSingleStep(): void {
    const cur = this.getStage();
    if (cur === 0) {
      // Closed switch -> step to stage 1/2
      this.switchClosed = true;
      this.callbacks.onSwitchToggle?.(true);
      this.stepTargetStage = 2;
    } else if (cur === 1) {
      this.stepTargetStage = 2;
    } else if (cur === 2) {
      this.stepTargetStage = 3;
    } else {
      // Already at end-stop: reverse current polarity and step to stage 2 (motion)!
      this.currentReversed = !this.currentReversed;
      this.atLeftStop = false;
      this.atRightStop = false;
      this.callbacks.onPolarityFlip?.('current');
      this.stepTargetStage = 2;
    }
    this.stepMode = true;
    this.playing = true;
  }

  public reset(): void {
    this.playing = true;
    this.switchClosed = true;
    this.currentReversed = false;
    this.magnetFlipped = false;
    this.currentAmp = 0;
    this.forceDir = 0;
    this.xOffsetMm = 0;
    this.velocityMmPerSec = 0;
    this.rollAngleRad = 0;
    this.atLeftStop = false;
    this.atRightStop = false;
    this.switchAngleRad = 0;
    this.batteryFlipT = 0;
    this.magnetFlipT = 0;
    this.endStopHitCount = 0;
    this.stepMode = false;
    this.stepTargetStage = null;
    this.accumulator = 0;
  }

  private stepFixed(dt: number): void {
    // 1. Electrical RL rise/decay (tau = 0.015s)
    const targetI = this.switchClosed ? (this.currentReversed ? -1.6 : 1.6) : 0;
    this.currentAmp += (targetI - this.currentAmp) * Math.min(1, dt / 0.015);
    if (Math.abs(this.currentAmp) < 0.005 && !this.switchClosed) {
      this.currentAmp = 0;
    }

    // 2. Magnetic field sign (-1 downward, +1 upward)
    const bSign = this.magnetFlipped ? 1 : -1;
    // Wait until magnet flip animation is mostly settled before reversing force sharply
    const magSettled = this.magnetFlipped ? this.magnetFlipT > 0.5 : this.magnetFlipT < 0.5;
    const effectiveB = magSettled ? bSign : 0;

    // 3. Ampere acceleration F = B I L (calibrated for crisp classroom motion: ~420 mm/s^2)
    const ampereAccel = (this.currentAmp / 1.6) * effectiveB * 420.0;
    this.forceDir = Math.abs(ampereAccel) > 25 ? (ampereAccel < 0 ? -1 : 1) : 0;

    // 4. Rolling viscous damping + Coulomb friction
    const damping = -3.8 * this.velocityMmPerSec;
    let netAccel = ampereAccel + damping;

    // Static stop latching: if latched at left stop and force pushes left (or zero), stay cleanly locked!
    if (this.atLeftStop && netAccel <= 0) {
      this.velocityMmPerSec = 0;
      this.xOffsetMm = D.rodMinOffsetMm;
      return;
    }
    if (this.atRightStop && netAccel >= 0) {
      this.velocityMmPerSec = 0;
      this.xOffsetMm = D.rodMaxOffsetMm;
      return;
    }

    // Unlatch if net acceleration pulls away from stop
    if (this.atLeftStop && netAccel > 5) this.atLeftStop = false;
    if (this.atRightStop && netAccel < -5) this.atRightStop = false;

    // Integrate velocity & position
    const prevX = this.xOffsetMm;
    this.velocityMmPerSec += netAccel * dt;

    // Stop creeping when switch is open and velocity is tiny
    if (!this.switchClosed && Math.abs(this.velocityMmPerSec) < 0.35) {
      this.velocityMmPerSec = 0;
    }

    this.xOffsetMm += this.velocityMmPerSec * dt;

    // Edge-triggered mechanical end-stop collisions (ZERO chatter!)
    if (this.xOffsetMm <= D.rodMinOffsetMm) {
      const impactSpeed = Math.abs(this.velocityMmPerSec);
      this.xOffsetMm = D.rodMinOffsetMm;
      this.velocityMmPerSec = 0;
      if (!this.atLeftStop) {
        this.atLeftStop = true;
        this.endStopHitCount++;
        if (impactSpeed > 6.0) {
          this.callbacks.onEndStopHit?.('left', Math.min(1, impactSpeed / 120));
        }
      }
    } else if (this.xOffsetMm >= D.rodMaxOffsetMm) {
      const impactSpeed = Math.abs(this.velocityMmPerSec);
      this.xOffsetMm = D.rodMaxOffsetMm;
      this.velocityMmPerSec = 0;
      if (!this.atRightStop) {
        this.atRightStop = true;
        this.endStopHitCount++;
        if (impactSpeed > 6.0) {
          this.callbacks.onEndStopHit?.('right', Math.min(1, impactSpeed / 120));
        }
      }
    }

    // Pure rolling without slipping: dTheta = dx / r_rod
    const dx = this.xOffsetMm - prevX;
    this.rollAngleRad -= dx / D.rRod;
  }

  public update(dtRealSec: number): boolean {
    const dtClamped = Math.min(dtRealSec, 0.05);
    let dirty = false;

    // Always animate switch blade, battery flip, and magnet flip smoothly in real-time
    const targetSw = this.switchClosed ? 0 : 0.66;
    if (Math.abs(targetSw - this.switchAngleRad) > 0.0005) {
      this.switchAngleRad += (targetSw - this.switchAngleRad) * Math.min(1, dtClamped * 16.0);
      dirty = true;
    } else {
      this.switchAngleRad = targetSw;
    }

    const targetBat = this.currentReversed ? 1 : 0;
    if (Math.abs(targetBat - this.batteryFlipT) > 0.0005) {
      const step = dtClamped * 3.6;
      this.batteryFlipT =
        targetBat > this.batteryFlipT
          ? Math.min(1, this.batteryFlipT + step)
          : Math.max(0, this.batteryFlipT - step);
      dirty = true;
    } else {
      this.batteryFlipT = targetBat;
    }

    const targetMag = this.magnetFlipped ? 1 : 0;
    if (Math.abs(targetMag - this.magnetFlipT) > 0.0005) {
      const step = dtClamped * 2.8;
      this.magnetFlipT =
        targetMag > this.magnetFlipT
          ? Math.min(1, this.magnetFlipT + step)
          : Math.max(0, this.magnetFlipT - step);
      dirty = true;
    } else {
      this.magnetFlipT = targetMag;
    }

    if (!this.playing) return dirty;

    const dtSim = dtClamped * this.simSpeed;
    this.accumulator += dtSim;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 400) {
      this.stepFixed(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
      if (this.stepMode && this.stepTargetStage !== null && this.getStage() === this.stepTargetStage) {
        this.playing = false;
        this.stepMode = false;
        this.stepTargetStage = null;
        this.accumulator = 0;
        break;
      }
    }

    const isMoving = Math.abs(this.velocityMmPerSec) > 0.05;
    const isEnergized = Math.abs(this.currentAmp) > 0.02;
    return dirty || isMoving || isEnergized;
  }
}
