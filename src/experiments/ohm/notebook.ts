import type { ClassroomTable, ExperimentModule, ExperimentReading } from '../../core/types';
import './notebook.css';
import { heatGraph } from '../specific-heat/notebook';
import type { Heating } from '../specific-heat/physics';

type Sample = Omit<ExperimentReading, 'issue'>;
const round = (v: number, digits: number) => Number(v.toFixed(digits));
const valueX = (row: Sample, inverse: boolean) => (inverse ? row.resistance : row.voltage);

// Least squares for I = b·U or I = b·(1/R). Neither the source voltage
// nor the resistance setting is consulted. A single dot is a valid first plot.
export function graph(rows: Sample[], inverse: boolean, fit = false) {
  const points = rows.map((r, i) => ({ x: valueX(r, inverse), y: r.current, i }));
  const xMax = inverse ? Math.max(25, 5 * Math.ceil(Math.max(...points.map((p) => p.x)) / 5)) : 3;
  const max = Math.max(...points.map((p) => p.y), 0.05);
  const xDivisions = inverse ? 5 : 6;
  const yStep = [0.01, 0.02, 0.025, 0.05, 0.1].find((s) => s * 6 >= max) ?? 0.1;
  const yDivisions = Math.max(3, Math.ceil(max / yStep - 1e-9));
  const sx = (x: number) => round(41 + (242 * x) / xMax, 2);
  const sy = (y: number) => round(151 - (118 * y) / (yDivisions * yStep), 2);
  const basis = (x: number) => (inverse ? 1 / x : x);
  const coefficient =
    !fit || new Set(points.map((p) => p.x)).size < 3
      ? 0
      : points.reduce((a, p) => a + basis(p.x) * p.y, 0) / points.reduce((a, p) => a + basis(p.x) ** 2, 0);
  const ticks =
    Array.from({ length: yDivisions }, (_, i) => {
      const y = (i + 1) * yStep;
      return `<path d="M41 ${sy(y)}H283" stroke="#dee5ec"/>
      <text x="33" y="${sy(y) + 4}" text-anchor="end">${y.toFixed(yStep === 0.025 ? 3 : 2)}</text>`;
    }).join('') +
    Array.from({ length: xDivisions }, (_, i) => {
      const x = ((i + 1) * xMax) / xDivisions;
      return `<path d="M${sx(x)} 151V33" stroke="#dee5ec"/>
      <text x="${sx(x)}" y="168" text-anchor="middle">${round(x, 1)}</text>`;
    }).join('');
  let line = '';
  if (coefficient > 0) {
    const left = inverse ? Math.min(...points.map((p) => p.x)) : 0;
    const right = Math.max(...points.map((p) => p.x));
    const path = Array.from({ length: 81 }, (_, i) => {
      const x = left + ((right - left) * i) / 80;
      return (i ? 'L' : 'M') + sx(x) + ' ' + sy(coefficient * basis(x));
    }).join(' ');
    line = `<path class="fit" d="${path}" stroke="#0071e3" stroke-width="2.2" fill="none"/>`;
  }
  const unit = inverse ? 'Ω' : 'V';
  const dots = points
    .map(
      ({ x, y, i }) =>
        `<circle cx="${sx(x)}" cy="${sy(y)}" r="4.4" data-row="${i}" tabindex="0">
      <title>第 ${i + 1} 组 · ${x} ${unit} · ${y} A</title></circle>`,
    )
    .join('');
  const svg = `<g font-size="11" fill="#515154">${ticks}
    <path stroke="#515154" stroke-width="1.35" d="M37 24l4 -6 4 6 M41 18V151H310l-6 -4 M310 151l-6 4" fill="none"/>
    <text x="31" y="165">0</text>
    <g font-size="12" fill="#1d1d1f" font-weight="600"><text x="12" y="13">I / A</text>
    <text x="314" y="142" text-anchor="end">${inverse ? 'R / Ω' : 'U / V'}</text></g>
    ${line}${dots}</g>`;
  return { svg, coefficient, points };
}

