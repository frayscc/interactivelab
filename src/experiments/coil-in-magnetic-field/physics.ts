/**
 * Current-Carrying Coil in Magnetic Field — Single-Source-of-Truth Physics Solver
 * ===============================================================================
 * Fixed small timestep integration (1/1600 s) ensuring deterministic, conflict-free
 * real-time, slow-motion (0.2x/0.1x/0.05x), single-step, pause, and reset behavior.
 *
 * Physics Model (PEP Junior-High Physics Fig. 20.4-3):
 *   - Magnetic field B points horizontally from Right (N) -> Left (S).
 *   - Current in coil: d -> c -> b -> a (NO commutator, fixed direction in coil).
 *     * Side ab: current flows out of page (-Y) -> F_ab ALWAYS points UP (+Z).
 *     * Side cd: current flows into page (+Y)   -> F_cd ALWAYS points DOWN (-Z).
 *   - Magnetic torque around +Y (clockwise from front):
 *       tau_mag(theta) = TAU_MAX * I_norm * cos(theta)
 *     where:
 *       theta = 0°      (Figure 甲): cos(0°) = +1  -> Max CW torque, accelerates CW!
 *       theta = 90°     (Figure 乙): cos(90°) = 0  -> Balance position (zero torque);
 *                                                     if moving, overshoots by inertia;
 *                                                     if released at rest, stays still!
 *       theta = 155°    (Figure 丙): cos(155°) < 0 -> CCW restoring torque opposes CW
 *                                                     rotation, reverses coil back!
 *   - Under moderate viscous + subtle lead-twist damping, coil oscillates 2–3 times
 *     around theta = 90° and settles cleanly at the vertical balance position!
 */

export type CoilPresetId = 'jia' | 'yi' | 'bing';

export const COIL_PRESET_ANGLES_DEG: Record<CoilPresetId, number> = {
  jia: 0,    // 图甲：水平位置（与磁感线平行）
  yi: 90,    // 图乙：竖直平衡位置（与磁感线垂直）
  bing: 155, // 图丙：越过平衡位置
};

export interface CoilPhysicsCallbacks {
  onSwitchToggle?: (closed: boolean) => void;
  onSoftLimitHit?: (velocityNorm: number) => void;
  onPresetChange?: (preset: CoilPresetId) => void;
  onStepBlocked?: (reason: string) => void;
}

const FIXED_DT = 1 / 1600;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// Mechanical & electromagnetic parameters tuned for crystal-clear classroom observation
const INERTIA = 1.0;
const TAU_MAX = 19.5;          // Electromagnetic torque peak (rad/s^2 when I=1)
const VISCOUS_DAMP = 0.92;     // Air + bearing viscous damping (gives ~2.5 clear oscillations before settling)
const LEAD_RESTORE = 0.25;     // Tiny flexible-lead torsion stiffness toward 60° (negligible vs TAU_MAX)
const COULOMB_FRIC = 0.22;     // Tiny bearing static/kinetic friction so coil settles crisply at 90°
const MIN_THETA = -22 * DEG2RAD;
const MAX_THETA = 202 * DEG2RAD;

export class CoilPhysics {
  public theta = 0;            // radians: 0 = 甲(0°), π/2 = 乙(90°), ~2.705 = 丙(155°)
  public omega = 0;            // rad/s (+ = clockwise from front)
  public currentNorm = 0;      // 0..1
  public torqueNorm = 0;       // -1..+1 (cos(theta) * currentNorm)

  public switchClosed = false;
  public switchAnim = 0;       // 0 = open, 1 = closed
  public playing = true;
  public simSpeed = 1.0;

  public activePreset: CoilPresetId = 'jia';
  public hasOvershotOnce = false;
  public settledAtBalance = false;
  public stageIndex = 0;       // 0..3

  private accum = 0;
  private atLimitLatch: -1 | 0 | 1 = 0;
  private stepTargetStage: number | null = null;
  private stepActive = false;
  private callbacks: CoilPhysicsCallbacks;

  constructor(callbacks: CoilPhysicsCallbacks = {}) {
    this.callbacks = callbacks;
    this.updateDerivedState();
  }

  public get thetaDeg(): number {
    return this.theta * RAD2DEG;
  }

  public toggleSwitch(): void {
    this.switchClosed = !this.switchClosed;
    this.settledAtBalance = false;
    this.stepActive = false;
    this.stepTargetStage = null;
    if (this.switchClosed) {
      this.playing = true;
    }
    this.callbacks.onSwitchToggle?.(this.switchClosed);
    this.updateDerivedState();
  }

