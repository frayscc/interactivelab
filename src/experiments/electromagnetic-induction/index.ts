import * as T from 'three';
import type {
  CameraPose,
  ExperimentMeta,
  ExperimentModule,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { AmpereForceAudio } from '../ampere-force/audio';
import { CHANGEOVER, s2t, withdrawal, turnAngle } from '../ampere-force/topology';
import { INDUCTION, InductionPhysics } from './physics';
import { bindFlex, cableBow } from './topology';
import { InductionOverlays } from './overlays';
import { createDiagram } from './diagram';

export const INDUCTION_META: ExperimentMeta = {
  id: 'electromagnetic-induction',
  title: '感应电流的产生条件',
  subtitle: '移动导体棒，比较运动方向、回路通断与磁场对灵敏电流计的影响',
  grade: '初中物理',
  chapter: '电与磁',
  modelUrl: './models/electromagnetic-induction.glb',
  defaultSpeed: 1,
  overviewBounds: [0.19, 0.94],
  switchLabelPrefix: '开关 S',
  faults: [
    { id: 'normal', label: '正常' },
    { id: 'broken', label: '导线内部断路' },
    { id: 'stuck', label: '电流计指针卡住' },
  ],
  extraActions: [
    { id: 'free', label: '自由', title: '自由拖动导体棒，可斜向运动。点「开始」自动左右往复' },
    { id: 'across', label: '左右', title: '只允许左右运动，垂直切割磁感线' },
    { id: 'along', label: '上下', title: '只允许上下运动，平行于磁场' },
    { id: 'flip-magnet', label: '磁极对调', title: '交换上下磁极，比较相同运动方向时的指针偏转' },
  ],
  extraSliders: [
    { id: 'drive', label: '自动往复频率', min: 0.5, max: 1.5, step: 0.1, value: 1 },
    {
      id: 'field',
      label: '更换磁体',
      min: 0,
      max: 1.5,
      step: 0.1,
      value: 1,
      title: '比较不同稳恒磁场，调至零移走磁体',
    },
  ],
  cameraPresets: [
    { id: 'overview', label: '全景', pos: [0.042, 0.244, 0.321], target: [0, 0.026, -0.002] },
    { id: 'rod', label: '导体棒', pos: [0.05, 0.085, 0.127], target: [-0.054, 0.045, -0.008] },
    { id: 'meter', label: '灵敏电流计', pos: [0.062, 0.195, 0.083], target: [0.062, 0.046, -0.013] },
    { id: 'switch', label: '闸刀', pos: [0.096, 0.128, 0.178], target: [0.052, 0.027, 0.056] },
  ],
  pipTargets: [
    {
      id: 'meter',
      tabLabel: '电流计',
      title: '中央零位与偏转方向',
      zoom: '3.2×',
      pos: [0.062, 0.16, 0.049],
      target: [0.062, 0.052, -0.02],
    },
    {
      id: 'rod',
      tabLabel: '导体棒',
      title: '导体棒与磁场',
      zoom: '2.8×',
      pos: [0.04, 0.074, 0.082],
      target: [-0.054, 0.046, -0.008],
    },
    {
      id: 'switch',
      tabLabel: '开关',
      title: '回路通断',
      zoom: '3.4×',
      pos: [0.078, 0.097, 0.133],
      target: [0.052, 0.027, 0.056],
    },
  ],
  stages: [
    { index: 0, label: '静止' },
    { index: 1, label: '向右切割' },
    { index: 2, label: '向左切割' },
    { index: 3, label: '沿磁场运动' },
  ],
};

const meterAxis = new T.Vector3(0, Math.cos((32 * Math.PI) / 180), Math.sin((32 * Math.PI) / 180));
const components: Record<string, string> = {
  magnet_assembly: 'magnet',
  moving_carriage: 'rod',
  moving_rod: 'rod',
  moving_flex: 'wire',
  shared_terminals: 'wire',
  realistic_wiring: 'wire',
  shared_meter: 'meter',
  realistic_meter_case: 'meter',
  moving_pointer: 'meter',
  switch_lever: 'switch_s',
  realistic_switch: 'switch_s',
};

function hitbox(size: [number, number, number], centre: T.Vector3) {
  const mesh = new T.Mesh(new T.BoxGeometry(...size), new T.MeshBasicMaterial({ visible: false }));
  mesh.position.copy(centre);
  return mesh;
}

class ElectromagneticInduction implements ExperimentModule {
  readonly meta = INDUCTION_META;
  private readonly p = new InductionPhysics();
  private readonly sound = new AmpereForceAudio();
  private readonly overlays = new InductionOverlays();
  private readonly rodBox = hitbox([0.014, 0.016, 0.078], s2t(-54, 8, 46));
  private readonly leverBox = hitbox([0.053, 0.039, 0.023], s2t(53, -56, 33));
  private readonly a = s2t(-54, -23, 50);
  private readonly b = s2t(-54, 39, 50);
  private readonly n = s2t(-53, 8, 74);
  private readonly s = s2t(-53, 8, 26);
  private readonly meter = s2t(62, 49, 83);
  private readonly groups = new Map<string, T.Mesh[]>();
  private ctx?: StageHostContext;
  private model?: T.Group;
  private highlighted: string | null = null;
  private selected: string | null = null;
  private diagram?: SVGSVGElement;
  private draw?: ReturnType<typeof createDiagram>;
  private refresh?: () => boolean;
  private active = false;
  private bow = 0;

  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    const node = (name: string) => {
      const part = model.getObjectByName(name);
      if (!part) throw Error('Missing electromagnetic-induction node ' + name);
      return part;
    };
    const magnet = node('magnet_assembly');
    const carriage = node('moving_carriage');
    const ab = node('moving_rod');
    const flex = node('moving_flex');
    const pointer = node('moving_pointer');
    const lever = node('switch_lever');
    const magHome = magnet.position.clone();
    const rodHome = ab.position.clone();
    const carriageHome = carriage.position.clone();
    const flexUpdate = bindFlex(flex);
    const byMesh = new Map<T.Object3D, string>();
    const clones = new Map<string, Map<T.Material, T.Material>>();
    for (const root of model.children) {
      const id = components[root.name];
      root.traverse(o => {
        if (!(o instanceof T.Mesh)) return;
        o.castShadow = o.receiveShadow = true;
        if (!id) return;
        byMesh.set(o, id);
        const group = this.groups.get(id) ?? [];
        group.push(o);
        this.groups.set(id, group);
        // Hover only the selected component, even when PBR materials are shared.
        const cache = clones.get(id) ?? new Map<T.Material, T.Material>();
        clones.set(id, cache);
        const isolate = (mat: T.Material) => {
          if (!cache.has(mat)) cache.set(mat, mat.clone());
          return cache.get(mat)!;
        };
        o.material = Array.isArray(o.material) ? o.material.map(isolate) : isolate(o.material);
      });
    }
    ctx.scene.add(model, this.overlays.root, this.rodBox, this.leverBox);
    const real = model.children.filter(o => o.name.startsWith('realistic_'));
    ctx.registerFadeBuckets([...real, carriage], [node('schematic_only')], 0);
    ctx.useClassroomStudio(model, [magnet, carriage, ab, flex, pointer, lever], ['rod_ab', 'rod_ferrules']);
    ctx.setPickableMeshes([...this.groups.values()].flat(), o => byMesh.get(o) ?? null);
    ctx.setSwitchHitbox(this.leverBox);
    this.setDragAxis();
    const labels: LabelDef[] = [
      { id: 'a', text: 'a', pos: this.a, componentId: 'rod', type: 'part' },
      { id: 'b', text: 'b', pos: this.b, componentId: 'rod', type: 'part' },
      { id: 'G', text: '灵敏电流计 G', pos: this.meter, componentId: 'meter', type: 'part' },
      { id: 'S', text: '开关 S', pos: s2t(52, -56, 38), componentId: 'switch_s', type: 'part' },
      { id: 'N-pole', text: 'N', pos: this.n, type: 'pole-n' },
      { id: 'S-pole', text: 'S', pos: this.s, type: 'pole-s' },
    ];
    ctx.setLabels(labels);
    let lastX = NaN,
      lastZ = NaN,
      lastNeedle = NaN,
      lastFlip = NaN,
      lastLever = NaN;
    this.refresh = () => {
      const p = this.p;
      let moved = false;
      if (p.x !== lastX || p.z !== lastZ) {
        lastX = p.x;
        lastZ = p.z;
        ab.position.copy(rodHome);
        ab.position.x += 0.001 * p.x;
        ab.position.y += 0.001 * p.z;
        carriage.position.x = carriageHome.x + 0.001 * p.x;
        this.a.set((-54 + p.x) * 0.001, (52 + p.z) * 0.001, 0.023);
        this.b.set(this.a.x, this.a.y, -0.039);
        this.rodBox.position.set(this.a.x, (46 + p.z) * 0.001, -0.008);
        this.bow = cableBow(p.x, p.z);
        flexUpdate(p.x, p.z, this.bow);
        moved = true;
      }
      if (lastFlip !== p.flipT || magnet.visible !== p.field > 0) {
        lastFlip = p.flipT;
        magnet.visible = p.field > 0;
        const slide = withdrawal(p.flipT);
        const angle = turnAngle(p.flipT);
        magnet.position.copy(magHome);
        magnet.position.x -= slide * CHANGEOVER.magnetTravelMm * 0.001;
        // Withdraw completely before lifting. Even the lowest possible rod
        // position clears the bottom pole throughout the replacement.
        magnet.position.y += T.MathUtils.smoothstep(slide, 0.84, 1) * CHANGEOVER.magnetLiftMm * 0.001;
        magnet.rotation.x = angle;
        // Keep the pole badges on the bend, clear of both end labels over
        // the whole horizontal stroke, including diagonal dragging.
        this.n.set(
          magnet.position.x - 0.04,
          magnet.position.y + 0.025 * Math.cos(angle),
          -0.008 + 0.025 * Math.sin(angle),
        );
        this.s.set(
          magnet.position.x - 0.04,
          magnet.position.y - 0.025 * Math.cos(angle),
          -0.008 - 0.025 * Math.sin(angle),
        );
        moved = true;
      }
      if (lastNeedle !== p.pointerDeg) {
        lastNeedle = p.pointerDeg;
        pointer.quaternion.setFromAxisAngle(meterAxis, (-lastNeedle * Math.PI) / 180);
        moved = true;
      }
      if (lastLever !== p.switchAngle) {
        lastLever = p.switchAngle;
        lever.rotation.z = lastLever;
        moved = true;
      }
      if (moved) ctx.invalidateShadows();
      return moved;
    };
    this.syncVisuals(0, { morphValue: 0, showCurrent: true, showMagnet: true });
    ctx.requestRender(8);
  }

  private setDragAxis() {
    const p = this.p;
    const vertical = p.motion === 'along';
    this.ctx?.setDragHandle({
      hitbox: this.rodBox,
      componentId: 'rod',
      axisOrigin: s2t(-54, 8, 46),
      axisDir: vertical ? new T.Vector3(0, 1, 0) : new T.Vector3(1, 0, 0),
      minCoord: -p.halfStroke * 0.001,
      maxCoord: p.halfStroke * 0.001,
      secondaryAxis: p.motion === 'free' ? {
        axisDir: new T.Vector3(0, 1, 0),
        minCoord: -INDUCTION.halfStrokeZ * 0.001,
        maxCoord: INDUCTION.halfStrokeZ * 0.001,
      } : undefined,
      onStart: () => p.startDrag(),
      onChange: (t, u) => p.drag(t, u),
    });
  }

  updatePhysics(dt: number) {
    return this.p.update(dt);
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    this.active = this.refresh?.() ?? false;
    this.overlays.sync(this.p, opts, this.bow);
    return this.active;
  }
  syncDiagram(svg: SVGSVGElement) {
    if (this.diagram !== svg || !svg.firstChild) {
      this.diagram = svg;
      this.draw = createDiagram(svg);
    }
    this.draw!(this.p);
  }
  getTelemetry(): ExperimentTelemetry {
    const p = this.p;
    const current = Math.abs(p.currentUA) >= 0.005;
    const horizontal = p.vx ? (p.vx > 0 ? '右' : '左') : '';
    const vertical = p.vz ? (p.vz > 0 ? '上' : '下') : '';
    const direction = '向' + horizontal + vertical;
    const speed = p.velocity.toFixed(1);
    return {
      pills: [
        {
          text: !p.closed
            ? '回路断开'
            : current
              ? '电流 ' + (p.currentUA > 0 ? '+' : '') + p.currentUA.toFixed(2) + ' μA'
              : '电流 0',
          dotClass: current ? 'on-current' : '',
        },
        {
          text: p.exchanging ? '更换磁极' : !p.field ? '无磁场' : '磁场 ' + (p.flipped ? '↑' : '↓'),
          dotClass: p.field ? 'on-magnet' : '',
        },
        {
          text: p.exchanging ? '暂停读数' : !p.velocity ? '棒静止' : direction + ' ' + speed + ' mm/s',
          dotClass: p.velocity ? 'on-contact' : '',
        },
      ],
      activeStage: p.stage,
      caption: p.caption,
      playing: p.playing,
      switchClosed: p.switchClosed,
      simSpeed: p.simSpeed,
      showPoleBadges: p.field > 0 && !p.exchanging,
      hasActiveVisuals: this.active,
      faultId: p.fault,
      actionStates: {
        free: { label: '自由', active: p.motion === 'free' },
        across: { label: '左右', active: p.motion === 'across' },
        along: { label: '上下', active: p.motion === 'along' },
        'flip-magnet': { label: p.flipped ? '磁极 上S下N' : '磁极 上N下S', active: p.flipped },
      },
      sliderStates: {
        drive: { value: p.drive, readout: (p.drive / 4).toFixed(3) + ' Hz' },
        field: {
          value: p.field,
          readout: p.field ? Math.round(Math.abs(p.bTesla) * 1000) + ' mT' : '移走磁体',
        },
      },
    };
  }

  triggerAction(id: string) {
    if (id === 'free' || id === 'across' || id === 'along') {
      this.p.setMotion(id);
      this.setDragAxis();
    } else if (id === 'flip-magnet') {
      this.p.flip();
      this.sound.playFlipThud(this.p.simSpeed);
    }
    this.ctx?.requestRender(8);
  }
  setFault(id: string) {
    this.p.setFault(id);
  }
  setSliderValue(id: string, value: number) {
    this.p.setSlider(id, value);
  }
  setSpeed(speed: number) {
    this.p.setSpeed(speed);
  }
  setPlaying(playing: boolean) {
    this.p.setPlaying(playing);
  }
  togglePlay() {
    this.setPlaying(!this.p.playing);
  }
  triggerSingleStep() {
    this.p.singleStep();
  }
  toggleSwitch() {
    this.p.toggleSwitch();
    this.sound.playContactTick(false, this.p.simSpeed);
  }
  reset() {
    this.p.reset();
    this.setDragAxis();
    this.ctx?.requestRender(8);
  }
  setAudioEnabled(enabled: boolean) {
    this.sound.enabled = enabled;
  }
  unlockAudio() {
    this.sound.unlock();
  }
  getAudioPitchMultiplier(speed: number) {
    return this.sound.getPitchMultiplier(speed);
  }

  getComponentFocusPose(id: string): CameraPose | null {
    const target = id === 'switch_s' ? 'switch' : id === 'magnet' ? 'rod' : id === 'wire' ? 'overview' : id;
    return this.meta.cameraPresets.find(c => c.id === target) ?? null;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (selected) this.selected = id;
    else this.highlighted = id;
    const active = this.selected ?? this.highlighted;
    for (const [key, meshes] of this.groups)
      for (const mesh of meshes) {
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (!(mat instanceof T.MeshStandardMaterial)) continue;
          mat.emissive.setHex(0x0071e3);
          mat.emissiveIntensity = key === active ? 0.24 : 0;
        }
      }
  }
  getDebugApi() {
    const p = this.p;
    return {
      physics: p,
      getState: () => ({
        switchClosed: p.switchClosed,
        closed: p.closed,
        playing: p.playing,
        stage: p.stage,
        motion: p.motion,
        x: p.x,
        z: p.z,
        vx: p.vx,
        vz: p.vz,
        bTesla: p.bTesla,
        emfMv: p.emfMv,
        currentUA: p.currentUA,
        pointerDeg: p.pointerDeg,
        fault: p.fault,
      }),
    };
  }
  dispose() {
    this.sound.dispose();
    if (this.model) {
      this.model.removeFromParent();
      this.ctx?.disposeGltf(this.model);
    }
    for (const box of [this.rodBox, this.leverBox]) {
      box.removeFromParent();
      box.geometry.dispose();
      box.material.dispose();
    }
    this.overlays.root.removeFromParent();
    this.overlays.dispose();
    this.ctx?.setLabels([]);
    this.ctx?.setDragHandle(null);
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setPickableMeshes([], () => null);
    this.groups.clear();
    this.ctx = this.model = this.diagram = this.draw = this.refresh = undefined;
  }
}

export function createElectromagneticInductionExperiment(): ExperimentModule {
  return new ElectromagneticInduction();
}
