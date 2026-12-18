import {
  RELAY_DIMENSIONS,
  evaluateRelayTopology,
  type FaultModeId,
  type RelayTopologyResult,
} from './topology';

/**
 * Scientifically Audited Fixed-Timestep Electromechanical Relay Solver.
 *
 * Kinematics (exact match to model.sculta):
 *  - Armature pivot at (-28, 6, 59) around Y (Sculta) / Z (Three.js)
 *  - theta = 0.000 rad: rest position, moving contact B touches Upper NC Contact A (Green Lamp ON)
 *  - theta = 0.105 rad (~6.0 deg): pulled-in position, moving contact B seats onto Lower NO Contact C (Red Lamp ON)
 *  - Break-before-make SPDT contacts: A breaks at theta > 0.015 rad, C closes at theta >= 0.094 rad
 *  - Knife Switch S lifts vertically UP/DOWN (0 closed .. +0.92 rad open)
 */

export type RelayStageIndex = 0 | 1 | 2 | 3;

export interface RelayPhysicsEvents {
  onArmatureSeat?: (contact: 'A' | 'C', velocityNorm: number) => void;
  onContactBreak?: (contact: 'A' | 'C', withSpark: boolean) => void;
  onSwitchToggle?: (closed: boolean) => void;
  onStepBlocked?: (reason: string) => void;
}

export interface RelayPhysicsSnapshot {
  switchClosed: boolean;
  playing: boolean;
  simSpeed: number;
  effectiveSpeed: number;
  theta: number;
  thetaMax: number;
  thetaNormalized: number;
  omega: number;
  springStretchRatio: number;
  contactAClosed: boolean;
  contactCClosed: boolean;
  faultMode: FaultModeId;
  topology: RelayTopologyResult;
  controlCurrent: number;
  magnetism: number;
  sparkIntensity: number;
  sparkAtContact: 'A' | 'C';
  switchAngle: number;
  stage: RelayStageIndex;
  switchCount: number;
  isStepping: boolean;
  targetStage: RelayStageIndex | null;
}

export const STAGE_METADATA: Record<
  RelayStageIndex,
  { short: string; title: string; detail: string }
> = {
  0: {
    short: '待机常闭',
    title: '① 开关断开 · 常闭绿灯亮',
    detail: '控制开关 S 断开，电磁铁无磁性；复位弹簧拉住衔铁，动触点 B 与常闭静触点 A 接触，绿灯发光、红灯熄灭。',
  },
  1: {
    short: '通电获磁',
    title: '② 闭合开关 · 线圈通电获磁',
    detail: '闭合低压控制开关 S，3V 电源驱动弱电流经接线柱 D、E 流过线圈，铁芯磁化形成上 N、下 S 磁极。',
  },
  2: {
    short: '吸合切换',
    title: '③ 磁力吸合 · 动触点切换',
    detail: '电磁铁吸力克服弹簧拉力带动衔铁向下偏转，动触点 B 脱离常闭触点 A 并向常开静触点 C 压下。',
  },
  3: {
    short: '工作接通',
    title: '④ 触点接通 · 红灯工作回路亮',
    detail: '动触点 B 与常开静触点 C 紧密闭合，12V 独立工作电路接通红灯、断开绿灯；断开 S 即可弹性复位。',
  },
};

export const RELAY_KINEMATICS = {
  thetaMax: 0.105, // ~6.0 deg: drops B by 6.30mm from A (61.4mm) onto C (50.3mm)
  thetaBreakA: 0.015,
  thetaMakeC: 0.094,
  springArmMm: RELAY_DIMENSIONS.xPiv - RELAY_DIMENSIONS.xSpr, // 14.0 mm
  switchOpenAngleRad: 0.92,
  fixedStep: 1 / 1600,
} as const;

export class RelayPhysics {
  public switchClosed = true;
  public playing = true;
  public simSpeed = 1.0;
  public faultMode: FaultModeId = 'none';

