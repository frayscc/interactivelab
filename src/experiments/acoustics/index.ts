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
import { AcousticPhysics, type AudioExperimentId } from './physics';
import { AcousticDiagram } from './diagram';
import { AcousticAudio } from './audio';
import { SignalScope } from './scope';
import { AcousticOverlays, mm } from './overlays';
import { Flexure } from './motion';

const axis = (mic: boolean) => (mic ? -16 : -72);

export function acousticMeta(id: AudioExperimentId): Omit<ExperimentMeta, 'title'> {
  const mic = id === 'dynamic-microphone';
  const cx = axis(mic) / 1000;
  const source = mic ? '小音箱' : '随身听';
  const cut = {
    id: 'coil',
    label: '音圈剖面',
    pos: [cx + (mic ? 0.041 : 0.006), 0.091, 0.124],
    target: [cx + 0.011, 0.078, -0.013],
    morph: 1,
  } as const;
  const screen = {
    id: 'scope',
    label: '波形',
    pos: [0.08, 0.161, 0.084],
    target: [0.08, 0.029, 0.057],
  } as const;
  return {
    id,
    grade: '初中物理',
    chapter: '电与磁',
    subtitle: mic ? '声波带动线圈振动，切割磁感线产生感应电压' : '交变电流驱动音圈和纸盆往复振动',
    modelUrl: './models/' + id + '.glb',
    defaultSpeed: 1,
    overviewBounds: mic ? [0.106, 1.017] : [0.137, 1.025],
    switchLabels: ['开启' + source, '关闭' + source],
    cameraPresets: [
      {
        id: 'overview',
        label: '全景',
        morph: 0,
        pos: mic ? [-0.225, 0.256, 0.332] : [0.191, 0.295, 0.33],
        target: [0, 0.043, 0],
      },
      cut,
      {
        id: 'driver',
        morph: 0,
        label: mic ? '拾音头' : '纸盆',
        pos: mic ? [0.052, 0.124, 0.103] : [0.176, 0.138, 0.095],
        target: mic ? [-0.012, 0.078, -0.013] : [-0.038, 0.078, -0.013],
      },
      {
        id: 'source',
        label: source,
        morph: 0,
        pos: mic ? [-0.101, 0.173, 0.155] : [0.079, 0.214, 0.053],
        target: mic ? [0.061, 0.076, -0.013] : [0.069, 0.031, -0.024],
      },
      screen,
    ],
    pipTargets: [
      {
        id: 'driver',
        tabLabel: mic ? '膜片' : '纸盆',
        title: mic ? '拾音头与膜片' : '纸盆与折环',
        zoom: '2.5×',
        pos: mic ? [0.046, 0.113, 0.066] : [0.118, 0.106, 0.052],
        target: mic ? [-0.006, 0.078, -0.013] : [-0.043, 0.078, -0.013],
      },
      {
        id: 'coil',
        tabLabel: '音圈',
        title: '切换 3D 原理查看音圈',
        zoom: '4.5×',
        pos: [cx, 0.081, 0.076],
        target: [cx, 0.078, -0.013],
      },
      {
        id: 'scope',
        tabLabel: '波形',
        title: mic ? '膜片位移与感应电压' : '纸盆位移与驱动电流',
        zoom: '3.4×',
        pos: [0.08, 0.154, 0.074],
        target: [0.08, 0.029, 0.057],
      },
    ],
    extraActions: [
      { id: 'pitch', label: '音乐', title: '依次切换音乐、220 Hz 和 440 Hz 纯音' },
      { id: 'amplitude', label: '强信号', title: '切换输入强弱，比较振幅与响度' },
      ...(mic ? [] : [{ id: 'drive', label: '交流驱动', title: '换用直流，观察纸盆能否持续发声' }]),
    ],
    stages: ['向外振动', '外端换向', '向内振动', '内端换向', '连续振动'].map((label, index) => ({
      label,
      index,
    })),
    faults: [
      { id: 'normal', label: '正常' },
      { id: 'open', label: '引线断开' },
      { id: 'blocked', label: mic ? '膜片卡住' : '纸盆卡住' },
      { id: 'weak-field', label: '磁体失磁' },
    ],
  };
}

