import * as T from 'three';
import type {
  CameraPose, CameraPresetSpec, ExperimentMeta, ExperimentModule, ExperimentTelemetry,
  LabelDef, PipTargetSpec, StageHostContext, VisualSyncOptions,
} from '../../core/types';
import { s2t, COIL_DIMENSIONS as D } from '../coil-in-magnetic-field/topology';
import { CoilAudio } from '../coil-in-magnetic-field/audio';
import { RotaryPhysics, type MachineId } from './physics';
import { RotaryOverlays } from './overlays';
import { RotaryDiagram } from './diagram';
import { CrankHandle } from './crank';

export function bench(id: MachineId) {
  const motor = id === 'dc-motor';
  const cameraPresets: CameraPresetSpec[] = [
    { id: 'overview', label: '全景', pos: motor ? [0.024, 0.271, 0.292] : [-0.042, 0.298, 0.272],
      target: [-0.006, 0.023, -0.003] },
    {
      id: 'collector', label: motor ? '换向器' : '滑环',
      pos: motor ? [-0.035,0.081,0.128] : [-0.013,0.120,0.103],
      target: [-0.042,0.054,0.036],
    },
    { id: 'coil', label: '线圈', pos: [-0.010,0.202,0.092], target: [-0.042,0.054,-0.010] },
    motor ? { id: 'side', label: '轴端', pos: [-0.042,0.059,0.161], target: [-0.042,0.054,0.005] }
      : { id: 'crank', label: '手柄', pos: [0.003,0.094,-0.180], target: [-0.042,0.052,-0.058] },
  ];
  const pipTargets: PipTargetSpec[] = [
    {
      id: 'collector', tabLabel: cameraPresets[1].label,
      title: motor ? '电刷 A、B 与半环 E、F' : '两个电刷各接一个滑环',
      zoom: '4.2×', pos: motor ? [-0.038,0.071,0.118] : [-0.018,0.115,0.092],
      target: [-0.042,0.054,0.036],
    },
    { id: 'coil', tabLabel: '线圈', title: motor ? '线圈两边的受力' : '线圈两边的运动', zoom: '3.0×',
      pos: [-0.042,0.152,0.097], target: [-0.042,0.054,-0.009] },
    { id: 'load', tabLabel: motor ? '开关' : '灯泡', title: motor ? '闸刀开关 S' : '灯泡的亮度变化', zoom: '3.2×',
      pos: motor ? [0.104,0.072,0.101] : [0.114,0.088,0.038],
      target: motor ? [0.074,0.027,0.034] : [0.076,0.033,-0.036] },
  ];
  return {
    grade: '初中物理', chapter: '电与磁', defaultSpeed: 1, cameraPresets, pipTargets,
    overviewBounds: [0.18, 0.94] as const,
    switchLabelPrefix: motor ? '开关 S' : '负载开关',
    faults: [{id:'normal', label:'正常'}, {id:'open', label:motor ? '绕组断路' : '灯丝断路'},
      {id:'jam', label:'转轴卡住'}],
  };
}

function component(name: string) {
  if (name === 'moving_collector' || name === 'shared_brushes') return 'collector';
  if (name === 'moving_crank') return 'crank';
  if (['moving_coil', 'shared_magnets', 'shared_coil_frame'].includes(name)) return 'coil';
  if (['realistic_switch', 'switch_lever'].includes(name)) return 'switch';
  if (['realistic_battery', 'realistic_lamp', 'lamp_green_bulb', 'schem_load'].includes(name)) return 'load';
  return null;
}

type Surface = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;

// Keep the physical copper feeds opaque behind the insulating sleeve. Preserve
// the original material maps and bevels of the split ring and the brush boxes.
// Meshopt joins each pair of like finishes (E/F, A/B) under the first name.
function showCollectorInterior(mesh: Surface, motor: boolean) {
  let alpha: number;
  switch (mesh.name) {
    case 'collector_core': alpha = 0.17; break;
    case 'collector_cap': alpha = 0.28; break;
    case 'track_e': case 'track_f': alpha = motor ? 0.57 : 0.72; break;
    case 'brush_arms': alpha = motor ? 0.6 : 0.38; break;
    case 'brush_a': case 'brush_b': alpha = 0.56; break;
    default: return;
  }
  mesh.castShadow = false;
  mesh.material.transparent = true;
  mesh.material.opacity = alpha;
  mesh.material.depthWrite = false;
}

