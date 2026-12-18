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

// Real laboratory physical constants
const SUPPLY_VOLTAGE_V = 3.0;       // 2 x 1.5V series AA cells
const FIXED_RESISTANCE_OHM = 1.2;   // Internal battery + rails + rod + leads
const RHEOSTAT_MIN_OHM = 0.3;       // Wiper all the way right (rheostatPos = 1)
const RHEOSTAT_MAX_OHM = 8.8;       // Wiper all the way left  (rheostatPos = 0)
const BASE_FIELD_T = 0.12;          // 120 mT at fieldStrength = 1.0x
const ROD_LENGTH_M = 0.044;         // 44 mm active span between parallel rails
const EFFECTIVE_MASS_KG = 0.016;    // Lightweight hollow metal rod rolling inertia (m_eff = 1.5 m)

// Constant Coulomb friction between metal rails and conductor rod (independent of I & B!)
export const STATIC_FRICTION_MN = 1.80;   // Max static friction threshold (mN)
export const KINETIC_FRICTION_MN = 1.50;  // Constant kinetic rolling friction (mN)

/**
 * Single-Source-of-Truth Fixed-Timestep Physics Engine for
 * Current-Carrying Conductor Rod in Magnetic Field (通电导体棒在磁场中运动).
 *
 * Realistic Mechanics:
 *  - Ohm's Law via J2354 Sliding Rheostat: I = U / (R_0 + R_rh)
 *  - Magnetic Field Strength: B = 0.12 T * fieldStrength (0.4x .. 2.0x)
 *  - Ampere's Force: F_amp = B * I * L (direction via Left-Hand Rule)
 *  - Constant Rail Friction: f_s = 1.80 mN (static threshold), f_k = 1.50 mN (constant kinetic)
 *  - Acceleration: a = (F_amp - f_k) / m_eff (varies directly with I and B!)
 */
export class AmpereForcePhysics {
  // Core classroom switches & parameters
  public playing = true;
  public switchClosed = true;
  public currentReversed = false; // false: a -> b (+Y); true: b -> a (-Y)
  public magnetFlipped = false;   // false: Top N / Bottom S (-Z); true: Top S / Bottom N (+Z)
  public rheostatPos = 0.75;      // 0 = max R (0.30 A), 1 = min R (2.00 A); default 0.75 -> ~0.83 A
  public fieldStrength = 1.0;     // 0.4 .. 2.0 (default 1.0x = 120 mT)
  public simSpeed = 1.0;

  // Live physical readouts
  public currentAmp = 0;          // Signed current (A)
  public ampereForceMn = 0;       // Signed Ampere force along X (mN)
  public frictionForceMn = 0;     // Signed friction force along X (mN)
  public accelMps2 = 0;           // Signed acceleration along X (m/s^2)
  public forceDir: -1 | 0 | 1 = 0;
  public frictionLocked = false;  // True when energized but |F_amp| <= f_s

  // Mechanical state
  public xOffsetMm = 0;           // Displacement from xRod0 in [-20.5, +20.5] mm
  public velocityMmPerSec = 0;    // Rolling velocity along X (mm/s)
  public rollAngleRad = 0;        // Cumulative rolling angle around Y-axis
  public atLeftStop = false;
  public atRightStop = false;

  // Smooth kinematic animation states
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

  public getRheostatOhm(): number {
    return RHEOSTAT_MIN_OHM + (1 - this.rheostatPos) * (RHEOSTAT_MAX_OHM - RHEOSTAT_MIN_OHM);
  }

  public getTargetCurrentMag(): number {
    if (!this.switchClosed) return 0;
    return SUPPLY_VOLTAGE_V / (FIXED_RESISTANCE_OHM + this.getRheostatOhm());
  }

  public getMagneticFieldMt(): number {
    return BASE_FIELD_T * this.fieldStrength * 1000;
  }

  public getWiperOffsetMm(): number {
    return (this.rheostatPos * 2 - 1) * D.wiperHalfTravelMm;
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
    if (Math.abs(this.velocityMmPerSec) > 2.5 || Math.abs(this.xOffsetMm) > 1.0) return 2;
    if (this.switchClosed) return 1;
    return 0;
  }

