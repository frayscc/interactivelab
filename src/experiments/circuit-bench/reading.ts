import type { Circuit } from './physics';
import './reading.css';

const round = (n: number) => String(+n.toFixed(4));
const divisions = 30;

/** The enlarged dial follows the same sweep and tick positions as ohm/cards.py.
 * No displayed value is sampled from the WebGL pixels. Both needles are driven
 * by the very same damped Movement, including during a brief test contact.
 */
function scale(current: boolean) {
  const radial = (i: number, r: number) => {
    const theta = ((-46 + (92 * i) / divisions) * Math.PI) / 180;
    return [160 + r * Math.sin(theta), 178 - r * Math.cos(theta)];
  };
  const xy = (i: number, r: number) => radial(i, r).map(round).join(' ');
  const rows = [
    [158, current ? 3 : 15],
    [105, current ? 0.6 : 3],
  ];
  let marks = '';
  for (const r of [145, 120]) {
    marks += `<path d="M${xy(0, r)} A${r} ${r} 0 0 1 ${xy(divisions, r)}"/>`;
  }
  for (let i = 0; i <= divisions; i++) {
    const major = !(i % 10),
      half = !(i % 5);
    const a = major ? 114 : half ? 117 : 120,
      b = major ? 149 : half ? 147 : 145;
    marks += `<path stroke-width="${major ? 2.2 : half ? 1.8 : 1.2}" d="M${xy(i, a)} L${xy(i, b)}"/>`;
  }
  const numbers = rows
    .map(([radius, max], row) => {
      const ticks = [0, 10, 20, 30]
        .map((i) => {
          const [x, y] = radial(i, radius);
          return `<text x="${x}" y="${y + 5}">${round((max * i) / divisions)}</text>`;
        })
        .join('');
      return `<g data-scale="${max}" fill="${row ? '#142735' : '#295178'}">${ticks}</g>`;
    })
    .join('');
  return `<svg aria-label="双量程${current ? '电流' : '电压'}表表盘" role="img" viewBox="0 0 320 185">
    <g fill="none" stroke="#233748">${marks}</g>
    <g text-anchor="middle" font-size="15" font-weight="600">${numbers}
      <text x="160" y="136" font-size="28" fill="#152634">${current ? 'A' : 'V'}</text>
    </g>
    <path d="M149 144h22 M149 149h5m3 0h5m3 0h5" stroke="#152634" stroke-width="1.6"/>
    <path data-reading-pointer fill="#b72924" d="M158.3 178L159.2 31L160 25L160.8 31L161.7 178Z"/>
    <circle cx="160" cy="178" r="6" fill="#243441"/>
  </svg>`;
}

/** A classroom estimate within half a small division is accepted. Volts and
 * amperes can also be entered in milli-units. Reject empty answers and
 * locale-specific malformed numbers before converting to Number. */
export function checkReading(
  input: string,
  measured: number,
  range: number,
  unit: 'A' | 'V',
  milli: boolean,
) {
  const value = input.normalize('NFKC').trim().replace('。', '.').replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(+value))
    return { ok: false, text: '请输入非负数，单位在右边选择。' };
  const given = +value / (milli ? 1000 : 1);
  const tolerance = range / divisions / 2 + 1e-5;
  const estimate = round((Math.round((measured / range) * divisions * 10) * range) / (10 * divisions));
  const exact = Math.abs(given - measured);
  if (given <= range + 1e-8 && exact <= tolerance)
    return { ok: true, text: '读数正确。指针约为 ' + estimate + ' ' + unit + '，允许相差半小格。' };
  const alt = range === (unit === 'A' ? 3 : 15) ? 0.2 : 5;
  if (Math.abs(given - measured * alt) <= tolerance * alt)
    return { ok: false, text: '看起来读了另一排刻度。请先核对所接的红色接线柱。' };
  if (given > range) return { ok: false, text: '读数超过量程，请检查单位和小数点。' };
  return {
    ok: false,
    text: (given > measured ? '读数偏大。' : '读数偏小。') + '先数清小格，再乘以每格的示数。',
  };
}

export class ReadingPractice {
  private readonly panel = document.createElement('form');
  private readonly input: HTMLInputElement;
  private readonly units: HTMLSelectElement;
  private readonly tip: HTMLButtonElement;
  private readonly check: HTMLButtonElement;
  private readonly pointer: SVGPathElement;
  private readonly status: HTMLElement;
  private readonly rangeLabel: HTMLElement;
  private readonly unit: 'A' | 'V';
  private revision = -1;
  private lastAngle = NaN;
  private lastIssue?: string;
  private hint = false;
  private readonly dismiss = (e: KeyboardEvent) => {
    if (this.active && e.key === 'Escape') this.hide();
  };

