import {
  BELL_DIMENSIONS,
  evaluateCircuitTopology,
  type CircuitEvaluationResult,
  type FaultModeId,
} from './CircuitTopology';

/**
 * V4 Scientifically Audited Fixed-Timestep Electromechanical Physics Solver.
 *
 * Strictly separates:
 *   1. switchClosed             (Power Knife Switch S)
 *   2. mechanicalContactClosed  (Geometric contact between elastic contact leaf & screw tip)
 *   3. circuitClosed            (Complete series loop evaluated via unified CircuitTopology)
 *   4. currentLevel (0..1)      (RL coil current: smooth build-up, crisp drop after arc extinction)
 *   5. magnetism    (0..1)      (Soft-iron flux: genuine inductive + eddy-current decay tail)
 *   6. mechanicalState          ('rest' | 'attracting' | 'striking' | 'rebounding' | 'latched')
 *
 * Also computes exact elastic deflection (`contactLeafFlexRad`) of the phosphor-bronze
 * auxiliary contact leaf so the silver contact rivet remains physically flush against
 * the adjusting screw tip until the exact break threshold — zero visual air-gap contradiction!
 */

export type PhysicsStageIndex = -1 | 0 | 1 | 2 | 3 | 4;
export type MechanicalMotionState = 'rest' | 'attracting' | 'striking' | 'rebounding' | 'latched';

export interface BellPhysicsEvents {
  onStrike?: (velocityNorm: number) => void;
  onContactBreak?: (withSpark: boolean) => void;
  onContactClose?: () => void;
  onStagePause?: (stage: PhysicsStageIndex) => void;
  onStepBlocked?: (reason: string) => void;
}

export interface BellPhysicsSnapshot {
  switchClosed: boolean;
  mechanicalContactClosed: boolean;
  circuitClosed: boolean;
  playing: boolean;
  simSpeed: number;
  effectiveSpeed: number;
  theta: number;              // radians: 0 = rest, thetaStrike = hitting bell rim
  thetaStrike: number;
  thetaContactBreak: number;
  thetaNormalized: number;    // 0..1
  omega: number;
  contactLeafFlexRad: number; // Counter-rotation of elastic contact leaf to stay flush on screw
  screwOffsetMm: number;      // -1.2 (tighter/inward) .. +1.8 (looser/outward)
  airGapMm: number;           // Actual rest air gap (nominal 4.3 mm + offset)
  airGapOffsetMm: number;
  faultMode: FaultModeId;
  topology: CircuitEvaluationResult;
  currentLevel: number;       // 0..1 normalized coil current
  magnetism: number;          // 0..1 normalized magnetic flux
  sparkIntensity: number;     // 0..1 inductive break spark
  bellVib: number;            // 0..1 brass dome acoustic ring
  bellVibPhase: number;
  switchAngle: number;        // 0 = closed, 0.74 rad = open
  stage: PhysicsStageIndex;
  mechanicalState: MechanicalMotionState;
  strikeCount: number;
  isStepping: boolean;
  targetStage: PhysicsStageIndex | null;
}

export const STAGE_METADATA: Record<
  0 | 1 | 2 | 3 | 4,
  { short: string; title: string; detail: string }
> = {
  0: {
    short: '通电获磁',
    title: '① 闭合通电 · 线圈获磁',
    detail: '开关 S 与机械触点均闭合，3 V 串联电源驱动电流经双绕组流过，U 形电磁铁左极成 N、右极成 S。',
  },
  1: {
    short: '吸引衔铁',
    title: '② 磁力吸合 · 弹性片形变',
    detail: '磁极吸力克服弹簧钢预紧弹力，带动软铁衔铁向磁极摆动；副接触片依靠弹性短暂保持贴合。',
  },
  2: {
    short: '断路敲击',
    title: '③ 触点分离 · 小锤击碗',
    detail: '副接触片脱离接触螺钉使回路断开（产生微弱自感火花），小锤凭惯性精准轻击黄铜铃碗发声。',
  },
  3: {
    short: '磁性衰减',
    title: '④ 电流归零 · 磁性衰减',
    detail: '回路保持断路、电流迅速归零；因线圈自感与铁芯涡流，磁场经历短暂衰减后磁吸力消失。',
  },
  4: {
    short: '弹性复位',
    title: '⑤ 弹性回弹 · 触点重闭',
    detail: '弯曲的弹簧钢片释放弹性势能将衔铁拉回原位，触点重新闭合，自动开启下一个工作循环。',
  },
};