  public theta = 0;
  public omega = 0;
  public controlCurrent = 0;
  public magnetism = 0;
  public contactAClosed = true;
  public contactCClosed = false;
  public sparkIntensity = 0;
  public sparkAtContact: 'A' | 'C' = 'A';
  public switchAngle = 0;
  public stage: RelayStageIndex = 0;
  public switchCount = 0;

  private lastTopology: RelayTopologyResult;
  private wasSeatedAtA = true;
  private wasSeatedAtC = false;
  private stepModeActive = false;
  private stepTargetStage: RelayStageIndex | null = null;
  private stepElapsedSimSec = 0;
  private accumulator = 0;
  private events: RelayPhysicsEvents;

  constructor(events: RelayPhysicsEvents = {}) {
    this.events = events;
    this.lastTopology = evaluateRelayTopology({
      switchClosed: this.switchClosed,
      contactAClosed: this.contactAClosed,
      contactCClosed: this.contactCClosed,
      faultMode: this.faultMode,
    });
  }

  public setSwitch(closed: boolean): void {
    if (this.switchClosed === closed) return;
    this.switchClosed = closed;
    this.stepModeActive = false;
    this.stepTargetStage = null;
    this.events.onSwitchToggle?.(closed);
    this.recomputeTopology();
  }

  public toggleSwitch(): void {
    this.setSwitch(!this.switchClosed);
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
    if (playing) {
      this.stepModeActive = false;
      this.stepTargetStage = null;
    }
  }

  public setSpeed(speed: number): void {
    this.simSpeed = Math.max(0.05, Math.min(2.0, speed));
  }

  public setFaultMode(mode: FaultModeId): void {
    this.faultMode = mode;
    this.stepModeActive = false;
    this.stepTargetStage = null;
    this.recomputeTopology();
  }

  public reset(): void {
    this.theta = 0;
    this.omega = 0;
    this.controlCurrent = 0;
    this.magnetism = 0;
    this.contactAClosed = true;
    this.contactCClosed = false;
    this.sparkIntensity = 0;
    this.sparkAtContact = 'A';
    this.switchClosed = true;
    this.switchAngle = 0;
    this.playing = true;
    this.stage = 0;
    this.switchCount = 0;
    this.wasSeatedAtA = true;
    this.wasSeatedAtC = false;
    this.stepModeActive = false;
    this.stepTargetStage = null;
    this.accumulator = 0;
    this.recomputeTopology();
  }

  /**
   * Single-Step Classroom Demonstration:
   * Steps cleanly through the 4-stage causal chain (0 -> 1 -> 2 -> 3 -> 0),
   * automatically closing or opening Switch S at the appropriate transition!
   */
  public triggerSingleStep(): void {
    if (this.faultMode === 'coil_open') {
      this.switchClosed = true;
      this.recomputeTopology();
      this.events.onStepBlocked?.('线圈断路故障：控制回路无电流，无法推进电磁吸合阶段');
      return;
    }

    this.playing = false;
    this.stepModeActive = true;
    this.stepElapsedSimSec = 0;

    if (this.stage === 0) {
      this.switchClosed = true;
      this.stepTargetStage = 1;
    } else if (this.stage === 1) {
      this.switchClosed = true;
      this.stepTargetStage = 2;
    } else if (this.stage === 2) {
      this.switchClosed = true;
      this.stepTargetStage = 3;
    } else {
      // Stage 3 -> open switch S and step back to Stage 0 (spring reset!)
      this.switchClosed = false;
      this.stepTargetStage = 0;
    }
    this.recomputeTopology();
  }

  private recomputeTopology(): void {
    this.contactAClosed = this.theta <= RELAY_KINEMATICS.thetaBreakA;
    this.contactCClosed = this.theta >= RELAY_KINEMATICS.thetaMakeC;
    this.lastTopology = evaluateRelayTopology({
      switchClosed: this.switchClosed,
      contactAClosed: this.contactAClosed,
      contactCClosed: this.contactCClosed,
      faultMode: this.faultMode,
    });
  }

