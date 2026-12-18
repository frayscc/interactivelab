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
  BELL_DIMENSIONS,
  COMPONENT_SPECS,
  s2t,
  type ComponentId,
  type FaultModeId,
} from './topology';
import { BellPhysics, STAGE_METADATA } from './physics';
import { BellAudio } from './audio';
import { BellOverlays } from './overlays';
import { createBellStudio, upgradeBellMaterials } from './studio';

const D = BELL_DIMENSIONS;

const ELECTRIC_BELL_META: ExperimentMeta = {
  id: 'electric-bell',
  title: '直流电铃',
  subtitle: '3V 直流电磁铁与自动断续器工作原理',
  grade: '初中物理',
  chapter: '电与磁',
  modelUrl: './models/electric-bell.glb?v=20261218-v8',
  defaultSpeed: 1.0,
  switchLabelPrefix: '开关 S',
  cameraPresets: [
    { id: 'overview', label: '全景', pos: [0.036, 0.278, 0.258], target: [0.0, 0.018, 0.004] },
    { id: 'battery', label: '电池', pos: [-0.044, 0.118, 0.124], target: [-0.094, 0.025, 0.032] },
    { id: 'contact', label: '触点', pos: [0.052, 0.082, 0.008], target: [0.014, 0.027, -0.038] },
    { id: 'magnet', label: '电磁铁', pos: [0.022, 0.132, 0.092], target: [-0.004, 0.026, 0.010] },
    { id: 'hammer', label: '敲击', pos: [0.112, 0.105, 0.054], target: [0.078, 0.028, -0.006] },
  ],
  pipTargets: [
    { id: 'contact', tabLabel: '触点', title: '触点间隙', zoom: '3.8×', pos: [0.044, 0.068, -0.004], target: [0.014, 0.027, -0.032] },
    { id: 'hammer', tabLabel: '敲击', title: '小锤敲击', zoom: '3.2×', pos: [0.098, 0.078, 0.020], target: [0.078, 0.027, -0.016] },
    { id: 'magnet', tabLabel: '磁极', title: '磁极气隙', zoom: '2.6×', pos: [0.018, 0.095, 0.042], target: [-0.004, 0.026, -0.012] },
    { id: 'battery', tabLabel: '电池', title: '串联电池', zoom: '2.8×', pos: [-0.056, 0.090, 0.096], target: [-0.094, 0.025, 0.032] },
  ],
  stages: [
    { index: 0, label: '1. 通电获磁' },
    { index: 1, label: '2. 吸引衔铁' },
    { index: 2, label: '3. 断路敲击', isHighlightStrike: true },
    { index: 3, label: '4. 磁性衰减' },
    { index: 4, label: '5. 弹性复位' },
  ],
};

export class ElectricBellExperiment implements ExperimentModule {
  public readonly meta = ELECTRIC_BELL_META;

  private ctx: StageHostContext | null = null;
  private modelRoot: THREE.Group | null = null;
  private switchHitbox: THREE.Mesh | null = null;
  private brassDirectionMap: THREE.Texture | null = null;
  private restoreStudio: (() => void) | null = null;
  private localReflections: ReadonlyMap<string, THREE.WebGLRenderTarget> = new Map();
  private localReflectionMaterials: Array<{ material: THREE.MeshStandardMaterial; texture: THREE.Texture }> = [];
  private localReflectionsEnabled = true;

  private movingArmatureNode: THREE.Object3D | null = null;
  private switchLeverNode: THREE.Object3D | null = null;
  private bellGongNode: THREE.Object3D | null = null;
  private contactScrewNode: THREE.Object3D | null = null;
  private contactScrewBasePos = new THREE.Vector3();

  private meshToComponent = new Map<THREE.Mesh, ComponentId>();
  private componentMeshes = new Map<ComponentId, THREE.Mesh[]>();
  private highlightedComp: ComponentId | null = null;
  private selectedComp: ComponentId | null = null;

  private readonly highlightEmissive = new THREE.Color('#0071E3');
  private readonly zeroEmissive = new THREE.Color('#000000');

  private lastShadowTheta = -999;
  private lastShadowSwitch = -999;
  private lastShadowScrew = -999;

  private physics: BellPhysics;
  private audio = new BellAudio();
  private overlays = new BellOverlays();
  private onStepBlockedCb?: (reason: string) => void;