  public getStageInfo(): AmpereStageInfo {
    const stage = this.getStage();
    const curLabel = this.currentReversed ? 'b → a' : 'a → b';
    const magLabel = this.magnetFlipped ? '上 S 下 N' : '上 N 下 S';
    const fSign = this.getForceSign();
    const dirWord = fSign < 0 ? '向左' : fSign > 0 ? '向右' : '无';
    const iAbs = Math.abs(this.currentAmp).toFixed(2);
    const fAbs = Math.abs(this.ampereForceMn).toFixed(2);
    const aAbs = Math.abs(this.accelMps2).toFixed(2);

    switch (stage) {
      case 0:
        return {
          stage: 0,
          caption: `开关 S 断开：回路无电流，导体棒静止（导轨静摩擦阈值 ${STATIC_FRICTION_MN.toFixed(1)} mN，磁场 ${this.fieldStrength.toFixed(1)}×）。`,
        };
      case 1:
        if (this.frictionLocked) {
          return {
            stage: 1,
            caption: `静摩擦平衡：当前电流 ${iAbs}A，安培力 ${fAbs} mN ≤ 最大静摩擦力 ${STATIC_FRICTION_MN.toFixed(1)} mN，导体棒静止！请右滑变阻器增大电流或增强磁场。`,
          };
        }
        return {
          stage: 1,
          caption: `开关 S 闭合：电流 ${iAbs}A (${curLabel})，磁场 ${this.fieldStrength.toFixed(1)}× (${magLabel})，安培力 ${fAbs} mN 克服摩擦力启动！`,
        };
      case 2:
        return {
          stage: 2,
          caption: `加速滚动：安培力 ${fAbs} mN − 恒定摩擦 ${KINETIC_FRICTION_MN.toFixed(1)} mN → 导体棒${dirWord}加速（a = ${aAbs} m/s²）！`,
        };
      default:
        return {
          stage: 3,
          caption: `到达限位：导体棒已滚至${this.atLeftStop ? '左端' : '右端'}（安培力 ${fAbs} mN）。对调电源/磁极或调节电流与磁场对比加速度变化！`,
        };
    }
  }

  public setRheostatPos(pos: number): void {
    this.rheostatPos = Math.max(0, Math.min(1, pos));
  }

  public setFieldStrength(strength: number): void {
    this.fieldStrength = Math.max(0.4, Math.min(2.0, strength));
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
    this.simSpeed = Math.max(0.05, Math.min(2.0, speed));
  }

