import * as T from 'three';
import type { StageHostContext, ExperimentTelemetry, VisualSyncOptions } from '../../core/types';
import { ChargeScene, metadata, label, chargeColor, wire, note, circuitFigure } from '../charge/scene';
import { Friction } from './physics';

const rodName = (q: number) => (q > 0 ? '玻璃棒' : '橡胶棒');
const padName = (q: number) => (q > 0 ? '丝绸' : '毛皮');
const rodCharge = (q: number) => (!q ? '未带电' : q > 0 ? '正电' : '负电');
const cases = ['双橡胶棒', '橡胶与玻璃', '双玻璃棒'];

class Rubbing extends ChargeScene<Friction> {
  readonly p = new Friction();
  readonly meta = metadata(
    'static-electricity',
    '摩擦起电与电荷作用',
    '观察电子转移，再释放悬挂的两根绝缘棒',
    ['接触', '来回摩擦', '分离', '释放观察'],
    [
      { id: 'overview', label: '全景', pos: [0.062, 0.204, 0.443], target: [0, 0.084, 0] },
      { id: 'rods', label: '双棒正面', pos: [0, 0.104, 0.266], target: [0, 0.092, -0.012] },
      { id: 'transfer', label: '摩擦面', pos: [0.038, 0.114, 0.152], target: [0.041, 0.077, -0.012] },
    ],
    {
      overviewBounds: [0.02, 1.05],
      switchLabels: ['开始摩擦', '重新摩擦'],
      extraActions: [
        { id: 'materials', label: '换材料', title: '依次比较两根橡胶棒、一橡胶一玻璃、两根玻璃棒' },
        { id: 'micro', label: '隐藏微观' },
      ],
      faults: [
        { id: 'normal', label: '干燥' },
        { id: 'damp', label: '表面潮湿，难以积累电荷' },
      ],
    },
  );
  protected parts = {
    moving_bob_0: 'rods',
    moving_bob_1: 'rods',
    moving_cloth_0: 'rods',
    moving_cloth_1: 'transfer',
  };
  private bobs!: T.Object3D[];
  private pads!: T.Object3D[];
  private slides!: T.Object3D[];
  private supports!: T.Object3D[];
  private rods!: T.MeshStandardMaterial[];
  private cloth!: T.MeshStandardMaterial[];
  private oldMode = -1;
  private oldTime = -1;
  private readonly tags = [
    label('left', '', -26, 12, 108),
    label('right', '', 26, 12, 108),
    label('padLeft', '', -82, 12, 49),
    label('padRight', '', 82, 12, 49),
  ];
  protected setup(ctx: StageHostContext) {
    this.bobs = [this.part('moving_bob_0'), this.part('moving_bob_1')];
    this.pads = [this.part('moving_cloth_0'), this.part('moving_cloth_1')];
    this.slides = [this.part('moving_slide_0'), this.part('moving_slide_1')];
    this.supports = [...this.slides];
    for (const pad of this.pads) {
      pad.traverse((o) => {
        if (/^(grip_|rod_support_)/.test(o.name)) this.supports.push(o);
      });
    }
    const materials = (prefix: string) =>
      [0, 1].map((i) => (this.part(prefix + i) as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>).material);
    this.rods = materials('rod_');
    this.cloth = materials('fabric_');
    ctx.setLabels(this.tags);
  }
  protected draw(opts: VisualSyncOptions) {
    const p = this.p;
    for (const o of this.supports) o.visible = opts.morphValue < 0.72;
    const changed = this.oldTime !== p.time || this.oldMode !== p.mode;
    for (let i = 0; i < 2; i++) {
      const q = i ? p.right : p.left;
      const side = i ? 1 : -1;
      const px = side * (82.5 - p.padX);
      const angle = p.angle * side;
      const x = 26 * side + 80.5 * Math.sin(angle);
      const z = 154 - 80.5 * Math.cos(angle);
      this.bobs[i].rotation.z = angle;
      this.pads[i].position.set(px * 0.001, (73.5 + p.padZ) * 0.001, -0.012);
      this.slides[i].position.x = side * (104 - p.padX) * 0.001;
      const tag = this.tags[i],
        padTag = this.tags[i + 2];
      tag.pos.set(0.001 * (26 * side + 48 * Math.sin(angle)), 0.001 * (154 - 48 * Math.cos(angle)), -0.012);
      padTag.pos.set(0.001 * px, 0.001 * (49 + p.padZ), -0.012);
      if (this.oldMode !== p.mode) {
        const glass = q > 0,
          rod = this.rods[i],
          cloth = this.cloth[i];
        tag.text = rodName(q);
        padTag.text = padName(q);
        rod.color.setHex(glass ? 0x92d8e9 : 0x202128);
        rod.roughness = glass ? 0.16 : 0.8;
        rod.transparent = glass;
        rod.depthWrite = !glass;
        rod.opacity = glass ? 0.52 : 1;
        rod.needsUpdate = true;
        cloth.color.setHex(glass ? 0xb48db9 : 0xd7a474);
        cloth.roughness = glass ? 0.34 : 0.91;
      }
      if (!this.micro) continue;
      // Offset the three transfers along the rod. A blue electron leaves a
      // deficit behind. Red marks stay on the donor throughout.
      for (let j = 0; j < 3; j++) {
        const off = (j - 1) * 13;
        const u = Math.min(1, Math.max(0, 3 * p.transfer - j));
        if (u === 0) continue;
        const rx = x + off * Math.sin(angle),
          rz = z - off * Math.cos(angle);
        const cx = px,
          cz = 73.5 + p.padZ - off * 0.63;
        const frac = q > 0 ? u : 1 - u;
        this.marks.sign(1, q > 0 ? rx : cx, -1, q > 0 ? rz : cz, 7.6);
        this.marks.sign(-1, rx + (cx - rx) * frac, -2, rz + (cz - rz) * frac, 7.6);
      }
      if (p.stage === 3 && p.transfer) {
        const dir = (p.alike ? 1 : -1) * side;
        this.marks.force(x + dir * 10, -4, z - 1, dir);
        if (p.alike) this.marks.force(x + dir * 16, -4, z - 1, dir);
      }
    }
    if (this.oldMode !== p.mode) this.ctx?.setLabels(this.tags);
    this.oldTime = p.time;
    this.oldMode = p.mode;
    return changed;
  }
  private caption() {
    const p = this.p;
    if (p.fault === 'damp') return '潮湿表面容易漏电。这里模拟电荷很快流失，松开后两根棒没有明显偏转。';
    if (p.stage === 0)
      return (
        '左侧用' +
        padName(p.left) +
        '摩擦' +
        rodName(p.left) +
        '，右侧用' +
        padName(p.right) +
        '摩擦' +
        rodName(p.right) +
        '。观察蓝色电子往哪边移动。'
      );
    if (p.stage === 1)
      return !p.alike
        ? '左边毛皮失去电子，橡胶棒带负电。右边玻璃棒失去电子，丝绸带负电。'
        : p.left > 0
          ? '电子由玻璃棒转移到丝绸。玻璃棒缺少电子，带正电。'
          : '电子由毛皮转移到橡胶棒。橡胶棒得到电子，带负电。';
    if (p.stage === 2) return '摩擦使电子转移，每一对接触物体带上等量异种电荷。现在移开摩擦垫。';
    return p.alike
      ? '松开两根同带' + rodCharge(p.chargeL) + '的棒，它们相互排斥。换材料试试异种电荷。'
      : '左棒带负电，右棒带正电。异种电荷相互吸引，两根棒向中间靠拢。';
  }
  protected read(): Pick<ExperimentTelemetry, 'pills' | 'actionStates' | 'caption'> {
    const p = this.p;
    return {
      caption: this.caption(),
      pills: [
        { text: cases[p.mode], dotClass: '' },
        {
          text: rodCharge(p.chargeL) + ' · ' + rodCharge(p.chargeR),
          dotClass: p.transfer ? 'on-current' : '',
        },
        {
          text:
            p.stage === 3
              ? p.transfer
                ? p.alike
                  ? '相互排斥'
                  : '相互吸引'
                : '静止'
              : this.meta.stages[p.stage].label,
          dotClass: p.stage === 3 && p.transfer ? 'on-magnet' : '',
        },
      ],
      actionStates: { materials: { label: '换材料', active: p.mode !== 0 } },
    };
  }
  onComponentClick(id: string) {
    if (id === 'transfer' || id === 'rods') this.toggleSwitch();
  }
  protected diagram() {
    const p = this.p;
    let figure = wire('M74 29H286');
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1,
        x = 180 + side * 36;
      const a = p.angle * side;
      const q = i ? p.right : p.left;
      const rx = Math.round(x + Math.sin(a) * 113);
      const rz = Math.round(29 + Math.cos(a) * 113);
      const cx = Math.round(180 + side * (120 - 1.44 * p.padX));
      const cz = 142 - Math.round(p.padZ);
      const angle = Math.round((-a * 180) / Math.PI);
      const charge = p.transfer ? q : 0;
      figure +=
        wire('M' + x + ' 29L' + rx + ' ' + rz) +
        '<g transform="translate(' +
        rx +
        ' ' +
        rz +
        ') rotate(' +
        angle +
        ')"><rect x="-12" y="-39" width="24" height="78" rx="6" fill="' +
        chargeColor(charge) +
        '"/>' +
        note(0, 5, charge > 0 ? '+' : charge < 0 ? '−' : '', 'white') +
        '</g>' +
        '<rect x="' +
        (cx - 11) +
        '" y="' +
        (cz - 22) +
        '" width="22" height="44" rx="4" fill="' +
        chargeColor(-charge) +
        '"/>' +
        note(cx, cz + 4, charge > 0 ? '−' : charge < 0 ? '+' : '', 'white') +
        note(180 + side * 91, 207, padName(q) + ' 与 ' + rodName(q));
    }
    return circuitFigure(
      figure +
        note(
          180,
          18,
          p.stage === 3 && p.transfer
            ? p.alike
              ? '← 同种相斥 →'
              : '→ 异种相吸 ←'
            : this.meta.stages[p.stage].label,
        ),
    );
  }
}
export const createStaticElectricityExperiment = () => new Rubbing();
