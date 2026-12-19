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
  COIL_DIMENSIONS,
  COMPONENT_SPECS,
  rotateCoilWorld,
  s2t,
  type ComponentId,
} from './topology';
import { CoilPhysics, type CoilPresetId } from './physics';
import { CoilAudio } from './audio';
import { CoilOverlays } from './overlays';
import { FlexLead } from './flex-lead';

const D = COIL_DIMENSIONS;

const COIL_EXPERIMENT_META: ExperimentMeta = {
  id: 'coil-in-magnetic-field',
  title: '通电线圈在磁场中转动',
  subtitle: '探究通电线圈在磁场中受力转动与平衡位置（人教版 图20.4-3）',
  grade: '初中物理',
  chapter: '电与磁',
  modelUrl: './models/coil-in-magnetic-field.glb',
  defaultSpeed: 1.0,
  switchLabelPrefix: '开关 S',
  extraActions: [
    { id: 'preset-jia', label: '甲：水平位置', title: '将线圈置于图甲水平位置（0°），闭合开关观察顺时针转动与惯性越过平衡位置' },
    { id: 'preset-yi', label: '乙：平衡位置', title: '将线圈置于图乙竖直平衡位置（90°），闭合开关观察上下受力平衡、静止不动' },
    { id: 'preset-bing', label: '丙：过平衡位', title: '将线圈置于图丙越过平衡位置（155°），闭合开关观察逆时针阻碍力矩' },
  ],
  cameraPresets: [
    { id: 'overview', label: '全景', pos: [0.024, 0.268, 0.295], target: [-0.004, 0.022, -0.006] },
    { id: 'coil-magnet', label: '磁场与线圈', pos: [-0.042, 0.112, 0.156], target: [-0.042, 0.054, -0.010] },
    { id: 'leads-bearing', label: '转轴与软导线', pos: [-0.005, 0.095, 0.118], target: [-0.042, 0.044, 0.028] },
    { id: 'power-switch', label: '电源与开关', pos: [0.122, 0.140, 0.135], target: [0.075, 0.026, -0.002] },
  ],
  pipTargets: [
    { id: 'coil', tabLabel: '线圈', title: '线圈 abcd 与受力方向', zoom: '3.2×', pos: [-0.042, 0.092, 0.112], target: [-0.042, 0.054, -0.010] },
    { id: 'leads', tabLabel: '软导线', title: '前轴承与柔性焊点', zoom: '3.6×', pos: [-0.012, 0.072, 0.090], target: [-0.042, 0.045, 0.030] },
    { id: 'switch', tabLabel: '闸刀', title: 'J2352 铰链与刀片', zoom: '3.2×', pos: [0.104, 0.072, 0.082], target: [0.074, 0.026, 0.034] },
  ],
  stages: [
    { index: 0, label: '1. 断开静止' },
    { index: 1, label: '2. 顺时针转' },
    { index: 2, label: '3. 惯性过衡', isHighlightStrike: true },
    { index: 3, label: '4. 反向阻碍' },
  ],
};

export class CoilInMagneticFieldExperiment implements ExperimentModule {
  public readonly meta = COIL_EXPERIMENT_META;

  private ctx: StageHostContext | null = null;
  private modelRoot: THREE.Group | null = null;
  private switchHitbox: THREE.Mesh | null = null;

  // Dynamic 3D scene nodes
  private movingCoilNode: THREE.Object3D | null = null;
  private readonly leads: FlexLead[] = [];
  private switchLeverNode: THREE.Object3D | null = null;

  // Dynamic 3D labels following the rotating rectangular coil corners a, b, c, d
  private labelA = rotateCoilWorld(-D.rCoil - 3.5, D.yCoilF - 3.0, 0, 0);
  private labelB = rotateCoilWorld(-D.rCoil - 3.5, D.yCoilB + 2.5, 0, 0);
  private labelC = rotateCoilWorld(D.rCoil + 3.5, D.yCoilB + 2.5, 0, 0);
  private labelD = rotateCoilWorld(D.rCoil + 3.5, D.yCoilF - 3.0, 0, 0);