  public triggerSingleStep(): void {
    const cur = this.getStage();
    if (cur === 0) {
      this.switchClosed = true;
      this.callbacks.onSwitchToggle?.(true);
      this.stepTargetStage = 2;
    } else if (cur === 1) {
      if (this.frictionLocked) {
        this.callbacks.onStepBlocked?.('安培力小于最大静摩擦力，请先增大电流或磁场强度');
        return;
      }
      this.stepTargetStage = 2;
    } else if (cur === 2) {
      this.stepTargetStage = 3;
    } else {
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
    this.rheostatPos = 0.75;
    this.fieldStrength = 1.0;
    this.currentAmp = 0;
    this.ampereForceMn = 0;
    this.frictionForceMn = 0;
    this.accelMps2 = 0;
    this.forceDir = 0;
    this.frictionLocked = false;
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
    // 1. Electrical RL rise/decay using Ohm's Law I = U / (R_0 + R_rh)
    const targetMag = this.getTargetCurrentMag();
    const targetI = this.currentReversed ? -targetMag : targetMag;
    this.currentAmp += (targetI - this.currentAmp) * Math.min(1, dt / 0.014);
    if (Math.abs(this.currentAmp) < 0.004 && !this.switchClosed) {
      this.currentAmp = 0;
    }

    // 2. Magnetic field B (signed: -1 downward, +1 upward)
    const bSign = this.magnetFlipped ? 1 : -1;
    const magSettled = this.magnetFlipped ? this.magnetFlipT > 0.5 : this.magnetFlipT < 0.5;
    const effectiveB = magSettled ? bSign * BASE_FIELD_T * this.fieldStrength : 0;

    // 3. Ampere Force F = B * I * L (in milli-Newtons)
    const fAmpMn = effectiveB * this.currentAmp * ROD_LENGTH_M * 1000.0;
    this.ampereForceMn = fAmpMn;
    this.forceDir = Math.abs(fAmpMn) > 0.15 ? (fAmpMn < 0 ? -1 : 1) : 0;

    // 4. Static end-stop latching (zero chatter when pushed into bumper!)
    if (this.atLeftStop && fAmpMn <= 0) {
      this.velocityMmPerSec = 0;
      this.accelMps2 = 0;
      this.frictionForceMn = 0;
      this.frictionLocked = false;
      this.xOffsetMm = D.rodMinOffsetMm;
      return;
    }
    if (this.atRightStop && fAmpMn >= 0) {
      this.velocityMmPerSec = 0;
      this.accelMps2 = 0;
      this.frictionForceMn = 0;
      this.frictionLocked = false;
      this.xOffsetMm = D.rodMaxOffsetMm;
      return;
    }

    // 5. Constant Coulomb Friction Mechanics (f_s = 1.80 mN, f_k = 1.50 mN)
    const isAtRest = Math.abs(this.velocityMmPerSec) < 0.08;
    if (isAtRest) {
      if (Math.abs(fAmpMn) <= STATIC_FRICTION_MN) {
        // Static friction balances Ampere force -> zero acceleration!
        this.velocityMmPerSec = 0;
        this.accelMps2 = 0;
        this.frictionForceMn = -fAmpMn;
        this.frictionLocked = Math.abs(fAmpMn) > 0.15;
        return;
      }
      // Breaks static friction! Unlatch any stop it's pulling away from
      this.frictionLocked = false;
      if (this.atLeftStop && fAmpMn > STATIC_FRICTION_MN) this.atLeftStop = false;
      if (this.atRightStop && fAmpMn < -STATIC_FRICTION_MN) this.atRightStop = false;

      const moveDir = Math.sign(fAmpMn);
      const fFricMn = -moveDir * KINETIC_FRICTION_MN;
      this.frictionForceMn = fFricMn;
      const fNetN = (fAmpMn + fFricMn) * 0.001;
      const aMps2 = fNetN / EFFECTIVE_MASS_KG;
      this.accelMps2 = aMps2;
      const prevX = this.xOffsetMm;
      this.velocityMmPerSec += aMps2 * 1000.0 * dt;
      this.xOffsetMm += this.velocityMmPerSec * dt;
      this.rollAngleRad -= (this.xOffsetMm - prevX) / D.rRod;
      return;
    }

    // Moving: constant kinetic friction opposes velocity direction
    this.frictionLocked = false;
    const vSign = Math.sign(this.velocityMmPerSec);
    const fFricMn = -vSign * KINETIC_FRICTION_MN;
    this.frictionForceMn = fFricMn;
    const fNetN = (fAmpMn + fFricMn) * 0.001;
    const aMps2 = fNetN / EFFECTIVE_MASS_KG;
    this.accelMps2 = aMps2;

    const prevV = this.velocityMmPerSec;
    const prevX = this.xOffsetMm;
    const nextV = prevV + aMps2 * 1000.0 * dt;

    // If kinetic friction brings velocity across 0 and |F_amp| <= f_s, stop cleanly at rest!
    if (prevV * nextV <= 0 && Math.abs(fAmpMn) <= STATIC_FRICTION_MN) {
      this.velocityMmPerSec = 0;
      this.accelMps2 = 0;
      this.frictionForceMn = -fAmpMn;
      this.frictionLocked = Math.abs(fAmpMn) > 0.15;
      return;
    }

    this.velocityMmPerSec = nextV;
    this.xOffsetMm += this.velocityMmPerSec * dt;

    // 6. Edge-triggered mechanical end-stop collisions (ZERO chatter!)
    if (this.xOffsetMm <= D.rodMinOffsetMm) {
      const impactSpeed = Math.abs(this.velocityMmPerSec);
      this.xOffsetMm = D.rodMinOffsetMm;
      this.velocityMmPerSec = 0;
      this.accelMps2 = 0;
      if (!this.atLeftStop) {
        this.atLeftStop = true;
        this.endStopHitCount++;
        if (impactSpeed > 6.0) {
          this.callbacks.onEndStopHit?.('left', Math.min(1, impactSpeed / 140));
        }
      }
    } else if (this.xOffsetMm >= D.rodMaxOffsetMm) {
      const impactSpeed = Math.abs(this.velocityMmPerSec);
      this.xOffsetMm = D.rodMaxOffsetMm;
      this.velocityMmPerSec = 0;
      this.accelMps2 = 0;
      if (!this.atRightStop) {
        this.atRightStop = true;
        this.endStopHitCount++;
        if (impactSpeed > 6.0) {
          this.callbacks.onEndStopHit?.('right', Math.min(1, impactSpeed / 140));
        }
      }
    }

    const dx = this.xOffsetMm - prevX;
    this.rollAngleRad -= dx / D.rRod;
  }

  public update(dtRealSec: number): boolean {
    const dtClamped = Math.min(dtRealSec, 0.05);
    let dirty = false;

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
