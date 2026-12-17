import {
  BELL_DIMENSIONS,
  evaluateCircuitTopology,
  type CircuitEvaluationResult,
  type FaultModeId,
} from './CircuitTopology';

/**
 * V5 Scientifically Audited Fixed-Timestep Electromechanical Physics Solver.
 *
 * Incorporates real Ohm's Law with the series Sliding Rheostat (0..20 Ohm):
 *   I_steady = U / (R_coil + R_rheostat)
 *   - Moving slider P right increases R_rheostat -> decreases coil current -> weakens
 *     electromagnet -> slows bell frequency and eventually drops pull below spring preload!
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
  contactLeafFlexRad: number;
  screwOffsetMm: number;
  airGapMm: number;
  airGapOffsetMm: number;
  rheostatNorm: number; // 0 = left (0 Ohm, max current) .. 1 = right (20 Ohm, min current)
  rheostatOhm: number;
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
    detail: '开关 S 与机械触点闭合，3 V 串联电源经滑线变阻器驱动电流流过双绕组，电磁铁左极成 N、右极成 S。',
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
  nominalThetaStrike: 0.044,
  leverArmContactMm: BELL_DIMENSIONS.xScrew - BELL_DIMENSIONS.xPivot,
  leafArmMm: BELL_DIMENSIONS.xScrew - BELL_DIMENSIONS.xLeafPivot,
  nominalLeafPreloadMm: 0.85,
  nominalAirGapMm: 4.3,
  fixedStep: 1 / 1600,
} as const;

export class BellPhysics {
  public switchClosed = true;
  public playing = true;
  public simSpeed = 0.2;

  public screwOffsetMm = 0.0;
  public airGapOffsetMm = 0.0;
  public rheostatNorm = 0.0; // 0.0 = 0 Ohm (default crisp ringing) .. 1.0 = 20 Ohm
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
      rheostatOhm: 0,
      faultMode: this.faultMode,
    });
  }

  public getRheostatOhm(): number {
    return this.rheostatNorm * BELL_DIMENSIONS.rheoMaxOhm;
  }

  public getEffectiveScrewOffsetMm(): number {
    if (this.faultMode === 'screw_too_loose') return 1.4;
    if (this.faultMode === 'screw_too_tight') return -2.8;
    return this.screwOffsetMm;
  }

  public getThetaStrike(): number {
    return Math.max(0.026, Math.min(0.062, BELL_KINEMATICS.nominalThetaStrike + this.airGapOffsetMm * 0.0045));
  }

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

  public setRheostatNorm(norm: number): void {
    this.rheostatNorm = Math.max(0, Math.min(1, norm));
    this.recomputeInstantCircuitState();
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
      rheostatOhm: this.getRheostatOhm(),
      faultMode: this.faultMode,
    });
    this.circuitClosed = this.lastTopology.circuitClosed;
    if (!this.switchClosed) {
      this.stage = -1;
    }
  }

  private computeLeafFlexRad(theta: number, thetaBreak: number): number {
    if (thetaBreak <= 0 || theta > thetaBreak) return 0;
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
    const targetSw = this.switchClosed ? 0 : 0.74;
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
    this.contactLeafFlexRad = this.computeLeafFlexRad(this.theta, thetaBreak);

    this.lastTopology = evaluateCircuitTopology({
      switchClosed: this.switchClosed,
      mechanicalContactClosed: this.mechanicalContactClosed,
      rheostatOhm: this.getRheostatOhm(),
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

    const tauMag = this.currentLevel > this.magnetism ? 0.0072 : 0.0095;
    this.magnetism += (this.currentLevel - this.magnetism) * Math.min(1, h / tauMag);
    if (this.currentLevel === 0 && this.magnetism < 0.004) this.magnetism = 0;

    const restGapMm = Math.max(2.0, BELL_KINEMATICS.nominalAirGapMm + this.airGapOffsetMm);
    const armTravelMm = this.theta * (BELL_DIMENSIONS.xMagR - BELL_DIMENSIONS.xPivot);
    const effectiveGapMm = Math.max(0.75, restGapMm - armTravelMm);
    const gapRatio = BELL_KINEMATICS.nominalAirGapMm / effectiveGapMm;

    // Calibrated with Ohm's Law: at R_rheo = 0 Ohm (0.50 A) -> crisp ~12 Hz ringing;
    // at R_rheo ~ 6-10 Ohm (0.25-0.19 A) -> visibly slower/weaker strikes;
    // at R_rheo > 13 Ohm (< 0.16 A) -> insufficient magnetic force to pull in armature!
    const magTorque = 138 * (this.magnetism * this.magnetism) * Math.pow(gapRatio, 1.55);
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
      if (magTorque + springTorque > 0 && Math.abs(this.omega) < 0.35) {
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
            : this.getRheostatOhm() > 7.5
              ? '滑线变阻器接入电阻过大，线圈电流过小不足以吸合衔铁'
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
    if (this.circuitClosed && this.theta < Math.max(0.003, thetaBreak * 0.35)) return 0;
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
        return this.circuitClosed && this.theta <= 0.0035 && this.magnetism >= Math.min(0.68, this.lastTopology.targetCurrentNorm * 0.78);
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
      rheostatNorm: this.rheostatNorm,
      rheostatOhm: this.getRheostatOhm(),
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
