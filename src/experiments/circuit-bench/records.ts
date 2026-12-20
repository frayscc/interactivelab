import type { Circuit } from './physics';
import type { ClassroomTable } from '../../core/types';

type Row = { name: string; group: string; values: string[]; x: number; y: number };
export class Observations implements ClassroomTable {
  private readonly rows: Row[] = [];
  constructor(private p: Circuit) {}
  private get group() {
    const p = this.p;
    if (p.custom) return '自主接线';
    if (p.law) return (p.parallel ? '并联' : '串联') + (p.variant ? ' · 异规格' : ' · 同规格');
    if (p.id === 'resistance-factors') return '样线对照';
    if (p.measuringR) return p.resistor ? '定值电阻' : '小灯泡';
    if (p.id === 'lamp-power') return p.lamp.volts + ' V 灯泡';
    if (p.id === 'rheostat') return p.resistor ? '定值电阻' : '小灯泡';
    return p.hasA ? '电流表' : '电压表';
  }
  private get columns() {
    const p = this.p;
    if (p.law || p.meterLesson) return ['测点', '量程', p.hasA ? 'I / A' : 'U / V'];
    if (p.id === 'resistance-factors') return ['材料', '长度 / 截面', 'I / A'];
    return ['U / V', 'I / A', p.id === 'lamp-power' ? 'P / W' : 'R / Ω'];
  }
  private read(): Row | string {
    const p = this.p;
    if (p.issue) return p.issue;
    const group = this.group;
    const u = +p.v.toFixed(3),
      i = +p.a.toFixed(4);
    if (p.custom && (p.law || p.measuringR || p.id === 'lamp-power')) return '请恢复示范接线后记录指定测点';
    if (p.law || p.meterLesson) {
      const name = p.custom ? '自接' : p.id === 'ammeter' ? '干路' : p.pointLabel;
      const range = p.hasA ? p.aRange + ' A' : p.vRange + ' V',
        y = p.hasA ? i : u;
      return { name, group, values: [name, range, y.toFixed(p.hasA ? 3 : 2)], x: p.point, y };
    }
    if (p.id === 'resistance-factors') {
      const s = p.sample;
      return {
        name: s.material,
        group,
        values: [s.material, s.length + ' L / ' + s.area + ' S', i.toFixed(3)],
        x: p.variant,
        y: i,
      };
    }
    if (i <= 0 || u <= 0) return '请检查两表接线，确认有示数再记录';
    const power = p.id === 'lamp-power',
      y = power ? i * u : u / i;
    return { name: u + ' V', group, values: [u.toFixed(3), i.toFixed(4), y.toFixed(power ? 3 : 2)], x: u, y };
  }
  record() {
    const r = this.read();
    if (typeof r !== 'string' && this.canAdd(r)) this.rows.push(r);
  }
  private canAdd(r: Row) {
    return !this.rows.some((row) => row.group === r.group && row.values.join() === r.values.join());
  }
  remove(i: number) {
    this.rows.splice(i, 1);
  }
  snapshot() {
    const row = this.read(),
      allowed = typeof row !== 'string' && this.canAdd(row);
    const hint = typeof row === 'string' ? row : !allowed ? '已记录，改变条件后继续' : row.values.join('　');
    const subset = this.rows.filter((r) => r.group === this.group);
    const p = this.p;
    let conclusion = '改变一个条件，重复测量。';
    if (p.measuringR) {
      conclusion = !p.resistor
        ? '灯丝电阻随温度改变，不能把各工作点的电阻求平均。'
        : subset.length < 3
          ? '调节滑片，至少测三次。'
          : '定值电阻的平均值约为 ' +
            (subset.reduce((s, r) => s + Number(r.values[2]), 0) / subset.length).toFixed(2) +
            ' Ω。';
    } else if (p.id === 'lamp-power')
      conclusion = '用 P＝UI 算出实际功率。额定电压为 ' + p.lamp.volts + ' V。';
    else if (p.law && new Set(subset.filter((r) => r.x < 3).map((r) => r.x)).size === 3)
      conclusion = p.hasA
        ? p.parallel
          ? '干路电流等于各支路电流之和。'
          : '串联电路各处电流相等。'
        : p.parallel
          ? '各支路电压等于电源电压。'
          : '两灯电压之和等于电源电压。';
    const caption = [...new Set(this.rows.map((r) => r.group))];
    const groups = this.rows.map((r) => caption.indexOf(r.group) + 1);
    const max = Math.max(0.001, ...subset.map((r) => r.y));
    const chart = subset
      .map((r, i) => {
        const w = 272 / subset.length,
          x = 24 + w * (i + 0.5),
          y = 140 - (102 * r.y) / max;
        return (
          '<rect x="' +
          (x - Math.min(w * 0.32, 24)) +
          '" y="' +
          y +
          '" width="' +
          Math.min(w * 0.64, 48) +
          '" height="' +
          (140 - y) +
          '" rx="3" fill="#2381d8"/><text x="' +
          x +
          '" y="' +
          (y - 6) +
          '">' +
          r.values[2] +
          '</text><text x="' +
          x +
          '" y="157">' +
          (subset.length < 6 ? r.name : '第' + (i + 1) + '次') +
          '</text>'
        );
      })
      .join('');
    return {
      columns: this.columns,
      hint,
      allowed,
      rows: this.rows.map((r, i) => [String(groups[i]), ...r.values]),
      group: this.group,
      summary: caption.map((c, i) => i + 1 + ' ' + c).join('　') + (caption.length ? '。' : '') + conclusion,
      chart: subset.length
        ? '<g font-size="11" fill="#34455b" text-anchor="middle"><text x="160" y="16">' +
          this.columns[2] +
          ' · ' +
          this.group +
          '</text><path d="M20 140 H300" stroke="#a7acb3"/>' +
          chart +
          '</g>'
        : '',
    };
  }
}