type Surface = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
function component(mesh: T.Mesh): string | null {
  const group = mesh.parent?.name;
  if (group === 'realistic_handle') return 'driver';
  if (
    group === 'moving_coil' ||
    group === 'moving_suspension' ||
    group === 'realistic_grille' ||
    group === 'realistic_basket'
  )
    return 'driver';
  if (group === 'shared_magnet' || group === 'realistic_magnet_cover') return 'coil';
  if (group === 'moving_key') return 'switch_s';
  if (group === 'moving_gain') return 'volume';
  if (group === 'shared_console' || group === 'shared_terminals') return 'scope';
  if (
    group === 'shared_source' ||
    group === 'shared_player' ||
    group === 'moving_source_cone' ||
    group?.startsWith('moving_reel_')
  )
    return 'source';
  return null;
}

export class AcousticExperiment implements ExperimentModule {
  private readonly physics: AcousticPhysics;
  private readonly audio = new AcousticAudio();
  private readonly diagram = new AcousticDiagram();
  private readonly overlays: AcousticOverlays;
  private readonly flex: Flexure[] = [];
  private readonly pickables: Surface[] = [];
  private readonly onVisibility = () => this.audio.follow(this.physics);
  private ctx?: StageHostContext;
  private model?: T.Group;
  private scope?: SignalScope;
  private carrier!: T.Object3D;
  private key!: T.Object3D;
  private gain!: T.Object3D;
  private reels?: [T.Object3D, T.Object3D];
  private sourceCone?: T.Object3D;
  private coneRest = 0;
  private keyRest = 0;
  private carrierRest = 0;
  private lastDisplacement = NaN;
  private lastSwitch?: boolean;
  private lastLoud?: boolean;
  private changed = true;
  private lastMorph = -1;
  private exposed?: boolean;
  private lastCurrent?: boolean;
  private lastMagnet?: boolean;
  private highlighted: string | null = null;
  private selected = false;
  private readonly coilLabel: T.Vector3;
  private readonly membraneLabel: T.Vector3;

