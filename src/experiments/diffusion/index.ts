import { polishBeaker } from '../thermal/beaker';
import { inkKit } from './ink';
import * as T from 'three';
import { MatterBench } from '../matter';
import type { ExperimentTelemetry } from '../../core/types';
import { label, material } from '../thermal/bench';

type Fluid = 'liquid' | 'gas';
const height = 128;

/** The two volumes in each experiment share one vertical concentration
 * profile. Bind it in physical coordinates even on quantized meshopt models.
 * Transparent top/bottom faces on the internal plane would suggest a barrier,
 * so discard those faces visually using the otherwise unused u coordinate.
 */
function profile(half: T.Object3D, medium: Fluid, top: boolean, texture: T.DataTexture) {
  half.updateWorldMatrix(true, true);
  half.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    const positions = o.geometry.attributes.position;
    const uv = new T.BufferAttribute(new Float32Array(2 * positions.count), 2);
    const tmp = new T.Vector3();
    const centre = medium === 'gas' ? (top ? 74.5 : 72.5) : 72;
    const halfHeight = medium === 'gas' ? 41.8 : 41;
    const m = o.material as T.MeshStandardMaterial;
    for (let i = 0; i < positions.count; i++) {
      tmp.fromBufferAttribute(positions, i).applyMatrix4(o.matrixWorld);
      const dz = tmp.y * 1000 - centre;
      tmp.fromBufferAttribute(o.geometry.attributes.normal, i).transformDirection(o.matrixWorld);
      uv.setXY(i, Math.abs(dz) < 0.01 && Math.abs(tmp.y) > 0.99 ? 0.75 : 0.25, (dz / halfHeight + 1) / 2);
    }
    o.geometry.setAttribute('uv', uv);
    m.map = texture;
    m.color.set(0xffffff);
    m.opacity = 1;
    m.roughness = medium === 'gas' ? 0.98 : 0.13;
    m.needsUpdate = true;
  });
}
function gradient() {
  const bytes = new Uint8Array(height * 8);
  const texture = new T.DataTexture(bytes, 2, height, T.RGBAFormat);
  texture.minFilter = texture.magFilter = T.LinearFilter;
  return { bytes, texture };
}