export class RotaryExperiment implements ExperimentModule {
  readonly physics: RotaryPhysics;
  private readonly audio = new CoilAudio();
  private readonly overlay: RotaryOverlays;
  private readonly diagram = new RotaryDiagram();
  private readonly contacts = new Map<Surface, string>();
  private readonly rotors: T.Object3D[] = [];
  private readonly lampMeshes: Surface[] = [];
  private readonly marks = [new T.Vector3(), new T.Vector3()];
  private readonly corners = [new T.Vector3(), new T.Vector3(), new T.Vector3(), new T.Vector3()];
  private readonly handle = new T.Mesh(new T.BoxGeometry(0.056,0.036,0.032),
    new T.MeshBasicMaterial({visible: false}));
  private readonly glow = new T.PointLight(0x70ff92, 0, 0.06, 2);
  private readonly collectorCenter = s2t(D.xCoilC,-36.5,D.zAxis);
  private crank?: CrankHandle;
  private crankLabel = new T.Vector3();
  private labels: LabelDef[] = [];
  private nearLabels: LabelDef[] = [];
  private crankLabels: LabelDef[] = [];
  private visibleLabels = this.labels;
  private ctx?: StageHostContext;
  private model?: T.Group;
  private lever?: T.Object3D;
  private lastAngle = NaN;
  private lastSwitch = NaN;
  private lastPair = 0;
  private hasActiveVisuals = false;

  constructor(readonly meta: ExperimentMeta) {
    this.physics = new RotaryPhysics(meta.id as MachineId);
    this.overlay = new RotaryOverlays(this.physics.motor);
    this.glow.position.copy(s2t(D.xBatC, D.yBatC, 39));
    this.handle.position.copy(s2t(D.xSwC + 2, D.ySwC, D.zMid + 4));
  }

  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = this.model = await ctx.loadGltf(this.meta.modelUrl);
    const need = (name: string) => {
      const node = model.getObjectByName(name);
      if (!node) throw new Error('Missing rotor assembly: ' + name);
      return node;
    };
    this.rotors.push(need('moving_coil'), need('moving_collector'));
    this.lever = need('switch_lever');
    const motor = this.physics.motor;
    const lamp = motor ? null : need('lamp_green_bulb');
    if (!motor) {
      this.rotors.push(need('moving_crank'));
      this.crank = new CrankHandle(this.physics);
      ctx.scene.add(this.glow,this.crank.hitbox);
    }