  constructor(onStepBlocked?: (reason: string) => void) {
    this.onStepBlockedCb = onStepBlocked;
    this.physics = new BellPhysics({
      onStrike: velocityNorm => {
        this.audio.playStrike(velocityNorm, this.physics.simSpeed);
        this.overlays.triggerSoundWave();
        this.ctx?.requestRender(20);
      },
      onContactBreak: withSpark => {
        if (withSpark) this.audio.playContactTick(true, this.physics.simSpeed);
      },
      onContactClose: () => {
        this.audio.playContactTick(false, this.physics.simSpeed);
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
      if (name === 'realistic_baseboard' || name.startsWith('base_')) return null;
      if (name.startsWith('realistic_battery') || name.startsWith('battery_') || name.startsWith('schem_battery')) return 'battery_pack';
      if (name.startsWith('switch_') || name.startsWith('realistic_switch') || name.startsWith('schem_switch')) return 'switch_s';
      if (name.startsWith('contact_screw') || name.startsWith('contact_locknut') || name.startsWith('shared_contact_post') || name.startsWith('realistic_contact_post') || name.startsWith('contact_bridge') || name.startsWith('contact_pillar')) return 'contact_screw';
      if (name.startsWith('contact_leaf') || name.startsWith('contact_pad') || name.startsWith('spring_') || name.startsWith('shared_spring_mount') || name.startsWith('realistic_spring_mount')) return 'spring_contact';
      if (name.startsWith('realistic_electromagnet') || name.startsWith('shared_electromagnet') || name.startsWith('schematic_coils') || name.startsWith('u_core') || name.startsWith('coil_') || name.startsWith('core_strap')) return 'electromagnet';
      if (name.startsWith('armature_')) return 'armature';
      if (name.startsWith('bell_') || name.startsWith('shared_bell_mount') || name.startsWith('realistic_bell_mount') || name.startsWith('hammer_')) return 'hammer_bell';
      if (name.startsWith('realistic_wiring') || name.startsWith('realistic_wires') || name.startsWith('schematic_wires') || name.startsWith('binding_posts') || name.startsWith('wire_')) return 'wiring';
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
    model.name = 'electric_bell_root';
    this.modelRoot = model;
    this.brassDirectionMap = upgradeBellMaterials(model);
    const captureMaterials = new Set<THREE.Material>();
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) captureMaterials.add(material);
    });
    this.restoreStudio = ctx.applyStudioProfile(renderer => {
      const profile = createBellStudio(renderer, model);
      this.localReflections = profile.localReflections;
      return profile;
    });

    const realisticGroups: THREE.Object3D[] = [];
    let schematicOnlyGroup: THREE.Object3D | null = null;
    let schematicCoilsGroup: THREE.Object3D | null = null;
    const pickableMeshes: THREE.Mesh[] = [];

    this.meshToComponent.clear();
    this.componentMeshes.clear();

    model.traverse(obj => {
      const n = obj.name;
      if (n.startsWith('moving_armature')) this.movingArmatureNode = obj;
      else if (n.startsWith('switch_lever')) this.switchLeverNode = obj;
      else if (n.startsWith('bell_gong')) this.bellGongNode = obj;
      else if (n === 'contact_screw' || (n.startsWith('contact_screw') && !this.contactScrewNode)) {
        this.contactScrewNode = obj;
      } else if (n.startsWith('realistic_') && obj.parent === model) {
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

    if (this.contactScrewNode) {
      this.contactScrewBasePos.copy(this.contactScrewNode.position);
    }

    // Isolate per-component materials before fade bucket registration so highlights never bleed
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
      }
    }

    ctx.scene.add(model);
    ctx.scene.add(this.overlays.group);

    this.switchHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.030, 0.034),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.switchHitbox.position.set(-0.094, 0.028, -0.014);
    ctx.scene.add(this.switchHitbox);

    ctx.setSwitchHitbox(this.switchHitbox);
    ctx.setPickableMeshes(pickableMeshes, m => this.meshToComponent.get(m as THREE.Mesh) ?? this.resolveComponentId(m));
    ctx.registerFadeBuckets(realisticGroups, [schematicOnlyGroup, schematicCoilsGroup]);
    // Assign only after component-level material cloning. The probe textures
    // are owned by this experiment and never affect other shared materials.
    for (const [name, probe] of this.localReflections) {
      const mesh = model.getObjectByName(name);
      if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshStandardMaterial)) continue;
      const material = mesh.material.clone();
      material.envMap = probe.texture;
      mesh.material = material;
      this.localReflectionMaterials.push({ material, texture: probe.texture });
    }
    // Probe rendering compiled the original material instances. Release those
    // replaced by the component/fade clones, keeping their shared textures.
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) captureMaterials.delete(material);
    });
    for (const material of captureMaterials) material.dispose();

    const labels: LabelDef[] = [
      { id: 'lbl-battery', componentId: 'battery_pack', text: '3V 串联电池组', pos: s2t(...COMPONENT_SPECS.battery_pack.labelPosMm), type: 'part' },
      { id: 'lbl-switch', componentId: 'switch_s', text: '开关 S', pos: s2t(...COMPONENT_SPECS.switch_s.labelPosMm), type: 'part' },
      { id: 'lbl-spring', componentId: 'spring_contact', text: '弹性片', pos: s2t(...COMPONENT_SPECS.spring_contact.labelPosMm), type: 'part' },
      { id: 'lbl-screw', componentId: 'contact_screw', text: '接触螺钉', pos: s2t(...COMPONENT_SPECS.contact_screw.labelPosMm), type: 'part' },
      { id: 'lbl-magnet', componentId: 'electromagnet', text: 'U 形电磁铁', pos: s2t(...COMPONENT_SPECS.electromagnet.labelPosMm), type: 'part' },
      { id: 'lbl-armature', componentId: 'armature', text: '软铁衔铁', pos: s2t(...COMPONENT_SPECS.armature.labelPosMm), type: 'part' },
      { id: 'lbl-bell', componentId: 'hammer_bell', text: '黄铜铃碗 · 小锤', pos: s2t(...COMPONENT_SPECS.hammer_bell.labelPosMm), type: 'part' },
      { id: 'lbl-pole-n', text: 'N', pos: s2t(D.xMagL, D.yPole, 39), type: 'pole-n' },
      { id: 'lbl-pole-s', text: 'S', pos: s2t(D.xMagR, D.yPole, 39), type: 'pole-s' },
    ];
    ctx.setLabels(labels);
  }

  public updatePhysics(dtRealSec: number): boolean {
    return this.physics.update(dtRealSec);
  }

  public syncVisuals(dtRealSec: number, opts: VisualSyncOptions): boolean {
    const snap = this.physics.getSnapshot();
    const activeSim = snap.playing || snap.isStepping;
    const localReflectionsEnabled = opts.morphValue < 0.5;
    if (localReflectionsEnabled !== this.localReflectionsEnabled) {
      this.localReflectionsEnabled = localReflectionsEnabled;
      for (const { material, texture } of this.localReflectionMaterials) {
        material.envMap = localReflectionsEnabled ? texture : null;
      }
    }

    if (this.movingArmatureNode) {
      this.movingArmatureNode.rotation.y = -snap.theta;
    }
    if (this.contactScrewNode) {
      this.contactScrewNode.position.z = this.contactScrewBasePos.z - snap.screwOffsetMm * 0.001;
      this.contactScrewNode.rotation.z = -(snap.screwOffsetMm / 1.5) * Math.PI * 2;
    }
    if (this.switchLeverNode) {
      // Positive X rotation lifts knife blade VERTICALLY UPWARD in YZ plane
      this.switchLeverNode.rotation.x = snap.switchAngle;
    }
    if (this.bellGongNode) {
      if (snap.bellVib > 0.002) {
        const s = 1 + Math.sin(snap.bellVibPhase) * 0.007 * snap.bellVib;
        this.bellGongNode.scale.set(s, 1, 1 / Math.sqrt(s));
      } else {
        this.bellGongNode.scale.set(1, 1, 1);
      }
    }

    const hadTransients = this.overlays.hasActiveTransients();
    this.overlays.update(
      dtRealSec,
      snap.effectiveSpeed,
      activeSim,
      opts.morphValue,
      snap.currentLevel,
      snap.magnetism,
      snap.sparkIntensity,
      snap.screwOffsetMm,
      opts.showCurrent,
      opts.showMagnet
    );

    const geomChanged =
      Math.abs(snap.theta - this.lastShadowTheta) > 0.0004 ||
      Math.abs(snap.switchAngle - this.lastShadowSwitch) > 0.001 ||
      Math.abs(snap.screwOffsetMm - this.lastShadowScrew) > 0.02;

    if (geomChanged) {
      this.ctx?.invalidateShadows();
      this.lastShadowTheta = snap.theta;
      this.lastShadowSwitch = snap.switchAngle;
      this.lastShadowScrew = snap.screwOffsetMm;
    }

    const overlaysActive =
      hadTransients || this.overlays.hasActiveTransients() || (activeSim &&
      ((opts.showCurrent && snap.currentLevel > 0.05) ||
        (opts.showMagnet && snap.magnetism > 0.04) ||
        ((opts.showCurrent || opts.showMagnet) && snap.sparkIntensity > 0.01)));

    return activeSim || overlaysActive || geomChanged;
  }

  public getTelemetry(): ExperimentTelemetry {
    const snap = this.physics.getSnapshot();
    const hasMag = snap.magnetism > 0.14;

    let caption: string;
    if (snap.stage === -1) {
      caption = '开关 S 已断开：闸刀向上抬起，总回路断路、无电流与磁性，小锤静止。';
    } else {
      caption = STAGE_METADATA[snap.stage].detail;
    }

    return {
      pills: [
        { text: snap.mechanicalContactClosed ? '触点闭合' : '触点分离', dotClass: snap.mechanicalContactClosed ? 'on-contact' : '' },
        { text: snap.circuitClosed ? '通路' : '断路', dotClass: snap.circuitClosed ? 'on-current' : '' },
        { text: hasMag ? '左N右S' : '无磁性', dotClass: hasMag ? 'on-magnet' : '' },
      ],
      activeStage: snap.stage,
      caption,
      playing: snap.playing,
      switchClosed: snap.switchClosed,
      simSpeed: snap.simSpeed,
      showPoleBadges: hasMag,
      hasActiveVisuals: snap.playing || snap.isStepping || this.overlays.hasActiveTransients(),
    };
  }

  public togglePlay(): void {
    this.physics.setPlaying(!this.physics.playing);
  }

  public setPlaying(playing: boolean): void {
    this.physics.setPlaying(playing);
  }

  public toggleSwitch(): void {
    this.physics.setSwitch(!this.physics.switchClosed);
    this.audio.playContactTick(false, Math.max(0.4, this.physics.simSpeed));
  }

  public triggerSingleStep(): void {
    this.physics.stepToNextStage();
  }

  public reset(): void {
    this.overlays.reset();
    this.physics.setFaultMode('none');
    this.physics.setSwitch(true);
    this.physics.reset();
  }

  public setSpeed(speed: number): void {
    this.physics.setSpeed(speed);
    this.audio.updateActivePitch(this.physics.simSpeed);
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
    const id = compId as ComponentId | null;
    if (isSelected) this.selectedComp = id;
    else this.highlightedComp = id;

    const activeId = this.highlightedComp ?? this.selectedComp;
    for (const [cid, meshes] of this.componentMeshes) {
      const active = cid === activeId;
      for (const mesh of meshes) {
        const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
        if (mat && mat.isMeshStandardMaterial) {
          mat.emissive.copy(active ? this.highlightEmissive : this.zeroEmissive);
          mat.emissiveIntensity = active ? 0.14 : 0.0;
        }
      }
    }
  }

  public getDebugApi(): Record<string, unknown> {
    return {
      getPhysics: () => this.physics.getSnapshot(),
      step: () => this.physics.stepToNextStage(),
      setFaultMode: (mode: FaultModeId) => {
        this.physics.setFaultMode(mode);
        this.ctx?.requestRender(8);
      },
    };
  }

  public dispose(): void {
    this.restoreStudio?.();
    this.restoreStudio = null;
    if (this.ctx) {
      if (this.modelRoot) {
        this.ctx.scene.remove(this.modelRoot);
        const geometries = new Set<THREE.BufferGeometry>();
        const materials = new Set<THREE.Material>();
        const textures = new Set<THREE.Texture>();
        this.modelRoot.traverse(o => {
          if (!(o instanceof THREE.Mesh)) return;
          geometries.add(o.geometry);
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const mat of mats) {
            materials.add(mat);
            for (const value of Object.values(mat)) {
              if (value instanceof THREE.Texture) textures.add(value);
            }
          }
        });
        for (const geometry of geometries) geometry.dispose();
        for (const material of materials) material.dispose();
        for (const target of this.localReflections.values()) textures.delete(target.texture);
        for (const texture of textures) texture.dispose();
        this.modelRoot = null;
        this.brassDirectionMap = null;
      }
      this.ctx.scene.remove(this.overlays.group);
      if (this.switchHitbox) {
        this.ctx.scene.remove(this.switchHitbox);
        this.switchHitbox.geometry.dispose();
        (this.switchHitbox.material as THREE.Material).dispose();
      }
    }
    for (const target of this.localReflections.values()) target.dispose();
    this.localReflections = new Map();
    this.localReflectionMaterials.length = 0;
    this.brassDirectionMap?.dispose();
    this.overlays.dispose();
    this.audio.dispose();
  }
}

export function createElectricBellExperiment(): ExperimentModule {
  return new ElectricBellExperiment();
}