class Diffusion extends MatterBench {
  private ink = false;
  private kit?: ReturnType<typeof inkKit>;
  private readonly inkLabels = [
    label('冷水 · 20 ℃', 'solid', -102, 0, 63),
    label('热水 · 60 ℃', 'gas', 102, 0, 63),
    label('等量墨水', 'liquid', 0, 0, 119),
  ];
  constructor() {
    super({
      id: 'diffusion',
      title: '扩散现象',
      subtitle: '三个界面，三种时间尺度',
      overviewBounds: [0.2, 0.94],
      steps: ['准备样品', '开始扩散', '观察变化', '比较结果'],
      cameraPresets: [
        { id: 'overview', label: '全景', pos: [0.046, 0.201, 0.416], target: [0, 0.078, 0] },
        { id: 'solid', label: '左侧', pos: [-0.091, 0.1, 0.221], target: [-0.074, 0.071, 0] },
        { id: 'liquid', label: '对照', pos: [0, 0.088, 0.245], target: [0, 0.071, 0] },
        { id: 'gas', label: '右侧', pos: [0.104, 0.094, 0.212], target: [0.074, 0.071, 0] },
      ],
      groups: {
        moving_lead: 'solid',
        moving_gold: 'solid',
        moving_press: 'solid',
        moving_ink_left: 'solid',
        moving_ink_right: 'gas',
        moving_ink_pipettes: 'liquid',
        moving_air: 'gas',
        moving_red: 'gas',
        moving_upper: 'gas',
        moving_separator: 'gas',
        moving_water: 'liquid',
        moving_solution: 'liquid',
      },
      labels: () => [
        label('金片与铅片', 'solid', -87, 0, 96),
        label('硫酸铜溶液与清水', 'liquid', 0, 0, 120),
        label('空气与二氧化氮', 'gas', 87, 0, 117),
      ],
    });
    this.meta.extraActions = [
      { id: 'temperature', label: '冷热水滴墨', title: '切换三态扩散和冷热水滴墨对照' },
    ];
  }
  triggerAction(id: string) {
    if (id !== 'temperature') return;
    this.ink = !this.ink;
    const speed = this.p.simSpeed;
    super.reset();
    this.p.setSpeed(speed);
    this.ctx?.setLabels(this.ink ? this.inkLabels : this.labels);
    this.invalidateVariant();
  }
  protected syncParticles(micro: boolean) {
    if (!this.ink) super.syncParticles(micro);
    this.kit?.sync(this.p, this.ink, micro, this.particles.mesh);
  }
  syncDiagram(svg: SVGSVGElement) {
    if (this.ink) this.kit?.diagram(svg, this.p);
    else super.syncDiagram(svg);
  }
  getTelemetry() {
    const t = super.getTelemetry();
    t.actionStates = { temperature: { label: this.ink ? '返回三态扩散' : '冷热水滴墨', active: this.ink } };
    if (this.ink) {
      t.caption = !this.p.open
        ? '两杯水体积相同。点播放或单步，同时各滴入一滴墨水，预测哪杯混合得更快。'
        : t.switchClosed
          ? '蓝点代表墨水粒子。温度越高，热运动越剧烈，墨水扩散得越快。'
          : '同一时刻，墨水在热水中扩散得更快。这里只展示扩散，实物中水流也会影响混合速度。';
      t.pills = [
        { text: '冷水 20 ℃', dotClass: 'on-current' },
        { text: '热水 60 ℃', dotClass: 'on-contact' },
        { text: '加速示意', dotClass: '' },
      ];
    }
    return t;
  }
  getDebugApi() {
    return { ...super.getDebugApi(), isInk: () => this.ink };
  }
  dispose() {
    this.kit?.dispose();
    this.kit = undefined;
    super.dispose();
  }
  protected modelSync() {
    const p = this.p;
    for (const group of ['moving_ink_left', 'moving_ink_right', 'moving_ink_pipettes']) {
      this.transparent(group, 4);
    }
    for (const name of ['cold_glass', 'hot_glass']) polishBeaker(material(this.node(name)));
    this.kit = inkKit(this.model!);
    const gas = gradient(),
      liquid = gradient();
    const air = this.offset('moving_air'),
      jar = this.offset('moving_upper'),
      separator = this.offset('moving_separator');
    for (const id of ['shared_glass', 'moving_upper']) {
      this.transparent(id, 4);
      material(this.node(id)).name = 'clear_polycarbonate_vessel';
    }
    for (const id of ['moving_water', 'moving_solution', 'moving_air', 'moving_red']) {
      this.transparent(id, 2);
      const gasPhase = id === 'moving_air' || id === 'moving_red';
      profile(
        this.node(id),
        gasPhase ? 'gas' : 'liquid',
        id === 'moving_water' || id === 'moving_air',
        gasPhase ? gas.texture : liquid.texture,
      );
    }
    const metals = ['moving_gold', 'moving_lead'].map((name) => material(this.node(name)));
    return (micro: boolean) => {
      if (this.ink) return;
      air(0, 0, -p.upperJarDrop);
      jar(0, 0, -p.upperJarDrop);
      separator(0, 54 * p.separator);
      for (const m of metals) {
        if (m.transparent !== micro) {
          m.transparent = micro;
          m.depthWrite = !micro;
          m.needsUpdate = true;
        }
        m.opacity = micro ? 0.19 : 1;
      }
      for (let i = 0; i < height; i++) {
        const z = (2 * (i + 0.5)) / height - 1;
        const a = p.concentration(z, 'gas'),
          b = p.concentration(z, 'liquid');
        const j = i * 8;
        gas.bytes[j] = 122;
        gas.bytes[j + 1] = 19;
        gas.bytes[j + 2] = 4;
        gas.bytes[j + 3] = (5 + 211 * a) * (micro ? 0.26 : 1);
        liquid.bytes[j] = Math.round(125 * (1 - b) ** 4);
        liquid.bytes[j + 1] = Math.round(30 + 154 * (1 - b) ** 3);
        liquid.bytes[j + 2] = 210;
        liquid.bytes[j + 3] = (39 + 192 * b) * (micro ? 0.29 : 1);
      }
      gas.texture.needsUpdate = liquid.texture.needsUpdate = true;
    };
  }
  protected pills(): ExperimentTelemetry['pills'] {
    return [
      { text: '固体 · 数年', dotClass: this.p.solidMix === 1 ? 'on-contact' : '' },
      { text: '液体 · 数天', dotClass: this.p.liquidMix === 1 ? 'on-current' : '' },
      { text: '气体 · 数分钟', dotClass: this.p.gasMix === 1 ? 'on-magnet' : '' },
    ];
  }
}
export const createDiffusionExperiment = () => new Diffusion();
