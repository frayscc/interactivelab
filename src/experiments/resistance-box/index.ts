import * as T from 'three';
import { Instrument, bench, stages, label, clamp, H } from '../instruments/base';
import type {
  ExperimentMeta,
  ExperimentTelemetry,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';

const parts = ['kilo', 'hundred', 'ten', 'unit'];
const units = [1000, 100, 10, 1];
const ex = [2, 0, 9, 3];
const centres = [
  [-31, -16],
  [-31, 40],
  [31, 40],
  [31, -16],
];
const openView = { pos: [-0.046, 0.32, 0.096], target: [0, 0.022, -0.008] } as const;
const close = { pos: [-0.048, 0.128, 0.041], target: [-0.031, 0.031, 0.016] } as const;
const outer = ['moving_lid', 'moving_case', 'shared_marks', ...parts.map((z) => 'moving_' + z + '_wheel')];
const digits = (val: number) => ((val % 10) + 10) % 10;

// All nine resistors share a batch. Assign vertices by their polar angle
// about the stud axis once, so a detent change needs no new draw calls.
function colorSections(root: T.Object3D, index: number) {
  const [x, y] = centres[index];
  const writes: ((n: number) => void)[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    const geo = (o.geometry = o.geometry.clone());
    const pos = geo.getAttribute('position');
    const band = new Uint8Array(pos.count);
    const attr = new T.BufferAttribute(new Float32Array(pos.count * 3), 3);
    const v = new T.Vector3();
    for (let j = 0; j < pos.count; j++) {
      v.fromBufferAttribute(pos, j).applyMatrix4(o.matrixWorld);
      const t = Math.atan2(v.x * 1000 - x, v.z * 1000 + y);
      band[j] = Math.floor((((t + 2 * Math.PI) % (2 * Math.PI)) * 5) / Math.PI);
    }
    geo.setAttribute('color', attr);
    o.material.vertexColors = true;
    o.material.needsUpdate = true;
    writes.push((n) => {
      for (let j = 0; j < pos.count; j++) {
        if (band[j] < n) attr.setXYZ(j, 1, 0.33, 0.03);
        else attr.setXYZ(j, 1, 1, 1);
      }
      attr.needsUpdate = true;
    });
  });
  return (n: number) => {
    for (const write of writes) write(n);
  };
}

class ResistanceBox extends Instrument {
  readonly meta: ExperimentMeta = {
    ...bench,
    id: 'resistance-box',
    title: '电阻箱',
    modelUrl: './models/resistance-box.glb',
    subtitle: '用十进式旋钮选择串联电阻的段数',
    switchLabels: ['打开上盖', '合上上盖'],
    stages: stages('千位 ×1000', '百位 ×100', '十位 ×10', '个位 ×1'),
    extraActions: [
      { id: 'next', label: '换倍率' },
      { id: 'zero', label: '归零' },
    ],
    extraSliders: [{ id: 'digit', label: '当前档位', min: 0, max: 9, step: 1, value: 2 }],
    faults: [
      { id: 'normal', label: '正常' },
      { id: 'broken', label: '十位滑片接触不良' },
    ],
    cameraPresets: [
      { id: 'overview', label: '全景', morph: 0, pos: [0.045, 0.363, 0.17], target: [0, 0.025, 0] },
      { id: 'digits', label: '读数', morph: 0, pos: [0, 0.375, 0.01], target: [0, 0.042, -0.008] },
      { id: 'inner', label: '内部结构', morph: 1, ...openView },
      { id: 'blade', label: '触点', morph: 1, ...close },
    ],
    pipTargets: [
      { id: 'inner', tabLabel: '旋钮', title: '十进式调节', zoom: '1.3×', ...openView },
      { id: 'blade', tabLabel: '千位', title: '千欧组', zoom: '3.6×', ...close },
    ],
  };
  private setting = [...ex];
  private positions = [...ex];
  private selectedDigit = 0;
  private last = [-1, -1, -1, -1];
  private color: ((n: number) => void)[] = [];
  private caps: T.Object3D[] = [];
  private faces = new Set<T.MeshStandardMaterial>();
  private previousMorph = 0;
  private previousOpen?: boolean;
  private previousSelected = -1;
  private autoTime = 0;
  private autoIndex = 0;
  private altered = true;
  private inside = false;
  private get switching() {
    return this.positions.some((x, i) => x !== this.setting[i]);
  }
  private get resistance() {
    return this.fault === 'normal' && !this.switching
      ? this.setting.reduce((sum, v, i) => sum + units[i] * v, 0)
      : null;
  }
  private get result() {
    return this.resistance === null ? (this.switching ? '换档中' : '断路') : this.resistance + ' Ω';
  }