type Columns = ClassroomTable['columns'];
// Keep the original strings (including trailing zeros) even while a cell is
// incomplete or outside its range. Only complete rows are sent to graphs.
export function validateEntry(id: string, columns: Columns, row: string[]) {
  const values: number[] = [];
  for (const [i, col] of columns.entries()) {
    const text = row[i]?.normalize('NFKC').trim().replace(/[。,]/, '.');
    if (!text && id === 'resistance-measurement' && i === 2 && values[1] === 0) continue;
    if (!text) return '请填写' + col.name;
    if (col.text) continue;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || !Number.isFinite(+text)) return col.name + ' 请输入非负数';
    const n = Number(text);
    values[i] = n;
    if (col.positive && !n) return col.name + ' 应大于零';
    if (col.max !== undefined && n > col.max) return col.name + ' 超出范围，请核对量程和单位';
    if (id === 'ammeter' || id === 'voltmeter') {
      if (i === 1 && !(id === 'ammeter' ? [0.6, 3] : [3, 15]).includes(n)) return '请核对所接的量程和单位';
      if (i === 3 && n > values[1]) return '读数超过所填量程，请检查';
    }
  }
  if (id === 'resistance-measurement' && !values[1]) return 'I 为零，不能计算 R，本行保留但不参加比较';
  return values;
}

function barChart(series: number[][], labels: string[], indexes: number[]) {
  const max = Math.max(0.001, ...series.flat());
  const slot = 280 / series.length;
  const w = Math.min(slot * 0.68, 48 * labels.length) / labels.length;
  const colors = ['#087e7c', '#d77c0a'];
  const bars = series
    .map((values, i) => {
      const x = 20 + slot * (i + 0.5);
      return (
        values
          .map((n, j) => {
            const h = (n / max) * 102;
            const left = x + (j - labels.length / 2) * w;
            return (
              '<rect x="' +
              left +
              '" y="' +
              (145 - h) +
              '" width="' +
              w +
              '" height="' +
              h +
              '" fill="' +
              colors[j] +
              '"/>' +
              (slot > labels.length * 34
                ? '<text x="' + (left + w / 2) + '" y="' + (140 - h) + '">' + Number(n.toPrecision(4)) + '</text>'
                : '')
            );
          })
          .join('') + (slot >= 14 ? '<text x="' + x + '" y="161">' + (indexes[i] + 1) + '</text>' : '')
      );
    })
    .join('');
  return (
    '<g font-size="11" fill="#34455b" text-anchor="middle">' +
    labels
      .map(
        (label, i) =>
          '<text x="' +
          (labels.length === 1 ? 160 : 90 + 140 * i) +
          '" y="17" fill="' +
          colors[i] +
          '">' +
          label +
          '</text>',
      )
      .join('') +
    '<path d="M20 145 H300" stroke="#a7acb3"/>' +
    bars +
    '</g>'
  );
}

export class Notebook {
  private readonly button = document.getElementById('btn-notebook')!;
  private readonly card = document.getElementById('notebook')!;
  private readonly record = document.querySelector<HTMLButtonElement>('#record-reading')!;
  private readonly plot = document.querySelector<HTMLButtonElement>('#plot-readings')!;
  private readonly body = this.card.querySelector('tbody')!;
  private readonly hint = document.getElementById('reading-hint')!;
  private readonly chart = document.getElementById('reading-chart')!;
  private readonly fit = document.createElement('button');
  private readonly compare = document.createElement('button');
  private readonly clear = document.createElement('button');
  private readonly save = document.createElement('button');
  private readonly readout = document.createElement('span');
  private readonly tables = new Map<string, string[][]>();
  private experiment?: ExperimentModule;
  private key = '';
  private columns: Columns = [];
  private rows: string[][] = [];
  private plotting = false;
  private fitting = false;
  private checking = false;
  private get id() {
    return this.experiment!.meta.id;
  }
  private get thermal() {
    return !!this.experiment?.getHeatReading;
  }
  private get inverse() {
    return this.id === 'current-resistance';
  }
  private get heat() {
    return (this.experiment as (ExperimentModule & { getHeatLog?(): Heating }) | undefined)?.getHeatLog?.();
  }
  private get group() {
    if (this.thermal) return this.heat?.equalRise ? '同升 30 ℃' : '等时加热';
    return this.experiment?.observations?.group ?? (this.inverse ? '目标 U = 1.50 V' : '固定 R = 10 Ω');
  }