  private stepFixed(dt: number): void {
    const prevA = this.contactAClosed;
    const prevC = this.contactCClosed;

    this.recomputeTopology();
    const topo = this.lastTopology;

    // 1. Control Coil Inductance (L/R rise & decay)
    const targetI = topo.controlSteadyCurrentNorm;
    const tauI = targetI > this.controlCurrent ? 0.022 : 0.014;
    this.controlCurrent += (targetI - this.controlCurrent) * Math.min(1, dt / tauI);
    if (this.controlCurrent < 0.002 && targetI === 0) this.controlCurrent = 0;

    // 2. Iron Core Magnetization (slight eddy-current lag)
    const tauMag = this.controlCurrent > this.magnetism ? 0.018 : 0.026;
    this.magnetism += (this.controlCurrent - this.magnetism) * Math.min(1, dt / tauMag);
    if (this.magnetism < 0.002 && this.controlCurrent === 0) this.magnetism = 0;

    // 3. Armature Rotational Dynamics (Magnetic Attraction vs Reset Spring Tension)
    const gapNorm = Math.max(0.28, 1.0 - (this.theta / RELAY_KINEMATICS.thetaMax) * 0.68);
    const fMag = 46.0 * (this.magnetism * this.magnetism) / (gapNorm * gapNorm);
    const fSpring = topo.springActive ? 14.5 + 95.0 * this.theta : 0.0;
    const fDamp = 10.5 * this.omega;
    const alpha = fMag - fSpring - fDamp;

    // Zero-chatter mechanical stops: if already seated and net torque pushes into the stop, hold cleanly at rest!
    const pushingIntoA = this.theta <= 0 && alpha <= 0;
    const pushingIntoC = this.theta >= RELAY_KINEMATICS.thetaMax && alpha >= 0;

    if (pushingIntoA) {
      this.theta = 0;
      this.omega = 0;
    } else if (pushingIntoC) {
      this.theta = RELAY_KINEMATICS.thetaMax;
      this.omega = 0;
    } else {
      this.omega += alpha * dt;
      this.theta += this.omega * dt;

      if (this.theta <= 0) {
        if (!this.wasSeatedAtA && this.omega < -0.35) {
          this.events.onArmatureSeat?.('A', Math.min(1, Math.abs(this.omega) / 4.0));
        }
        this.theta = 0;
        this.omega = 0;
        this.wasSeatedAtA = true;
        this.wasSeatedAtC = false;
      } else if (this.theta >= RELAY_KINEMATICS.thetaMax) {
        if (!this.wasSeatedAtC && this.omega > 0.35) {
          this.events.onArmatureSeat?.('C', Math.min(1, Math.abs(this.omega) / 4.0));
        }
        this.theta = RELAY_KINEMATICS.thetaMax;
        this.omega = 0;
        this.wasSeatedAtC = true;
        this.wasSeatedAtA = false;
      } else {
        if (this.theta > 0.006) this.wasSeatedAtA = false;
        if (this.theta < RELAY_KINEMATICS.thetaMax - 0.006) this.wasSeatedAtC = false;
      }
    }

    // 4. SPDT Contact Break / Make Events & Subtle Switching Spark
    this.recomputeTopology();
    if (prevA && !this.contactAClosed) {
      const withSpark = topo.workPowerAvailable;
      if (withSpark) {
        this.sparkIntensity = 0.85;
        this.sparkAtContact = 'A';
      }
      this.events.onContactBreak?.('A', withSpark);
    }
    if (prevC && !this.contactCClosed) {
      const withSpark = topo.workPowerAvailable && this.faultMode !== 'contact_c_oxidized';
      if (withSpark) {
        this.sparkIntensity = 0.92;
        this.sparkAtContact = 'C';
      }
      this.events.onContactBreak?.('C', withSpark);
    }
    if (!prevC && this.contactCClosed) {
      this.switchCount++;
    }

    // 5. Spark Decay
    this.sparkIntensity = Math.max(0, this.sparkIntensity - dt * 11.0);

    // 6. Causal Stage Derivation
    this.stage = this.deriveStage();
  }

