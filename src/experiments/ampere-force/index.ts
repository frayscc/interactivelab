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
  subtitle: '探究通电导体在磁场中受力方向与电流方向、磁场方向的关系（人教版 图20.4-2）',
  grade: '初中物理',
  chapter: '电与磁',
  modelUrl: './models/ampere-force.glb',
  defaultSpeed: 0.25,
  switchLabelPrefix: '开关 S',
  extraActions: [
    { id: 'flip-current', label: '电源对调', title: '对调电源正、负极，改变流过导体棒 ab 的电流方向' },
    { id: 'flip-magnet', label: '磁极对调', title: '上下翻转蹄形磁体，调换 N/S 极以改变磁场方向' },
  ],
  cameraPresets: [
    { id: 'overview', label: '全景', pos: [0.026, 0.245, 0.268], target: [-0.004, 0.032, -0.002] },
    { id: 'magnet-rod', label: '磁场与导体棒', pos: [-0.008, 0.122, 0.132], target: [-0.048, 0.044, -0.006] },
    { id: 'rails-side', label: '导轨与滚动', pos: [0.034, 0.088, 0.082], target: [-0.042, 0.042, -0.006] },
    { id: 'switch-bat', label: '电源与开关', pos: [0.115, 0.145, 0.132], target: [0.066, 0.026, -0.002] },
  ],
  pipTargets: [
    { id: 'rod', tabLabel: '导体棒', title: '导体棒与导轨接触', zoom: '3.4×', pos: [0.002, 0.082, 0.068], target: [-0.044, 0.042, -0.006] },
    { id: 'switch', tabLabel: '闸刀', title: 'J2352 铰链与柔性线', zoom: '3.2×', pos: [0.095, 0.072, 0.076], target: [0.062, 0.026, 0.030] },
    { id: 'battery', tabLabel: '电源', title: '3V 电源正负极', zoom: '2.6×', pos: [0.105, 0.098, 0.036], target: [0.066, 0.026, -0.034] },
  ],
  stages: [
    { index: 0, label: '1. 断开静止' },
    { index: 1, label: '2. 闭合通电' },
    { index: 2, label: '3. 受安培力' },
    { index: 3, label: '4. 到达限位', isHighlightStrike: true },
  ],
};

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export class AmpereForceExperiment implements ExperimentModule {
  public readonly meta = AMPERE_FORCE_META;

  private ctx: StageHostContext | null = null;
  private modelRoot: THREE.Group | null = null;
  private switchHitbox: THREE.Mesh | null = null;

  // Dynamic 3D scene nodes
  private magnetNode: THREE.Object3D | null = null;
  private magnetBasePos = new THREE.Vector3();
  private conductorRodNode: THREE.Object3D | null = null;
  private conductorRodBasePos = new THREE.Vector3();
  private batteryPolarityNode: THREE.Object3D | null = null;
  private batteryPolarityBasePos = new THREE.Vector3();
  private schemBatPolarityNode: THREE.Object3D | null = null;
  private switchLeverNode: THREE.Object3D | null = null;

  // Dynamic labels (N/S poles swap when magnet flips!)
  private labelPoleN = s2t(-48.0, 6.0, 75.5);
  private labelPoleS = s2t(-48.0, 6.0, 26.0);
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
  private lastShadowMagT = -999;
  private lastShadowSw = -999;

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

    // Battery polarity unit is part of the realistic shell (fades out in 3D schematic mode)
    if (this.batteryPolarityNode) {
      realisticGroups.push(this.batteryPolarityNode);
    }

    // Isolate per-component materials before fade bucket registration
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
    ctx.registerFadeBuckets(realisticGroups, [schematicOnlyGroup, schemBatGroup]);

    // Invisible click hitbox over J2352 knife switch S
    this.switchHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.036, 0.032),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.switchHitbox.position.copy(s2t(D.xSwC + 2.0, D.ySwC, D.zMid + 4.0));
    ctx.scene.add(this.switchHitbox);
    ctx.setSwitchHitbox(this.switchHitbox);

    ctx.setPickableMeshes(pickableMeshes, mesh => this.meshToComponent.get(mesh as THREE.Mesh) ?? null);

    // Floating 3D labels
    const labels: LabelDef[] = [
      { id: 'lbl-magnet', componentId: 'horseshoe_magnet', text: '蹄形磁体', pos: s2t(...COMPONENT_SPECS.horseshoe_magnet.labelPosMm), type: 'part' },
      { id: 'lbl-rod', componentId: 'conductor_rod', text: '导体棒 ab', pos: s2t(...COMPONENT_SPECS.conductor_rod.labelPosMm), type: 'part' },
      { id: 'lbl-rails', componentId: 'metal_rails', text: '金属导轨', pos: s2t(...COMPONENT_SPECS.metal_rails.labelPosMm), type: 'part' },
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
    return this.physics.update(dtRealSec);
  }

  public syncVisuals(dtRealSec: number, opts: VisualSyncOptions): boolean {
    // 1. Conductor Rod ab translation along X & pure rolling around Z (Three.js) / Y (Sculta)
    if (this.conductorRodNode) {
      const dxM = this.physics.xOffsetMm * 0.001;
      this.conductorRodNode.position.set(
        this.conductorRodBasePos.x + dxM,
        this.conductorRodBasePos.y,
        this.conductorRodBasePos.z
      );
      this.conductorRodNode.rotation.z = this.physics.rollAngleRad;
    }
    // Keep a/b endpoint labels tracking the moving rod!
    const xRodMm = D.xRod0 + this.physics.xOffsetMm;
    this.labelRodA.copy(s2t(xRodMm, D.yRailA - 7.5, D.zRod + 2.0));
    this.labelRodB.copy(s2t(xRodMm, D.yRailB + 7.5, D.zRod + 2.0));

    // 2. Reversible Horseshoe Magnet smooth kinematic flip (lift slightly -X -> rotate 180 deg around X -> seat)
    if (this.magnetNode) {
      const t = smoothstep(this.physics.magnetFlipT);
      const liftArc = Math.sin(t * Math.PI); // 0 at ends, 1 at midpoint
      this.magnetNode.position.set(
        this.magnetBasePos.x - liftArc * 0.016,
        this.magnetBasePos.y + liftArc * 0.012,
        this.magnetBasePos.z
      );
      this.magnetNode.rotation.x = t * Math.PI;
    }
    // Update N/S floating pole badge positions
    if (this.physics.magnetFlipT > 0.5) {
      this.labelPoleN.copy(s2t(-48.0, 6.0, 26.0));
      this.labelPoleS.copy(s2t(-48.0, 6.0, 75.5));
    } else {
      this.labelPoleN.copy(s2t(-48.0, 6.0, 75.5));
      this.labelPoleS.copy(s2t(-48.0, 6.0, 26.0));
    }

    // 3. Reversible 3V Battery Polarity Cartridge (smooth lift & 180 deg Y-rotation in Three.js)
    const batT = smoothstep(this.physics.batteryFlipT);
    const batLift = Math.sin(batT * Math.PI);
    if (this.batteryPolarityNode) {
      this.batteryPolarityNode.position.set(
        this.batteryPolarityBasePos.x,
        this.batteryPolarityBasePos.y + batLift * 0.014,
        this.batteryPolarityBasePos.z
      );
      this.batteryPolarityNode.rotation.y = batT * Math.PI;
    }
    if (this.schemBatPolarityNode) {
      this.schemBatPolarityNode.rotation.y = batT * Math.PI;
    }

    // 4. J2352 Knife Switch blade rotating UP/DOWN in vertical XY plane (Three.js) around Z-axis
    if (this.switchLeverNode) {
      this.switchLeverNode.rotation.z = this.physics.switchAngleRad;
    }

    // Invalidate directional shadow map only when moving parts actually displace
    if (
      Math.abs(this.physics.xOffsetMm - this.lastShadowRodX) > 0.15 ||
      Math.abs(this.physics.magnetFlipT - this.lastShadowMagT) > 0.01 ||
      Math.abs(this.physics.switchAngleRad - this.lastShadowSw) > 0.01
    ) {
      this.lastShadowRodX = this.physics.xOffsetMm;
      this.lastShadowMagT = this.physics.magnetFlipT;
      this.lastShadowSw = this.physics.switchAngleRad;
      this.ctx?.invalidateShadows();
    }

    // 5. Overlays (Current chevrons, magnetic field lines/chevrons, Ampere force arrow, flexible switch shunt)
    return this.overlays.sync(
      dtRealSec,
      this.physics,
      opts.morphValue,
      opts.showCurrent,
      opts.showMagnet
    );
  }

  public getTelemetry(): ExperimentTelemetry {
    const info = this.physics.getStageInfo();
    const curActive = Math.abs(this.physics.currentAmp) > 0.1;
    const fSign = this.physics.getForceSign();

    return {
      pills: [
        {
          text: curActive
            ? `电流 ${this.physics.currentReversed ? 'b→a' : 'a→b'}`
            : '回路断开',
          dotClass: curActive ? 'on-current' : '',
        },
        {
          text: this.physics.magnetFlipped ? '磁场 ↑ (上S下N)' : '磁场 ↓ (上N下S)',
          dotClass: 'on-magnet',
        },
        {
          text: fSign < 0 ? '受力 ← 向左' : fSign > 0 ? '受力 → 向右' : '受力 0',
          dotClass: fSign !== 0 ? 'on-contact' : '',
        },
      ],
      activeStage: info.stage,
      caption: info.caption,
      playing: this.physics.playing,
      switchClosed: this.physics.switchClosed,
      simSpeed: this.physics.simSpeed,
      showPoleBadges: true,
      hasActiveVisuals: curActive || true,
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
      getState: () => ({
        switchClosed: this.physics.switchClosed,
        currentReversed: this.physics.currentReversed,
        magnetFlipped: this.physics.magnetFlipped,
        xOffsetMm: +this.physics.xOffsetMm.toFixed(2),
        velocityMmPerSec: +this.physics.velocityMmPerSec.toFixed(2),
        forceDir: this.physics.forceDir,
        stage: this.physics.getStage(),
        endStopHitCount: this.physics.endStopHitCount,
      }),
    };
  }

  public dispose(): void {
    if (this.modelRoot) {
      this.ctx?.scene.remove(this.modelRoot);
      this.modelRoot = null;
    }
    if (this.switchHitbox) {
      this.ctx?.scene.remove(this.switchHitbox);
      this.switchHitbox.geometry.dispose();
      (this.switchHitbox.material as THREE.Material).dispose();
      this.switchHitbox = null;
    }
    this.ctx?.scene.remove(this.overlays.root);
    this.overlays.dispose();
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setPickableMeshes([], () => null);
    this.ctx?.setLabels([]);
    this.meshToComponent.clear();
    this.componentMeshes.clear();
  }
}

export function createAmpereForceExperiment(onStepBlocked?: (reason: string) => void): ExperimentModule {
  return new AmpereForceExperiment(onStepBlocked);
}