  constructor(readonly meta: ExperimentMeta) {
    const p = (this.physics = new AcousticPhysics(meta.id as AudioExperimentId));
    const cx = axis(p.microphone);
    this.overlays = new AcousticOverlays(cx, p.microphone);
    this.coilLabel = mm(cx, 1, 68);
    this.membraneLabel = mm(cx + (p.microphone ? 16 : 33), 5, p.microphone ? 104 : 114);
  }

  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    const mic = this.physics.microphone;
    const cx = axis(mic);
    const requireNode = (name: string) => {
      const node = model.getObjectByName(name);
      if (!node) throw Error(this.meta.id + ' missing ' + name);
      return node;
    };
    this.carrier = requireNode('moving_coil');
    this.carrierRest = this.carrier.position.x;
    this.key = requireNode('moving_key');
    this.keyRest = this.key.position.y;
    this.gain = requireNode('moving_gain');
    if (mic) {
      this.sourceCone = requireNode('moving_source_cone');
      this.coneRest = this.sourceCone.position.x;
    } else {
      this.reels = [requireNode('moving_reel_left'), requireNode('moving_reel_right')];
    }
    const realistic = model.children.filter((o) => o.name.startsWith('realistic_'));
    const moving = model.children.filter((o) => o.name.startsWith('moving_'));
    model.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      o.castShadow = o.receiveShadow = true;
      if (o.parent?.name === 'moving_window') {
        o.castShadow = false;
        o.material.depthWrite = false;
      }
      if (component(o)) {
        o.material = o.material.clone();
        this.pickables.push(o);
      }
      const group = o.parent?.name;
      if (group === 'moving_flex' || group === 'moving_suspension') {
        this.flex.push(new Flexure(o, cx, mic, group === 'moving_suspension'));
      }
    });
    this.scope = new SignalScope(requireNode('audio_display') as Surface);
    ctx.scene.add(model, this.overlays.root);
    ctx.registerFadeBuckets(realistic, [], 0);
    // Real-time shadows include the diaphragm and winding. No local probe
    // is needed inside the closed magnetic gap.
    ctx.useClassroomStudio(model, moving, []);
    ctx.setSwitchHitbox(requireNode('audio_button') as T.Mesh);
    ctx.setDragHandle(null);
    ctx.setPickableMeshes(this.pickables, (o) => component(o as T.Mesh));
    document.addEventListener('visibilitychange', this.onVisibility);
    this.refresh();
  }

  // Keep labels on visible surfaces. In particular, the steel screen and
  // the diaphragm are distinct parts and must not share the same label.
  private labelParts(exposed: boolean) {
    if (this.exposed === exposed) return;
    this.exposed = exposed;
    const mic = this.physics.microphone;
    const cx = axis(mic);
    const labels: LabelDef[] = [
      {
        id: 'screen',
        componentId: 'scope',
        type: 'part',
        text: mic ? '感应电压监测' : '功放与波形监测',
        pos: mm(79, -36, 38),
      },
      {
        id: 'source',
        componentId: 'source',
        type: 'part',
        text: mic ? '小音箱' : '磁带随身听',
        pos: mic ? mm(93, 22, 135) : mm(68, 66, 49),
      },
    ];
    if (!exposed && mic) {
      labels.push(
        { id: 'grille', componentId: 'driver', type: 'part', text: '金属网罩', pos: mm(-10, 13, 104) },
        { id: 'handle', componentId: 'driver', type: 'part', text: '手柄', pos: mm(-82, 13, 102) },
      );
    } else {
      labels.push(
        {
          id: 'driver',
          componentId: 'driver',
          type: 'part',
          text: mic ? '膜片' : '纸盆',
          pos: this.membraneLabel,
        },
        { id: 'magnet', componentId: 'coil', type: 'part', text: '永磁体', pos: mm(cx - 16, 13, 100) },
      );
    }
    if (exposed)
      labels.push(
        { id: 'winding', componentId: 'coil', type: 'part', text: '音圈', pos: this.coilLabel },
        { id: 'north', type: 'pole-n', text: 'N', pos: mm(cx, 13, 96) },
        { id: 'south', type: 'pole-s', text: 'S', pos: mm(cx - 9, 13, 78) },
      );
    this.ctx?.setLabels(labels);
  }

  updatePhysics(dt: number) {
    if (!this.physics.running || !this.physics.step(dt, this.audio.follow(this.physics))) return false;
    this.changed = true;
    return true;
  }

  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    const p = this.physics;
    if (
      !this.changed &&
      this.lastCurrent === opts.showCurrent &&
      this.lastMagnet === opts.showMagnet &&
      this.lastMorph === opts.morphValue
    )
      return false;
    this.labelParts(opts.morphValue > 0.18);
    this.lastMorph = opts.morphValue;
    this.lastCurrent = opts.showCurrent;
    this.lastMagnet = opts.showMagnet;
    this.changed = false;
    // Tape transport uses the two actual spool radii. Neither reel jumps
    // back to its starting angle when the 8 s phrase loops.
    if (this.reels) {
      this.reels[0].rotation.y = (p.transport * 47.625) / 16;
      this.reels[1].rotation.y = (p.transport * 47.625) / 13;
    }
    if (this.sourceCone) this.sourceCone.position.x = this.coneRest + p.sourceExcursionMm / 1000;
    if (p.running) this.ctx?.invalidateShadows();
    const x = p.excursionMm;
    if (this.lastDisplacement !== x || this.lastSwitch !== p.switchClosed || this.lastLoud !== p.loud) {
      this.lastDisplacement = x;
      this.lastSwitch = p.switchClosed;
      this.lastLoud = p.loud;
      this.carrier.position.x = this.carrierRest + x / 1000;
      this.key.position.y = this.keyRest - (p.switchClosed ? 0.001 : 0);
      this.gain.rotation.y = p.loud ? -1.2 : 1.2;
      this.coilLabel.x = (axis(p.microphone) + x) / 1000;
      this.membraneLabel.x = this.coilLabel.x + (p.microphone ? 0.016 : 0.033);
      for (const item of this.flex) item.update(x);
      if (!p.running) this.ctx?.invalidateShadows();
    }
    this.scope?.update(p);
    this.overlays.update(p, opts);
    return p.running;
  }

  getTelemetry(): ExperimentTelemetry {
    const p = this.physics;
    const mic = p.microphone;
    // During playback the sign can change hundreds of times per second.
    // Describe the alternating signal; expose individual directions on hold.
    const ac = p.running && (mic ? p.vibrating && p.field : p.closed);
    const moving = p.running && p.vibrating;
    const motion = mic ? p.velocity : p.force;
    const electrical = p.signal;
    return {
      pills: [
        {
          text: p.switchClosed ? p.rateLabel : mic ? '小音箱关闭' : '随身听关闭',
          dotClass: p.switchClosed ? 'on-contact' : '',
        },
        {
          text:
            (mic ? '感应电压' : '音圈电流') +
            (ac ? '交变' : Math.abs(electrical) < 0.0001 ? '为零' : electrical > 0 ? '为正' : '为负'),
          dotClass: ac || Math.abs(electrical) >= 0.0001 ? 'on-current' : '',
        },
        {
          text:
            (mic ? '膜片速度' : '磁场力') +
            (moving ? '交替反向' : Math.abs(motion) < 0.0001 ? '为零' : motion > 0 ? '向外' : '向内'),
          dotClass: moving || Math.abs(motion) >= 0.0001 ? 'on-magnet' : '',
        },
      ],
      switchClosed: p.switchClosed,
      playing: p.switchClosed && p.playing,
      simSpeed: p.simSpeed,
      caption: p.caption(),
      activeStage: p.vibrating ? p.stageIndex : -1,
      hasActiveVisuals: p.running,
      faultId: p.fault,
      showPoleBadges: p.field && this.lastMorph > 0.18,
      actionStates: {
        pitch: { label: p.dc ? '恢复交流' : p.sourceLabel, active: p.source === 'music' && !p.dc },
        amplitude: { label: p.loud ? '强信号' : '弱信号', active: p.loud },
        drive: { label: p.dc ? '直流驱动' : '交流驱动', active: p.dc },
      },
    };
  }

  private refresh() {
    this.changed = true;
    this.audio.follow(this.physics);
    this.ctx?.requestRender(4);
  }
  togglePlay() {
    if (!this.physics.switchClosed) return this.toggleSwitch();
    this.setPlaying(!this.physics.playing);
  }
  setPlaying(playing: boolean) {
    this.physics.playing = playing;
    this.refresh();
  }
  toggleSwitch() {
    this.physics.toggleSwitch();
    this.audio.playContactTick(false, 1);
    this.refresh();
  }
  triggerAction(id: string) {
    this.physics.action(id);
    this.refresh();
  }
  setFault(id: string) {
    this.physics.setFault(id);
    this.refresh();
  }
  triggerSingleStep() {
    this.physics.singleStep();
    this.refresh();
  }
  reset() {
    this.physics.reset();
    this.refresh();
  }
  setSpeed(speed: number) {
    this.physics.setSpeed(speed);
    this.refresh();
  }
  syncDiagram(svg: SVGSVGElement) {
    this.diagram.sync(svg, this.physics);
  }
  setAudioEnabled(enabled: boolean) {
    this.audio.enabled = enabled;
    this.audio.follow(this.physics);
  }
  unlockAudio() {
    this.audio.unlock();
    this.audio.follow(this.physics);
  }
  getAudioPitchMultiplier(speed: number) {
    return speed;
  }
  getComponentFocusPose(id: string): CameraPose | null {
    return (
      this.meta.cameraPresets.find((c) => c.id === (id === 'switch_s' || id === 'volume' ? 'source' : id)) ??
      null
    );
  }
  onComponentClick(id: string) {
    if (id === 'volume') this.triggerAction('amplitude');
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (id === this.highlighted && this.selected === selected) return;
    this.highlighted = id;
    this.selected = selected;
    for (const mesh of this.pickables) {
      const active = id && component(mesh) === id;
      mesh.material.emissive.setHex(active ? 0x177aca : 0);
      mesh.material.emissiveIntensity = active ? (selected ? 0.32 : 0.16) : 0;
    }
    this.ctx?.requestRender(3);
  }
  getDebugApi() {
    return {
      physics: this.physics,
      getDriverState: () => ({
        sourceTime: this.physics.time,
        excursionMm: (this.carrier.position.x - this.carrierRest) * 1000,
        current: this.physics.current,
        signal: this.physics.signal,
        reelAngles: this.reels?.map((o) => o.rotation.y),
        sourceExcursionMm: this.sourceCone && (this.sourceCone.position.x - this.coneRest) * 1000,
        keyTravelMm: (this.keyRest - this.key.position.y) * 1000,
      }),
      toggleSwitch: () => this.toggleSwitch(),
      reset: () => this.reset(),
    };
  }
  dispose() {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.audio.dispose();
    this.overlays.dispose();
    if (this.ctx && this.model) {
      this.ctx.scene.remove(this.model, this.overlays.root);
      this.ctx.disposeGltf(this.model);
      this.ctx.setSwitchHitbox(null);
      this.ctx.setPickableMeshes([], () => null);
      this.ctx.setLabels([]);
    }
    this.flex.length = this.pickables.length = 0;
    this.model = this.ctx = undefined;
  }
}