  constructor(
    closeDiagram: () => void,
    private layoutChanged: () => void,
  ) {
    this.record.textContent = '新增一行';
    this.record.disabled = false;
    this.readout.className = 'reading-reference';
    this.readout.hidden = true;
    this.hint.after(this.readout);
    const tools = document.createElement('div');
    tools.className = 'reading-tools';
    this.compare.textContent = '教师核对';
    this.compare.setAttribute('aria-pressed', 'false');
    this.clear.textContent = '清空本组';
    this.save.textContent = '导出本组';
    tools.append(this.compare, this.save, this.clear);
    this.card.append(tools);
    this.fit.id = 'fit-readings';
    this.chart.append(this.fit);
    this.button.onclick = () => {
      if (!this.card.classList.contains('hidden')) return this.close();
      closeDiagram();
      this.card.classList.remove('hidden');
      this.button.setAttribute('aria-expanded', 'true');
      this.button.classList.add('active');
      this.draw();
      this.layoutChanged();
    };
    document.getElementById('notebook-close')!.onclick = () => this.close();
    this.record.onclick = () => {
      this.rows.push(this.columns.map(() => ''));
      this.renderRows();
      this.body.lastElementChild?.querySelector('input')?.focus({ preventScroll: true });
      const wrap = this.body.closest('.table-wrap')!;
      wrap.scrollTop = wrap.scrollHeight;
    };
    this.plot.onclick = () => {
      this.plotting = !this.plotting;
      this.updateChart();
    };
    this.fit.onclick = () => {
      this.fitting = !this.fitting;
      this.updateChart();
    };
    this.compare.onclick = () => {
      this.setChecking(!this.checking);
      this.sync();
    };
    this.clear.onclick = () => {
      if (confirm('清空「' + this.group + '」中的手填记录？')) {
        this.rows.length = 0;
        this.renderRows();
      }
    };
    this.save.onclick = () => this.exportGroup();
    this.body.onclick = (e) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>('button[data-delete]');
      if (!btn) return;
      this.rows.splice(Number(btn.dataset.delete), 1);
      this.renderRows();
    };
    this.body.onkeydown = (e) => {
      if (!(e.target instanceof HTMLInputElement)) return;
      e.stopPropagation();
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      const inputs = [...this.body.querySelectorAll('input')];
      const next = inputs[inputs.indexOf(e.target) + 1];
      (next ?? this.record).focus();
    };
    const highlight = (e: Event) => {
      const row = (e.target as Element).closest<HTMLElement>('[data-row]')?.dataset.row;
      this.card.querySelectorAll<HTMLElement>('[data-row]').forEach((el) => {
        el.classList.toggle('matched', el.dataset.row === row);
      });
    };
    this.card.addEventListener('pointerover', highlight);
    this.card.addEventListener('focusin', highlight);
    this.card.addEventListener('pointerleave', highlight);
  }

  bind(exp: ExperimentModule) {
    this.close();
    this.experiment = exp.getReading || exp.getHeatReading || exp.observations ? exp : undefined;
    this.button.classList.toggle('hidden', !this.experiment);
    this.button.textContent = '实验记录';
    this.key = '';
  }

  private setChecking(on: boolean) {
    this.checking = on;
    this.compare.setAttribute('aria-pressed', String(on));
    this.compare.textContent = on ? '收起核对' : '教师核对';
  }

  close() {
    if (this.card.classList.contains('hidden')) return;
    this.setChecking(false);
    this.card.classList.add('hidden');
    this.button.setAttribute('aria-expanded', 'false');
    this.button.classList.remove('active');
    this.layoutChanged();
  }

  sync() {
    const exp = this.experiment;
    if (!exp || this.card.classList.contains('hidden')) return;
    if (this.key !== this.id + ':' + this.group) return this.draw();
    const p = this.heat;
    let text = p
      ? p.equalRise
        ? '计时　水 ' + p.waterTime.toFixed(1) + ' s · 油 ' + p.oilTime.toFixed(1) + ' s'
        : '计时 ' + p.elapsed.toFixed(1) + ' s'
      : (exp.observations?.warning ?? '');
    if (this.checking && !exp.observations?.warning) {
      const r = exp.getReading?.();
      const check = p
        ? '水 ' + p.water.toFixed(1) + ' ℃ · 油 ' + p.oil.toFixed(1) + ' ℃'
        : r
          ? r.issue || r.voltage.toFixed(2) + ' V · ' + r.current.toFixed(3) + ' A'
          : exp.observations?.reference();
      text += (text ? '　' : '') + '核对 · ' + check;
    }
    if (this.readout.textContent !== text) {
      this.readout.textContent = text;
      this.readout.hidden = !text;
    }
  }

  private draw() {
    const exp = this.experiment!;
    const key = this.id + ':' + this.group;
    if (key !== this.key) {
      this.key = key;
      this.setChecking(false);
      this.plotting = this.fitting = false;
      if (!this.tables.has(key)) this.tables.set(key, []);
      this.rows = this.tables.get(key)!;
      if (this.thermal) {
        this.columns = this.heat?.equalRise
          ? [
              { name: '水用时 / s', max: 210 },
              { name: '油用时 / s', max: 210 },
            ]
          : [
              { name: '时间 / s', max: 210 },
              { name: '水 / ℃', max: 90 },
              { name: '油 / ℃', max: 90 },
            ];
      } else if (exp.observations) {
        this.columns = exp.observations.columns;
      } else {
        this.columns = [
          { name: 'U / V', max: 3 },
          { name: 'I / A', max: 0.6 },
        ];
        if (this.inverse) this.columns.unshift({ name: 'R / Ω', positive: true });
      }
    }
    document.getElementById('record-constant')!.textContent = this.group;
    const table = this.card.querySelector('table')!;
    table.setAttribute('aria-label', exp.meta.title + '手填数据');
    const head = table.tHead!.rows[0];
    head.replaceChildren();
    for (const title of ['组', ...this.columns.map((c) => c.name), '']) {
      const th = document.createElement('th');
      th.textContent = title;
      head.append(th);
    }
    this.renderRows();
    this.sync();
  }

  private renderRows() {
    this.body.replaceChildren();
    if (!this.rows.length) {
      const empty = this.body.insertRow().insertCell();
      empty.colSpan = this.columns.length + 2;
      empty.className = 'empty-row';
      empty.textContent = '点击「新增一行」，手动填写观测结果';
    }
    this.rows.forEach((row, i) => {
      const tr = this.body.insertRow();
      tr.dataset.row = String(i);
      tr.insertCell().textContent = String(i + 1);
      row.forEach((value, j) => {
        const col = this.columns[j];
        const input = document.createElement('input');
        input.type = 'text';
        input.inputMode = col.text ? 'text' : 'decimal';
        input.maxLength = col.text ? 32 : 14;
        input.autocomplete = 'off';
        input.setAttribute('aria-label', '第 ' + (i + 1) + ' 组 ' + col.name);
        input.value = value;
        input.oninput = () => {
          row[j] = input.value;
          this.updateChart();
        };
        tr.insertCell().append(input);
      });
      const button = document.createElement('button');
      button.dataset.delete = String(i);
      button.setAttribute('aria-label', '删除第 ' + (i + 1) + ' 组');
      button.textContent = '×';
      tr.insertCell().append(button);
    });
    this.updateChart();
  }

  private updateChart() {
    const data: number[][] = [];
    const indexes: number[] = [];
    let error = '';
    const group = this.group;
    this.rows.forEach((row, i) => {
      const value = validateEntry(this.id, this.columns, row);
      const tr = this.body.rows[i];
      tr.classList.toggle('incomplete', typeof value === 'string');
      if (typeof value === 'string') error ||= '第 ' + (i + 1) + ' 组 · ' + value;
      else {
        data.push(value);
        indexes.push(i);
      }
    });
    const obs = this.experiment?.observations;
    const timer = this.heat?.equalRise;
    const name = this.thermal
      ? timer
        ? '比较用时'
        : '温度–时间图'
      : obs
        ? '比较数据'
        : this.inverse
          ? 'I–R 图'
          : 'I–U 图';
    this.plot.hidden = obs?.comparison === -1;
    this.plot.disabled = !data.length;
    this.save.disabled = this.clear.disabled = !this.rows.length;
    if (!data.length) this.plotting = this.fitting = false;
    this.plot.textContent = this.plotting ? '收起图表' : name;
    this.plot.setAttribute('aria-expanded', String(this.plotting));
    this.chart.classList.toggle('hidden', !this.plotting);
    const offset = this.inverse && data.some((row) => Math.abs(row[1] - 1.5) > 0.05);
    this.hint.textContent =
      error || (offset ? '有电压偏离目标，请核对后再比较。' : '可直接修改表格，重复测量另起一行。');
    const canvas = this.chart.querySelector('svg')!;
    canvas.replaceChildren();
    const caption = this.chart.querySelector('figcaption')!;
    caption.textContent = '';
    this.fit.hidden = true;
    if (!this.plotting) return;
    canvas.setAttribute('aria-label', group + ' · ' + name + '，共 ' + data.length + ' 组有效记录');
    if (this.thermal && !timer) {
      canvas.innerHTML = heatGraph(data.map(([seconds, water, oil]) => ({ seconds, water, oil })));
      caption.textContent = '比较相同时间内两条曲线的温升';
    } else if (obs || timer) {
      const j = obs?.comparison ?? 0;
      canvas.innerHTML = timer
        ? barChart(
            data,
            this.columns.map((c) => c.name),
            indexes,
          )
        : barChart(
            data.map((row) => [row[j]]),
            [this.columns[j].name],
            indexes,
          );
      caption.textContent = '横轴为实验记录的组次。';
      if (this.id === 'resistance-measurement') {
        if (group === '定值电阻' && data.length >= 3) {
          const avg = data.reduce((sum, r) => sum + r[j], 0) / data.length;
          caption.textContent = '手填电阻的平均值约为 ' + avg.toFixed(2) + ' Ω';
        } else if (group.endsWith('小灯泡')) caption.textContent = '比较不同工作点的灯丝电阻，不求平均。';
      }
    } else {
      const rows = data.map((r) => ({
        resistance: this.inverse ? r[0] : 10,
        voltage: r[r.length - 2],
        current: r[r.length - 1],
      }));
      const enough = new Set(rows.map((r) => valueX(r, this.inverse))).size >= 3;
      this.fit.hidden = false;
      this.fit.disabled = !enough;
      if (!enough) this.fitting = false;
      this.fit.textContent = this.fitting ? '隐藏拟合' : '显示拟合';
      const { svg, coefficient } = graph(rows, this.inverse, this.fitting);
      canvas.innerHTML = svg;
      if (!enough) caption.textContent = '先记录三组不同的横坐标，再查看拟合。';
      else if (this.fitting)
        caption.textContent =
          coefficient <= 0
            ? '请检查各组电流读数。'
            : this.inverse
              ? '拟合结果  I × R ≈ ' + coefficient.toFixed(2) + ' V'
              : '拟合结果  U / I ≈ ' + (1 / coefficient).toFixed(2) + ' Ω';
    }
    canvas.querySelectorAll<SVGElement>('[data-row]').forEach((dot) => {
      const index = indexes[Number(dot.dataset.row)];
      dot.dataset.row = String(index);
      const title = dot.querySelector('title');
      if (title?.textContent)
        title.textContent = title.textContent.replace(/^第 \d+ 组/, '第 ' + (index + 1) + ' 组');
    });
  }

  private exportGroup() {
    const quote = (s: string) => {
      // A free-form observation must not be interpreted as a spreadsheet formula.
      const safe = /^[=+@-]/.test(s.normalize('NFKC').trimStart()) ? "'" + s : s;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const csv = [this.columns.map((c) => c.name), ...this.rows].map((r) => r.map(quote).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.download = this.experiment!.meta.title + '-' + this.group + '.csv';
    link.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}