  public setPreset(preset: CoilPresetId): void {
    this.activePreset = preset;
    this.theta = COIL_PRESET_ANGLES_DEG[preset] * DEG2RAD;
    this.omega = 0;
    this.hasOvershotOnce = preset === 'bing';
    this.settledAtBalance = false;
    this.atLimitLatch = 0;
    this.stepActive = false;
    this.stepTargetStage = null;
    // Open switch when repositioning so teacher can clearly show "position first -> then close switch"
    if (this.switchClosed) {
      this.switchClosed = false;
      this.currentNorm = 0;
    }
    this.callbacks.onPresetChange?.(preset);
    this.updateDerivedState();
  }

  public togglePlay(): void {
    this.playing = !this.playing;
    if (this.playing) {
      this.stepActive = false;
      this.stepTargetStage = null;
    }
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
    if (playing) {
      this.stepActive = false;
      this.stepTargetStage = null;
    }
  }

  public setSpeed(speed: number): void {
    this.simSpeed = Math.max(0.05, Math.min(2.0, speed));
  }

  public reset(): void {
    this.switchClosed = false;
    this.switchAnim = 0;
    this.currentNorm = 0;
    this.activePreset = 'jia';
    this.theta = 0;
    this.omega = 0;
    this.hasOvershotOnce = false;
    this.settledAtBalance = false;
    this.atLimitLatch = 0;
    this.accum = 0;
    this.playing = true;
    this.stepActive = false;
    this.stepTargetStage = null;
    this.updateDerivedState();
  }

  /** Classroom single-step progression through the 4 causal stages */
  public triggerSingleStep(): void {
    if (!this.switchClosed) {
      // Step 0 -> Step 1: Close switch to energize coil
      this.switchClosed = true;
      this.settledAtBalance = false;
      this.playing = true;
      this.stepActive = true;
      // If starting from 乙(90°), stay at stage 1; if from 甲(0°), advance until reaching balance (stage 2)
      const deg = this.thetaDeg;
      if (deg < 82) {
        this.stepTargetStage = 2;
      } else if (deg > 98) {
        this.stepTargetStage = 2;
      } else {
        this.stepActive = false;
        this.stepTargetStage = null;
        this.playing = false;
      }
      this.callbacks.onSwitchToggle?.(true);
      this.updateDerivedState();
      return;
    }

    // Switch already closed: if settled at balance, notify cleanly
    if (this.settledAtBalance) {
      this.callbacks.onStepBlocked?.('线圈已停稳在平衡位置（图乙），可点击「复位」或切换「甲 / 丙」重新演示');
      return;
    }

    // Advance to next distinct causal stage
    const nextStage = this.stageIndex === 1 ? 2 : this.stageIndex === 2 ? 3 : 2;
    this.stepTargetStage = nextStage;
    this.stepActive = true;
    this.playing = true;
  }

  public step(dtRealSec: number): boolean {
    const dtClamped = Math.min(dtRealSec, 0.05);
    let moved = false;

    // Smooth knife switch mechanical animation (always runs regardless of pause)
    const swTarget = this.switchClosed ? 1 : 0;
    const swDiff = swTarget - this.switchAnim;
    if (Math.abs(swDiff) > 0.0005) {
      this.switchAnim += swDiff * Math.min(1, dtClamped * 16);
      if (Math.abs(swTarget - this.switchAnim) <= 0.001) this.switchAnim = swTarget;
      moved = true;
    }

    if (!this.playing && !this.stepActive) {
      return moved;
    }

    const simDt = dtClamped * this.simSpeed;
    this.accum += simDt;
    const maxSubsteps = 140;
    let substeps = 0;

    while (this.accum >= FIXED_DT && substeps < maxSubsteps) {
      this.accum -= FIXED_DT;
      substeps++;
      const stepMoved = this.substep(FIXED_DT);
      if (stepMoved) moved = true;

      if (this.stepActive && this.stepTargetStage !== null) {
        this.updateDerivedState();
        if (this.stageIndex === this.stepTargetStage || this.settledAtBalance) {
          this.stepActive = false;
          this.stepTargetStage = null;
          this.playing = false;
          this.accum = 0;
          break;
        }
      }
    }

    this.updateDerivedState();
    return moved || Math.abs(this.omega) > 0.002 || (this.switchClosed && this.currentNorm < 0.999);
  }

