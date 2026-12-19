import * as T from 'three';
import { AudioSynthBase } from '../../core/AudioSynth';
import type {
  CameraPose,
  ExperimentMeta,
  ExperimentModule,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { s2t } from '../ampere-force/topology';
import { createDiagram } from './diagram';
import { JouleFlow } from './overlays';
import { JoulePhysics, KIT, type JouleMode } from './physics';

function metaFor(mode: JouleMode): ExperimentMeta {
  const parallel = mode === 'current';
  return {
    id: 'joule-' + mode,
    title: parallel ? '电热与电流的关系' : '电热与电阻的关系',
    chapter: '电功率',
    subtitle: parallel
      ? '两罐电阻相等，用并联支路改变通过右罐的电流'
      : '串联两只电阻，比较等时通电时两支 U 形管的液面差',
    grade: '初中物理',
    modelUrl: './models/joule-' + mode + '.glb',
    defaultSpeed: 1,
    overviewBounds: [0.18, 0.93],
    switchLabelPrefix: '开关 S',
    faults: [
      { id: 'normal', label: '正常' },
      { id: 'broken', label: '干路导线断路' },
      { id: 'vent', label: '右罐漏气' },
      ...(parallel ? [{ id: 'shunt-open', label: '外接电阻断路' }] : []),
    ],
    cameraPresets: [
      { id: 'overview', label: '全景', pos: [0.036, 0.185, 0.383], target: [0, 0.057, 0] },
      { id: 'scale', label: '液面差', pos: [0, 0.078, 0.211], target: [0, 0.078, -0.025] },
      { id: 'heaters', label: '电阻丝', pos: [-0.003, 0.07, 0.214], target: [0, 0.054, -0.008] },
      parallel
        ? { id: 'shunt', label: '并联支路', pos: [0.119, 0.18, 0.185], target: [0.067, 0.058, 0.012] }
        : { id: 'circuit', label: '串联回路', pos: [0, 0.406, 0.093], target: [0, 0.04, -0.004] },
    ],
    pipTargets: [
      {
        id: 'scale',
        tabLabel: '液面差',
        title: '平视两支 U 形管',
        zoom: '2.4×',
        pos: [0, 0.078, 0.154],
        target: [0, 0.078, -0.025],
      },
      {
        id: 'heaters',
        tabLabel: '电阻丝',
        title: '两罐中的电阻丝',
        zoom: '2.1×',
        pos: [0, 0.056, 0.207],
        target: [0, 0.056, -0.008],
      },
      ...(parallel
        ? [
            {
              id: 'shunt',
              tabLabel: '罐外',
              title: '罐外分流电阻',
              zoom: '3.2×',
              pos: [0.068, 0.131, 0.094],
              target: [0.068, 0.026, 0.033],
            } as const,
          ]
        : []),
    ],
    stages: [
      { index: 0, label: '比较电流' },
      { index: 1, label: '观察液面' },
      { index: 2, label: '比较电热' },
      { index: 3, label: '等时结论' },
    ],
  };
}

const components: Record<string, string> = {
  shared_heaters: 'heaters',
  shared_jars: 'heaters',
  shared_scale: 'scale',
  shared_shunt: 'shunt',
  realistic_switch: 'switch_s',
  switch_lever: 'switch_s',
  realistic_battery: 'battery',
  realistic_wiring: 'wire',
};

export class JouleExperiment implements ExperimentModule {
  readonly meta: ExperimentMeta;
  private readonly p: JoulePhysics;
  private readonly audio = new AudioSynthBase();
  private readonly flow = new JouleFlow();
  private readonly leverBox = new T.Mesh(
    new T.BoxGeometry(0.056, 0.042, 0.021),
    new T.MeshBasicMaterial({ visible: false }),
  );
  private readonly groups = new Map<string, T.Mesh[]>();
  private model?: T.Group;
  private ctx?: StageHostContext;
  private refresh?: () => boolean;
  private diagram?: SVGSVGElement;
  private draw?: () => void;
  private selected: string | null = null;
  private hovered: string | null = null;
  private active = false;

  constructor(mode: JouleMode) {
    this.meta = metaFor(mode);
    this.p = new JoulePhysics(mode);
  }

  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    const node = (name: string) => {
      const root = model.getObjectByName(name);
      if (!root) throw new Error(this.meta.id + ' missing ' + name);
      return root;
    };
    const lever = node('switch_lever');
    const arms = ['left_air', 'left_open', 'right_air', 'right_open'].map(name => node('moving_' + name));
    const byMesh = new Map<T.Object3D, string>();
    const copies = new Map<string, Map<T.Material, T.Material>>();
    for (const root of model.children) {
      const id = components[root.name] ?? (root.name.startsWith('moving_') ? 'scale' : undefined);
      root.traverse(mesh => {
        if (!(mesh instanceof T.Mesh)) return;
        const transparent = root.name === 'shared_glass';
        mesh.castShadow = mesh.receiveShadow = !transparent;
        if (transparent) {
          mesh.material.depthWrite = false;
          return;
        }
        if (!id) return;
        byMesh.set(mesh, id);
        const bucket = this.groups.get(id) ?? [];
        bucket.push(mesh);
        this.groups.set(id, bucket);
        const copy = (m: T.Material) => {
          const cache = copies.get(id) ?? new Map<T.Material, T.Material>();
          copies.set(id, cache);
          if (!cache.has(m)) cache.set(m, m.clone());
          return cache.get(m)!;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copy) : copy(mesh.material);
      });
    }
    this.leverBox.position.copy(s2t(99, -61, 35));
    ctx.scene.add(model, this.flow.mesh, this.leverBox);
    ctx.registerFadeBuckets(
      model.children.filter(o => o.name.startsWith('realistic_')),
      [node('schematic_only')],
      0,
    );
    ctx.useClassroomStudio(
      model,
      [lever, ...arms, node('shared_glass')],
      ['feed_rods', 'heater_left', 'heater_right'],
    );
    ctx.setPickableMeshes([...this.groups.values()].flat(), o => byMesh.get(o) ?? null);
    ctx.setSwitchHitbox(this.leverBox);

    const p = this.p;
    const labels: LabelDef[] = [
      { id: 'L', text: '左罐 · 5 Ω', componentId: 'heaters', pos: s2t(-67, 8, 68), type: 'part' },
      {
        id: 'R',
        text: '右罐 · ' + p.rightOhm + ' Ω',
        componentId: 'heaters',
        pos: s2t(67, 8, 68),
        type: 'part',
      },
      { id: 'U', text: 'U 形管', componentId: 'scale', pos: s2t(0, 25, 118), type: 'part' },
      { id: 'S', text: '开关 S', componentId: 'switch_s', pos: s2t(110, -49, 47), type: 'part' },
      { id: 'V', text: '电源 3 V', componentId: 'battery', pos: s2t(-100, -35, 33), type: 'part' },
    ];
    if (p.parallel)
      labels.push({ id: 'P', text: '罐外 · 5 Ω', componentId: 'shunt', pos: s2t(68, -33, 38), type: 'part' });
    ctx.setLabels(labels);
    let lastLever = NaN;
    let lastElapsed = NaN;
    let lastFault = '';
    this.refresh = () => {
      if (lastLever === p.switchAngle && lastElapsed === p.elapsed && lastFault === p.fault) return false;
      lastLever = lever.rotation.z = p.switchAngle;
      lastFault = p.fault;
      lastElapsed = p.elapsed;
      const left = p.riseLeft / (KIT.zeroMm - KIT.bendMm);
      const right = p.riseRight / (KIT.zeroMm - KIT.bendMm);
      arms[0].scale.y = 1 - left;
      arms[1].scale.y = 1 + left;
      arms[2].scale.y = 1 - right;
      arms[3].scale.y = 1 + right;
      ctx.invalidateShadows();
      return true;
    };
    this.refresh();
    ctx.requestRender(6);
  }

  updatePhysics(dt: number) {
    const wasClosed = this.p.switchAngle === 0;
    const moved = this.p.update(dt);
    if (wasClosed !== (this.p.switchAngle === 0)) this.audio.playContactTick(false, this.p.simSpeed);
    return moved;
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    this.active = this.refresh?.() ?? false;
    this.flow.sync(this.p, opts);
    return this.active;
  }
  syncDiagram(svg: SVGSVGElement) {
    if (this.diagram !== svg || !svg.firstChild) {
      this.diagram = svg;
      this.draw = createDiagram(svg, this.p);
    }
    this.draw!();
  }

  getTelemetry(): ExperimentTelemetry {
    const p = this.p;
    return {
      pills: [
        { text: '通电 ' + p.elapsed.toFixed(1) + ' s', dotClass: p.closed ? 'on-current' : '' },
        { text: '左罐 ' + p.heatLeft.toFixed(2) + ' J', dotClass: p.heatLeft ? 'on-contact' : '' },
        { text: '右罐 ' + p.heatRight.toFixed(2) + ' J', dotClass: p.heatRight ? 'on-contact' : '' },
      ],
      activeStage: p.stage,
      caption: p.caption,
      playing: p.playing,
      switchClosed: p.switchClosed,
      simSpeed: p.simSpeed,
      showPoleBadges: false,
      hasActiveVisuals: this.active,
      faultId: p.fault,
    };
  }

  setPlaying(playing: boolean) {
    this.p.setPlaying(playing);
  }
  togglePlay() {
    this.setPlaying(!this.p.playing);
  }
  toggleSwitch() {
    this.p.toggleSwitch();
  }
  triggerSingleStep() {
    this.p.singleStep();
  }
  reset() {
    this.p.reset();
  }
  setSpeed(speed: number) {
    this.p.setSpeed(speed);
  }
  setFault(id: string) {
    this.p.setFault(id);
  }
  setAudioEnabled(enabled: boolean) {
    this.audio.enabled = enabled;
  }
  unlockAudio() {
    this.audio.unlock();
  }
  getAudioPitchMultiplier(speed: number) {
    return this.audio.getPitchMultiplier(speed);
  }

  getComponentFocusPose(id: string): CameraPose | null {
    if (id === 'switch_s') return { pos: [0.119, 0.118, 0.16], target: [0.098, 0.028, 0.061] };
    if (id === 'battery') return { pos: [-0.084, 0.155, 0.133], target: [-0.092, 0.021, 0.04] };
    return this.meta.cameraPresets.find(c => c.id === (id === 'wire' ? 'overview' : id)) ?? null;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (selected) this.selected = id;
    else this.hovered = id;
    for (const [component, meshes] of this.groups) {
      for (const mesh of meshes) {
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (!(mat instanceof T.MeshStandardMaterial)) continue;
          mat.emissive.setHex(0x0071e3);
          mat.emissiveIntensity = component === (this.selected ?? this.hovered) ? 0.23 : 0;
        }
      }
    }
  }
  getDebugApi() {
    const p = this.p;
    return {
      physics: p,
      getState: () => ({
        mode: p.mode,
        stage: p.stage,
        playing: p.playing,
        complete: p.complete,
        fault: p.fault,
        switchClosed: p.switchClosed,
        closed: p.closed,
        elapsed: p.elapsed,
        switchAngle: p.switchAngle,
        currentLeft: p.currentLeft,
        currentRight: p.currentRight,
        currentShunt: p.currentShunt,
        heatLeft: p.heatLeft,
        heatRight: p.heatRight,
        heatShunt: p.heatShunt,
        riseLeft: p.riseLeft,
        riseRight: p.riseRight,
        arrows: this.flow.mesh.visible ? this.flow.mesh.count : 0,
      }),
    };
  }
  dispose() {
    this.flow.dispose();
    this.audio.dispose();
    this.leverBox.removeFromParent();
    this.leverBox.geometry.dispose();
    this.leverBox.material.dispose();
    if (this.model) {
      this.model.removeFromParent();
      this.ctx?.disposeGltf(this.model);
    }
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setPickableMeshes([], () => null);
    this.ctx?.setLabels([]);
    this.groups.clear();
    this.refresh = this.diagram = this.draw = this.ctx = this.model = undefined;
  }
}