  async mount(ctx: StageHostContext) {
    const names: Record<string, string> = { shared_jacks: 'posts' };
    for (const id of parts)
      names['moving_' + id + '_wheel'] = names['moving_' + id + '_arm'] = names['shared_' + id] = id;
    // The cover can be opened independently of the global cutaway preset.
    await this.load(ctx, names, ['realistic_baseboard']);
    this.caps = outer.map((name) => this.node(name));
    for (const cap of this.caps)
      cap.traverse((o) => {
        if (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial) {
          this.faces.add(o.material);
        }
      });
    this.color = parts.map((id, i) => colorSections(this.node('shared_' + id), i));
    ctx.setLabels(parts.map((id, i) => label(id, '×' + units[i], centres[i][0], centres[i][1], 64)));
  }
  toggleSwitch() {
    this.closed = !this.closed;
    this.audio.playContactTick(false, this.speed);
  }
  private setDigit(i: number, value: number) {
    this.selectedDigit = i;
    if (this.setting[i] === value) return;
    this.setting[i] = value;
    this.audio.playContactTick(false, this.speed);
  }
  onComponentClick(id: string) {
    const i = parts.indexOf(id);
    if (i < 0) return;
    this.playing = false;
    this.setDigit(i, digits(this.setting[i] + 1));
  }
  setSliderValue(id: string, v: number) {
    if (id !== 'digit' || !Number.isFinite(v)) return;
    this.playing = false;
    this.setDigit(this.selectedDigit, Math.round(clamp(v, 9)));
  }
  triggerAction(id: string) {
    this.playing = false;
    if (id === 'next') this.selectedDigit = (this.selectedDigit + 1) % 4;
    if (id === 'zero') {
      this.setting.fill(0);
      this.autoIndex = this.autoTime = this.selectedDigit = 0;
    }
  }
  override setPlaying(run: boolean) {
    this.playing = run;
    if (run && this.autoIndex === 0) {
      this.setting.fill(0);
      this.autoTime = 0;
    }
  }
  private exampleStep() {
    if (this.autoIndex === 0) this.setting.fill(0);
    this.setDigit(this.autoIndex, ex[this.autoIndex]);
    this.autoIndex = (this.autoIndex + 1) % 4;
    if (this.autoIndex === 0) this.playing = false;
  }
  triggerSingleStep() {
    this.playing = false;
    this.autoTime = 0;
    this.exampleStep();
  }
  setFault(id: string) {
    this.fault = id === 'broken' ? 'broken' : 'normal';
    this.altered = true;
  }
  private integrate = () => {
    if (this.playing && (this.autoTime += H) >= 1.15) {
      this.autoTime = 0;
      this.exampleStep();
    }
    for (let i = 0; i < 4; i++) {
      const d = this.setting[i] - this.positions[i];
      if (d === 0) continue;
      this.positions[i] += Math.sign(d) * Math.min(Math.abs(d), H * 14);
      this.altered = true;
    }
  };
  updatePhysics(dt: number) {
    if (!this.playing && !this.switching) return false;
    this.tick(dt, this.integrate);
    return this.altered;
  }
  syncVisuals(_dt: number, { morphValue }: VisualSyncOptions) {
    if (!this.ctx) return false;
    const schema = morphValue >= 0.72;
    if (schema !== this.previousMorph >= 0.72) this.closed = schema;
    const open = this.closed;
    const change = this.previousOpen !== open || this.previousSelected !== this.selectedDigit;
    if (change || morphValue !== this.previousMorph) {
      this.previousMorph = morphValue;
      for (const n of this.caps) n.visible = !open;
      const alpha = schema ? 1 : 1 - T.MathUtils.smoothstep(morphValue, 0.08, 0.66) * 0.9;
      for (const m of this.faces) {
        if (m.transparent !== alpha < 0.995) {
          m.transparent = alpha < 0.995;
          m.depthWrite = !m.transparent;
          m.needsUpdate = true;
        }
        m.opacity = alpha;
      }
    }
    if (change) {
      this.previousOpen = this.inside = open;
      this.previousSelected = this.selectedDigit;
      this.ctx.setLabels(
        parts.map((id, i) => label(id, '×' + units[i], centres[i][0], centres[i][1], open ? 37 : 64)),
      );
    }
    if (this.altered || change) {
      for (let i = 0; i < 4; i++) {
        const theta = (this.positions[i] * Math.PI) / 5;
        const arm = this.node('moving_' + parts[i] + '_arm');
        arm.rotation.y = this.node('moving_' + parts[i] + '_wheel').rotation.y = theta;
        arm.position.y = i === 2 && this.fault === 'broken' ? 0.002 : 0;
        const count = arm.position.y || this.positions[i] !== this.setting[i] ? 0 : this.setting[i];
        if (this.last[i] !== count) this.color[i]((this.last[i] = count));
      }
      this.ctx.invalidateShadows();
    }
    this.active = this.altered || change;
    this.altered = false;
    return this.active;
  }
  getTelemetry(): ExperimentTelemetry {
    const d = this.selectedDigit,
      n = this.setting[d];
    return {
      ...this.status(),
      pills: [
        { text: '总阻值 ' + this.result, dotClass: 'on-current' },
        { text: '倍率 ×' + units[d], dotClass: 'on-contact' },
        { text: n + ' 段 · ' + units[d] * n + ' Ω', dotClass: '' },
      ],
      activeStage: d,
      caption:
        this.fault === 'broken'
          ? '十位滑片脱离触点，四组电阻串联的通路断开。'
          : this.playing
            ? '按千、百、十、个位依次设置 2、0、9、3，合计 2093 Ω。'
            : this.inside
              ? '橙色标出接入的电阻。0 档直通，每拨一格多接入一段。四组串联，阻值相加。'
              : '点击任一旋钮增一档，或切换倍率后拖动档位。读固定三角指针处的数字，再乘倍率相加。',
      actionStates: { next: { label: '换倍率', active: false }, zero: { label: '归零', active: false } },
      sliderStates: { digit: { value: n, readout: n + ' 档' } },
    };
  }
  syncDiagram(svg: SVGSVGElement) {
    const x = 41;
    let rows = '';
    for (let i = 0; i < 4; i++) {
      const y = 47 + 36 * i,
        end = x + 22 * this.setting[i];
      const unplug = i === 2 && this.fault === 'broken';
      const colour = this.selectedDigit === i ? '#096dd2' : '#415166';
      if (i > 0)
        rows +=
          '<path d="M254 ' + (y - 18) + 'H22V' + y + 'H41" stroke="#8294aa" stroke-width="1.6" fill="none"/>';
      rows += `<path d="M${end} ${y + (unplug ? 8 : 0)}V${y + 18}H254" stroke="${colour}" fill="none" stroke-width="2"/>
        <path d="M${x} ${y}H239" stroke="#8593a5" stroke-width="2"/>
        <text x="301" y="${y + 10}" fill="${colour}" font-weight="600">${this.setting[i]} × ${units[i]}</text>`;
      for (let j = 0; j <= 9; j++) {
        rows += `<circle cx="${x + j * 22}" cy="${y}" r="2.8" fill="${this.setting[i] === j ? colour : '#8593a5'}"/>`;
        if (j < 9)
          rows += `<rect x="${x + 5 + j * 22}" y="${y - 4}" width="12" height="8" rx="2" fill="${j < this.setting[i] ? '#f69937' : '#dde5ee'}" stroke="#78869a"/>`;
      }
    }
    this.diagram(
      svg,
      '每排九个等值电阻，四排串联',
      rows +
        `<path d="M18 47H41" stroke="#c24a3b" stroke-width="2"/>
      <circle cx="18" cy="47" r="4" fill="#c24a3b"/><circle cx="254" cy="173" r="4" fill="#334155"/>`,
      this.setting.map((n, i) => n * units[i]).join(' + ') +
        (this.resistance === null ? '　' + this.result : ' = ' + this.result),
    );
  }
  reset() {
    this.resetClock();
    this.selectedDigit = this.autoTime = this.autoIndex = 0;
    this.positions = [...ex];
    this.setting = [...ex];
    this.altered = true;
  }
  getDebugApi() {
    return {
      getState: () => ({
        ...this.status(),
        digits: [...this.setting],
        positions: [...this.positions],
        resistance: this.resistance,
        inside: this.inside,
        selectedDigit: this.selectedDigit,
      }),
    };
  }
}
export const createResistanceBoxExperiment = () => new ResistanceBox();