export const BELL_KINEMATICS = {
  /** Nominal deflection angle (rad) where chrome striker ball kisses brass bell rim (0.01 mm exact) */
  nominalThetaStrike: 0.044,
  /** Lever arm from spring clamp pivot (-63 mm) to contact screw (14 mm) = 77 mm */
  leverArmContactMm: BELL_DIMENSIONS.xScrew - BELL_DIMENSIONS.xPivot,
  /** Lever arm from elastic contact leaf flex pivot (2 mm) to contact rivet (14 mm) = 12 mm */
  leafArmMm: BELL_DIMENSIONS.xScrew - BELL_DIMENSIONS.xLeafPivot,
  /** Maximum elastic preload travel (mm) of auxiliary phosphor-bronze contact leaf before separation */
  nominalLeafPreloadMm: 0.85,
  /** Nominal rest air gap between armature bottom (14.5 mm) and pole faces (10.2 mm) */
  nominalAirGapMm: 4.3,
  /** Fixed electromechanical integration sub-step (seconds) */
  fixedStep: 1 / 1600,
} as const;

export class BellPhysics {
  public switchClosed = true;
  public playing = true;
  public simSpeed = 0.2;

  // Interactive P2 experiment parameters
  public screwOffsetMm = 0.0;   // + = screwed out (looser), - = screwed in (tighter)
  public airGapOffsetMm = 0.0;  // -1.0 .. +2.0 mm adjustment to rest air gap
  public faultMode: FaultModeId = 'none';

  public theta = 0;
  public omega = 0;
  public currentLevel = 0;
  public magnetism = 0;
  public mechanicalContactClosed = true;
  public circuitClosed = true;
  public contactLeafFlexRad = 0;
  public sparkIntensity = 0;
  public bellVib = 0;
  public bellVibPhase = 0;
  public switchAngle = 0;
  public stage: PhysicsStageIndex = 0;
  public mechanicalState: MechanicalMotionState = 'rest';
  public strikeCount = 0;

  private lastTopology: CircuitEvaluationResult;
  private latchedOnBell = false;
  private stepModeActive = false;
  private stepTargetStage: PhysicsStageIndex | null = null;
  private stepVisitedBreak = false;
  private stepVisitedStrike = false;
  private stepElapsedSimSec = 0;
  private accumulator = 0;
  private events: BellPhysicsEvents;

  constructor(events: BellPhysicsEvents = {}) {
    this.events = events;
    this.lastTopology = evaluateCircuitTopology({
      switchClosed: this.switchClosed,
      mechanicalContactClosed: true,
      faultMode: this.faultMode,
    });
  }

  public getEffectiveScrewOffsetMm(): number {
    if (this.faultMode === 'screw_too_loose') return 1.4;
    if (this.faultMode === 'screw_too_tight') return -2.8;
    return this.screwOffsetMm;
  }

  public getThetaStrike(): number {
    // Adjusting air gap slightly scales maximum armature travel before strike
    return Math.max(0.026, Math.min(0.062, BELL_KINEMATICS.nominalThetaStrike + this.airGapOffsetMm * 0.0045));
  }

  /**
   * Computes exact geometric contact separation angle (rad) from screw position.
   * When screwOffsetMm == 0, preload = 0.85 mm -> thetaBreak = 0.85 / 77 = 0.01104 rad.
   * When screwOffsetMm > 0.85 mm (backed out too far), thetaBreak <= 0 -> contact NEVER closes!
   * When screwOffsetMm < -2.6 mm (screwed in too tight), thetaBreak > thetaStrike -> latches!
   */
  public getThetaContactBreak(): number {
    const preloadMm = BELL_KINEMATICS.nominalLeafPreloadMm - this.getEffectiveScrewOffsetMm();
    if (preloadMm <= 0.01) return -0.001;
    return preloadMm / BELL_KINEMATICS.leverArmContactMm;
  }

  public setSwitch(closed: boolean): void {
    this.switchClosed = closed;
    if (!closed) {
      this.stepModeActive = false;
      this.stepTargetStage = null;
    }
    this.recomputeInstantCircuitState();
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
    if (playing) {
      this.stepModeActive = false;
      this.stepTargetStage = null;
    }
  }

