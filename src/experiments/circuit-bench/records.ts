import type { Circuit } from './physics';
import type { ClassroomTable } from '../../core/types';

/** Equipment settings select a blank form. Only explicit teacher verification
 * can request simulated values. Nothing from reference() enters the dataset. */
export class Observations implements ClassroomTable {
  constructor(private readonly p: Circuit) {}

  get group() {
    const p = this.p;
    const prefix = p.custom ? '自接 · ' : '';
    if (p.law)
      return p.custom ? '自主接线' : (p.parallel ? '并联' : '串联') + (p.variant ? ' · 异规格' : ' · 同规格');
    if (p.id === 'resistance-factors') return prefix + '样线对照';
    if (p.measuringR || p.id === 'rheostat') return prefix + (p.resistor ? '定值电阻' : '小灯泡');
    if (p.id === 'lamp-power') return prefix + p.lamp.volts + ' V 灯泡';
    return prefix + (p.hasA ? '电流表' : '电压表');
  }

  get columns(): ClassroomTable['columns'] {
    const p = this.p;
    const unit = p.hasA ? 'A' : 'V';
    const u = { name: 'U / V', max: p.vRange };
    const i = { name: 'I / A', max: p.aRange };
    const text = (name: string) => ({ name, text: true });
    if (p.meterLesson) {
      return [
        text('测点'),
        { name: '量程 / ' + unit, positive: true },
        { name: '每格 / ' + unit, positive: true },
        { name: p.hasA ? 'I / A' : 'U / V' },
      ];
    }
    if (p.law) return [text('测点'), p.hasA ? i : u];
    if (p.id === 'resistance-factors') return [text('样线条件'), text('改变因素'), i];
    if (p.id === 'lamp-power') return [u, i, text('亮度'), { name: 'P / W' }];
    if (p.id === 'rheostat') return [text('接线柱'), text('移动方向'), text('示数变化')];
    return [u, i, { name: 'R / Ω' }];
  }

  get comparison() {
    return this.p.id === 'rheostat' ? -1 : this.columns.length - 1;
  }

  get warning() {
    return this.p.overload || this.p.backwards || this.p.result.short ? this.p.issue : '';
  }

  reference() {
    const p = this.p;
    if (p.issue) return p.issue;
    return [p.hasV && p.v.toFixed(2) + ' V', p.hasA && p.a.toFixed(3) + ' A'].filter(Boolean).join(' · ');
  }
}
