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
  COMPONENT_SPECS,
  RELAY_DIMENSIONS,
  s2t,
  type ComponentId,
} from './topology';
import { RelayPhysics, STAGE_METADATA, type RelayPhysicsSnapshot } from './physics';
import { RelayAudio } from './audio';
import { RelayOverlays } from './overlays';

const D = RELAY_DIMENSIONS;

const ELECTROMAGNETIC_RELAY_META: ExperimentMeta = {
  id: 'electromagnetic-relay',
  title: '电磁继电器',
  subtitle: '低压控制电路操纵高压工作电路的电磁自动开关',
  grade: '初中物理',
  chapter: '电与磁',
  modelUrl: './models/electromagnetic-relay.glb',
  defaultSpeed: 1.0,
  switchLabelPrefix: '开关 S',
  cameraPresets: [
    { id: 'overview', label: '全景', pos: [0.036, 0.258, 0.285], target: [0.0, 0.032, 0.002] },
    { id: 'control', label: '控制电路', pos: [-0.052, 0.138, 0.145], target: [-0.102, 0.028, 0.008] },
    { id: 'magnet', label: '电磁铁', pos: [0.028, 0.125, 0.112], target: [-0.006, 0.044, -0.006] },
    { id: 'contacts', label: '衔铁触点', pos: [0.082, 0.102, 0.068], target: [0.028, 0.056, -0.006] },
    { id: 'working', label: '工作电路', pos: [0.142, 0.140, 0.138], target: [0.092, 0.032, 0.004] },
  ],
  pipTargets: [
    { id: 'contacts', tabLabel: '触点', title: '动静触点切换', zoom: '3.6×', pos: [0.070, 0.082, 0.044], target: [0.032, 0.056, -0.006] },
    { id: 'magnet', tabLabel: '磁极', title: '电磁铁气隙', zoom: '2.8×', pos: [0.022, 0.095, 0.072], target: [-0.006, 0.046, -0.006] },
    { id: 'lamps', tabLabel: '指示灯', title: '红绿工作指示', zoom: '2.4×', pos: [0.135, 0.105, 0.082], target: [0.092, 0.032, -0.014] },
    { id: 'switch', tabLabel: '开关', title: '控制闸刀开关', zoom: '2.6×', pos: [-0.054, 0.095, 0.052], target: [-0.102, 0.030, -0.022] },
  ],
  stages: [
    { index: 0, label: '1. 待机常闭' },
    { index: 1, label: '2. 通电获磁' },
    { index: 2, label: '3. 吸合切换' },
    { index: 3, label: '4. 工作接通', isHighlightStrike: true },
  ],
};

export class ElectromagneticRelayExperiment implements ExperimentModule {
  public readonly meta = ELECTROMAGNETIC_RELAY_META;

  private ctx: StageHostContext | null = null;
  private modelRoot: THREE.Group | null = null;
  private switchHitbox: THREE.Mesh | null = null;

  private movingArmatureNode: THREE.Object3D | null = null;
  private resetSpringNode: THREE.Object3D | null = null;
  private switchLeverNode: THREE.Object3D | null = null;
  private greenBulb: THREE.Mesh | null = null;
  private redBulb: THREE.Mesh | null = null;

  private meshToComponent = new Map<THREE.Mesh, ComponentId>();
  private componentMeshes = new Map<ComponentId, THREE.Mesh[]>();
  private highlightedComp: ComponentId | null = null;
  private selectedComp: ComponentId | null = null;

  private readonly highlightEmissive = new THREE.Color('#0071E3');
  private readonly zeroEmissive = new THREE.Color('#000000');
  // This point follows the live branch. Its spill is never in a static atlas.
  private readonly indicatorLight = new THREE.PointLight(0xffffff, 0, 0.064, 2);
  private readonly greenLitEmissive = new THREE.Color('#26e857');
  private readonly redLitEmissive = new THREE.Color('#ff2e12');

  private lastVisualState: RelayPhysicsSnapshot | null = null;
  private hasActiveVisuals = false;

  private physics: RelayPhysics;
  private audio = new RelayAudio();
  private overlays = new RelayOverlays();
  private onStepBlockedCb?: (reason: string) => void;

