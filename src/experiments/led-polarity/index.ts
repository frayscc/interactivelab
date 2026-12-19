import * as T from 'three';
import type { ExperimentTelemetry, StageHostContext, VisualSyncOptions } from '../../core/types';
import { withdrawal, turnAngle, CHANGEOVER } from '../ampere-force/topology';
import { ChargeScene, metadata, label, circuitFigure, note, wire } from '../charge/scene';
import { Led } from './physics';
import { Junction } from './overlays';

class Diode extends ChargeScene<Led> {
  readonly p = new Led();
  readonly meta = metadata(
    'led-polarity',
    '发光二极管的单向导电性',
    '正接和反接，观察电子与空穴在 PN 结附近的变化',
    ['未加电压', '正向注入', '复合发光', '反向截止'],
    [
      { id: 'overview', label: '全景', pos: [0.093, 0.229, 0.383], target: [0, 0.064, 0] },
      { id: 'led', label: '引脚与芯片', pos: [0.062, 0.116, 0.134], target: [0, 0.071, -0.018] },
      { id: 'junction', label: '正面', pos: [0, 0.15, 0.248], target: [0, 0.106, -0.018] },
      { id: 'battery', label: '电源', pos: [-0.135, 0.124, 0.139], target: [-0.08, 0.024, 0.051] },
    ],
    {
      switchLabelPrefix: '开关 S',
      overviewBounds: [0.065, 1.075],
      extraActions: [
        { id: 'reverse', label: '反接电源' },
        { id: 'micro', label: '放大 PN 结', title: '放大芯片，展开 PN 结剖面' },
      ],
      faults: [
        { id: 'normal', label: '正常' },
        { id: 'broken', label: '外电路断路' },
      ],
    },
  );
  protected get initialMicro() {
    return false;
  }
  protected get microLabel(): string {
    return this.micro ? '收起 PN 结' : '放大 PN 结';
  }
  protected parts = {
    shared_led: 'led',
    realistic_battery: 'battery',
    battery_polarity_unit: 'battery',
    schem_bat_polarity: 'battery',
    switch_lever: 'switch_s',
    realistic_switch: 'switch_s',
  };
  private cell!: T.Object3D;
  private symbol!: T.Object3D;
  private lever!: T.Object3D;
  private lens!: T.MeshStandardMaterial;
  private die!: T.MeshStandardMaterial;
  private junction!: Junction;
  private baseY = 0;
  private oldCell = -1;
  private oldLever = -1;
  private ticks = -1;
  private tags = [
    label('led', '长脚 ＋', -23, 18, 51),
    label('short', '短脚 −', 22, 18, 46),
    label('battery', '电源 ＋ −', -80, -51, 39),
    label('load', '限流电阻 120 Ω', -78, 18, 33),
    label('switch_s', '开关 S', 80, -64, 41),
  ];
  protected setup(ctx: StageHostContext) {
    this.cell = this.part('battery_polarity_unit');
    this.symbol = this.part('schem_bat_polarity');
    this.baseY = this.cell.position.y;
    this.lever = this.part('switch_lever');
    this.lens = (this.part('lens') as T.Mesh).material as T.MeshStandardMaterial;
    this.lens.depthWrite = false;
    const die = this.part('die') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
    this.die = die.material = die.material.clone();
    this.junction = new Junction();
    ctx.scene.add(this.junction.root);
    this.switchBox(ctx);
    ctx.setLabels(this.tags);
  }
  protected draw(opts: VisualSyncOptions) {
    const p = this.p;
    const changed = p.cell !== this.oldCell || p.lever !== this.oldLever;
    if (changed) {
      this.oldLever = this.lever.rotation.z = p.lever;
      this.oldCell = p.cell;
      this.cell.position.y = this.baseY + withdrawal(p.cell) * CHANGEOVER.batteryLiftMm * 0.001;
      this.cell.rotation.z = -turnAngle(p.cell);
      this.symbol.rotation.y = -this.cell.rotation.z;
    }
    const state = p.exchanging ? 0 : p.polarity;
    if (this.ticks !== state) {
      this.ticks = state;
      this.tags[2].text = state === 0 ? '交换电池' : state > 0 ? '电源 ＋ −' : '电源 − ＋';
      this.ctx?.setLabels(this.tags);
    }
    const active = !!p.current;
    this.lens.emissive.setHex(0xff0112);
    this.lens.emissiveIntensity = active ? 1.85 : 0;
    this.lens.opacity = (active ? 0.76 : 0.43) * (1 - 0.85 * opts.morphValue);
    this.die.emissive.setHex(0xff4d14);
    this.die.emissiveIntensity = active ? 6 : 0;
    const showMicro = this.micro;
    this.animate = opts.showCurrent || showMicro;
    this.junction.draw(p, opts.showCurrent, showMicro, opts.morphValue > 0.47, this.ctx!.camera, this.marks);
    return changed;
  }
  onComponentClick(id: string) {
    if (id === 'battery') this.triggerAction('reverse');
    if (id === 'led') this.triggerAction('micro');
  }
  private caption() {
    const p = this.p;
    if (p.fault === 'broken') return '外电路断路，正接时也不会发光。先排除接触不良。';
    if (p.exchanging) return '交换两节电池的位置，观察长脚与短脚分别接到哪一极。';
    if (!p.biased) return '长脚是正极，短脚是负极。合闸后试试反接电源，放大 PN 结看芯片内部。';
    if (p.current) return '正接时耗尽层变窄。蓝色电子与红色空穴向结区移动，复合时释放光能。';
    return '反接时耗尽层变宽，多数载流子难以越过势垒。未击穿时反向电流极小，灯不亮。';
  }
  protected read(): Pick<ExperimentTelemetry, 'pills' | 'actionStates' | 'caption'> {
    const p = this.p;
    return {
      caption: this.caption(),
      pills: [
        {
          text: p.exchanging ? '换向中' : p.polarity > 0 ? '正接' : '反接',
          dotClass: p.current ? 'on-current' : '',
        },
        { text: p.current ? '10 mA' : p.biased ? '≈ 0 mA' : '0 mA', dotClass: p.current ? 'on-current' : '' },
        { text: p.current ? '发光' : p.biased ? '截止' : '未发光', dotClass: p.current ? 'on-contact' : '' },
      ],
      actionStates: { reverse: { label: p.polarity > 0 ? '反接电源' : '恢复正接', active: p.polarity < 0 } },
    };
  }
  protected diagram() {
    const p = this.p,
      on = p.current > 0;
    const color = on ? '#d31e31' : '#38506b';
    const l = p.polarity > 0 ? 133 : 149,
      r = 282 - l;
    const battery = p.exchanging
      ? ''
      : wire('M' + l + ' 139v44', '#cf2d36', 3) +
        wire('M' + r + ' 151v20', '#1466ce', 5) +
        note(l, 130, '＋', '#cf2d36') +
        note(r, 143, '−', '#1466ce');
    const jaw = p.lever > 0 ? 'M226 161l39 -24' : 'M226 161h39';
    return circuitFigure(
      wire('M133 161H41V63H84m65 0h61m32 0h72v98h-49m-39 0h-77') +
        wire('M84 52h65v22H84Z') +
        note(117, 41, '120 Ω') +
        wire('M210 44l32 19-32 19ZM242 44v38', color, 3) +
        wire('M233 35l18 -18m-8 0h8v8m-4 17l18 -18m-8 0h8v8', color) +
        note(207, 100, 'P · 正极') +
        note(260, 100, 'N · 负极') +
        battery +
        wire(jaw) +
        note(245, 188, 'S') +
        note(141, 204, '3 V') +
        note(219, 122, p.biased ? (on ? '正向导通 →' : '反向截止') : '无电流', color),
    );
  }
  dispose() {
    this.junction?.dispose();
    super.dispose();
  }
}
export const createLedPolarityExperiment = () => new Diode();
