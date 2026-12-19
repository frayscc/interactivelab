import * as T from 'three';
import { SoundPlayer } from '../acoustics/music';
import { s2t } from '../ampere-force/topology';
import { Instrument, bench, stages, label, clamp } from '../instruments/base';
import type {
  ExperimentMeta,
  ExperimentTelemetry,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';

const cut = { pos: [-0.067, 0.229, 0.043], target: [-0.067, 0.025, -0.014] } as const;
const tabs = { pos: [-0.066, 0.124, 0.125], target: [-0.067, 0.024, 0.021] } as const;
const all = [
  label('rotor', '电位器', -99, 21, 42),
  label('player', '随身听', 72, 59, 42),
  label('output', '有源音箱', 96, -59, 35),
];
const parts = [
  label('tracks', '电阻膜', -94, 38, 24),
  label('rotor', '滑片', -67, 39, 29),
  label('contacts', '公共端 A', -88, -29, 24),
  label('contacts', '输出 W', -67, -30, 24),
  label('contacts', '输入 B', -46, -29, 24),
];

/** Linear taper. The powered speaker's input impedance is assumed large
 * relative to the 10 kΩ track. The displayed ratio is voltage, not loudness. */
class Potentiometer extends Instrument {
  readonly meta: ExperimentMeta = {
    ...bench,
    id: 'potentiometer',
    title: '电位器',
    modelUrl: './models/potentiometer.glb',
    subtitle: '转动旋钮，观察滑片如何分配音频信号电压',
    switchLabels: ['播放音乐', '停止音乐'],
    stages: stages('输入信号', '移动滑片', '分压输出', '比较音量'),
    faults: [
      { id: 'normal', label: '正常' },
      { id: 'open', label: '滑片引线断开' },
    ],
    extraSliders: [
      {
        id: 'volume',
        label: '音量旋钮',
        min: 0,
        max: 100,
        step: 1,
        value: 55,
        title: '转动模型上的旋钮，或用滑块改变分压比',
      },
    ],
    cameraPresets: [
      { id: 'overview', label: '全景', morph: 0, pos: [0.054, 0.335, 0.249], target: [0, 0.02, 0] },
      { id: 'rotor', label: '单看电位器', morph: 1, ...cut },
      { id: 'contacts', label: '三脚接线', morph: 0.5, ...tabs },
      { id: 'player', label: '随身听', morph: 0, pos: [0.07, 0.181, 0.077], target: [0.069, 0.03, -0.026] },
    ],
    pipTargets: [
      { id: 'rotor', tabLabel: '滑片', title: '旋钮与滑片', zoom: '2.6×', ...cut },
      { id: 'contacts', tabLabel: '接线', title: '三个焊片', zoom: '3.2×', ...tabs },
    ],
  };
  protected override audio = new SoundPlayer();
  private level = 55;
  private time = 0;
  private phase = 0;
  private cutaway = false;
  private inspecting = false;
  private lastAngle = NaN;
  private lastClosed = false;
  private lastGain = -1;
  private dragPlane = new T.Plane(new T.Vector3(0, 1, 0), -0.061);
  private dragPoint = new T.Vector3();
  private lastPointer?: number;
  private setting = 0;
  private tabHit?: T.Mesh;
  private rotorHit?: T.Mesh;
  private leads?: T.Object3D;
  private readonly movingLabel = parts[1].pos.clone();
  private readonly openLabels = parts.map((part, i) => (i === 1 ? { ...part, pos: this.movingLabel } : part));
  private get angle() {
    return (0.5 - this.level / 100) * 1.5 * Math.PI;
  }
  private get gain() {
    return this.closed && this.fault === 'normal' ? this.level / 100 : 0;
  }
  private get running() {
    return this.playing && this.closed;
  }
  private readonly onVisibility = () => this.follow();

  async mount(ctx: StageHostContext) {
    await this.load(
      ctx,
      {
        moving_wiper: 'rotor',
        moving_knob: 'rotor',
        shared_player: 'player',
        moving_gain: 'player',
        shared_track: 'tracks',
        moving_key: 'play',
        realistic_monitor: 'output',
        shared_terminals: 'contacts',
        moving_indicator: 'lamp',
      },
      [
        'realistic_baseboard',
        'moving_hood',
        'moving_knob',
        'shared_player',
        'moving_window',
        'moving_gain',
        'moving_key',
        'moving_reel_left',
        'moving_reel_right',
        'realistic_monitor',
        'moving_indicator',
      ],
    );
    this.tabHit = this.box([20, 8, 13], s2t(59, -7, 39));
    this.leads = this.node('realistic_cables');
    this.leads.visible = true;
    ctx.setSwitchHitbox(this.tabHit);
    this.rotorHit = this.box([42, 25, 42], s2t(-67, 20, 52));
    const pointer = (ray: T.Ray) => {
      if (!ray.intersectPlane(this.dragPlane, this.dragPoint)) return;
      const dx = this.dragPoint.x + 0.067,
        dz = this.dragPoint.z + 0.02;
      if (dx * dx + dz * dz >= 1.6e-5) return Math.atan2(dx, -dz);
    };
    ctx.setDragHandle({
      componentId: 'rotor',
      hitbox: this.rotorHit,
      onStart: (ray) => {
        this.setting = this.level;
        this.lastPointer = pointer(ray);
      },
      onMove: (ray) => {
        const theta = pointer(ray);
        if (theta !== undefined && this.lastPointer !== undefined) {
          const d = theta - this.lastPointer;
          this.setting = clamp(
            this.setting + (Math.atan2(Math.sin(d), Math.cos(d)) * 100) / (1.5 * Math.PI),
            100,
          );
          this.setSliderValue('volume', this.setting);
        }
        this.lastPointer = theta;
      },
    });
    ctx.setLabels(all);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }
  setSliderValue(id: string, v: number) {
    if (id === 'volume' && Number.isFinite(v)) {
      this.level = Math.round(clamp(v, 100));
      this.follow();
    }
  }
  toggleSwitch() {
    this.closed = !this.closed;
    this.playing = this.closed;
    this.audio.playContactTick(false, this.speed);
    if (!this.closed) this.time = 0;
    this.follow();
  }
  override setPlaying(run: boolean) {
    if (run) this.closed = true;
    this.playing = run;
    this.follow();
  }
  triggerSingleStep() {
    this.closed = true;
    this.setPlaying(false);
    this.level = ((Math.floor(this.level / 25) + 1) % 5) * 25;
  }
  setFault(id: string) {
    this.fault = id === 'open' ? 'open' : 'normal';
    this.follow();
  }
  override getAudioPitchMultiplier(speed: number) {
    return speed;
  }
  private follow() {
    return this.audio.sync('music', this.time, this.speed, this.running ? this.gain : 0, false, this.running);
  }
  updatePhysics(dt: number) {
    if (!this.running) return false;
    const audible = this.follow();
    const seconds = dt * this.speed;
    this.time = audible ?? this.time + seconds;
    this.phase = (this.phase + seconds) % 10000;
    return !this.cutaway;
  }
  syncVisuals(_dt: number, { morphValue }: VisualSyncOptions) {
    if (!this.ctx || !this.rotorHit || !this.tabHit) return false;
    const cutaway = morphValue >= 0.7;
    const inspecting = morphValue >= 0.25;
    if (this.inspecting !== inspecting) {
      this.inspecting = inspecting;
      this.ctx.setLabels(inspecting ? this.openLabels : all);
    }
    const moved =
      this.lastClosed !== this.closed || this.angle !== this.lastAngle || this.cutaway !== cutaway;
    if (cutaway !== this.cutaway) {
      this.ctx.setSwitchHitbox(cutaway ? null : this.tabHit);
      if (this.leads) this.leads.visible = !cutaway;
      this.dragPlane.constant = cutaway ? -0.028 : -0.061;
      this.rotorHit.position.y = cutaway ? 0.028 : 0.052;
      this.rotorHit.scale.set(cutaway ? 1.5 : 1, 1, cutaway ? 1.5 : 1);
      this.cutaway = cutaway;
    }
    if (moved) {
      this.movingLabel.set(
        -0.067 - 0.022 * Math.sin(this.angle),
        0.028,
        -0.02 - 0.022 * Math.cos(this.angle),
      );
      this.lastAngle =
        this.node('moving_wiper').rotation.y =
        this.node('moving_knob').rotation.y =
          this.angle;
      this.lastClosed = this.closed;
      this.node('moving_key').position.y = 0.0367 - (this.closed ? 0.0018 : 0);
      this.ctx.invalidateShadows();
    }
    if (!cutaway && (this.running || moved)) {
      // Same transport speed and reel radii as the loudspeaker apparatus.
      this.node('moving_reel_left').rotation.y = (this.phase * 47.625) / 16;
      this.node('moving_reel_right').rotation.y = (this.phase * 47.625) / 13;
    }
    const strength = this.running ? this.gain : 0;
    if (this.lastGain !== strength) this.emit('lamp', (this.lastGain = strength) * 1.8);
    this.active = moved || (this.running && !cutaway);
    return this.active;
  }
  getTelemetry(): ExperimentTelemetry {
    const p = this.level;
    return {
      ...this.status(),
      activeStage: !this.closed ? 0 : this.cutaway ? 1 : p === 0 || p === 100 ? 3 : 2,
      pills: [
        { text: 'A–W  ' + (p / 10).toFixed(1) + ' kΩ', dotClass: '' },
        { text: 'W–B  ' + ((100 - p) / 10).toFixed(1) + ' kΩ', dotClass: '' },
        { text: '信号幅度 ' + Math.round(this.gain * 100) + '%', dotClass: this.gain ? 'on-current' : '' },
      ],
      sliderStates: { volume: { value: p, readout: p + '%' } },
      caption:
        this.fault === 'open'
          ? '滑片引线断开，音箱收不到信号。'
          : this.inspecting
            ? '左脚 A 是公共端，右脚 B 接随身听，中脚 W 连着滑片。播放音乐后，转动滑片试听。'
            : !this.closed
              ? '点随身听的红键播放音乐，转动旋钮，再选「单看电位器」观察滑片。'
              : p === 0
                ? '滑片接到公共端 A，输出电压为零，音箱静音。'
                : p === 100
                  ? '滑片接到输入端 B，输出完整信号。'
                  : '滑片 W 越靠近输入端 B，A–W 的电压越大，同一段音乐听起来越响。',
    };
  }
  syncDiagram(svg: SVGSVGElement) {
    const y = 158 - (108 * this.level) / 100;
    const disconnected = this.fault === 'open';
    this.diagram(
      svg,
      '随身听与电位器的分压接法',
      `
      <g fill="none" stroke-linejoin="round" stroke-width="2.2">
        <path stroke="#c84936" d="M54 85V50H157"/>
        <path stroke="#434d5b" d="M54 123V158H295V122M157 50V158"/>
        <rect x="147" y="50" width="20" height="108" fill="#ffedd8" stroke="#594e45"/>
        <rect x="148" y="${y}" width="18" height="${158 - y}" fill="#8dceff"/>
        <circle cx="54" cy="104" r="19" stroke="#334155"/><path d="M42 104q6 -16 12 0t12 0" stroke="#c84936"/>
        <path stroke="#1677ce" d="M169 ${y}h61 ${disconnected ? 'm13 0' : ''}H260V94H280M178 ${y - 6}l-9 6 9 6"/>
        <path stroke="#435466" d="M280 94h12l17 -12v51l-17 -11h-12z"/>
      </g>
      <text x="54" y="73">随身听</text><text x="295" y="67">有源音箱</text>
      <text x="157" y="43" fill="#b54635">B</text><text x="157" y="178">A</text>
      <text x="106" y="109">10 kΩ</text><text x="198" y="${y - 8}" fill="#166cb3">W</text>
      <text x="64" y="177">公共端</text>`,
      disconnected ? '滑片引线断开' : `电压比 U输出 / U输入 = R(AW) / R(AB) = ${this.level}%`,
    );
  }
  reset() {
    this.resetClock();
    this.level = 55;
    this.time = this.phase = 0;
    this.follow();
    this.lastAngle = NaN;
  }
  override dispose() {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    super.dispose();
  }
  getDebugApi() {
    return {
      getState: () => ({
        level: this.level,
        gain: this.gain,
        angle: this.angle,
        time: this.time,
        cutaway: this.cutaway,
        rAW: this.level * 100,
        rWB: (100 - this.level) * 100,
        ...this.status(),
      }),
    };
  }
}
export const createPotentiometerExperiment = () => new Potentiometer();