  public setSpeed(speed: number): void {
    this.simSpeed = Math.min(1.0, Math.max(0.05, speed));
  }

  public setScrewOffsetMm(mm: number): void {
    this.screwOffsetMm = Math.max(-1.6, Math.min(1.8, mm));
    if (this.faultMode === 'screw_too_loose' || this.faultMode === 'screw_too_tight') {
      this.faultMode = 'none';
    }
    this.recomputeInstantCircuitState();
  }

  public setAirGapOffsetMm(mm: number): void {
    this.airGapOffsetMm = Math.max(-1.0, Math.min(2.0, mm));
    const maxTh = this.getThetaStrike();
    if (this.theta > maxTh) this.theta = maxTh;
    this.recomputeInstantCircuitState();
  }

  public setFaultMode(mode: FaultModeId): void {
    this.faultMode = mode;
    if (mode === 'screw_too_loose') this.screwOffsetMm = 1.4;
    else if (mode === 'screw_too_tight') this.screwOffsetMm = -2.8;
    else if (this.screwOffsetMm < -1.6 || this.screwOffsetMm > 1.8) this.screwOffsetMm = 0.0;
    this.stepModeActive = false;
    this.stepTargetStage = null;
    this.recomputeInstantCircuitState();
    // If paused when introducing an open/zero-volt fault, immediately extinguish frozen current & magnetism
    if (!this.playing && !this.circuitClosed) {
      this.currentLevel = 0;
      this.magnetism = 0;
      this.sparkIntensity = 0;
    }
  }

  private recomputeInstantCircuitState(): void {
    const thetaBreak = this.getThetaContactBreak();
    this.mechanicalContactClosed = thetaBreak > 0 && this.theta <= thetaBreak;
    this.contactLeafFlexRad = this.computeLeafFlexRad(this.theta, thetaBreak);
    this.lastTopology = evaluateCircuitTopology({
      switchClosed: this.switchClosed,
      mechanicalContactClosed: this.mechanicalContactClosed,
      faultMode: this.faultMode,
    });
    this.circuitClosed = this.lastTopology.circuitClosed;
    if (!this.switchClosed) {
      this.stage = -1;
    }
  }

  /**
   * Computes exact counter-rotation angle of the flexible phosphor-bronze contact leaf
   * so its silver contact rivet remains physically flush on the screw tip while closed!
   */
  private computeLeafFlexRad(theta: number, thetaBreak: number): number {
    if (thetaBreak <= 0 || theta > thetaBreak) return 0;
    // Drop of contact pad due to main armature rotation: dy = theta * 77 mm
    // Leaf counter-rotation lifts pad by: flex * 12 mm -> match dy smoothly!
    const screwMm = this.getEffectiveScrewOffsetMm();
    const dropMm = theta * BELL_KINEMATICS.leverArmContactMm + Math.max(0, screwMm);
    const neededFlexMm = Math.max(-0.5, Math.min(1.4, dropMm));
    return neededFlexMm / BELL_KINEMATICS.leafArmMm;
  }

  public reset(): void {
    this.theta = 0;
    this.omega = 0;
    this.currentLevel = 0;
    this.magnetism = 0;
    this.sparkIntensity = 0;
    this.bellVib = 0;
    this.bellVibPhase = 0;
    this.accumulator = 0;
    this.latchedOnBell = false;
    this.stepModeActive = false;
    this.stepTargetStage = null;
    this.stepVisitedBreak = false;
    this.stepVisitedStrike = false;
    this.stepElapsedSimSec = 0;
    this.mechanicalState = 'rest';
    this.recomputeInstantCircuitState();
    this.stage = this.switchClosed ? 0 : -1;
  }