  private substep(dt: number): boolean {
    const prevTheta = this.theta;

    // 1. Electrical RL transient (very crisp rise/fall)
    const targetI = this.switchClosed && this.switchAnim > 0.55 ? 1.0 : 0.0;
    const tauI = targetI > this.currentNorm ? 0.018 : 0.012;
    this.currentNorm += (targetI - this.currentNorm) * Math.min(1, dt / tauI);
    if (Math.abs(targetI - this.currentNorm) < 1e-4) this.currentNorm = targetI;

    // 2. Electromagnetic torque: tau_mag = TAU_MAX * I * cos(theta)
    const cosT = Math.cos(this.theta);
    // Exact zero deadband at 90.0° when released from rest in Figure 乙 so numerical noise never nudges it
    const effectiveCos = Math.abs(cosT) < 1e-5 ? 0 : cosT;
    const tauMag = TAU_MAX * this.currentNorm * effectiveCos;
    this.torqueNorm = this.currentNorm * effectiveCos;

    // 3. Subtle flexible-lead torsion + viscous damping + tiny Coulomb bearing friction
    const tauLead = this.currentNorm > 0.05 ? 0 : -LEAD_RESTORE * (this.theta - Math.PI * 0.5) * 0.0;
    let tauNet = tauMag + tauLead - VISCOUS_DAMP * this.omega;

    if (Math.abs(this.omega) < 0.03) {
      if (Math.abs(tauNet) <= COULOMB_FRIC) {
        this.omega = 0;
        tauNet = 0;
        if (this.currentNorm > 0.9 && Math.abs(this.theta - Math.PI * 0.5) < 3.5 * DEG2RAD) {
          // Snap cleanly onto exact 90° balance position once kinetic energy is spent
          this.theta += (Math.PI * 0.5 - this.theta) * Math.min(1, dt * 18);
          if (Math.abs(this.theta - Math.PI * 0.5) < 0.08 * DEG2RAD) {
            this.theta = Math.PI * 0.5;
            this.settledAtBalance = true;
          }
        }
      } else {
        tauNet -= Math.sign(tauNet) * COULOMB_FRIC;
      }
    } else {
      tauNet -= Math.sign(this.omega) * COULOMB_FRIC;
      this.settledAtBalance = false;
    }

    // 4. Semi-implicit Euler integration
    const alpha = tauNet / INERTIA;
    this.omega += alpha * dt;
    this.theta += this.omega * dt;

    if (this.theta > 96 * DEG2RAD) {
      this.hasOvershotOnce = true;
    }

    // 5. Soft mechanical twist limits (velocity zero-lock + single-edge audio trigger)
    if (this.theta <= MIN_THETA) {
      this.theta = MIN_THETA;
      if (this.omega < 0) {
        if (this.atLimitLatch !== -1 && Math.abs(this.omega) > 0.25) {
          this.callbacks.onSoftLimitHit?.(Math.min(1, Math.abs(this.omega) / 6));
        }
        this.omega = 0;
        this.atLimitLatch = -1;
      }
    } else if (this.theta >= MAX_THETA) {
      this.theta = MAX_THETA;
      if (this.omega > 0) {
        if (this.atLimitLatch !== 1 && Math.abs(this.omega) > 0.25) {
          this.callbacks.onSoftLimitHit?.(Math.min(1, Math.abs(this.omega) / 6));
        }
        this.omega = 0;
        this.atLimitLatch = 1;
      }
    } else {
      this.atLimitLatch = 0;
    }

    return Math.abs(this.theta - prevTheta) > 1e-6;
  }

  private updateDerivedState(): void {
    const deg = this.thetaDeg;
    if (!this.switchClosed || this.currentNorm < 0.08) {
      this.stageIndex = 0;
    } else if (deg < 84) {
      this.stageIndex = 1;
    } else if (deg <= 96) {
      this.stageIndex = 2;
    } else {
      this.stageIndex = 3;
    }
  }

  public getCaption(): string {
    const deg = Math.round(this.thetaDeg);
    if (!this.switchClosed) {
      if (this.activePreset === 'yi') {
        return `开关断开，线圈静止在图乙竖直平衡位置（${deg}°）— 闭合开关观察上下受力平衡。`;
      }
      if (this.activePreset === 'bing') {
        return `开关断开，线圈静止在图丙越过平衡位置处（${deg}°）— 闭合开关观察逆时针阻碍力矩。`;
      }
      return `开关断开，线圈静止在图甲水平位置（${deg}°）— 闭合开关 S 开始通电转动实验。`;
    }

    if (this.settledAtBalance || (Math.abs(deg - 90) <= 2 && Math.abs(this.omega) < 0.05)) {
      return this.activePreset === 'yi' && !this.hasOvershotOnce
        ? '图乙（平衡位置 90°）：ab 边受力向上、cd 边受力向下，二力平衡合力矩为零，线圈静止不动！'
        : '经往复摆动后，线圈最终停在竖直平衡位置（90°），说明无换向器时通电线圈不能连续转动。';
    }

    if (deg < 84) {
      return `图甲区域（${deg}°）：ab 边受向上磁场力、cd 边受向下磁场力，合力矩驱动线圈顺时针转动。`;
    }
    if (deg <= 96) {
      return `经过图乙平衡位置（${deg}°）：此时力臂为零，但线圈由于惯性继续越过平衡位置！`;
    }
    return `图丙区域（${deg}°）：无换向器电流方向不变，ab 仍向上、cd 仍向下，产生逆时针力矩阻碍继续顺转！`;
  }
}
