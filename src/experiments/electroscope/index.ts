import type { Object3D } from 'three';
import type { StageHostContext, ExperimentTelemetry, VisualSyncOptions } from '../../core/types';
import { ChargeScene, metadata, label, chargeColor, wire, note, circuitFigure } from '../charge/scene';
import { Electroscope } from './physics';

const spread = (a: number) => Math.round((a * 360) / Math.PI) + '°';
const condition = (q: number) => (q === 0 ? '中性' : q > 0 ? '带正电' : '带负电');

class Detector extends ChargeScene<Electroscope> {
  readonly p = new Electroscope();
  readonly meta = metadata(
    'electroscope',
    '验电器',
    '从电子的转移观察两片金属箔的开合',
    ['靠近', '接触起电', '移走带电体', '连通两球', '移开导体棒'],
    [
      { id: 'overview', label: '全景', pos: [0.081, 0.209, 0.452], target: [0, 0.084, 0] },
      { id: 'foils', label: '金属箔', pos: [-0.065, 0.078, 0.148], target: [-0.065, 0.071, -0.01] },
      { id: 'probe', label: '接触点', pos: [-0.175, 0.207, 0.1], target: [-0.065, 0.144, -0.01] },
      { id: 'link', label: '双球连通', pos: [0, 0.167, 0.341], target: [0, 0.113, -0.01] },
    ],
    {
      overviewBounds: [0.025, 1.04],
      switchLabels: ['开始验电', '重新验电'],
      extraActions: [
        { id: 'polarity', label: '换正电体' },
        { id: 'bridge', label: '连通两球' },
        { id: 'micro', label: '隐藏微观' },
      ],
      faults: [
        { id: 'normal', label: '正常' },
        { id: 'neutral', label: '探头不带电' },
        { id: 'insulator', label: '改用绝缘棒' },
      ],
    },
  );
  protected parts = {
    shared_collectors: 'link',
    moving_probe: 'probe',
    moving_bridge: 'link',
    moving_leaf_0: 'foils',
    moving_leaf_1: 'foils',
    moving_leaf_2: 'link',
    moving_leaf_3: 'link',
  };
  private leaves!: Object3D[];
  private probe!: Object3D;
  private bridge!: Object3D;
  private panes!: Object3D;
  private last = -1;
  private insulator = false;
  protected setup(ctx: StageHostContext) {
    this.leaves = Array.from({ length: 4 }, (_, i) => this.part('moving_leaf_' + i));
    this.probe = this.part('moving_probe');
    this.bridge = this.part('moving_bridge');
    this.panes = this.part('shared_glass');
    ctx.setLabels([
      label('link', '金属球', 91, 10, 146),
      label('insulation', '绝缘塞', 89, 10, 118),
      label('foils', '金属箔', -65, 10, 32),
      label('shaft', '金属杆', -86, 10, 101),
    ]);
  }
  protected draw(opts: VisualSyncOptions) {
    const p = this.p;
    this.panes.visible = opts.morphValue < 0.7;
    const a = p.approach;
    this.probe.visible = p.time < 3.6;
    // Move along the line of centres. Contact occurs exactly at 8+12 mm.
    const gap = 30 * (1 - a);
    this.probe.position.set(-0.065, (158 + 0.6 * gap) * 0.001, (6 + 0.8 * gap) * 0.001);
    this.bridge.visible = p.time > 4 && p.time < 8.25;
    this.bridge.position.y = 0.161 + 0.026 * (1 - p.bridge);
    if (this.insulator !== (p.fault === 'insulator')) {
      this.insulator = !this.insulator;
      this.bridge.traverse((o) => {
        if ('material' in o && o.name === 'bridge') {
          const m = o.material as import('three').MeshStandardMaterial;
          m.color.setHex(this.insulator ? 0x253348 : 0xd2d6de);
          m.metalness = this.insulator ? 0 : 1;
        }
      });
    }
    for (let i = 0; i < 4; i++)
      this.leaves[i].rotation.z = (i % 2 ? 1 : -1) * (i < 2 ? p.leftAngle : p.rightAngle);
    if (this.micro && p.source) {
      if (this.probe.visible) this.marks.sign(p.source, -65, -12 - 0.8 * gap, 162 + 0.6 * gap, 10);
      if (Math.abs(p.induction) > 0.15) this.marks.sign(-p.sign, -65, -3, 147);
      for (let i = 0; i < 2; i++) {
        const x = i ? 65 : -65;
        const q = i ? p.right : p.left;
        const f = i ? p.rightAngle : p.leftAngle;
        if (Math.abs(q) > 0.5) this.marks.sign(q, x, 1, 139, 8);
        if (i === 0 ? Math.abs(q + p.induction) > 0.32 : Math.abs(q) > 0.32) {
          for (let j = -1; j <= 1; j += 2) {
            const lateral = j * (2.7 + 37 * Math.sin(f));
            this.marks.sign(p.sign, x + lateral, -1, 91 - 37 * Math.cos(f), 7.2);
            if (f > 0.44)
              this.marks.sign(p.sign, x + j * (2.7 + 19 * Math.sin(f)), -1, 91 - 19 * Math.cos(f), 7.2);
          }
        }
      }
      // Only excess electrons move. Reverse the travel for a positive source.
      if (p.contact) {
        const t = (p.time - 1.2) / 1.4;
        for (let j = 0; j < 3; j++) {
          const phase = t * 2 - j / 2;
          if (phase < 0 || phase > 1) continue;
          const u = p.sign < 0 ? phase : 1 - phase;
          this.marks.sign(-1, -65 + 4 * Math.sin(Math.PI * u), -6 + 16 * u, 158 - 68 * u, 6);
        }
      }
      if (p.connected && p.fault !== 'insulator' && p.time < 6.9) {
        const t = (p.time - 4.9) / 2;
        for (let j = 0; j < 4; j++) {
          const phase = t * 1.9 - j * 0.3;
          if (phase < 0 || phase > 1) continue;
          const s = 170 * (p.sign < 0 ? phase : 1 - phase);
          this.marks.sign(-1, Math.min(65, Math.max(-65, s - 85)), 10, 161 - Math.max(0, 20 - s, s - 150), 7);
        }
      }
    }
    const changed = this.last !== p.time;
    this.last = p.time;
    return changed;
  }
  private caption() {
    const p = this.p;
    if (p.fault === 'neutral') return '探头与两台验电器均不带电，接触后两片金属箔仍然合拢。';
    if (p.stage === 0)
      return p.time === 0
        ? '让带电探头接触左球。蓝色负号表示电子，红色正号表示缺少电子。'
        : '尚未接触，左球与箔片因静电感应带上异号电荷。整台验电器仍呈电中性。';
    if (p.stage === 1)
      return (
        (p.sign < 0 ? '电子从探头移到左球' : '电子从左球移向探头') + '，两片金属箔带同种电荷，互相排斥。'
      );
    if (p.stage === 2) return '移走带电体后，箔片仍张开。用导体棒连通两个金属球，观察电子移向哪边。';
    if (p.fault === 'insulator') return '绝缘棒阻断两球间的电子转移。左边的箔片保持张开，右边仍合拢。';
    if (p.time < 4.9) return '握住绝缘手柄，让导体棒同时接触两个金属球。';
    if (p.stage === 3)
      return '电子沿导体棒从' + (p.sign < 0 ? '左移向右' : '右移向左') + '，左侧张角减小，右侧张角增大。';
    return '忽略连接棒带走的电荷，两台相同的验电器平分净电荷，箔片张角相同。';
  }
  protected read(): Pick<ExperimentTelemetry, 'pills' | 'actionStates' | 'caption'> {
    const p = this.p;
    return {
      caption: this.caption(),
      pills: [
        {
          text: p.fault === 'neutral' ? '中性探头' : p.sign < 0 ? '负电探头' : '正电探头',
          dotClass: p.sign < 0 ? 'on-current' : 'on-contact',
        },
        { text: '左箔 ' + spread(p.leftAngle), dotClass: p.leftAngle ? 'on-magnet' : '' },
        { text: '右箔 ' + spread(p.rightAngle), dotClass: p.rightAngle ? 'on-magnet' : '' },
      ],
      actionStates: {
        polarity: { label: p.sign < 0 ? '换正电体' : '换负电体', active: p.sign > 0 },
        bridge: { label: p.advanced ? '仅验电' : '连通两球', active: p.advanced },
      },
    };
  }
  triggerAction(id: string) {
    super.triggerAction(id === 'bridge' && this.p.advanced ? 'single' : id);
  }
  onComponentClick(id: string) {
    if (id === 'probe') this.toggleSwitch();
    if (id === 'link' && !this.p.advanced) this.triggerAction('bridge');
  }
  protected diagram() {
    const p = this.p;
    const measure = (x: number, q: number, a: number) => {
      const dx = Math.round(58 * Math.sin(a)),
        y = 100 + Math.round(58 * Math.cos(a));
      return (
        '<rect x="' +
        (x - 58) +
        '" y="72" width="116" height="104" rx="6" stroke="#95b7ce" fill="#f5fafe"/>' +
        '<circle cx="' +
        x +
        '" cy="51" r="12" fill="' +
        chargeColor(q) +
        '"/>' +
        wire(
          'M' + x + ' 61V100M' + (x - dx - 2) + ' ' + y + 'L' + x + ' 100 ' + (x + dx + 2) + ' ' + y,
          chargeColor(q),
          4,
        ) +
        note(x, 199, condition(q) + ' · ' + spread(a), chargeColor(q))
      );
    };
    const bar = p.connected ? wire('M87 39H273', p.fault === 'insulator' ? '#ae7657' : '#566d7f', 5) : '';
    const msg =
      p.connected && p.fault !== 'insulator' && p.source && p.shared < 1
        ? p.sign < 0
          ? '电子向右 →'
          : '← 电子向左'
        : this.meta.stages[p.stage].label;
    return circuitFigure(
      measure(87, p.left, p.leftAngle) + measure(273, p.right, p.rightAngle) + bar + note(180, 23, msg),
    );
  }
}
export const createElectroscopeExperiment = () => new Detector();
