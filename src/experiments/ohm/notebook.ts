import type { ExperimentModule, ExperimentReading } from '../../core/types';
import './notebook.css';
import { heatGraph, heatMeasurement } from '../specific-heat/notebook';
import type { Heating, HeatReading } from '../specific-heat/physics';

type Sample = Omit<ExperimentReading, 'issue'>;
const round = (v: number, digits: number) => Number(v.toFixed(digits));
const valueX = (row: Sample, inverse: boolean) => (inverse ? row.resistance : row.voltage);

export function measurement(reading: ExperimentReading, rows: Sample[], inverse: boolean) {
  const { current, voltage, resistance, issue } = reading;
  if (issue) return issue;
  if (![current, voltage, resistance].every((n) => Number.isFinite(n) && n > 0)) return '请检查电路';
  // Retain precisely the numbers shown in the table, including for fitting.
  const sample = { current: round(current, 3), voltage: round(voltage, 2), resistance };
  if (rows.some((r) => valueX(r, inverse) === valueX(sample, inverse))) {
    return inverse ? '已记录该电阻，请换接另一只' : '已记录该电压，请移动滑片';
  }
  return sample;
}

// Least squares for I = b·U or I = b·(1/R). Neither the source voltage
// nor the resistance setting is consulted. A single dot is a valid first plot.
export function graph(rows: Sample[], inverse: boolean) {
  const points = rows.map((r, i) => ({ x: valueX(r, inverse), y: r.current, i }));
  const xMax = inverse ? 25 : 3;
  const max = Math.max(...points.map((p) => p.y), 0.05);
  const xDivisions = inverse ? 5 : 6;
  const yStep = [0.01, 0.02, 0.025, 0.05, 0.1].find((s) => s * 6 >= max) ?? 0.1;
  const yDivisions = Math.max(3, Math.ceil(max / yStep - 1e-9));
  const sx = (x: number) => round(41 + (242 * x) / xMax, 2);
  const sy = (y: number) => round(151 - (118 * y) / (yDivisions * yStep), 2);
  const basis = (x: number) => (inverse ? 1 / x : x);
  const coefficient =
    points.length < 3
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
      <title>第 ${i + 1} 组 · ${x} ${unit} · ${y.toFixed(3)} A</title></circle>`,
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

export class Notebook {
  private readonly button = document.getElementById('btn-notebook')!;
  private readonly card = document.getElementById('notebook')!;
  private readonly record = document.querySelector<HTMLButtonElement>('#record-reading')!;
  private readonly plot = document.querySelector<HTMLButtonElement>('#plot-readings')!;
  private readonly body = this.card.querySelector('tbody')!;
  private readonly hint = document.getElementById('reading-hint')!;
  private readonly chart = document.getElementById('reading-chart')!;
  private readonly table = new Map<string, Sample[]>();
  private experiment?: ExperimentModule;
  private inverse = false;
  // Keep the two trials independent and retain both when switching experiments.
  private readonly heatTrials: Heating['rows'] = [[], []];
  private thermalRows: HeatReading[] = [];
  private thermalCount = 0;
  private heatLog() {
    return (this.experiment as (ExperimentModule & {getHeatLog?(): Heating}) | undefined)?.getHeatLog?.();
  }
  private thermal = false;
  private rows: Sample[] = [];
  private plotting = false;
  private notice = '';

  constructor(
    closeDiagram: () => void,
    private layoutChanged: () => void,
  ) {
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
      if(this.experiment?.observations) {
        this.experiment.observations.record();
        this.draw();
        this.body.lastElementChild?.scrollIntoView({block:'nearest'});
        return;
      }
      // Check again on click. The switch may have moved since the last UI frame.
      const row = this.read();
      if (typeof row === 'string') return this.sync();
      if ('seconds' in row) {
        this.thermalRows.push(row);
        this.thermalRows.sort((a,b) => a.seconds - b.seconds);
      }
      else this.rows.push(row);
      this.draw();
      this.body.lastElementChild?.scrollIntoView({ block: 'nearest' });
    };
    this.plot.onclick = () => {
      this.plotting = !this.plotting;
      this.draw();
    };
    this.body.onclick = (e) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>('button[data-delete]');
      if (!btn) return;
      if(this.experiment?.observations) {
        this.experiment.observations.remove(Number(btn.dataset.delete));
        this.draw();
        return;
      }
      const rows = this.thermal ? this.thermalRows : this.rows;
      rows.splice(Number(btn.dataset.delete), 1);
      if (!rows.length) this.plotting = false;
      this.draw();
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
    this.thermal = !!exp.getHeatReading;
    this.experiment = exp.getReading || this.thermal || exp.observations ? exp : undefined;
    const log = this.heatLog();
    if (log) {
      log.rows[0] = this.heatTrials[0];
      log.rows[1] = this.heatTrials[1];
      this.thermalCount = -1;
    }
    this.button.classList.toggle('hidden', !this.experiment);
    if (!this.experiment) return;
    this.button.textContent = exp.observations ? '实验记录' : '数据与作图';
    this.card.querySelector('th')!.textContent = exp.observations ? '组别' : '组次';
    if(exp.observations) {
      this.plotting=false;
      this.notice='';
      this.card.querySelector('table')!.setAttribute('aria-label', exp.meta.title + '实验数据');
      return;
    }
    const columns = this.thermal ? ['t / s', '水 / ℃', '油 / ℃'] : ['R / Ω', 'U / V', 'I / A'];
    this.card
      .querySelector('table')!
      .setAttribute('aria-label', this.thermal ? '已记录的加热时间和温度' : '已记录的电阻、电压和电流');
    columns.forEach((name, i) => (this.card.querySelectorAll('th')[i + 1].textContent = name));
    this.notice = '';
    this.inverse = exp.meta.id === 'current-resistance';
    if (!this.table.has(exp.meta.id)) this.table.set(exp.meta.id, []);
    this.rows = this.table.get(exp.meta.id)!;
    this.plotting = false;
    document.getElementById('record-constant')!.textContent = this.thermal
      ? '各 100 g · 各 60 W'
      : this.inverse
        ? '保持 U = 1.50 V'
        : '保持 R = 10 Ω';
  }

  close() {
    if (this.card.classList.contains('hidden')) return;
    this.card.classList.add('hidden');
    this.button.setAttribute('aria-expanded', 'false');
    this.button.classList.remove('active');
    this.layoutChanged();
  }

  private read() {
    const heat = this.experiment?.getHeatReading?.();
    if (heat) return heatMeasurement(heat, this.thermalRows);
    const r = this.experiment?.getReading?.();
    return r ? measurement(r, this.rows, this.inverse) : '无读数';
  }

  sync() {
    if (!this.experiment || this.card.classList.contains('hidden')) return;
    if (this.experiment.observations) return this.drawTable();
    if (this.syncHeatLog()) {
      this.draw();
      this.body.lastElementChild?.scrollIntoView({ block: 'nearest' });
      return;
    }
    this.syncReading();
  }

  private syncHeatLog() {
    if (this.thermal) {
      const log = this.heatLog();
      if (log && (this.thermalRows !== log.records || this.thermalCount !== log.records.length)) {
        if (this.thermalRows !== log.records) this.plotting = false;
        this.thermalRows = log.records;
        this.thermalCount = log.records.length;
        document.getElementById('record-constant')!.textContent = log.equalRise ? '同升 30 ℃ · 各 60 W' : '各 100 g · 各 60 W';
        return true;
      }
    }
    return false;
  }

  private syncReading() {
    const sample = this.read();
    const text =
      typeof sample === 'string'
        ? sample
        : 'seconds' in sample
          ? `${sample.seconds.toFixed(1)} s · 水 ${sample.water.toFixed(1)} ℃ · 油 ${sample.oil.toFixed(1)} ℃`
          : `${sample.voltage.toFixed(2)} V · ${sample.current.toFixed(3)} A`;
    if (this.notice === text) return;
    this.notice = text;
    this.hint.textContent = text;
    this.record.disabled = typeof sample === 'string';
  }

  private drawTable(){
    const obs=this.experiment?.observations;
    if(!obs)return;
    const data=obs.snapshot();
    const key=JSON.stringify([data,this.plotting]);
    if(key===this.notice)return;
    this.notice=key;
    this.record.disabled=!data.allowed;
    this.hint.textContent=data.hint;
    this.card.querySelectorAll('th').forEach((th,i)=>{if(i>0 && i<4) th.textContent=data.columns[i-1]});
    document.getElementById('record-constant')!.textContent=data.group;
    this.body.innerHTML=data.rows.map((row,i)=>'<tr>'+row.map(c=>'<td>'+c+'</td>').join('')+'<td><button data-delete="'+i+'" aria-label="删除第 '+(i+1)+' 条">×</button></td></tr>').join('')||'<tr><td colspan="5" class="empty-row">稳定后记录读数，可比较多组结果</td></tr>';
    this.plot.disabled=!data.chart;
    this.plot.textContent=this.plotting?'收起图表':'比较数据';
    this.plot.setAttribute('aria-expanded',String(this.plotting));
    this.chart.classList.toggle('hidden',!this.plotting||!data.chart);
    this.chart.querySelector('svg')!.innerHTML=data.chart;
    this.chart.querySelector('svg')!.setAttribute('aria-label',data.group+'数据比较');
    this.chart.querySelector('figcaption')!.textContent=data.summary;
  }
  private draw() {
    if(this.experiment?.observations)return this.drawTable();
    this.syncHeatLog();
    this.syncReading();
    const name = this.thermal ? '温度–时间' : this.inverse ? 'I–R' : 'I–U';
    const total = this.thermal ? this.thermalRows.length : this.rows.length;
    this.body.innerHTML = this.thermal
      ? this.thermalRows
          .map(
            (r, i) => `
      <tr data-row="${i}"><td>${i + 1}</td><td>${r.seconds.toFixed(1)}</td><td>${r.water.toFixed(1)}</td><td>${r.oil.toFixed(1)}</td>
      <td><button data-delete="${i}" aria-label="删除第 ${i + 1} 组">×</button></td></tr>`,
          )
          .join('') || '<tr><td class="empty-row" colspan="5">记录初温，再每隔 30 秒记录一次</td></tr>'
      : this.rows
          .map(
            (r, i) => `
      <tr data-row="${i}"><td>${i + 1}</td><td>${r.resistance}</td>
        <td>${r.voltage.toFixed(2)}</td><td>${r.current.toFixed(3)}</td>
        <td><button data-delete="${i}" aria-label="删除第 ${i + 1} 组">×</button></td></tr>`,
          )
          .join('') || '<tr><td class="empty-row" colspan="5">读数稳定后，点「记录读数」填入表格</td></tr>';
    this.plot.textContent = this.plotting ? '收起图像' : '画 ' + name + ' 图';
    this.plot.disabled = total === 0;
    this.plot.setAttribute('aria-expanded', String(this.plotting));
    this.chart.classList.toggle('hidden', !this.plotting);
    if (!this.plotting) return;
    const canvas = this.chart.querySelector('svg')!;
    canvas.setAttribute('aria-label', name + ' 图，' + total + ' 个测量点');
    if (this.thermal) {
      canvas.innerHTML = heatGraph(this.thermalRows);
      this.chart.querySelector('figcaption')!.textContent = this.heatLog()?.equalRise
        ? '横轴为实验时间。各杯到 50 ℃ 自动断电，温度保持不变。'
        : '比较相同时间内两条曲线的温升';
      return;
    }
    const { svg, coefficient } = graph(this.rows, this.inverse);
    canvas.innerHTML = svg;
    this.chart.querySelector('figcaption')!.textContent = !coefficient
      ? '再记录 ' + (3 - total) + ' 组，查看拟合曲线'
      : this.inverse
        ? '拟合结果  I × R ≈ ' + coefficient.toFixed(2) + ' V'
        : '拟合结果  U / I ≈ ' + (1 / coefficient).toFixed(2) + ' Ω';
  }
}
