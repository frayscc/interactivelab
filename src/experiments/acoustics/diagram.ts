import type { AcousticPhysics } from './physics';

function wave(p: AcousticPhysics, y: number, electric: boolean) {
  let path = '';
  for (let i = 0; i <= 160; i++) {
    const v = p.trace(i / 160, electric);
    path += (i ? 'L' : 'M') + (87 + (255 * i) / 160).toFixed(1) + ' ' + (y - 13 * v).toFixed(1);
  }
  return path;
}

/** XZ section as viewed from the front of the board. The upper winding
 * comes out of the page for I > 0; the lower one goes into the page. */
export class AcousticDiagram {
  private svg?: SVGSVGElement;
  private get(id: string) {
    return this.svg!.querySelector('[data-part="' + id + '"]')!;
  }

  private init(svg: SVGSVGElement, mic: boolean) {
    this.svg = svg;
    svg.innerHTML = `
    <g font-family="system-ui,sans-serif" font-size="13" fill="#354456">
      <path d="M29 42H97M29 42V106H97M29 74H114" stroke="#546676" stroke-width="13" fill="none" stroke-linejoin="round" />
      <path d="M68 32h62v19H68zM68 97h62v19H68z" fill="#d74646"/>
      <path d="M59 65h71v18H59z" fill="#3174c7"/>
      <g font-weight="700" fill="white"><text x="94" y="46">N</text><text x="94" y="112">N</text>
      <text x="94" y="79">S</text></g>
      <path data-part="field" d="M71 50v13m-3-4 3 4 3-4M71 98V85m-3 4 3-4 3 4" stroke="#1689c8" fill="none" stroke-width="2"/>
      <text x="15" y="20">永磁体</text>
      <text x="87" y="20" fill="#a95318">音圈</text>
      <text x="158" y="20">${mic ? '膜片' : '纸盆'}</text>
      <g data-part="driver">
        <path d="M88 58H151V90H88" stroke="#bd722a" stroke-width="3" fill="none"/>
        <g fill="#fff4df" stroke="#bc701f" stroke-width="1.8">
          ${[58, 90].flatMap((y) => [90, 105, 120].map((x) => `<circle cx="${x}" cy="${y}" r="6"/>`)).join('')}
        </g>
        <text data-part="top" x="105" y="63" text-anchor="middle" font-weight="700"/>
        <text data-part="bottom" x="105" y="95" text-anchor="middle" font-weight="700"/>
        <path d="${
          mic ? 'M156 31Q179 74 156 117M151 58L163 58M151 90L163 90' : 'M194 29L151 58Q170 74 151 90L194 119'
        }" stroke="#3e4b59" stroke-width="5" stroke-linecap="round" fill="none"/>
      </g>
      <g data-part="waves" fill="none" stroke="#1689c8" stroke-width="2.4" stroke-linecap="round">
        ${[0, 1, 2].map((i) => `<path d="M${216 + i * 11} ${58 - i * 7} q${(mic ? -1 : 1) * (12 + i * 4)} ${16 + i * 7} 0 ${32 + i * 14}"/>`).join('')}
      </g>
      <text x="211" y="20" fill="#1689c8">声波 ${mic ? '←' : '→'}</text>
      <text data-part="motion" x="304" y="68" text-anchor="middle" fill="#117659" font-weight="700"/>
      <text data-part="rate" x="304" y="91" text-anchor="middle"/>
      <text x="13" y="141" font-size="12.5" data-part="legend"/>
      <rect x="7" y="151" width="346" height="72" rx="8" fill="#f4f7fa"/>
      <path data-part="cursor" d="M0 155v65" stroke="#8a99ac" stroke-dasharray="2 2"/>
      <path d="M87 170H342M87 205H342" stroke="#cbd5df"/>
      <text x="20" y="175" fill="#a95318">${mic ? '膜片' : '纸盆'}位移</text>
      <text x="20" y="210" fill="#126ea8">${mic ? '感应电压' : '音圈电流'}</text>
      <g fill="none" stroke-width="2.3"><path data-part="position" stroke="#c37628"/><path data-part="signal" stroke="#1483c8"/></g>
    </g>`;
  }

  sync(svg: SVGSVGElement, p: AcousticPhysics) {
    if (this.svg !== svg || !svg.firstChild) this.init(svg, p.microphone);
    this.get('driver').setAttribute('transform', 'translate(' + 4 * p.displacement + ' 0)');
    this.get('waves').setAttribute('opacity', String(0.13 + 0.87 * p.intensity));
    this.get('field').setAttribute('opacity', p.field ? '1' : '0');
    const out = p.current > 0;
    const on = !p.running && Math.abs(p.current) > 0.0001;
    this.get('top').textContent = on ? (out ? '•' : '×') : '';
    this.get('bottom').textContent = on ? (out ? '×' : '•') : '';
    const dir = p.microphone ? p.velocity : p.force;
    this.get('motion').textContent =
      (p.microphone ? '速度 ' : '磁场力 ') +
      (p.running && p.vibrating ? '交变' : Math.abs(dir) < 0.0001 ? '为零' : dir > 0 ? '向外 →' : '向内 ←');
    this.get('rate').textContent = p.switchClosed ? p.rateLabel : '待机';
    this.get('legend').textContent = !p.closed
      ? '回路断开，线圈中无电流'
      : p.running
        ? '暂停或单步查看电流方向。虚线标出当前时刻。'
        : '• 电流向外穿出纸面　× 电流向里穿入纸面';
    this.get('cursor').setAttribute('transform', 'translate(' + (87 + 255 * p.cursor) + ' 0)');
    this.get('position').setAttribute('d', wave(p, 170, false));
    this.get('signal').setAttribute('d', wave(p, 205, true));
  }
}
