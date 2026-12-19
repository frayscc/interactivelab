import * as T from 'three';
import type {
  CameraPose,
  ExperimentMeta,
  ExperimentModule,
  ExperimentTelemetry,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { AmpereForceAudio } from '../ampere-force/audio';
import { AMPERE_DIMENSIONS as D, s2t } from '../ampere-force/topology';
import { makeDiagram } from './diagram';
import { CurrentFlow } from './flow';
import { OhmBench, type Mode } from './physics';

const tilt = (27 * Math.PI) / 180;
const dialAxis = new T.Vector3(0, Math.cos(tilt), Math.sin(tilt));
const fullScale = (-92 * Math.PI) / 180;
const overview: CameraPose = { pos: [0.044, 0.307, 0.286], target: [0, 0.024, -0.006] };
const both: CameraPose = { pos: [-0.048, 0.226, 0.059], target: [-0.048, 0.043, -0.035] };
const slide: CameraPose = { pos: [0.035, 0.103, 0.142], target: [0.018, 0.027, 0.048] };
const load: CameraPose = { pos: [-0.083, 0.111, 0.123], target: [-0.083, 0.022, 0.044] };
function dial(x: number): CameraPose {
  return { pos: [x, 0.143, 0.012], target: [x, 0.043, -0.039] };
}

function benchMeta(id: Mode): ExperimentMeta {
  const fixedU = id === 'current-resistance';
  return {
    id,
    grade: '初中物理',
    chapter: '欧姆定律',
    title: fixedU ? '电流与电阻的关系' : '电流与电压的关系',
    subtitle: fixedU
      ? '更换电阻，保持电阻两端电压为 1.50 V，探究电流与电阻的关系'
      : '保持定值电阻为 10 Ω，调节滑动变阻器，探究电流与电压的关系',
    modelUrl: './models/' + id + '.glb',
    defaultSpeed: 1,
    overviewBounds: [0.19, 0.94],
    switchLabelPrefix: '开关 S',
    faults: [
      { id: 'normal', label: '正常' },
      { id: 'broken', label: '干路导线断路' },
      { id: 'volt-open', label: '电压表支路断路' },
    ],
    extraActions: fixedU
      ? [
          { id: 'replace', label: '换电阻', title: '断开开关，换上下一只电阻并把滑片拨回最大阻值' },
          { id: 'balance', label: '调至 1.5 V', title: '辅助调节滑片，让定值电阻两端电压回到 1.50 V' },
        ]
      : [],
    extraSliders: [
      {
        id: 'rheostat',
        label: '滑动变阻器',
        reversed: true,
        min: 0,
        max: 50,
        step: 0.1,
        value: 50,
        title: '可直接拖动实物滑片。向右移，接入电路的阻值变小。',
      },
    ],
    cameraPresets: [
      { id: 'overview', label: '全景', ...overview },
      { id: 'meters', label: '读表', ...both },
      { id: 'rheostat', label: '滑片', ...slide },
      { id: 'load', label: '电阻', ...load },
    ],
    pipTargets: [
      { id: 'current', tabLabel: '电流表', title: '电流表 · 0.6 A 量程', zoom: '3.6×', ...dial(-0.006) },
      { id: 'voltage', tabLabel: '电压表', title: '电压表 · 3 V 量程', zoom: '3.6×', ...dial(-0.09) },
      { id: 'rheostat', tabLabel: '滑片', title: '滑动变阻器', zoom: '3.0×', ...slide },
    ],
    stages: [
      { index: 0, label: fixedU ? '选择电阻' : '检查电路' },
      { index: 1, label: '闭合开关' },
      { index: 2, label: fixedU ? '调回 1.50 V' : '移动滑片' },
      { index: 3, label: '记录读数' },
    ],
  };
}

const components: Record<string, string> = {
  realistic_switch: 'switch_s',
  switch_lever: 'switch_s',
  realistic_current: 'current',
  moving_current: 'current',
  realistic_voltage: 'voltage',
  moving_voltage: 'voltage',
  realistic_load: 'load',
  realistic_cells: 'battery',
  realistic_battery: 'battery',
  realistic_rheostat: 'rheostat',
  rheostat_wiper: 'rheostat',
  realistic_wiring: 'wire',
};

function hitbox(size: [number, number, number], centre: T.Vector3) {
  const mesh = new T.Mesh(new T.BoxGeometry(...size), new T.MeshBasicMaterial({ visible: false }));
  mesh.position.copy(centre);
  return mesh;
}

export class OhmExperiment implements ExperimentModule {
  readonly meta: ExperimentMeta;
  private readonly p: OhmBench;
  private readonly sound = new AmpereForceAudio();
  private readonly flow = new CurrentFlow();
  private readonly leverBox = hitbox([0.056, 0.036, 0.032], s2t(86, -22, 31));
  private readonly knobBox = hitbox([0.02, 0.022, 0.02], s2t(D.xRhC, D.yRhC, D.zRhRod));
  private readonly groups = new Map<string, T.Mesh[]>();
  private readonly labelV = s2t(-90, 64, 64);
  private readonly labelA = s2t(-6, 64, 64);
  private selected: string | null = null;
  private hover: string | null = null;
  private ctx?: StageHostContext;
  private model?: T.Group;
  private refresh?: () => boolean;
  private diagram?: SVGSVGElement;
  private draw?: ReturnType<typeof makeDiagram>;
  private active = false;

  constructor(mode: Mode) {
    this.p = new OhmBench(mode);
    this.meta = benchMeta(mode);
  }

  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    const node = (name: string) => {
      const item = model.getObjectByName(name);
      if (!item) throw Error(this.meta.id + ' missing ' + name);
      return item;
    };
    const lever = node('switch_lever');
    const wiper = node('rheostat_wiper');
    const symbolicWiper = node('schem_rheostat_wiper');
    const ammeter = node('moving_current');
    const voltmeter = node('moving_voltage');
    const atlas = (node('load_value') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>).material.map!;
    const byMesh = new Map<T.Object3D, string>();
    const pickable: T.Mesh[] = [];
    for (const root of model.children) {
      const id = components[root.name];
      const cache = new Map<T.Material, T.Material>();
      const surfaces = this.groups.get(id) ?? [];
      if (id) this.groups.set(id, surfaces);
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return;
        const isolate = (mat: T.Material) => {
          if (!cache.has(mat)) cache.set(mat, mat.clone());
          return cache.get(mat)!;
        };
        o.castShadow = o.receiveShadow = !o.name.endsWith('_pane');
        if (!id) return;
        o.material = Array.isArray(o.material) ? o.material.map(isolate) : isolate(o.material);
        surfaces.push(o);
        byMesh.set(o, id);
        pickable.push(o);
      });
    }
    ctx.scene.add(model, this.flow.mesh, this.knobBox, this.leverBox);
    const real = model.children.filter((n) => n.name.startsWith('realistic_'));
    const schematic = model.children.filter((n) => n.name.startsWith('schem'));
    ctx.registerFadeBuckets([...real, wiper, ammeter, voltmeter], schematic, 0);
    ctx.useClassroomStudio(model, [wiper, symbolicWiper, ammeter, voltmeter, lever], []);
    ctx.setPickableMeshes(pickable, (mesh) => byMesh.get(mesh) ?? null);
    ctx.setSwitchHitbox(this.leverBox);
    ctx.setDragHandle({
      hitbox: this.knobBox,
      componentId: 'rheostat',
      axisOrigin: s2t(D.xRhC, D.yRhC, D.zRhRod),
      axisDir: new T.Vector3(1, 0, 0),
      minCoord: -D.wiperHalfTravelMm * 0.001,
      maxCoord: D.wiperHalfTravelMm * 0.001,
      onChange: (t) => {
        this.p.setRheostat((1 - t) * 50, true);
        ctx.requestRender(3);
      },
    });
    ctx.setLabels([
      { id: 'V', componentId: 'voltage', text: '电压表 V', pos: this.labelV, type: 'part' },
      { id: 'A', componentId: 'current', text: '电流表 A', pos: this.labelA, type: 'part' },
      { id: 'R', componentId: 'load', text: '定值电阻 R', pos: s2t(-83, -43, 35), type: 'part' },
      { id: 'P', componentId: 'rheostat', text: '滑动变阻器', pos: s2t(18, -48, 42), type: 'part' },
      { id: 'S', componentId: 'switch_s', text: '开关 S', pos: s2t(84, -22, 38), type: 'part' },
      { id: 'E', componentId: 'battery', text: '电源 3 V', pos: s2t(78, 38, 34), type: 'part' },
    ]);
    let lastR = NaN,
      lastA = NaN,
      lastV = NaN,
      lastBlade = NaN,
      lastLabel = NaN;
    this.refresh = () => {
      const p = this.p;
      let moved = false;
      if (p.rheostat !== lastR) {
        lastR = p.rheostat;
        wiper.position.x = symbolicWiper.position.x = this.knobBox.position.x = p.wiperX * 0.001;
        moved = true;
      }
      if (p.switchAngle !== lastBlade) {
        lastBlade = lever.rotation.z = p.switchAngle;
        moved = true;
      }
      if (lastA !== p.ammeter.deflection || lastV !== p.voltmeter.deflection) {
        lastA = p.ammeter.deflection;
        lastV = p.voltmeter.deflection;
        ammeter.quaternion.setFromAxisAngle(dialAxis, fullScale * lastA);
        voltmeter.quaternion.setFromAxisAngle(dialAxis, fullScale * lastV);
        moved = true;
      }
      if (lastLabel !== p.loadIndex) {
        lastLabel = p.loadIndex;
        if (p.constantVoltage) atlas.offset.y = p.loadIndex / 5;
        moved = true;
      }
      if (moved) ctx.invalidateShadows();
      return moved;
    };
    this.refresh();
    ctx.requestRender(8);
  }

  updatePhysics(dt: number) {
    return this.p.update(dt);
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    const moved = this.refresh?.() ?? false;
    const schematic = opts.morphValue > 0.55;
    this.labelV.set(-0.09, schematic ? 0.03 : 0.064, schematic ? -0.049 : -0.064);
    this.labelA.set(-0.006, this.labelV.y, this.labelV.z);
    this.active = this.flow.sync(this.p, schematic, opts.showCurrent) || moved;
    return this.active;
  }
  syncDiagram(svg: SVGSVGElement) {
    if (this.diagram !== svg || !svg.firstChild) {
      this.diagram = svg;
      this.draw = makeDiagram(svg);
    }
    this.draw!(this.p);
  }
  getReading() {
    return this.p.reading();
  }
  getTelemetry(): ExperimentTelemetry {
    const p = this.p;
    return {
      pills: [
        { text: 'I  ' + (p.ammeter.deflection * 0.6).toFixed(3) + ' A', dotClass: p.closed ? 'on-current' : '' },
        {
          text: 'U  ' + (p.voltmeter.deflection * 3).toFixed(2) + ' V',
          dotClass: p.meterVoltage ? 'on-contact' : '',
        },
        { text: 'R  ' + p.resistance + ' Ω', dotClass: '' },
      ],
      activeStage: p.stage,
      caption: p.caption,
      playing: p.playing,
      switchClosed: p.switchClosed,
      simSpeed: p.simSpeed,
      showPoleBadges: false,
      hasActiveVisuals: this.active,
      faultId: p.fault,
      actionStates: p.constantVoltage
        ? {
            replace: { label: '换电阻 · ' + p.resistance + ' Ω', active: false },
            balance: { label: '调至 1.5 V', active: p.closed && p.balanced && p.fault === 'normal' },
          }
        : {},
      sliderStates: { rheostat: { value: p.rheostat, readout: p.rheostat.toFixed(1) + ' Ω' } },
    };
  }
  toggleSwitch() {
    this.p.toggleSwitch();
    this.sound.playContactTick(false, this.p.simSpeed);
  }
  setPlaying(run: boolean) {
    this.p.setPlaying(run);
  }
  togglePlay() {
    this.setPlaying(!this.p.playing);
  }
  triggerSingleStep() {
    this.p.singleStep();
  }
  triggerAction(id: string) {
    if (!this.p.constantVoltage) return;
    if (id === 'replace') {
      this.p.replace();
      this.sound.playFlipThud(this.p.simSpeed);
    }
    if (id === 'balance') this.p.balance();
    this.ctx?.requestRender(4);
  }
  setSliderValue(id: string, value: number) {
    if (id === 'rheostat') this.p.setRheostat(value);
  }
  setFault(id: string) {
    this.p.setFault(id);
  }
  setSpeed(speed: number) {
    this.p.setSpeed(speed);
  }
  reset() {
    this.p.reset();
    this.ctx?.requestRender(4);
  }
  setAudioEnabled(enable: boolean) {
    this.sound.enabled = enable;
  }
  unlockAudio() {
    this.sound.unlock();
  }
  getAudioPitchMultiplier(speed: number) {
    return this.sound.getPitchMultiplier(speed);
  }
  getComponentFocusPose(id: string): CameraPose | null {
    if (id === 'voltage') return dial(-0.09);
    if (id === 'current') return dial(-0.006);
    if (id === 'load') return load;
    if (id === 'rheostat') return slide;
    if (id === 'switch_s') return { pos: [0.108, 0.124, 0.101], target: [0.084, 0.026, 0.022] };
    return overview;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (selected) this.selected = id;
    else this.hover = id;
    const active = this.selected ?? this.hover;
    for (const [key, meshes] of this.groups) {
      for (const mesh of meshes) {
        const m = mesh.material;
        if (!(m instanceof T.MeshStandardMaterial) || m.transparent) continue;
        m.emissive.setHex(0x0071e3);
        m.emissiveIntensity = key === active ? 0.18 : 0;
      }
    }
  }
  getDebugApi() {
    const p = this.p;
    return {
      physics: p,
      getState: () => ({
        ...p.reading(),
        rheostat: p.rheostat,
        angleA: p.ammeter.deflection * 92,
        angleV: p.voltmeter.deflection * 92,
        stage: p.stage,
        closed: p.closed,
        switchClosed: p.switchClosed,
        playing: p.playing,
        fault: p.fault,
      }),
    };
  }
  dispose() {
    this.sound.dispose();
    this.flow.dispose();
    if (this.model) {
      this.model.removeFromParent();
      this.ctx?.disposeGltf(this.model);
    }
    for (const box of [this.leverBox, this.knobBox]) {
      box.removeFromParent();
      box.geometry.dispose();
      box.material.dispose();
    }
    this.ctx?.setLabels([]);
    this.ctx?.setDragHandle(null);
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setPickableMeshes([], () => null);
    this.groups.clear();
    this.ctx = this.model = this.diagram = this.draw = this.refresh = undefined;
  }
}
