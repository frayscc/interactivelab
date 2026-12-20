import { heat, type HeatReading } from './physics';

export function heatMeasurement(r: HeatReading, rows: HeatReading[]) {
  const seconds = Number(r.seconds.toFixed(1));
  if (rows.some((v) => v.seconds === seconds))
    return seconds === heat.end ? '加热结束，可比较两组记录。' : '已记录这一时刻，请继续加热';
  return { seconds, water: Number(r.water.toFixed(1)), oil: Number(r.oil.toFixed(1)) };
}

/** Plot only the rows the student actually recorded, with a common time axis. */
export function heatGraph(rows: HeatReading[]) {
  const samples = rows.map((r, i) => ({ ...r, i })).sort((a, b) => a.seconds - b.seconds);
  const x = (t: number) => 35 + (252 * t) / 210;
  const y = (temp: number) => 148 - 1.65 * (temp - 20);
  const line = (key: 'water' | 'oil', color: string, title: string) => `<g fill="${color}">
    <polyline fill="none" stroke="${color}" stroke-width="2" points="${samples.map((r) => x(r.seconds) + ',' + y(r[key])).join(' ')}"/>
    ${samples
      .map(
        (
          r,
        ) => `<circle style="fill:${color}" data-row="${r.i}" tabindex="0" cx="${x(r.seconds)}" cy="${y(r[key])}" r="3.5">
      <title>${r.seconds} s · ${title} ${r[key].toFixed(1)} ℃</title></circle>`,
      )
      .join('')}</g>`;
  return `<g font-size="11" fill="#59616e">
    <text x="3" y="12">T / ℃</text><text x="289" y="161">t / s</text>
    ${[20, 40, 60, 80].map((t) => `<path stroke="#e2e7ee" d="M35 ${y(t)}H289"/><text x="12" y="${y(t) + 3}">${t}</text>`).join('')}
    ${[0, 30, 60, 90, 120, 150, 180, 210].map((t) => `<text text-anchor="middle" x="${x(t)}" y="171">${t}</text>`).join('')}
    <path fill="none" stroke="#58606b" d="M35 22V154H304"/>
    <text x="103" y="15" fill="#1673cd">● 水</text><text x="174" y="15" fill="#b36505">● 食用油</text>
    ${line('oil', '#d77c0a', '油')}${line('water', '#1673cd', '水')}</g>`;
}