  /**
   * Advances physically (NO teleportation, NO mutating user's simSpeed!) to the next
   * of the 5 educational physical event milestones and pauses cleanly upon arrival.
   */
  public stepToNextStage(): PhysicsStageIndex {
    if (!this.switchClosed) {
      this.switchClosed = true;
    }
    this.recomputeInstantCircuitState();

    // If a fault prevents normal cycling, report clearly rather than hanging
    if (!this.lastTopology.circuitClosed && this.theta <= 0.0005 && this.magnetism < 0.05) {
      this.playing = false;
      this.stepModeActive = false;
      this.stepTargetStage = null;
      this.events.onStepBlocked?.(this.lastTopology.statusSummary);
      return this.stage;
    }

    const nextStage = (this.stage < 0 ? 0 : ((this.stage + 1) % 5)) as 0 | 1 | 2 | 3 | 4;

    // Fresh per-step latches (never teleport theta/omega!)
    this.stepVisitedBreak = false;
    this.stepVisitedStrike = false;
    this.stepElapsedSimSec = 0;
    this.stepModeActive = true;
    this.stepTargetStage = nextStage;
    this.playing = true;
    return nextStage;
  }

  public isActive(): boolean {
    const targetSw = this.switchClosed ? 0 : 0.74;
    const swMoving = Math.abs(this.switchAngle - targetSw) > 0.001;
    const settling =
      this.sparkIntensity > 0.004 ||
      this.bellVib > 0.004 ||
      (!this.switchClosed &&
        (this.theta > 0.0004 || Math.abs(this.omega) > 0.002 || this.magnetism > 0.005 || this.currentLevel > 0.005));
    return this.playing || this.stepModeActive || swMoving || settling;
  }

  public update(dtRealSec: number): boolean {
    const dt = Math.min(0.05, Math.max(0, dtRealSec));

    // Smooth knife-switch blade motion independent of simulation pause
    const targetSw = this.switchClosed ? 0 : 0.74;
    const prevSw = this.switchAngle;
    this.switchAngle += (targetSw - this.switchAngle) * Math.min(1, dt * 15);
    if (Math.abs(this.switchAngle - targetSw) < 0.0008) {
      this.switchAngle = targetSw;
    }

    const shouldIntegrate =
      this.playing ||
      this.stepModeActive ||
      (!this.circuitClosed &&
        (this.theta > 0.0004 || Math.abs(this.omega) > 0.004 || this.magnetism > 0.006 || this.currentLevel > 0.006));

    if (!shouldIntegrate) {
      return Math.abs(this.switchAngle - prevSw) > 0.0002;
    }

    // Never overwrite user's simSpeed during single-step; apply temporary gentle cap only while stepping
    const effectiveSpeed = this.stepModeActive
      ? Math.min(this.simSpeed, 0.16)
      : this.playing
        ? this.simSpeed
        : 0.35;

    this.accumulator += dt * effectiveSpeed;
    const h = BELL_KINEMATICS.fixedStep;
    const maxSubSteps = 96;
    let steps = 0;

    while (this.accumulator >= h && steps < maxSubSteps) {
      this.accumulator -= h;
      steps++;
      if (this.integrateSubStep(h)) {
        this.accumulator = 0;
        break;
      }
    }

    return true;
  }