  private deriveStage(): RelayStageIndex {
    if (this.contactCClosed) return 3;
    if (this.theta > 0.018) return 2;
    if (this.switchClosed && (this.controlCurrent > 0.12 || this.magnetism > 0.12)) return 1;
    return 0;
  }

  public update(dtRealSec: number): boolean {
    const dt = Math.min(dtRealSec, 0.05);
    let changed = false;

    // Smooth vertical Knife Switch S motion (runs even when paused so switch click is instant!)
    const targetSw = this.switchClosed ? 0 : RELAY_KINEMATICS.switchOpenAngleRad;
    const prevSw = this.switchAngle;
    this.switchAngle += (targetSw - this.switchAngle) * Math.min(1, dt * 16);
    if (Math.abs(this.switchAngle - targetSw) < 0.001) this.switchAngle = targetSw;
    if (Math.abs(this.switchAngle - prevSw) > 1e-5) changed = true;

    const active = this.playing || this.stepModeActive;
    if (!active) return changed;

    const effectiveSpeed = this.stepModeActive ? Math.min(this.simSpeed, 0.14) : this.simSpeed;
    this.accumulator += dt * effectiveSpeed;

    const h = RELAY_KINEMATICS.fixedStep;
    let steps = 0;
    const maxSteps = 48;

    while (this.accumulator >= h && steps < maxSteps) {
      const prevTheta = this.theta;
      const prevMag = this.magnetism;
      const prevI = this.controlCurrent;
      const prevSpark = this.sparkIntensity;
      const prevStage = this.stage;

      this.stepFixed(h);
      this.accumulator -= h;
      steps++;

      if (
        Math.abs(this.theta - prevTheta) > 1e-6 ||
        Math.abs(this.magnetism - prevMag) > 1e-4 ||
        Math.abs(this.controlCurrent - prevI) > 1e-4 ||
        Math.abs(this.sparkIntensity - prevSpark) > 1e-4 ||
        this.stage !== prevStage
      ) {
        changed = true;
      }

      if (this.stepModeActive && this.stepTargetStage !== null) {
        this.stepElapsedSimSec += h;
        const reached =
          (this.stepTargetStage === 1 && this.magnetism >= 0.42) ||
          (this.stepTargetStage === 2 && this.theta >= 0.048) ||
          (this.stepTargetStage === 3 && this.contactCClosed) ||
          (this.stepTargetStage === 0 && this.contactAClosed && this.magnetism < 0.04);

        if (reached || this.stepElapsedSimSec > 0.35) {
          this.stepModeActive = false;
          this.stepTargetStage = null;
          this.accumulator = 0;
          changed = true;
          break;
        }
      }
    }

    return changed;
  }

  public getSnapshot(): RelayPhysicsSnapshot {
    const springDeltaMm = RELAY_KINEMATICS.springArmMm * this.theta;
    const springStretchRatio =
      (RELAY_DIMENSIONS.springRestLengthMm + springDeltaMm) / RELAY_DIMENSIONS.springRestLengthMm;

    return {
      switchClosed: this.switchClosed,
      playing: this.playing,
      simSpeed: this.simSpeed,
      effectiveSpeed: this.stepModeActive ? Math.min(this.simSpeed, 0.14) : this.simSpeed,
      theta: this.theta,
      thetaMax: RELAY_KINEMATICS.thetaMax,
      thetaNormalized: this.theta / RELAY_KINEMATICS.thetaMax,
      omega: this.omega,
      springStretchRatio,
      contactAClosed: this.contactAClosed,
      contactCClosed: this.contactCClosed,
      faultMode: this.faultMode,
      topology: this.lastTopology,
      controlCurrent: this.controlCurrent,
      magnetism: this.magnetism,
      sparkIntensity: this.sparkIntensity,
      sparkAtContact: this.sparkAtContact,
      switchAngle: this.switchAngle,
      stage: this.stage,
      switchCount: this.switchCount,
      isStepping: this.stepModeActive,
      targetStage: this.stepTargetStage,
    };
  }
}