  // Component selection & highlighting
  private meshToComponent = new Map<THREE.Mesh, ComponentId>();
  private componentMeshes = new Map<ComponentId, THREE.Mesh[]>();
  private highlightedComp: ComponentId | null = null;
  private selectedComp: ComponentId | null = null;
  private readonly highlightEmissive = new THREE.Color('#0071E3');
  private readonly zeroEmissive = new THREE.Color('#000000');

  private lastShadowTheta = -999;
  private lastShadowSw = -999;
  private hasActiveVisuals = false;

  private physics: CoilPhysics;
  private audio = new CoilAudio();
  private overlays = new CoilOverlays();
  private onStepBlockedCb?: (reason: string) => void;

  constructor(onStepBlocked?: (reason: string) => void) {
    this.onStepBlockedCb = onStepBlocked;
    this.physics = new CoilPhysics({
      onSwitchToggle: closed => {
        this.audio.playSwitchClick(closed, this.physics.simSpeed);
        this.ctx?.requestRender(24);
      },
      onSoftLimitHit: velocityNorm => {
        this.audio.playSoftLimitStop(velocityNorm, this.physics.simSpeed);
        this.ctx?.requestRender(14);
      },
      onPresetChange: () => {
        this.audio.playPresetSettle(this.physics.simSpeed);
        this.ctx?.requestRender(20);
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
    model.name = 'coil_in_magnetic_field_root';
    this.modelRoot = model;

    const realisticGroups: THREE.Object3D[] = [];
    let schematicOnlyGroup: THREE.Object3D | null = null;
    const pickableMeshes: THREE.Mesh[] = [];

    this.meshToComponent.clear();
    this.componentMeshes.clear();

    model.traverse(obj => {
      const n = obj.name;
      if (n.startsWith('moving_coil') && !this.movingCoilNode) {
        this.movingCoilNode = obj;
      } else if (n.startsWith('switch_lever') && !this.switchLeverNode) {
        this.switchLeverNode = obj;
      } else if (n.startsWith('realistic_') && obj.parent === model) {
        realisticGroups.push(obj);
      } else if (n.startsWith('schematic_only') && obj.parent === model) {
        schematicOnlyGroup = obj;
      }

      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        // Clear fork ears and rotating couplers must not project solid bars
        // over the twin wires, including before the studio HDRI is ready.
        mesh.castShadow = n !== 'coil_insulators' && n !== 'bearing_forks';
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

    // Clone materials per component so highlight emissive never bleeds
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

    const flex = model.getObjectByName('moving_flex');
    for (const side of ['a', 'd'] as const) {
      const wire = flex?.getObjectByName('coil_flex_' + side);
      if (!(wire instanceof THREE.Mesh)) throw new Error('Missing flexible lead ' + side);
      this.leads.push(new FlexLead(wire, side));
    }
    ctx.scene.add(model);
    ctx.scene.add(this.overlays.root);
    ctx.registerFadeBuckets(realisticGroups, [schematicOnlyGroup]);
    ctx.useClassroomStudio(model, [
      this.movingCoilNode, this.switchLeverNode, flex ?? null,
    ], ['coil_winding', 'coil_shaft', 'bearing_stands']);

    this.switchHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.036, 0.032),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.switchHitbox.position.copy(s2t(D.xSwC + 2.0, D.ySwC, D.zMid + 4.0));
    ctx.scene.add(this.switchHitbox);
    ctx.setSwitchHitbox(this.switchHitbox);
    ctx.setDragHandle(null);
    ctx.setPickableMeshes(pickableMeshes, m => this.meshToComponent.get(m as THREE.Mesh) ?? this.resolveComponentId(m));

    const labels: LabelDef[] = [
      { id: 'lbl-pole-s', text: 'S', pos: s2t(D.xCoilC - 36.5, D.yCoilC, D.zAxis + 25.5), type: 'pole-s' },
      { id: 'lbl-pole-n', text: 'N', pos: s2t(D.xCoilC + 36.5, D.yCoilC, D.zAxis + 25.5), type: 'pole-n' },
      { id: 'lbl-a', componentId: 'coil_abcd', text: 'a', pos: this.labelA, type: 'part' },
      { id: 'lbl-b', componentId: 'coil_abcd', text: 'b', pos: this.labelB, type: 'part' },
      { id: 'lbl-c', componentId: 'coil_abcd', text: 'c', pos: this.labelC, type: 'part' },
      { id: 'lbl-d', componentId: 'coil_abcd', text: 'd', pos: this.labelD, type: 'part' },
      { id: 'lbl-bat', componentId: 'battery', text: '3V 电源', pos: s2t(...COMPONENT_SPECS.battery.labelPosMm), type: 'part' },
      { id: 'lbl-sw', componentId: 'switch_s', text: '开关 S', pos: s2t(...COMPONENT_SPECS.switch_s.labelPosMm), type: 'part' },
    ];
    ctx.setLabels(labels);
    this.syncCoilLabels();
  }

  private syncCoilLabels(): void {
    const t = this.physics.theta;
    this.labelA.copy(rotateCoilWorld(-D.rCoil - 3.5, D.yCoilF - 2.5, 0, t));
    this.labelB.copy(rotateCoilWorld(-D.rCoil - 3.5, D.yCoilB + 2.5, 0, t));
    this.labelC.copy(rotateCoilWorld(D.rCoil + 3.5, D.yCoilB + 2.5, 0, t));
    this.labelD.copy(rotateCoilWorld(D.rCoil + 3.5, D.yCoilF - 2.5, 0, t));
  }

  public updatePhysics(dtRealSec: number): boolean {
    return this.physics.step(dtRealSec);
  }

  public syncVisuals(dtRealSec: number, opts: VisualSyncOptions): boolean {
    // 1. Rotate rectangular coil around Y (Sculta +Y = Three.js -Z => rotation.z = -theta)
    const coilMoved = this.physics.theta !== this.lastShadowTheta;
    if (coilMoved) {
      if (this.movingCoilNode) this.movingCoilNode.rotation.z = -this.physics.theta;
      for (const wire of this.leads) wire.update(this.physics.theta);
      this.syncCoilLabels();
    }

    // 2. Knife switch blade rotation in vertical XZ plane (around Sculta +Y => Three.js +Z)
    const bladeAngleRad = (1 - this.physics.switchAnim) * 0.68;
    if (this.switchLeverNode) {
      this.switchLeverNode.rotation.z = bladeAngleRad;
    }

    // 3. Include the final snap to the balance angle in the shadow update.
    const moved = coilMoved || this.physics.switchAnim !== this.lastShadowSw;
    if (moved) {
      this.lastShadowTheta = this.physics.theta;
      this.lastShadowSw = this.physics.switchAnim;
      this.ctx?.invalidateShadows();
    }

    // 4. Sync the current, field and force overlays
    const flow = this.overlays.sync(
      dtRealSec, this.physics, opts.morphValue, opts.showCurrent, opts.showMagnet
    );
    this.hasActiveVisuals = moved || flow;
    return this.hasActiveVisuals;
  }

  public getTelemetry(): ExperimentTelemetry {
    const p = this.physics;
    const deg = Math.round(p.thetaDeg);
    const hasI = p.currentNorm > 0.08;

    let torqueText = '力矩：零';
    let torqueDot: '' | 'on-contact' | 'on-current' | 'on-magnet' = '';
    if (hasI) {
      if (Math.abs(p.torqueNorm) < 0.06) {
        torqueText = '平衡位置（力矩 0）';
        torqueDot = 'on-magnet';
      } else if (p.torqueNorm > 0) {
        torqueText = '受力：顺时针转';
        torqueDot = 'on-contact';
      } else {
        torqueText = '受力：逆时针阻碍';
        torqueDot = 'on-current';
      }
    }

    return {
      pills: [
        {
          text: `转角：${deg}°`,
          dotClass: hasI ? 'on-magnet' : '',
        },
        {
          text: hasI ? '电流：通电 (d→c→b→a)' : '电流：断开 (0 A)',
          dotClass: hasI ? 'on-current' : '',
        },
        {
          text: torqueText,
          dotClass: torqueDot,
        },
      ],
      activeStage: p.stageIndex,
      caption: p.getCaption(),
      playing: p.playing,
      switchClosed: p.switchClosed,
      simSpeed: p.simSpeed,
      showPoleBadges: true,
      hasActiveVisuals: this.hasActiveVisuals,
      actionStates: {
        'preset-jia': { label: '甲：水平位置', active: p.activePreset === 'jia' },
        'preset-yi': { label: '乙：平衡位置', active: p.activePreset === 'yi' },
        'preset-bing': { label: '丙：过平衡位', active: p.activePreset === 'bing' },
      },
    };
  }

  public togglePlay(): void {
    this.physics.togglePlay();
    this.ctx?.requestRender(6);
  }

  public setPlaying(playing: boolean): void {
    this.physics.setPlaying(playing);
    this.ctx?.requestRender(6);
  }

  public toggleSwitch(): void {
    this.physics.toggleSwitch();
    this.ctx?.requestRender(24);
  }

  public triggerAction(actionId: string): void {
    const map: Record<string, CoilPresetId> = {
      'preset-jia': 'jia',
      'preset-yi': 'yi',
      'preset-bing': 'bing',
    };
    const preset = map[actionId];
    if (preset) {
      this.physics.setPreset(preset);
      this.ctx?.requestRender(24);
    }
  }

  public triggerSingleStep(): void {
    this.physics.triggerSingleStep();
    this.ctx?.requestRender(24);
  }

  public reset(): void {
    this.physics.reset();
    this.ctx?.requestRender(20);
  }

  public setSpeed(speed: number): void {
    this.physics.setSpeed(speed);
    this.ctx?.requestRender(4);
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
    if (!spec) return null;
    return { pos: spec.focusPos, target: spec.focusTarget };
  }

  public setHighlightedComponent(compId: string | null, isSelected: boolean): void {
    const next = compId as ComponentId | null;
    if (next === this.highlightedComp && isSelected === (this.selectedComp !== null)) return;
    this.highlightedComp = next;
    this.selectedComp = isSelected ? next : null;

    for (const [id, meshes] of this.componentMeshes) {
      const isTarget = id === next;
      const intensity = isTarget ? (isSelected ? 0.34 : 0.20) : 0;
      for (const mesh of meshes) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          if (std && std.emissive) {
            std.emissive.copy(isTarget ? this.highlightEmissive : this.zeroEmissive);
            std.emissiveIntensity = intensity;
          }
        }
      }
    }
    this.ctx?.requestRender(4);
  }

  public getDebugApi(): Record<string, unknown> {
    return {
      physics: this.physics,
      getThetaDeg: () => this.physics.thetaDeg,
      getOmega: () => this.physics.omega,
      setPreset: (p: CoilPresetId) => this.physics.setPreset(p),
      toggleSwitch: () => this.toggleSwitch(),
      reset: () => this.reset(),
    };
  }

  public dispose(): void {
    this.audio.dispose();
    this.overlays.dispose();
    this.leads.length = 0;
    if (this.modelRoot && this.ctx) {
      this.ctx.scene.remove(this.modelRoot);
      this.ctx.disposeGltf(this.modelRoot);
    }
    if (this.switchHitbox && this.ctx) {
      this.ctx.scene.remove(this.switchHitbox);
      this.switchHitbox.geometry.dispose();
      (this.switchHitbox.material as THREE.Material).dispose();
    }
    if (this.ctx) {
      this.ctx.scene.remove(this.overlays.root);
      this.ctx.setSwitchHitbox(null);
      this.ctx.setDragHandle(null);
      this.ctx.setPickableMeshes([], () => null);
      this.ctx.setLabels([]);
    }
    this.meshToComponent.clear();
    this.componentMeshes.clear();
    this.modelRoot = null;
    this.ctx = null;
  }
}

export function createCoilInMagneticFieldExperiment(): ExperimentModule {
  return new CoilInMagneticFieldExperiment();
}