  private integrateSubStep(h: number): boolean {
    const thetaBreak = this.getThetaContactBreak();
    const thetaStrike = this.getThetaStrike();

    const prevMechContact = this.mechanicalContactClosed;
    const prevCircuitClosed = this.circuitClosed;

    // 1. Mechanical contact depends ONLY on geometry (NOT conflated with switch S!)
    this.mechanicalContactClosed = thetaBreak > 0 && this.theta <= thetaBreak;
    this.contactLeafFlexRad = this.computeLeafFlexRad(this.theta, thetaBreak);

    // 2. Unified circuit topology evaluation (shared with 3D overlays & 2D schematic)
    this.lastTopology = evaluateCircuitTopology({
      switchClosed: this.switchClosed,
      mechanicalContactClosed: this.mechanicalContactClosed,
      faultMode: this.faultMode,
    });
    this.circuitClosed = this.lastTopology.circuitClosed;

    // 3. Contact break & inductive spark detection (only when energized circuit breaks!)
    if (prevMechContact && !this.mechanicalContactClosed) {
      this.stepVisitedBreak = true;
      if (prevCircuitClosed && this.magnetism > 0.22) {
        this.sparkIntensity = Math.min(1.0, 0.55 + this.magnetism * 0.45);
        this.events.onContactBreak?.(true);
      } else {
        this.events.onContactBreak?.(false);
      }
    }

    // 4. Coil RL current & soft-iron inductive magnetic flux
    //    - On closure: smooth RL current rise (tau = 3.8 ms)
    //    - On break: rapid arc-quench current collapse (tau = 0.7 ms) so current arrows stop promptly!
    //    - Soft-iron magnetic flux lags current rise (tau = 7.2 ms) AND exhibits realistic inductive/eddy decay (tau = 9.5 ms)!
    const targetI = this.lastTopology.targetCurrentNorm;
    const tauCurrent = targetI > this.currentLevel ? 0.0038 : 0.00075;
    this.currentLevel += (targetI - this.currentLevel) * Math.min(1, h / tauCurrent);
    if (targetI === 0 && this.currentLevel < 0.004) this.currentLevel = 0;

    const tauMag = this.currentLevel > this.magnetism ? 0.0072 : 0.0095;
    this.magnetism += (this.currentLevel - this.magnetism) * Math.min(1, h / tauMag);
    if (this.currentLevel === 0 && this.magnetism < 0.004) this.magnetism = 0;

    // 5. Electromechanical dynamics (Maxwell inverse-square air-gap attraction vs leaf spring)
    const restGapMm = Math.max(2.0, BELL_KINEMATICS.nominalAirGapMm + this.airGapOffsetMm);
    const armTravelMm = this.theta * (BELL_DIMENSIONS.xMagR - BELL_DIMENSIONS.xPivot); // ~79 mm arm
    const effectiveGapMm = Math.max(0.75, restGapMm - armTravelMm);
    const gapRatio = BELL_KINEMATICS.nominalAirGapMm / effectiveGapMm;

    // Calibrated so at 3.0V nominal bell rings smoothly at ~11 Hz, while 0.9V weak battery cannot pull in!
    const magTorque = 92 * (this.magnetism * this.magnetism) * Math.pow(gapRatio, 1.55);
    const springTorque = -295 * (this.theta + 0.0155);
    const dampTorque = -3.4 * this.omega;

    const alpha = magTorque + springTorque + dampTorque;
    this.omega += alpha * h;
    this.theta += this.omega * h;

    // 6. Brass bell rim impact & magnetic latch detection
    if (this.theta >= thetaStrike) {
      this.theta = thetaStrike;
      if (!this.latchedOnBell && this.omega > 0.22) {
        const velNorm = Math.min(1.0, this.omega / 1.65);
        this.bellVib = 1.0;
        this.strikeCount++;
        this.stepVisitedStrike = true;
        this.events.onStrike?.(velNorm);
      }
      // If strong magnetic torque keeps pressing armature against the bell (screw too tight),
      // settle cleanly into a magnetic latch instead of micro-chattering!
      if (magTorque + springTorque > 0 && Math.abs(this.omega) < 0.35) {
        this.omega = 0;
        this.latchedOnBell = true;
      } else {
        this.omega = -this.omega * 0.42;
      }
    } else if (this.theta < thetaStrike * 0.85) {
      this.latchedOnBell = false;
    }

    // 7. Rest stop (at theta = 0, tempered spring steel backstop / contact screw rest)
    if (this.theta <= 0) {
      this.theta = 0;
      if (this.omega < -0.10) {
        this.events.onContactClose?.();
      }
      this.omega = -this.omega * 0.14;
      if (Math.abs(this.omega) < 0.01 && magTorque + springTorque <= 0) {
        this.omega = 0;
      }
    }

    // 8. Transient visual decay in simulation time
    this.sparkIntensity = Math.max(0, this.sparkIntensity - h * 45);
    this.bellVib = Math.max(0, this.bellVib - h * 5.2);
    this.bellVibPhase += h * 240;

    // 9. Classify mechanical motion state & 5-stage educational phase
    this.mechanicalState = this.classifyMechanicalState(thetaStrike);
    this.stage = this.classifyStage(thetaBreak, thetaStrike);

    // 10. Single-step milestone check with fault-safe timeout (0.35 s sim time > 3 full cycles)
    if (this.stepModeActive && this.stepTargetStage !== null) {
      this.stepElapsedSimSec += h;
      if (this.hasReachedTargetStage(this.stepTargetStage, thetaBreak, thetaStrike)) {
        this.stage = this.stepTargetStage;
        this.stepModeActive = false;
        this.stepTargetStage = null;
        this.playing = false;
        this.events.onStagePause?.(this.stage);
        return true;
      }
      if (this.stepElapsedSimSec > 0.32) {
        this.stepModeActive = false;
        this.stepTargetStage = null;
        this.playing = false;
        const reason =
          this.mechanicalState === 'latched'
            ? '接触螺钉过紧导致衔铁持续吸合，无法进入断路复位阶段'
            : this.lastTopology.statusSummary;
        this.events.onStepBlocked?.(reason);
        this.events.onStagePause?.(this.stage);
        return true;
      }
    }

    return false;
  }

