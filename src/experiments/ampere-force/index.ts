import * as THREE from 'three';
import type {
  CameraPose,
  ExperimentMeta,
  ExperimentModule,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import {
  AMPERE_DIMENSIONS,
  CHANGEOVER,
  withdrawal,
  turnAngle,
  COMPONENT_SPECS,
  s2t,
  type ComponentId,
} from './topology';
import { AmpereForcePhysics } from './physics';
import { AmpereForceAudio } from './audio';
import { AmpereForceOverlays } from './overlays';

const D = AMPERE_DIMENSIONS;

const AMPERE_FORCE_META: ExperimentMeta = {
  id: 'ampere-force',
  title: '通电导体棒在磁场中运动',
  subtitle: '探究通电导体在磁场中受力方向与大小（电流、磁场强度与恒定摩擦力）',
  grade: '初中物理',
  chapter: '电与磁',
  modelUrl: './models/ampere-force.glb',
  defaultSpeed: 1.0,
  switchLabelPrefix: '开关 S',
  extraActions: [
    { id: 'flip-current', label: '电源对调', title: '对调电源正、负极，改变流过导体棒 ab 的电流方向' },
    { id: 'flip-magnet', label: '磁极对调', title: '上下翻转蹄形磁体，调换 N/S 极以改变磁场方向' },
  ],
  extraSliders: [
    {
      id: 'rheostat',
      label: '滑动变阻器（电流）',
      min: 0,
      max: 1,
      step: 0.02,
      value: 0.75,
      title: '向右滑动减小电阻、增大电流；向左滑动增大电阻、减小电流',
    },
    {
      id: 'field',
      label: '磁场强度（磁感线）',
      min: 0.4,
      max: 2.0,
      step: 0.1,
      value: 1.0,
      title: '增减蹄形磁体磁场强度，磁感线疏密随之变化',
    },
  ],
  cameraPresets: [
    { id: 'overview', label: '全景', pos: [0.022, 0.275, 0.305], target: [-0.002, 0.018, -0.008] },
    { id: 'magnet-rod', label: '磁场与导体棒', pos: [-0.014, 0.122, 0.132], target: [-0.054, 0.044, -0.008] },
    { id: 'rheostat', label: '滑动变阻器', pos: [0.038, 0.105, 0.145], target: [0.018, 0.028, 0.048] },
    { id: 'switch-bat', label: '电源与开关', pos: [0.128, 0.145, 0.128], target: [0.080, 0.026, -0.006] },
  ],
  pipTargets: [
    { id: 'rod', tabLabel: '导体棒', title: '导体棒与导轨接触', zoom: '3.4×', pos: [-0.004, 0.082, 0.068], target: [-0.050, 0.042, -0.008] },
    { id: 'rheostat', tabLabel: '变阻器', title: '滑动变阻器滑片', zoom: '2.8×', pos: [0.036, 0.082, 0.108], target: [0.018, 0.032, 0.048] },
    { id: 'switch', tabLabel: '闸刀', title: 'J2352 铰链与柔性线', zoom: '3.2×', pos: [0.112, 0.072, 0.068], target: [0.080, 0.026, 0.022] },
    { id: 'battery', tabLabel: '电源', title: '3V 电源正负极', zoom: '2.6×', pos: [0.118, 0.098, 0.032], target: [0.078, 0.026, -0.038] },
  ],
  stages: [
    { index: 0, label: '1. 断开静止' },
    { index: 1, label: '2. 闭合通电' },
    { index: 2, label: '3. 受安培力' },
    { index: 3, label: '4. 到达限位', isHighlightStrike: true },
  ],
};

export class AmpereForceExperiment implements ExperimentModule {
  public readonly meta = AMPERE_FORCE_META;

  private ctx: StageHostContext | null = null;
  private modelRoot: THREE.Group | null = null;
  private switchHitbox: THREE.Mesh | null = null;
  private rheostatHitbox: THREE.Mesh | null = null;

  // Dynamic 3D scene nodes
  private magnetNode: THREE.Object3D | null = null;
  private magnetBasePos = new THREE.Vector3();
  private conductorRodNode: THREE.Object3D | null = null;
  private conductorRodBasePos = new THREE.Vector3();
  private rheostatWiperNode: THREE.Object3D | null = null;
  private rheostatWiperBasePos = new THREE.Vector3();
  private schemRheostatWiperNode: THREE.Object3D | null = null;
  private schemRheostatWiperBasePos = new THREE.Vector3();
  private batteryPolarityNode: THREE.Object3D | null = null;
  private batteryPolarityBasePos = new THREE.Vector3();
  private schemBatPolarityNode: THREE.Object3D | null = null;
  private switchLeverNode: THREE.Object3D | null = null;

  // Dynamic labels
  private labelPoleN = s2t(-54.0, 8.0, 75.5);
  private labelPoleS = s2t(-54.0, 8.0, 26.0);
  private labelRodA = s2t(D.xRod0, D.yRailA - 7.5, D.zRod + 2.0);
  private labelRodB = s2t(D.xRod0, D.yRailB + 7.5, D.zRod + 2.0);

  // Component selection & highlighting
  private meshToComponent = new Map<THREE.Mesh, ComponentId>();
  private componentMeshes = new Map<ComponentId, THREE.Mesh[]>();
  private highlightedComp: ComponentId | null = null;
  private selectedComp: ComponentId | null = null;
  private readonly highlightEmissive = new THREE.Color('#0071E3');
  private readonly zeroEmissive = new THREE.Color('#000000');

  private lastShadowRodX = -999;
  private lastShadowRoll = -999;
  private lastShadowWiper = -999;
  private lastShadowMagT = -999;
  private lastShadowBatteryT = -999;
  private lastShadowSw = -999;
  private hasActiveVisuals = false;

  private physics: AmpereForcePhysics;
  private audio = new AmpereForceAudio();
  private overlays = new AmpereForceOverlays();
  private onStepBlockedCb?: (reason: string) => void;

  constructor(onStepBlocked?: (reason: string) => void) {
    this.onStepBlockedCb = onStepBlocked;
    this.physics = new AmpereForcePhysics({
      onEndStopHit: (_side, velocityNorm) => {
        this.audio.playEndStopClink(velocityNorm, this.physics.simSpeed);
        this.ctx?.requestRender(14);
      },
      onSwitchToggle: () => {
        this.audio.playContactTick(false, this.physics.simSpeed);
        this.ctx?.requestRender(24);
      },
      onPolarityFlip: () => {
        this.audio.playFlipThud(this.physics.simSpeed);
        this.ctx?.requestRender(36);
      },
      onStepBlocked: reason => {
        this.onStepBlockedCb?.(reason);
      },
    });
  }

  private resolveComponentId(obj: THREE.Object3D): ComponentId | null {
    const ids = Object.keys(COMPONENT_SPECS) as ComponentId[];
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      const name = cur.name;
      if (name === 'realistic_baseboard' || name.startsWith('base_') || name.startsWith('nameplate')) return null;
      for (const id of ids) {
        if (COMPONENT_SPECS[id].nodePrefixes.some(p => name.startsWith(p))) return id;
      }
      cur = cur.parent;
    }
    return null;
  }

  public async mount(ctx: StageHostContext): Promise<void> {
    this.ctx = ctx;
    const model = await ctx.loadGltf(this.meta.modelUrl);
    model.name = 'ampere_force_root';
    this.modelRoot = model;

    const realisticGroups: THREE.Object3D[] = [];
    let schematicOnlyGroup: THREE.Object3D | null = null;
    let schemBatGroup: THREE.Object3D | null = null;
    let schemRheoGroup: THREE.Object3D | null = null;
    const pickableMeshes: THREE.Mesh[] = [];

    this.meshToComponent.clear();
    this.componentMeshes.clear();

    model.traverse(obj => {
      const n = obj.name;
      if (n.startsWith('magnet_assembly') && !this.magnetNode) {
        this.magnetNode = obj;
        this.magnetBasePos.copy(obj.position);
      } else if (n.startsWith('conductor_rod') && !this.conductorRodNode) {
        this.conductorRodNode = obj;
        this.conductorRodBasePos.copy(obj.position);
      } else if (n.startsWith('rheostat_wiper') && !this.rheostatWiperNode) {
        this.rheostatWiperNode = obj;
        this.rheostatWiperBasePos.copy(obj.position);
      } else if (n.startsWith('schem_rheostat_wiper') && !this.schemRheostatWiperNode) {
        this.schemRheostatWiperNode = obj;
        this.schemRheostatWiperBasePos.copy(obj.position);
        schemRheoGroup = obj;
      } else if (n.startsWith('battery_polarity_unit') && !this.batteryPolarityNode) {
        this.batteryPolarityNode = obj;
        this.batteryPolarityBasePos.copy(obj.position);
      } else if (n.startsWith('schem_bat_polarity') && !this.schemBatPolarityNode) {
        this.schemBatPolarityNode = obj;
        schemBatGroup = obj;
      } else if (n.startsWith('switch_lever') && !this.switchLeverNode) {
        this.switchLeverNode = obj;
      } else if (n.startsWith('realistic_') && obj.parent === model) {
        realisticGroups.push(obj);
      } else if (n.startsWith('schematic_only') && obj.parent === model) {
        schematicOnlyGroup = obj;
      }

      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const compId = this.resolveComponentId(mesh);
        if (compId) {
          pickableMeshes.push(mesh);
          this.meshToComponent.set(mesh, compId);
          const list = this.componentMeshes.get(compId) ?? [];
          list.push(mesh);
          this.componentMeshes.set(compId, list);
        }
      }
    });

    if (this.batteryPolarityNode) realisticGroups.push(this.batteryPolarityNode);
    if (this.rheostatWiperNode) realisticGroups.push(this.rheostatWiperNode);

    for (const [, meshes] of this.componentMeshes) {
      const compClones = new Map<THREE.Material, THREE.Material>();
      for (const mesh of meshes) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const nextMats = mats.map(m => {
          let cloned = compClones.get(m);
          if (!cloned) {
            cloned = m.clone();
            compClones.set(m, cloned);
          }
          return cloned;
        });
        mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
      }
    }

    ctx.scene.add(model);
    ctx.scene.add(this.overlays.root);
    ctx.registerFadeBuckets(realisticGroups, [schematicOnlyGroup, schemBatGroup, schemRheoGroup]);
    ctx.useClassroomStudio(model, [
      this.conductorRodNode, this.magnetNode, this.rheostatWiperNode, this.batteryPolarityNode,
      this.switchLeverNode,
    ], ['conductor_rod_body', 'conductor_rod_caps', 'metal_rails']);

    this.switchHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.036, 0.032),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.switchHitbox.position.copy(s2t(D.xSwC + 2.0, D.ySwC, D.zMid + 4.0));
    ctx.scene.add(this.switchHitbox);
    ctx.setSwitchHitbox(this.switchHitbox);

    // Direct 3D draggable hitbox over sliding rheostat wiper P (works in both Physical & 3D Schematic!)
    this.rheostatHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.028, 0.022),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.rheostatHitbox.position.copy(s2t(D.xRhC + this.physics.getWiperOffsetMm(), D.yRhC, D.zRhRod));
    ctx.scene.add(this.rheostatHitbox);
    ctx.setDragHandle({
      hitbox: this.rheostatHitbox,
      axisOrigin: s2t(D.xRhC, D.yRhC, D.zRhRod),
      axisDir: new THREE.Vector3(1, 0, 0),
      minCoord: -D.wiperHalfTravelMm * 0.001,
      maxCoord: D.wiperHalfTravelMm * 0.001,
      onChange: t01 => {
        this.unlockAudio();
        this.physics.setRheostatPos(t01);
        this.ctx?.requestRender(12);
      },
    });

    ctx.setPickableMeshes(pickableMeshes, mesh => this.meshToComponent.get(mesh as THREE.Mesh) ?? null);

    const labels: LabelDef[] = [
      { id: 'lbl-magnet', componentId: 'horseshoe_magnet', text: '蹄形磁体', pos: s2t(...COMPONENT_SPECS.horseshoe_magnet.labelPosMm), type: 'part' },
      { id: 'lbl-rod', componentId: 'conductor_rod', text: '导体棒 ab', pos: s2t(...COMPONENT_SPECS.conductor_rod.labelPosMm), type: 'part' },
      { id: 'lbl-rails', componentId: 'metal_rails', text: '金属导轨', pos: s2t(...COMPONENT_SPECS.metal_rails.labelPosMm), type: 'part' },
      { id: 'lbl-rheo', componentId: 'rheostat', text: '滑动变阻器', pos: s2t(...COMPONENT_SPECS.rheostat.labelPosMm), type: 'part' },
      { id: 'lbl-bat', componentId: 'battery_pack', text: '直流电源 3V', pos: s2t(...COMPONENT_SPECS.battery_pack.labelPosMm), type: 'part' },
      { id: 'lbl-sw', componentId: 'switch_s', text: '开关 S', pos: s2t(...COMPONENT_SPECS.switch_s.labelPosMm), type: 'part' },
      { id: 'lbl-a', componentId: 'conductor_rod', text: 'a', pos: this.labelRodA, type: 'part' },
      { id: 'lbl-b', componentId: 'conductor_rod', text: 'b', pos: this.labelRodB, type: 'part' },
      { id: 'lbl-pole-n', text: 'N', pos: this.labelPoleN, type: 'pole-n' },
      { id: 'lbl-pole-s', text: 'S', pos: this.labelPoleS, type: 'pole-s' },
    ];
    ctx.setLabels(labels);

    this.syncVisuals(0, { morphValue: 0, showCurrent: true, showMagnet: true });
    ctx.invalidateShadows();
    ctx.requestRender(12);
  }

  public updatePhysics(dtRealSec: number): boolean {
    // The solver reports "energized" even at the end stop. Geometry and
    // visible flow are checked in syncVisuals, including the last substep.
    const p = this.physics;
    const { currentAmp, ampereForceMn, frictionForceMn } = p;
    p.update(dtRealSec);
    return currentAmp !== p.currentAmp || ampereForceMn !== p.ampereForceMn ||
      frictionForceMn !== p.frictionForceMn;
  }

  public syncVisuals(dtRealSec: number, opts: VisualSyncOptions): boolean {
    // 1. Conductor Rod ab translation & pure rolling
    if (this.conductorRodNode) {
      const dxM = this.physics.xOffsetMm * 0.001;
      this.conductorRodNode.position.set(
        this.conductorRodBasePos.x + dxM,
        this.conductorRodBasePos.y,
        this.conductorRodBasePos.z
      );
      this.conductorRodNode.rotation.z = this.physics.rollAngleRad;
    }
    const xRodMm = D.xRod0 + this.physics.xOffsetMm;
    this.labelRodA.copy(s2t(xRodMm, D.yRailA - 7.5, D.zRod + 2.0));
    this.labelRodB.copy(s2t(xRodMm, D.yRailB + 7.5, D.zRod + 2.0));

    // 2. Sliding Rheostat Wiper translation (both Physical & 3D Schematic!)
    const wiperDxM = this.physics.getWiperOffsetMm() * 0.001;
    if (this.rheostatWiperNode) {
      this.rheostatWiperNode.position.set(
        this.rheostatWiperBasePos.x + wiperDxM,
        this.rheostatWiperBasePos.y,
        this.rheostatWiperBasePos.z
      );
    }
    if (this.schemRheostatWiperNode) {
      this.schemRheostatWiperNode.position.set(
        this.schemRheostatWiperBasePos.x + wiperDxM,
        this.schemRheostatWiperBasePos.y,
        this.schemRheostatWiperBasePos.z
      );
    }
    if (this.rheostatHitbox) {
      this.rheostatHitbox.position.copy(s2t(D.xRhC + this.physics.getWiperOffsetMm(), D.yRhC, D.zRhRod));
    }

    // Clear the rails and the rod before rolling the magnet over.
    const slide = withdrawal(this.physics.magnetFlipT);
    const angle = turnAngle(this.physics.magnetFlipT);
    if (this.magnetNode) {
      this.magnetNode.position.set(
        this.magnetBasePos.x - slide * CHANGEOVER.magnetTravelMm * 0.001,
        this.magnetBasePos.y + slide * CHANGEOVER.magnetLiftMm * 0.001,
        this.magnetBasePos.z
      );
      this.magnetNode.rotation.x = angle;
      const x = this.magnetNode.position.x;
      // Preserve the original label heights (26 and 75.5 mm) at either stop.
      const y = this.magnetNode.position.y + 0.00475;
      const z = this.magnetNode.position.z;
      const dy = 0.02475 * Math.cos(angle);
      const dz = 0.02475 * Math.sin(angle);
      this.labelPoleN.set(x, y + dy, z + dz);
      this.labelPoleS.set(x, y - dy, z - dz);
    }

    // The case, front leads and rear series bridge remain fixed. Roll the
    // lifted cell pair around its longitudinal axis (CAD Y, Three.js -Z).
    const batAngle = turnAngle(this.physics.batteryFlipT);
    const batLift = withdrawal(this.physics.batteryFlipT) * CHANGEOVER.batteryLiftMm;
    if (this.batteryPolarityNode) {
      this.batteryPolarityNode.position.set(
        this.batteryPolarityBasePos.x,
        this.batteryPolarityBasePos.y + batLift * 0.001,
        this.batteryPolarityBasePos.z
      );
      this.batteryPolarityNode.rotation.z = -batAngle;
    }
    if (this.schemBatPolarityNode) {
      this.schemBatPolarityNode.rotation.y = batAngle;
    }

    // 5. J2352 Knife Switch blade
    if (this.switchLeverNode) {
      this.switchLeverNode.rotation.z = this.physics.switchAngleRad;
    }

    // Compare actual transforms, including the reversible cell cartridge.
    // A motion threshold would strand its last shadow after a slow move.
    const moved =
      this.physics.xOffsetMm !== this.lastShadowRodX ||
      this.physics.rollAngleRad !== this.lastShadowRoll ||
      wiperDxM !== this.lastShadowWiper ||
      this.physics.magnetFlipT !== this.lastShadowMagT ||
      this.physics.batteryFlipT !== this.lastShadowBatteryT ||
      this.physics.switchAngleRad !== this.lastShadowSw;
    if (moved) {
      this.lastShadowRodX = this.physics.xOffsetMm;
      this.lastShadowRoll = this.physics.rollAngleRad;
      this.lastShadowWiper = wiperDxM;
      this.lastShadowMagT = this.physics.magnetFlipT;
      this.lastShadowBatteryT = this.physics.batteryFlipT;
      this.lastShadowSw = this.physics.switchAngleRad;
      this.ctx?.invalidateShadows();
    }

    const flow = this.overlays.sync(
      dtRealSec,
      this.physics,
      opts.morphValue,
      opts.showCurrent,
      opts.showMagnet
    );
    this.hasActiveVisuals = moved || flow;
    return this.hasActiveVisuals;
  }

  public getTelemetry(): ExperimentTelemetry {
    const info = this.physics.getStageInfo();
    const curMag = Math.abs(this.physics.currentAmp);
    const curActive = curMag > 0.05;
    const fSign = this.physics.getForceSign();
    const fAbs = Math.abs(this.physics.ampereForceMn);
    const aAbs = Math.abs(this.physics.accelMps2);

    let forcePillText = '受力 0';
    if (this.physics.frictionLocked) {
      forcePillText = `静摩擦平衡`;
    } else if (fSign !== 0) {
      const arrow = fSign < 0 ? '←' : '→';
      forcePillText =
        aAbs > 0.01
          ? `${arrow} a=${aAbs.toFixed(2)}m/s²`
          : `${arrow} F=${fAbs.toFixed(1)}mN`;
    }

    return {
      pills: [
        {
          text: curActive
            ? `电流 ${curMag.toFixed(2)}A`
            : '回路断开',
          dotClass: curActive ? 'on-current' : '',
        },
        {
          text: `磁场 ${this.physics.fieldStrength.toFixed(1)}× ${this.physics.magnetFlipped ? '↑' : '↓'}`,
          dotClass: 'on-magnet',
        },
        {
          text: forcePillText,
          dotClass: fSign !== 0 && !this.physics.frictionLocked ? 'on-contact' : '',
        },
      ],
      activeStage: info.stage,
      caption: info.caption,
      playing: this.physics.playing,
      switchClosed: this.physics.switchClosed,
      simSpeed: this.physics.simSpeed,
      showPoleBadges: true,
      hasActiveVisuals: this.hasActiveVisuals,
      actionStates: {
        'flip-current': {
          label: this.physics.currentReversed ? '电源：b→a' : '电源：a→b',
          active: this.physics.currentReversed,
        },
        'flip-magnet': {
          label: this.physics.magnetFlipped ? '磁极：上S下N' : '磁极：上N下S',
          active: this.physics.magnetFlipped,
        },
      },
      sliderStates: {
        rheostat: {
          value: this.physics.rheostatPos,
          readout: `${curMag.toFixed(2)} A (${this.physics.getRheostatOhm().toFixed(1)} Ω)`,
        },
        field: {
          value: this.physics.fieldStrength,
          readout: `${this.physics.fieldStrength.toFixed(1)}× (${Math.round(this.physics.getMagneticFieldMt())} mT)`,
        },
      },
    };
  }

  public triggerAction(actionId: string): void {
    this.unlockAudio();
    if (actionId === 'flip-current') {
      this.physics.toggleCurrentPolarity();
      this.ctx?.requestRender(36);
    } else if (actionId === 'flip-magnet') {
      this.physics.toggleMagnetPolarity();
      this.ctx?.requestRender(40);
    }
  }

  public setSliderValue(sliderId: string, value: number): void {
    if (sliderId === 'rheostat') {
      this.physics.setRheostatPos(value);
      this.ctx?.requestRender(12);
    } else if (sliderId === 'field') {
      this.physics.setFieldStrength(value);
      this.ctx?.requestRender(12);
    }
  }

  public togglePlay(): void {
    this.physics.togglePlay();
  }

  public setPlaying(playing: boolean): void {
    this.physics.setPlaying(playing);
  }

  public toggleSwitch(): void {
    this.physics.toggleSwitch();
  }

  public triggerSingleStep(): void {
    this.physics.triggerSingleStep();
  }

  public reset(): void {
    this.physics.reset();
    this.ctx?.invalidateShadows();
  }

  public setSpeed(speed: number): void {
    this.physics.setSpeed(speed);
  }

  public setAudioEnabled(enabled: boolean): void {
    this.audio.enabled = enabled;
  }

  public unlockAudio(): void {
    this.audio.unlock();
  }

  public getAudioPitchMultiplier(speed: number): number {
    return this.audio.getPitchMultiplier(speed);
  }

  public getComponentFocusPose(compId: string): CameraPose | null {
    const spec = COMPONENT_SPECS[compId as ComponentId];
    return spec ? spec.focusPose : null;
  }

  public setHighlightedComponent(compId: string | null, isSelected: boolean): void {
    if (isSelected) this.selectedComp = compId as ComponentId | null;
    else this.highlightedComp = compId as ComponentId | null;

    const active = this.selectedComp ?? this.highlightedComp;
    for (const [id, meshes] of this.componentMeshes) {
      const on = id === active;
      for (const mesh of meshes) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          if (std.emissive) {
            std.emissive.copy(on ? this.highlightEmissive : this.zeroEmissive);
            std.emissiveIntensity = on ? 0.28 : 0;
          }
        }
      }
    }
  }

  public getDebugApi(): Record<string, unknown> {
    return {
      physics: this.physics,
      toggleCurrentPolarity: () => this.triggerAction('flip-current'),
      toggleMagnetPolarity: () => this.triggerAction('flip-magnet'),
      setRheostatPos: (v: number) => this.setSliderValue('rheostat', v),
      setFieldStrength: (v: number) => this.setSliderValue('field', v),
      getState: () => ({
        switchClosed: this.physics.switchClosed,
        currentReversed: this.physics.currentReversed,
        magnetFlipped: this.physics.magnetFlipped,
        rheostatPos: this.physics.rheostatPos,
        fieldStrength: this.physics.fieldStrength,
        currentAmp: +this.physics.currentAmp.toFixed(3),
        ampereForceMn: +this.physics.ampereForceMn.toFixed(3),
        frictionForceMn: +this.physics.frictionForceMn.toFixed(3),
        accelMps2: +this.physics.accelMps2.toFixed(3),
        frictionLocked: this.physics.frictionLocked,
        xOffsetMm: +this.physics.xOffsetMm.toFixed(2),
        velocityMmPerSec: +this.physics.velocityMmPerSec.toFixed(2),
        stage: this.physics.getStage(),
        endStopHitCount: this.physics.endStopHitCount,
      }),
    };
  }

  public dispose(): void {
    this.audio.dispose();
    if (this.modelRoot) {
      this.ctx?.scene.remove(this.modelRoot);
      this.ctx?.disposeGltf(this.modelRoot);
      this.modelRoot = null;
    }
    if (this.switchHitbox) {
      this.ctx?.scene.remove(this.switchHitbox);
      this.switchHitbox.geometry.dispose();
      (this.switchHitbox.material as THREE.Material).dispose();
      this.switchHitbox = null;
    }
    if (this.rheostatHitbox) {
      this.ctx?.scene.remove(this.rheostatHitbox);
      this.rheostatHitbox.geometry.dispose();
      (this.rheostatHitbox.material as THREE.Material).dispose();
      this.rheostatHitbox = null;
    }
    this.ctx?.scene.remove(this.overlays.root);
    this.overlays.dispose();
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setDragHandle(null);
    this.ctx?.setPickableMeshes([], () => null);
    this.ctx?.setLabels([]);
    this.meshToComponent.clear();
    this.componentMeshes.clear();
    this.ctx = null;
  }
}

export function createAmpereForceExperiment(onStepBlocked?: (reason: string) => void): ExperimentModule {
  return new AmpereForceExperiment(onStepBlocked);
}