  constructor(onStepBlocked?: (reason: string) => void) {
    this.onStepBlockedCb = onStepBlocked;
    this.physics = new RelayPhysics({
      onArmatureSeat: (contact, velocityNorm) => {
        this.audio.playArmatureClack(contact, velocityNorm, this.physics.simSpeed);
        this.ctx?.requestRender(16);
      },
      onSwitchToggle: () => {
        this.ctx?.requestRender(24);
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
    model.name = 'electromagnetic_relay_root';
    this.modelRoot = model;

    const realisticGroups: THREE.Object3D[] = [];
    let schematicOnlyGroup: THREE.Object3D | null = null;
    let schematicCoilsGroup: THREE.Object3D | null = null;
    const pickableMeshes: THREE.Mesh[] = [];

    this.meshToComponent.clear();
    this.componentMeshes.clear();

    model.traverse(obj => {
      const n = obj.name;
      if (n.startsWith('moving_armature')) this.movingArmatureNode = obj;
      else if (n.startsWith('reset_spring') && !this.resetSpringNode) this.resetSpringNode = obj;
      else if (n.startsWith('switch_lever')) this.switchLeverNode = obj;
      else if (n.startsWith('realistic_') && obj.parent === model) {
        realisticGroups.push(obj);
      } else if (n.startsWith('schematic_only')) schematicOnlyGroup = obj;
      else if (n.startsWith('schematic_coils')) schematicCoilsGroup = obj;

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

    // Isolate per-component materials before fade bucket registration so highlights & lamp glow never bleed
    for (const [, meshes] of this.componentMeshes) {
      const compClones = new Map<THREE.Material, THREE.Material>();
      for (const mesh of meshes) {
        if (!mesh.material || Array.isArray(mesh.material)) continue;
        let c = compClones.get(mesh.material);
        if (!c) {
          c = mesh.material.clone();
          compClones.set(mesh.material, c);
        }
        mesh.material = c;
        if (mesh.name.startsWith('lamp_green_bulb')) {
          this.greenBulb = mesh;
        } else if (mesh.name.startsWith('lamp_red_bulb')) {
          this.redBulb = mesh;
        }
      }
    }

    model.add(this.indicatorLight);
    ctx.scene.add(model);
    ctx.scene.add(this.overlays.group);

    // Interactive Knife Switch S hitbox
    this.switchHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.028, 0.032, 0.036),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.switchHitbox.position.copy(s2t(D.xSw, 22.0, 28.0));
    ctx.scene.add(this.switchHitbox);

    ctx.setSwitchHitbox(this.switchHitbox);
    ctx.setPickableMeshes(pickableMeshes, m => this.meshToComponent.get(m as THREE.Mesh) ?? this.resolveComponentId(m));
    ctx.registerFadeBuckets(realisticGroups, [schematicOnlyGroup, schematicCoilsGroup]);
    ctx.useClassroomStudio(model, [
      this.movingArmatureNode, this.resetSpringNode, this.switchLeverNode,
      this.greenBulb, this.redBulb, this.overlays.flexRealMesh, this.overlays.flexSolderTop,
    ], ['coil_bobbin_main', 'electromagnet_core', 'armature_bar']);

    const labels: LabelDef[] = [
      { id: 'lbl-ctrl-bat', componentId: 'control_battery', text: '3V 控制电源', pos: s2t(...COMPONENT_SPECS.control_battery.labelPosMm), type: 'part' },
      { id: 'lbl-switch', componentId: 'switch_s', text: '控制开关 S', pos: s2t(...COMPONENT_SPECS.switch_s.labelPosMm), type: 'part' },
      { id: 'lbl-magnet', componentId: 'electromagnet', text: '电磁铁 (D/E)', pos: s2t(...COMPONENT_SPECS.electromagnet.labelPosMm), type: 'part' },
      { id: 'lbl-armature', componentId: 'armature_spring', text: '衔铁与拉簧', pos: s2t(...COMPONENT_SPECS.armature_spring.labelPosMm), type: 'part' },
      { id: 'lbl-contacts', componentId: 'contacts_abc', text: '触点 A/B/C', pos: s2t(...COMPONENT_SPECS.contacts_abc.labelPosMm), type: 'part' },
      { id: 'lbl-green', componentId: 'lamp_green', text: '绿灯 (常闭)', pos: s2t(...COMPONENT_SPECS.lamp_green.labelPosMm), type: 'part' },
      { id: 'lbl-red', componentId: 'lamp_red', text: '红灯 (常开)', pos: s2t(...COMPONENT_SPECS.lamp_red.labelPosMm), type: 'part' },
      { id: 'lbl-wp', componentId: 'work_power', text: '12V 工作电源', pos: s2t(...COMPONENT_SPECS.work_power.labelPosMm), type: 'part' },
      { id: 'lbl-pole-n', text: 'N', pos: s2t(D.xCoil, D.yCoil, D.zPole + 4.5), type: 'pole-n' },
      { id: 'lbl-pole-s', text: 'S', pos: s2t(D.xCoil, D.yCoil, D.zSub + 6.5), type: 'pole-s' },
    ];
    ctx.setLabels(labels);
  }

  public updatePhysics(dtRealSec: number): boolean {
    return this.physics.update(dtRealSec);
  }

  public syncVisuals(dtRealSec: number, opts: VisualSyncOptions): boolean {
    const snap = this.physics.getSnapshot();
    const activeSim = snap.playing || snap.isStepping;

    // 1. Armature rotation around Z axis in Three.js Y-up: -theta tilts right side (+X) DOWN onto electromagnet pole!
    if (this.movingArmatureNode) {
      this.movingArmatureNode.rotation.z = -snap.theta;
    }

    // 2. Helical Reset Tension Spring: stretches vertically along Y from its bottom anchor, or hides if broken
    if (this.resetSpringNode) {
      this.resetSpringNode.visible = snap.topology.springActive;
      this.resetSpringNode.scale.set(1, snap.springStretchRatio, 1);
    }

    // 3. Knife Switch S vertical upward lift in YZ plane
    if (this.switchLeverNode) {
      this.switchLeverNode.rotation.x = snap.switchAngle;
    }

    // 4. Indicator Lamp Bulbs emissive state (preserve highlight if hovered/selected)
    // Use the current materials even after a late studio upgrade.
    const lit = snap.topology.greenLampLit || snap.topology.redLampLit;
    this.indicatorLight.color.copy(snap.topology.greenLampLit ? this.greenLitEmissive : this.redLitEmissive);
    this.indicatorLight.position.set(D.xLamp * 0.001, (D.zBoard + 26) * 0.001,
      -(snap.topology.greenLampLit ? D.yGreen : D.yRed) * 0.001);
    this.indicatorLight.intensity = lit ? 0.00042 * (1 - opts.morphValue) : 0;
    const green = this.greenBulb?.material as THREE.MeshStandardMaterial | undefined;
    const red = this.redBulb?.material as THREE.MeshStandardMaterial | undefined;
    if (green && this.highlightedComp !== 'lamp_green' && this.selectedComp !== 'lamp_green') {
      green.emissive.copy(snap.topology.greenLampLit ? this.greenLitEmissive : this.zeroEmissive);
      green.emissiveIntensity = snap.topology.greenLampLit ? 2.1 : 0;
    }
    if (red && this.highlightedComp !== 'lamp_red' && this.selectedComp !== 'lamp_red') {
      red.emissive.copy(snap.topology.redLampLit ? this.redLitEmissive : this.zeroEmissive);
      red.emissiveIntensity = snap.topology.redLampLit ? 2.4 : 0;
    }

    const prev = this.lastVisualState;
    const changed = !prev || prev.theta !== snap.theta || prev.switchAngle !== snap.switchAngle ||
      prev.topology.springActive !== snap.topology.springActive ||
      prev.topology.activeWorkBranch !== snap.topology.activeWorkBranch;
    if (changed) this.ctx?.invalidateShadows();
    this.lastVisualState = snap;

    this.overlays.update(
      dtRealSec,
      snap.effectiveSpeed,
      activeSim,
      opts.morphValue,
      snap.theta,
      snap.controlCurrent,
      snap.topology.activeWorkBranch,
      snap.magnetism,
      snap.sparkIntensity,
      snap.sparkAtContact,
      opts.showCurrent,
      opts.showMagnet
    );

    // Opening the control switch can leave the independent green lamp
    // branch carrying current. Keep its visible chevrons live while playing.
    const hasFlow =
      activeSim &&
      ((opts.showCurrent && (snap.controlCurrent > 0.05 || snap.topology.activeWorkBranch !== 'none')) ||
        (opts.showMagnet && snap.magnetism > 0.04) ||
        snap.sparkIntensity > 0.01);

    this.hasActiveVisuals = changed || hasFlow;
    return this.hasActiveVisuals;
  }

  public getTelemetry(): ExperimentTelemetry {
    const snap = this.physics.getSnapshot();
    const topo = snap.topology;

    const pillContact = topo.redLampLit
      ? { text: '触点 B—C 接通 · 红灯亮', dotClass: 'on-contact' as const }
      : topo.greenLampLit
        ? { text: '触点 B—A 接通 · 绿灯亮', dotClass: 'on-contact' as const }
        : snap.contactCClosed
          ? { text: '触点 B—C 压合 · 无工作电流', dotClass: '' as const }
          : { text: '触点转换中', dotClass: '' as const };

    const pillControl = topo.controlCircuitClosed
      ? {
          text: `控制回路 ${topo.controlVoltageV.toFixed(1)}V 通路`,
          dotClass: 'on-current' as const,
        }
      : {
          text: snap.faultMode === 'coil_open' ? '控制回路断路 (线圈断线)' : '控制开关 S 断开',
          dotClass: '' as const,
        };

    const pillMag =
      snap.magnetism > 0.14
        ? { text: '电磁铁获磁 (上N / 下S)', dotClass: 'on-magnet' as const }
        : { text: '电磁铁无磁性', dotClass: '' as const };

    const meta = STAGE_METADATA[snap.stage];
    const caption = `${meta.title} — ${meta.detail}`;

    return {
      pills: [pillContact, pillControl, pillMag],
      activeStage: snap.stage,
      caption,
      playing: snap.playing,
      switchClosed: snap.switchClosed,
      simSpeed: snap.simSpeed,
      showPoleBadges: snap.magnetism > 0.12,
      hasActiveVisuals: this.hasActiveVisuals,
    };
  }

  public togglePlay(): void {
    this.physics.setPlaying(!this.physics.playing);
    this.ctx?.requestRender(16);
  }

  public setPlaying(playing: boolean): void {
    this.physics.setPlaying(playing);
    this.ctx?.requestRender(16);
  }

  public toggleSwitch(): void {
    this.physics.toggleSwitch();
    this.ctx?.requestRender(24);
  }

  public triggerSingleStep(): void {
    this.physics.triggerSingleStep();
    this.ctx?.requestRender(24);
  }

  public reset(): void {
    this.physics.reset();
    this.ctx?.invalidateShadows();
    this.ctx?.requestRender(24);
  }

  public setSpeed(speed: number): void {
    this.physics.setSpeed(speed);
    this.ctx?.requestRender(8);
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
    if (isSelected) {
      this.selectedComp = compId as ComponentId | null;
    } else {
      this.highlightedComp = compId as ComponentId | null;
    }

    const activeId = this.highlightedComp ?? this.selectedComp;
    for (const [cid, meshes] of this.componentMeshes) {
      const isActive = cid === activeId;
      for (const mesh of meshes) {
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (!mat || !('emissive' in mat)) continue;
        if (isActive) {
          mat.emissive.copy(this.highlightEmissive);
          mat.emissiveIntensity = 0.28;
        } else {
          mat.emissive.copy(this.zeroEmissive);
          mat.emissiveIntensity = 0;
        }
      }
    }
    this.ctx?.requestRender(4);
  }

  public getDebugApi(): Record<string, unknown> {
    return {
      getSnapshot: () => this.physics.getSnapshot(),
      setSwitch: (closed: boolean) => {
        this.physics.setSwitch(closed);
        this.ctx?.requestRender(24);
      },
      triggerSingleStep: () => this.triggerSingleStep(),
      reset: () => this.reset(),
    };
  }

  public dispose(): void {
    this.audio.dispose();
    this.overlays.dispose();
    if (this.modelRoot && this.ctx) {
      this.ctx.scene.remove(this.modelRoot);
      this.ctx.disposeGltf(this.modelRoot);
      this.modelRoot = null;
    }
    if (this.switchHitbox && this.ctx) {
      this.ctx.scene.remove(this.switchHitbox);
      this.switchHitbox.geometry.dispose();
      (this.switchHitbox.material as THREE.Material).dispose();
    }
    this.ctx?.scene.remove(this.overlays.group);
    this.meshToComponent.clear();
    this.componentMeshes.clear();
    this.ctx = null;
  }
}

export function createElectromagneticRelayExperiment(
  onStepBlocked?: (reason: string) => void
): ExperimentModule {
  return new ElectromagneticRelayExperiment(onStepBlocked);
}