  private classifyMechanicalState(thetaStrike: number): MechanicalMotionState {
    if (this.theta >= thetaStrike * 0.94 && Math.abs(this.omega) < 0.08 && this.magnetism > 0.5) {
      return 'latched';
    }
    if (this.theta >= thetaStrike * 0.90 && this.bellVib > 0.55) return 'striking';
    if (this.omega > 0.04) return 'attracting';
    if (this.omega < -0.04) return 'rebounding';
    return 'rest';
  }

  private classifyStage(thetaBreak: number, thetaStrike: number): PhysicsStageIndex {
    if (!this.switchClosed) return -1;
    if (this.circuitClosed && this.theta < Math.max(0.003, thetaBreak * 0.35)) return 0; // ① 通电获磁
    if (this.omega >= 0 && this.theta < thetaStrike * 0.85) {
      return this.mechanicalContactClosed ? 1 : 2; // ② 吸引衔铁 -> ③ 触点分离趋近敲击
    }
    if (this.bellVib > 0.60 && this.theta > thetaStrike * 0.65) return 2; // ③ 敲击铃碗
    if (!this.mechanicalContactClosed && this.magnetism > 0.06 && this.omega <= 0) return 3; // ④ 磁性衰减
    if (!this.mechanicalContactClosed && this.magnetism <= 0.20) {
      return this.omega < -0.15 ? 4 : 3;
    }
    return this.omega < 0 ? 4 : 1;
  }

  private hasReachedTargetStage(target: PhysicsStageIndex, thetaBreak: number, thetaStrike: number): boolean {
    switch (target) {
      case 0:
        return this.circuitClosed && this.theta <= 0.0035 && this.magnetism >= 0.68;
      case 1:
        return this.mechanicalContactClosed && this.theta >= Math.max(0.004, thetaBreak * 0.78) && this.omega > 0.12;
      case 2:
        return this.stepVisitedStrike && this.theta >= thetaStrike * 0.93;
      case 3:
        return !this.mechanicalContactClosed && this.currentLevel < 0.04 && this.magnetism <= 0.18 && this.omega < 0;
      case 4:
        return (this.stepVisitedBreak || this.stepElapsedSimSec > 0.03) && this.theta <= 0.0005 && this.mechanicalContactClosed;
      default:
        return true;
    }
  }

  public getSnapshot(): BellPhysicsSnapshot {
    const thetaStrike = this.getThetaStrike();
    const thetaBreak = this.getThetaContactBreak();
    const effectiveSpeed = this.stepModeActive ? Math.min(this.simSpeed, 0.16) : this.simSpeed;
    return {
      switchClosed: this.switchClosed,
      mechanicalContactClosed: this.mechanicalContactClosed,
      circuitClosed: this.circuitClosed,
      playing: this.playing,
      simSpeed: this.simSpeed,
      effectiveSpeed,
      theta: this.theta,
      thetaStrike,
      thetaContactBreak: thetaBreak,
      thetaNormalized: this.theta / thetaStrike,
      omega: this.omega,
      contactLeafFlexRad: this.contactLeafFlexRad,
      screwOffsetMm: this.getEffectiveScrewOffsetMm(),
      airGapMm: Math.max(2.0, BELL_KINEMATICS.nominalAirGapMm + this.airGapOffsetMm),
      airGapOffsetMm: this.airGapOffsetMm,
      faultMode: this.faultMode,
      topology: this.lastTopology,
      currentLevel: this.currentLevel,
      magnetism: this.magnetism,
      sparkIntensity: this.sparkIntensity,
      bellVib: this.bellVib,
      bellVibPhase: this.bellVibPhase,
      switchAngle: this.switchAngle,
      stage: this.stage,
      mechanicalState: this.mechanicalState,
      strikeCount: this.strikeCount,
      isStepping: this.stepModeActive,
      targetStage: this.stepTargetStage,
    };
  }
}