    for (const group of model.children) {
      const id = component(group.name);
      const materials = new Map<T.MeshStandardMaterial,T.MeshStandardMaterial>();
      group.traverse(node => {
        if (!(node instanceof T.Mesh)) return;
        node.castShadow = !['bearing_forks','coil_insulators'].includes(node.name) && !group.name.startsWith('schem');
        node.receiveShadow = true;
        if (!id) return;
        // Never tint another material sharing the same CAD finish.
        const source = node.material as T.MeshStandardMaterial;
        if (!materials.has(source)) materials.set(source, source.clone());
        node.material = materials.get(source)!;
        if (id === 'collector') showCollectorInterior(node,motor);
        this.contacts.set(node, id);
        if (group === lamp || group.name === 'schem_load') this.lampMeshes.push(node);
      });
    }
    ctx.scene.add(model, this.handle, this.overlay.root);
    ctx.registerFadeBuckets(model.children.filter(o => o.name.startsWith('realistic_') || o === lamp),
      model.children.filter(o => o.name.startsWith('schem')), 0);
    ctx.useClassroomStudio(model, [...this.rotors, this.lever, lamp],
      ['coil_winding','coil_shaft','bearing_stands','track_e','brush_arms']);
    ctx.setSwitchHitbox(this.handle);
    ctx.setDragHandle(this.crank ?? null);
    ctx.setPickableMeshes([...this.contacts.keys()], o => this.contacts.get(o as Surface) ?? null);
    const labels: LabelDef[] = [
      { id: 'S', type: 'pole-s', text: 'S', pos: s2t(D.xCoilC-36.5,10,80) },
      { id: 'N', type: 'pole-n', text: 'N', pos: s2t(D.xCoilC+36.5,10,80) },
      { id: 'A', componentId: 'collector', type: 'part', text: '电刷 A', pos: s2t(D.xCoilC-19,-40,60) },
      { id: 'B', componentId: 'collector', type: 'part', text: '电刷 B', pos: s2t(D.xCoilC+19,-36,60) },
      { id: 'collector', componentId: 'collector', type: 'part', text: motor ? '换向器' : '滑环', pos: s2t(D.xCoilC,-51,41) },
      { id: 'load', componentId: 'load', type: 'part', text: motor ? '直流电源' : '灯泡', pos: s2t(76,36,motor ? 38 : 56) },
      { id: 'switch', componentId: 'switch', type: 'part', text: '开关 S', pos: s2t(74,-34,45) },
    ];
    this.corners.forEach((pos,i) => labels.push({id: 'abcd'[i], componentId: 'coil',
      type:'part', text:'abcd'[i], pos}));
    if (!motor) labels.push({id:'crank', componentId:'crank', type:'part', text:'手柄', pos:this.crankLabel});
    this.visibleLabels = this.labels = labels;
    this.nearLabels = labels.filter(l => l.id === 'A' || l.id === 'B');
    this.crankLabels = labels.filter(l => l.id === 'crank');
    if (motor) this.marks.forEach((pos,i) => this.nearLabels.push({
      id: 'EF'[i], componentId: 'collector', type: 'part', text: 'EF'[i], pos,
    }));
    ctx.setLabels(labels);
  }

  updatePhysics(dt: number) {
    const p = this.physics;
    const moved = p.tick(dt);
    if (p.motor && p.conducting && this.lastPair !== p.connection && this.lastPair !== 0) {
      this.audio.playContactTick(false, p.simSpeed);
    }
    if (p.connection) this.lastPair = p.connection;
    return moved;
  }

  syncVisuals(dt: number, opts: VisualSyncOptions) {
    const p = this.physics;
    // Labels on the far side of the winding must not cover the E/F engraving
    // or appear to name the wrong brush in a macro view of the collector.
    const camera = this.ctx?.camera;
    if (camera) {
      const d = camera.position.distanceTo(this.collectorCenter);
      const close = d < (this.visibleLabels === this.nearLabels ? 0.139 : 0.131) && camera.position.z > 0.047;
      const crank = this.crank && camera.position.z < -0.066 && d < 0.30;
      const labels = close ? this.nearLabels : crank ? this.crankLabels : this.labels;
      if (labels !== this.visibleLabels) {
        this.visibleLabels = labels;
        this.ctx?.setLabels(labels);
      }
    }
    const moved = this.lastAngle !== p.theta || this.lastSwitch !== p.switchAnim;
    if (moved) {
      for (const part of this.rotors) part.rotation.z = p.theta;
      if (this.crank) {
        this.crank.sync();
        this.crankLabel.copy(this.crank.hitbox.position);
        this.crankLabel.y += 0.009;
      }
      if (this.lever) this.lever.rotation.z = (1 - p.switchAnim) * 0.68;
      for (let i = 0; i < 4; i++) {
        const dx = (i < 2 ? -1 : 1) * (D.rCoil+2.9);
        this.corners[i].set((D.xCoilC + dx * p.cos) * 0.001,
          (D.zAxis + dx * Math.sin(p.theta)) * 0.001, (i === 0 || i === 3) ? 0.013 : -0.033);
      }
      for (let i=0; i<2; i++) {
        const dx = i ? 7.9 : -7.9;
        this.marks[i].set((D.xCoilC + dx * p.cos) * 0.001,
          (D.zAxis + dx * Math.sin(p.theta)) * 0.001, 0.04365);
      }
      this.ctx?.invalidateShadows();
      this.lastAngle = p.theta;
      this.lastSwitch = p.switchAnim;
    }
    if (!p.motor) {
      this.glow.intensity = 0.00135 * p.brightness * (1 - opts.morphValue);
      for (const surface of this.lampMeshes) {
        surface.material.emissive.copy(this.glow.color);
        surface.material.emissiveIntensity = 7.2 * p.brightness;
      }
    }
    this.hasActiveVisuals = this.overlay.sync(dt, p, opts) || moved;
    return this.hasActiveVisuals;
  }

  syncDiagram(svg: SVGSVGElement) { this.diagram.sync(svg, this.physics); }

  getTelemetry(): ExperimentTelemetry {
    const p = this.physics;
    const pair = !p.connection ? '绝缘缝' : p.connection > 0 ? 'A–E · B–F' : 'A–F · B–E';
    const flow = p.current ? (p.current > 0 ? 'd → c → b → a' : 'a → b → c → d') : '无电流';
    const hertz = Math.abs(p.omega) / (2 * Math.PI);
    const motorActions = {
      commutate: {label:'看换向', active:!p.playing && !!p.omega && p.degrees === 80},
      neutral: {label:'停在平衡位', active:!p.omega && !p.connection},
      push: {label:'轻推转子', active:false},
    };
    const crankActions = {
      drive: {label:p.driving ? '停下手柄' : '自动摇动', active:p.driving},
      reverse: {label:p.reversed ? '恢复正转' : '反转', active:p.reversed},
      fast: {label:p.fast ? '恢复转速' : '加快转速', active:p.fast},
    };
    return {
      pills: [
        { text: p.motor ? p.degrees + '°' : (p.omega ? hertz.toFixed(1) + ' Hz' : '手柄静止'),
          dotClass: p.omega ? 'on-magnet' : '' },
        { text: p.motor ? pair : !p.emf ? '电动势为零' : p.emf > 0 ? '正电动势' : '负电动势',
          dotClass: p.motor ? (p.connection ? 'on-contact' : '') : (p.emf ? 'on-contact' : '') },
        { text: flow, dotClass: p.current ? 'on-current' : '' },
      ],
      activeStage: p.stage, caption: p.caption, playing: p.playing, faultId: p.fault,
      switchClosed: p.switchClosed, simSpeed: p.simSpeed, hasActiveVisuals: this.hasActiveVisuals,
      showPoleBadges:true, actionStates: p.motor ? motorActions : crankActions,
    };
  }

  private change(fn: () => void) {
    const closed = this.physics.switchClosed;
    fn();
    if (closed !== this.physics.switchClosed) this.audio.playSwitchClick(!closed, this.physics.simSpeed);
    this.ctx?.requestRender(8);
  }

  togglePlay() { this.setPlaying(!this.physics.playing); }
  setPlaying(value: boolean) { this.change(() => this.physics.setPlaying(value)); }
  toggleSwitch() { this.change(() => this.physics.toggleSwitch()); }
  triggerAction(id: string) {
    this.change(() => this.physics.action(id));
    this.audio.playPresetSettle(this.physics.simSpeed);
  }
  triggerSingleStep() { this.change(() => this.physics.singleStep()); }
  setSpeed(speed: number) { this.physics.simSpeed = T.MathUtils.clamp(speed, 0.05, 2); }
  setFault(id: string) { this.change(() => this.physics.setFault(id)); }
  reset() {
    this.overlay.reset();
    this.lastPair = 0;
    this.change(() => this.physics.reset());
  }
  setAudioEnabled(on: boolean) { this.audio.enabled = on; }
  unlockAudio() { this.audio.unlock(); }
  getAudioPitchMultiplier(speed: number) { return this.audio.getPitchMultiplier(speed); }
  getComponentFocusPose(id: string): CameraPose | null {
    if (id === 'switch') return {pos:[0.104,0.082,0.112], target:[0.074,0.027,0.034]};
    if (id === 'load') return {pos:[0.116,0.112,0.059], target:[0.076,0.026,-0.036]};
    return this.meta.cameraPresets.find(c => c.id === id) ?? null;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    for (const [mesh, name] of this.contacts) {
      if (this.lampMeshes.includes(mesh)) continue;
      const hit = id === name;
      mesh.material.emissive.setHex(hit ? (mesh.name === 'crank_grip' ? 0xee4218 : 0x0071e3) : 0);
      mesh.material.emissiveIntensity = hit ? (selected ? 0.35 : 0.2) : 0;
    }
    this.ctx?.requestRender(3);
  }
  getDebugApi() {
    return { physics: this.physics, reset: () => this.reset(), toggleSwitch: () => this.toggleSwitch(),
      getThetaDeg: () => this.physics.degrees, getOmega: () => this.physics.omega };
  }
  dispose() {
    this.overlay.dispose();
    this.audio.dispose();
    this.handle.removeFromParent();
    this.handle.geometry.dispose();
    this.handle.material.dispose();
    this.glow.removeFromParent();
    this.ctx?.setDragHandle(null);
    this.crank?.dispose();
    if (this.model) {
      this.model.removeFromParent();
      this.ctx?.disposeGltf(this.model);
    }
    this.ctx?.setLabels([]);
    this.ctx?.setPickableMeshes([], () => null);
    this.ctx?.setSwitchHitbox(null);
    this.contacts.clear();
    this.rotors.length = this.lampMeshes.length = 0;
    this.model = undefined;
    this.ctx = undefined;
  }
}
