import {
  BELL_DIMENSIONS,
  evaluateCircuitTopology,
  type CircuitEvaluationResult,
  type FaultModeId,
} from './CircuitTopology';

/**
 * V6 Scientifically Audited Fixed-Timestep Electromechanical Physics Solver.
 *
 * Key V6 refinements:
 *  - Contact tab rigidly fastened to the moving armature (zero independent flapping)
 *  - Knife Switch S lifts vertically UP/DOWN in the vertical plane (0 .. +0.92 rad)
 *  - Clean direct 3.0 V DC loop without unnecessary sliding rheostat or manual tuning sliders
 *  - Preserves all 6 Fault Inquiry modes & 5-stage causal single-step demonstration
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
  theta: number;
  thetaStrike: number;
  thetaContactBreak: number;
  thetaNormalized: number;
  omega: number;
  screwOffsetMm: number;
  faultMode: FaultModeId;
  topology: CircuitEvaluationResult;
  currentLevel: number;
  magnetism: number;
  sparkIntensity: number;
  bellVib: number;
  bellVibPhase: number;
  switchAngle: number;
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
    detail: '开关 S 与机械触点闭合，3 V 串联电源驱动电流经双绕组流过，电磁铁左极成 N、右极成 S。',
  },
  1: {
    short: '吸引衔铁',
    title: '② 磁力吸合 · 衔铁摆动',
    detail: '磁极吸力克服弹簧钢片弹力，带动软铁衔铁与固连的接触片一同向磁极方向摆动。',
  },
  2: {
    short: '断路敲击',
    title: '③ 触点分离 · 小锤击碗',
    detail: '触点脱离接触螺钉使回路断开（产生微弱自感火花），小锤凭惯性精准轻击黄铜铃碗发声。',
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
  nominalThetaStrike: 0.044,
  leverArmContactMm: BELL_DIMENSIONS.xScrew - BELL_DIMENSIONS.xPivot, // 77 mm
  // Small crisp break threshold (~0.52 mm -> 0.0068 rad): solidly mounted tab stays flush at rest and breaks cleanly on pull-in
  nominalBreakMm: 0.52,
  nominalGapMm: 4.3,
  switchOpenAngleRad: 0.92, // ~53 deg vertical upward lift!
  fixedStep: 1 / 1600,
} as const;

export class BellPhysics {
  public switchClosed = true;
  public playing = true;
  public simSpeed = 0.2;

  public faultMode: FaultModeId = 'none';

  public theta = 0;
  public omega = 0;
  public currentLevel = 0;
  public magnetism = 0;
  public mechanicalContactClosed = true;
  public circuitClosed = true;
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
    if (this.faultMode === 'screw_too_tight') return -3.2;
    return 0.0;
  }

  public getThetaStrike(): number {
    return BELL_KINEMATICS.nominalThetaStrike;
  }

  public getThetaContactBreak(): number {
    const breakMm = BELL_KINEMATICS.nominalBreakMm - this.getEffectiveScrewOffsetMm();
    if (breakMm <= 0.01) return -0.001;
    return breakMm / BELL_KINEMATICS.leverArmContactMm;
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

  public setFaultMode(mode: FaultModeId): void {
    this.faultMode = mode;
    this.stepModeActive = false;
    this.stepTargetStage = null;
    this.recomputeInstantCircuitState();
    if (!this.playing && !this.circuitClosed) {
      this.currentLevel = 0;
      this.magnetism = 0;
      this.sparkIntensity = 0;
    }
  }

  private recomputeInstantCircuitState(): void {
    const thetaBreak = this.getThetaContactBreak();
    this.mechanicalContactClosed = thetaBreak > 0 && this.theta <= thetaBreak;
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

  public stepToNextStage(): PhysicsStageIndex {
    if (!this.switchClosed) {
      this.switchClosed = true;
    }
    this.recomputeInstantCircuitState();

    if (!this.lastTopology.circuitClosed && this.theta <= 0.0005 && this.magnetism < 0.05) {
      this.playing = false;
      this.stepModeActive = false;
      this.stepTargetStage = null;
      this.events.onStepBlocked?.(this.lastTopology.statusSummary);
      return this.stage;
    }

    const nextStage = (this.stage < 0 ? 0 : ((this.stage + 1) % 5)) as 0 | 1 | 2 | 3 | 4;
    this.stepVisitedBreak = false;
    this.stepVisitedStrike = false;
    this.stepElapsedSimSec = 0;
    this.stepModeActive = true;
    this.stepTargetStage = nextStage;
    this.playing = true;
    return nextStage;
  }

  public isActive(): boolean {
    const targetSw = this.switchClosed ? 0 : BELL_KINEMATICS.switchOpenAngleRad;
    const swMoving = Math.abs(this.switchAngle - targetSw) > 0.001;
    const settling =
      this.sparkIntensity > 0.004 ||
      this.bellVib > 0.004 ||
      (!this.circuitClosed &&
        (this.theta > 0.0004 || Math.abs(this.omega) > 0.002 || this.magnetism > 0.005 || this.currentLevel > 0.005));
    return this.playing || this.stepModeActive || swMoving || settling;
  }

  public update(dtRealSec: number): boolean {
    const dt = Math.min(0.05, Math.max(0, dtRealSec));

    const targetSw = this.switchClosed ? 0 : BELL_KINEMATICS.switchOpenAngleRad;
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

    this.mechanicalContactClosed = thetaBreak > 0 && this.theta <= thetaBreak;

    this.lastTopology = evaluateCircuitTopology({
      switchClosed: this.switchClosed,
      mechanicalContactClosed: this.mechanicalContactClosed,
      faultMode: this.faultMode,
    });
    this.circuitClosed = this.lastTopology.circuitClosed;

    if (prevMechContact && !this.mechanicalContactClosed) {
      this.stepVisitedBreak = true;
      if (prevCircuitClosed && this.magnetism > 0.22) {
        this.sparkIntensity = Math.min(1.0, 0.55 + this.magnetism * 0.45);
        this.events.onContactBreak?.(true);
      } else {
        this.events.onContactBreak?.(false);
      }
    }

    const targetI = this.lastTopology.targetCurrentNorm;
    const tauCurrent = targetI > this.currentLevel ? 0.0038 : 0.00075;
    this.currentLevel += (targetI - this.currentLevel) * Math.min(1, h / tauCurrent);
    if (targetI === 0 && this.currentLevel < 0.004) this.currentLevel = 0;

    const tauMag = this.currentLevel > this.magnetism ? 0.0070 : 0.0102;
    this.magnetism += (this.currentLevel - this.magnetism) * Math.min(1, h / tauMag);
    if (this.currentLevel === 0 && this.magnetism < 0.004) this.magnetism = 0;

    const armTravelMm = this.theta * (BELL_DIMENSIONS.xMagR - BELL_DIMENSIONS.xPivot);
    const effectiveGapMm = Math.max(0.75, BELL_KINEMATICS.nominalGapMm - armTravelMm);
    const gapRatio = BELL_KINEMATICS.nominalGapMm / effectiveGapMm;

    const magTorque = 152 * (this.magnetism * this.magnetism) * Math.pow(gapRatio, 1.55);
    const springTorque = -295 * (this.theta + 0.0155);
    const dampTorque = -3.4 * this.omega;

    const alpha = magTorque + springTorque + dampTorque;
    this.omega += alpha * h;
    this.theta += this.omega * h;

    if (this.theta >= thetaStrike) {
      this.theta = thetaStrike;
      if (!this.latchedOnBell && this.omega > 0.22) {
        const velNorm = Math.min(1.0, this.omega / 1.65);
        this.bellVib = 1.0;
        this.strikeCount++;
        this.stepVisitedStrike = true;
        this.events.onStrike?.(velNorm);
      }
      if (magTorque + springTorque > 0) {
        // Electromagnet still pulling harder than spring at strike -> latch cleanly after single strike!
        this.omega = 0;
        this.latchedOnBell = true;
      } else {
        this.omega = -this.omega * 0.42;
      }
    } else if (this.theta < thetaStrike * 0.85) {
      this.latchedOnBell = false;
    }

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

    this.sparkIntensity = Math.max(0, this.sparkIntensity - h * 45);
    this.bellVib = Math.max(0, this.bellVib - h * 5.2);
    this.bellVibPhase += h * 240;

    this.mechanicalState = this.classifyMechanicalState(thetaStrike);
    this.stage = this.classifyStage(thetaBreak, thetaStrike);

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
      if (this.stepElapsedSimSec > 0.36) {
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
    if (this.circuitClosed && this.theta < Math.max(0.0022, thetaBreak * 0.35)) return 0;
    if (this.omega >= 0 && this.theta < thetaStrike * 0.85) {
      return this.mechanicalContactClosed ? 1 : 2;
    }
    if (this.bellVib > 0.60 && this.theta > thetaStrike * 0.65) return 2;
    if (!this.mechanicalContactClosed && this.magnetism > 0.06 && this.omega <= 0) return 3;
    if (!this.mechanicalContactClosed && this.magnetism <= 0.20) {
      return this.omega < -0.15 ? 4 : 3;
    }
    return this.omega < 0 ? 4 : 1;
  }

  private hasReachedTargetStage(target: PhysicsStageIndex, thetaBreak: number, thetaStrike: number): boolean {
    switch (target) {
      case 0:
        return this.circuitClosed && this.theta <= 0.0032 && this.magnetism >= Math.min(0.66, this.lastTopology.targetCurrentNorm * 0.76);
      case 1:
        return this.mechanicalContactClosed && this.theta >= Math.max(0.0028, thetaBreak * 0.68) && this.omega > 0.12;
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
      screwOffsetMm: this.getEffectiveScrewOffsetMm(),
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