  constructor(private readonly p: Circuit) {
    const f = this.panel;
    this.unit = p.hasA ? 'A' : 'V';
    f.className = 'reading-practice surface-card hidden';
    f.setAttribute('aria-label', '读数练习');
    f.autocomplete = 'off';
    f.innerHTML = `
      <header><strong>读数练习</strong><span data-reading-range></span>
        <button type="button" aria-label="关闭读数练习" data-reading-close>×</button>
      </header>
      ${scale(p.hasA)}
      <div class="reading-entry">
        <input aria-label="我的读数" data-reading-input type="text" inputmode="decimal" maxlength="15" placeholder="输入读数">
        <select aria-label="读数单位" data-reading-unit><option>${this.unit}</option><option>m${this.unit}</option></select>
        <button type="submit" data-reading-check>核对</button>
      </div>
      <div class="reading-result"><output aria-live="polite"></output>
        <button type="button" data-reading-tip>提示</button>
      </div>`;
    this.input = f.querySelector('input')!;
    this.units = f.querySelector('select')!;
    this.tip = f.querySelector('[data-reading-tip]')!;
    this.check = f.querySelector('[data-reading-check]')!;
    this.pointer = f.querySelector('[data-reading-pointer]')!;
    this.status = f.querySelector('output')!;
    this.rangeLabel = f.querySelector('[data-reading-range]')!;
    f.querySelector<HTMLButtonElement>('[data-reading-close]')!.onclick = () => this.hide();
    this.tip.onclick = () => {
      this.hint = !this.hint;
      this.guide();
    };
    this.input.oninput = this.units.onchange = () => this.guide();
    f.onsubmit = (e) => {
      e.preventDefault();
      this.sync();
      if (!this.active || this.check.disabled) return;
      const result = checkReading(
        this.input.value,
        p.hasA ? p.a : p.v,
        this.range,
        this.unit,
        this.units.selectedIndex === 1,
      );
      this.note(result.text, result.ok ? 'correct' : 'retry');
      if (!result.ok) this.input.select();
    };
    f.onkeydown = (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    };
    document.body.append(f);
  }

  get active() {
    return !this.panel.classList.contains('hidden');
  }
  private get range() {
    return this.p.hasA ? this.p.aRange : this.p.vRange;
  }
  private note(text: string, state = '') {
    this.status.textContent = text;
    this.status.dataset.state = state;
  }
  private guide() {
    this.tip.setAttribute('aria-pressed', String(this.hint));
    this.tip.textContent = this.hint ? '收起' : '提示';
    for (const row of this.panel.querySelectorAll<SVGGElement>('[data-scale]')) {
      row.style.opacity = this.hint && Number(row.dataset.scale) !== this.range ? '0.25' : '1';
    }
    if (this.hint) {
      const high = this.range === (this.p.hasA ? 3 : 15);
      const division = round(this.range / divisions);
      this.note(
        '读' +
          (high ? '上' : '下') +
          '排，共 30 格。每格 ' +
          this.range +
          ' ÷ 30 ＝ ' +
          division +
          ' ' +
          this.unit +
          '。',
      );
    } else if (this.lastIssue) {
      this.note(this.lastIssue);
    } else this.note('先确认量程，再估读指针所在位置。');
  }

  sync() {
    if (!this.active) return;
    const p = this.p,
      angle = p.hasA ? p.ammeter.deflection : p.voltmeter.deflection;
    if (this.lastAngle !== angle) {
      this.lastAngle = angle;
      this.pointer.setAttribute('transform', 'rotate(' + (92 * angle - 46) + ' 160 178)');
    }
    const issue = p.issue;
    if (this.revision === p.revision && this.lastIssue === issue) return;
    this.revision = p.revision;
    this.lastIssue = issue;
    this.rangeLabel.textContent = '0 – ' + this.range + ' ' + this.unit;
    this.input.value = '';
    this.hint = false;
    this.input.disabled = this.check.disabled = this.units.disabled = !!issue;
    this.tip.disabled = p.backwards || p.overload || p.result.short;
    this.guide();
  }

  toggle() {
    if (this.active) return this.hide();
    this.revision = -1;
    this.lastAngle = NaN;
    this.panel.classList.remove('hidden');
    window.addEventListener('keydown', this.dismiss);
    this.sync();
  }
  hide() {
    this.panel.classList.add('hidden');
    window.removeEventListener('keydown', this.dismiss);
  }
  dispose() {
    this.hide();
    this.panel.remove();
  }
}
