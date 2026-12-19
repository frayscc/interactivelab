import * as T from 'three';
import { s2t } from '../ampere-force/topology';
import { Instrument, bench, stages, label } from '../instruments/base';
import { Gauge, Current, OPEN } from './circuit';
import type {
  ExperimentMeta,
  ExperimentTelemetry,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';

const meter = { pos: [-0.006, 0.153, 0.003], target: [-0.006, 0.043, -0.039] } as const;
const slider = { pos: [-0.047, 0.123, 0.2], target: [-0.044, 0.106, 0.032] } as const;
const axis = new T.Vector3(0, Math.cos((27 * Math.PI) / 180), Math.sin((27 * Math.PI) / 180));
const travel = [0, 50, 100, 50];

class FuelGauge extends Instrument {
  readonly meta: ExperimentMeta = {
    ...bench,
    id: 'fuel-gauge',
    title: '油量表的原理',
    modelUrl: './models/fuel-gauge.glb',
    subtitle: '观察浮子、滑片和电流表的联动',
    switchLabelPrefix: '开关 S',
    stages: stages('改变液位', '滑片转动', '接入阻值改变', '观察电流'),
    extraSliders: [
      {
        id: 'level',
        label: '液位',
        min: 0,
        max: 100,
        step: 1,
        value: 50,
        title: '拖动浮子或调节液位。0% 至 100% 对应两条工作液位线。',
      },
    ],
    extraActions: [
      { id: 'drain', label: '放油' },
      { id: 'fill', label: '加油' },
    ],
    faults: [
      { id: 'normal', label: '正常' },
      { id: 'broken', label: '浮子滑片断路' },
    ],
    cameraPresets: [
      { id: 'overview', label: '全景', morph: 0, pos: [0.274, 0.257, 0.342], target: [-0.008, 0.049, 0.007] },
      { id: 'float', label: '浮子', pos: [-0.111, 0.116, 0.244], target: [-0.053, 0.076, 0.03] },
      { id: 'arc', label: '滑片', ...slider },
      { id: 'meter', label: '读表', ...meter },
    ],
    pipTargets: [
      { id: 'meter', tabLabel: '电流表', title: '电流表 · 0.6 A 量程', zoom: '3.6×', ...meter },
      { id: 'arc', tabLabel: '滑片', title: '浮杆与电阻弧', zoom: '2.6×', ...slider },
    ],
  };
  private g = new Gauge();
  private flow = new Current();
  private observe = 0;
  private settling = false;
  private hit?: T.Mesh;
  private lastFloat = NaN;
  private lastAngle = NaN;
  private lastRead = NaN;
  private readonly floatLabel = label('float', '浮子', -96, -30, 48);

  async mount(ctx: StageHostContext) {
    await this.load(
      ctx,
      {
        moving_sender: 'arc',
        shared_arc: 'arc',
        moving_current: 'meter',
        realistic_current: 'meter',
        moving_float: 'float',
        realistic_load: 'limit',
        realistic_switch: 'switch_s',
        switch_lever: 'switch_s',
        realistic_cells: 'cells',
      },
      ['realistic_baseboard', 'realistic_cells', 'realistic_battery', 'realistic_supply', 'realistic_switch'],
    );
    this.node('shared_glass').traverse((o) => {
      if (o instanceof T.Mesh) {
        o.material.depthWrite = false;
        o.material.opacity = 0.14;
        o.renderOrder = 3;
      }
    });
    this.node('moving_liquid').traverse((o) => {
      if (o instanceof T.Mesh) {
        o.material.depthWrite = false;
        o.material.color.setHex(0xd78b16);
        o.material.opacity = 0.6;
        o.renderOrder = 2;
      }
    });
    this.hit = this.box([30, 25, 30], s2t(-96, -30, 48));
    ctx.setDragHandle({
      componentId: 'float',
      hitbox: this.hit,
      axisDir: new T.Vector3(0, 1, 0),
      axisOrigin: s2t(-96, -30, 0),
      minCoord: 0.024,
      maxCoord: 0.072,
      onChange: (t) => {
        this.setSliderValue('level', t * 100);
        ctx.requestRender(3);
      },
    });
    ctx.setSwitchHitbox(this.box([56, 36, 32], s2t(86, -22, 31)));
    ctx.scene.add(this.flow.mesh);
    ctx.setLabels([
      this.floatLabel,
      label('arc', '滑片与电阻弧', 37, -31, 120),
      label('meter', '电流表', -6, 59, 58),
      label('limit', '保护电阻 5 Ω', 17, -58, 35),
      label('switch_s', '开关 S', 88, -22, 34),
      label('cells', '电源 3 V', 78, 38, 34),
    ]);
  }
  private get steady() {
    return this.g.settled && this.g.angle === (this.closed ? 0 : OPEN);
  }
  private move(value: number, direct = false) {
    this.g.setLevel(value, direct);
    this.settling = true;
  }
  triggerAction(id: string) {
    if (id === 'fill' || id === 'drain') this.move(id === 'fill' ? 100 : 0);
  }
  setSliderValue(id: string, v: number) {
    if (id === 'level') this.move(Math.round(v), true);
  }
  setFault(id: string) {
    this.g.broken = id === 'broken';
    this.fault = this.g.broken ? id : 'normal';
    this.settling = true;
  }
  override setPlaying(run: boolean) {
    if (run) this.closed = true;
    this.playing = run;
    this.settling = run;
  }
  toggleSwitch() {
    this.playing = this.closed = !this.closed;
    this.settling = true;
    this.audio.playContactTick(false, this.speed);
  }
  triggerSingleStep() {
    this.playing = false;
    if (!this.closed) this.closed = true;
    else if (this.steady) this.move(travel[this.observe++ % 4]);
    this.settling = true;
  }
  private integrate = () => this.g.tick(this.closed, this.playing);
  updatePhysics(dt: number) {
    if (!this.playing && !this.settling) return false;
    if (this.steady) {
      this.settling = false;
      if (this.playing && this.g.current > 0)
        this.g.phase = (this.g.phase + dt * this.speed * (0.04 + 0.23 * this.g.current)) % 1;
      return false;
    }
    this.tick(dt, this.integrate);
    return true;
  }
  syncVisuals(_dt: number, { morphValue, showCurrent }: VisualSyncOptions) {
    if (!this.hit) return false;
    const g = this.g;
    const moved = this.lastFloat !== g.level || this.lastRead !== g.read || this.lastAngle !== g.angle;
    if (this.lastFloat !== g.level) {
      this.lastFloat = g.level;
      const { theta, z, floatX } = g.input;
      this.node('moving_sender').rotation.z = theta;
      this.node('moving_liquid').scale.y = (z - 16) / 32;
      this.node('moving_float').position.set(floatX * 0.001, z * 0.001, 0.03);
      this.hit.position.copy(this.node('moving_float').position);
      this.floatLabel.pos.copy(this.hit.position);
      this.floatLabel.pos.x -= 0.024;
    }
    if (this.lastAngle !== g.angle) this.node('switch_lever').rotation.z = this.lastAngle = g.angle;
    if (this.lastRead !== g.read) {
      this.lastRead = g.read;
      this.node('moving_current').quaternion.setFromAxisAngle(axis, (((-92 * Math.PI) / 180) * g.read) / 0.6);
    }
    if (moved) this.ctx?.invalidateShadows();
    this.active = this.flow.sync(g, morphValue > 0.55, showCurrent) || moved;
    return this.active;
  }
  getTelemetry(): ExperimentTelemetry {
    const g = this.g;
    const rising = g.level < g.desired;
    return {
      ...this.status(),
      activeStage: !this.closed ? 0 : g.level !== g.desired ? 1 : !this.steady ? 2 : 3,
      pills: [
        { text: '液位 ' + Math.round(g.level) + '%', dotClass: 'on-contact' },
        { text: 'R ' + g.input.r.toFixed(1) + ' Ω', dotClass: '' },
        { text: 'I ' + g.read.toFixed(3) + ' A', dotClass: g.current ? 'on-current' : '' },
      ],
      caption: g.broken
        ? '滑片与电阻弧接触不良，回路断开。液位再高也测不到电流。'
        : !this.closed
          ? '闭合开关，拖动浮子或选择加油、放油。0% 与 100% 对应下、上工作液位线。'
          : g.level !== g.desired
            ? rising
              ? '浮子上升，滑片向下移动，接入的电阻弧变短。'
              : '浮子下降，滑片向上移动，接入的电阻弧变长。'
            : g.level === 100
              ? '滑片到达电阻弧下端，5 Ω 保护电阻将最大电流限制在 0.60 A。'
              : '看内圈 0～0.6 A 量程。这个电路中，液位越高，接入电阻越小，电流越大。',
      sliderStates: { level: { value: Math.round(g.level), readout: Math.round(g.level) + '%' } },
      actionStates: {
        drain: { label: '放油', active: g.level > g.desired },
        fill: { label: '加油', active: rising },
      },
    };
  }
  syncDiagram(svg: SVGSVGElement) {
    const { input: t, broken, angle, current } = this.g;
    const x = 146 - 75 * Math.cos(t.theta),
      z = 90 + 75 * Math.sin(t.theta);
    const u = 146 + 65 * Math.cos(t.theta),
      v = 90 - 65 * Math.sin(t.theta);
    const bladeX = 303 - 28 * Math.cos(angle),
      bladeY = 42 - 28 * Math.sin(angle);
    const tail = 146 + 65 * Math.sqrt(1 - 0.375 ** 2);
    const stroke = current ? '#bc472e' : '#4c5969';
    this.diagram(
      svg,
      '浮杆带动滑片，改变接入的电阻',
      `
      <path d="M25 100V167H112V100" stroke="#728394" stroke-width="2" fill="none"/>
      <rect x="26" y="${z + 42}" width="85" height="${166 - z - 42}" fill="#f7c24b" opacity=".5"/>
      <path d="M${x} ${z}v42" stroke="#576b7a" stroke-width="2"/>
      <circle cx="${x}" cy="${z + 42}" r="7" fill="#bd4234"/>
      <text x="63" y="182">油箱</text>
      <g fill="none" stroke="${stroke}" stroke-width="2.2">
        <path d="M146 90V42H208M254 42H275M303 42H328V169H247M235 169H${tail}V162M${tail} 132V114.375"/>
        <path d="M303 42L${bladeX} ${bladeY}"/>
        <path d="M${tail} 65.625A65 65 0 0 1 ${tail} 114.375" stroke="#b8c7d7" stroke-width="8"/>
        <path d="M${u} ${v}A65 65 0 0 1 ${tail} 114.375" stroke="${stroke}" stroke-width="7"/>
        <rect x="208" y="34" width="46" height="16" rx="1"/>
        <path d="M247 158V180M235 163V175" stroke-width="3"/>
        <circle cx="${tail}" cy="147" r="15"/>
      </g>
      <text x="${tail}" y="152" font-size="16">A</text>
      <text x="231" y="47">5 Ω</text><text x="249" y="154">+</text><text x="233" y="155">−</text>
      <text x="280" y="161">3 V</text><text x="289" y="61">S</text>
      <text x="232" y="94">R</text><text x="134" y="83">O</text>
      <path d="M${x} ${z}L${broken ? u - 12 : u} ${v}" stroke="#1776bf" stroke-width="4" stroke-linecap="round"/>
      <circle cx="146" cy="90" r="4" fill="#284467"/>
      <circle cx="${broken ? u - 12 : u}" cy="${v}" r="4" fill="#1776bf"/>
      <circle cx="303" cy="42" r="3" fill="#556471"/><circle cx="275" cy="42" r="3" fill="#556471"/>`,
      current ? `I = 3 V / (5 Ω + ${t.r.toFixed(2)} Ω) ≈ ${current.toFixed(3)} A` : '回路断开，电流为零',
    );
  }
  reset() {
    this.resetClock();
    this.g = new Gauge();
    this.settling = false;
    this.observe = 0;
    this.lastAngle = this.lastRead = this.lastFloat = NaN;
  }
  getDebugApi() {
    return {
      getState: () => ({
        ...this.status(),
        level: this.g.level,
        desired: this.g.desired,
        read: this.g.read,
        angle: this.g.angle,
        current: this.g.current,
        steady: this.steady,
        ...this.g.input,
      }),
    };
  }
  override dispose() {
    this.flow.dispose();
    super.dispose();
  }
}
export const createFuelGaugeExperiment = () => new FuelGauge();
