import type { Reading } from './physics';

const blue = '#1163ae';
const copper = '#a25615';
const grey = '#38495f';

function diagram(r: Reading) {
  const ammeter = r.kind === 'A';
  const coilY = ammeter ? 74 : 104;
  const coilX = ammeter && !r.high ? 180 : 119;
  const rect = (x: number, y: number, color: string) =>
    `<rect x="${x - 31}" y="${y - 9}" width="62" height="18" stroke="${color}" fill="#fff"/>`;
  const tap = ammeter && !r.high ? '' : rect(231, coilY, ammeter ? blue : copper);
  const val = (x: number, y: number, color: string, text: string) =>
    `<text fill="${color}" x="${x}" y="${y}">${text}</text>`;
  const arrow = (x: number, y: number, color: string) =>
    r.coil === 0
      ? ''
      : `<path transform="translate(${x} ${y}) scale(${Math.sign(r.coil)} 1)" d="M4 -5L-2 0L4 5" stroke="${color}" stroke-width="3"/>`;
  const wrong = r.reversed || r.overload;
  return `<g data-movement="true" font-family="system-ui,sans-serif" text-anchor="middle" font-size="13" fill="${grey}">
    <text x="180" y="19" font-weight="600">${ammeter ? '电流表 · 并联分流' : '电压表 · 串联分压'}　${r.range} ${r.kind} 量程</text>
    <g stroke="${grey}" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" fill="none">
      <path d="M19 104H49M311 104H341"/>
      <path stroke="${blue}" d="M49 104V${coilY}H311V104"/>
      ${
        ammeter
          ? `<path d="M49 104V142H311V104" stroke="${copper}"/>
        <circle cx="49" cy="104" r="2" fill="${grey}"/><circle cx="311" cy="104" r="2" fill="${grey}"/>
        ${rect(180, 142, copper)}${arrow(88, 142, copper)}`
          : ''
      }
      ${tap}${arrow(77, coilY, blue)}
      <circle cx="${coilX}" cy="${coilY}" r="17" fill="#fff" stroke="${blue}"/>
      <circle cx="19" cy="104" r="4" fill="white"/><circle cx="341" cy="104" r="4" stroke="#b72c30" fill="white"/>
    </g>
    <text x="19" y="90" font-size="17">−</text><text x="341" y="90" font-size="17" fill="#b72c30">+</text>
    ${val(coilX, coilY + 5, blue, 'G')}
    ${val(coilX, coilY - 25, blue, '动圈 ' + (1000 * r.coil).toFixed(3) + ' mA')}
    ${
      ammeter
        ? (r.high ? val(231, coilY - 22, blue, '串入一段电阻') : '') +
          val(180, 127, copper, '分流电阻 ' + r.shunt.toFixed(3) + ' Ω') +
          val(180, 168, copper, '旁路电流 ' + (1000 * r.bypass).toFixed(3) + ' mA')
        : val(231, coilY - 22, copper, '串联 ' + (r.series / 1000).toFixed(1) + ' kΩ') +
          val(119, 143, blue, '表头 ' + (1000 * r.coilVoltage).toFixed(1) + ' mV') +
          val(231, 143, copper, '分担 ' + r.extraVoltage.toFixed(3) + ' V')
    }
    <text x="180" y="192" fill="${wrong ? '#b72c30' : grey}" font-weight="600">${r.reversed ? '接反 · 电流反向' : r.overload ? '超量程 · 断开开关' : (ammeter ? '总电流' : '总电压') + '  ' + r.value.toFixed(3) + ' ' + r.kind}</text>
    <text x="180" y="214" font-size="12" fill="#657183">等效示例　表头内阻 100 Ω · 满偏电流 1 mA</text>
  </g>`;
}

export function syncDiagram(svg: SVGSVGElement, reading: Reading) {
  svg.innerHTML = diagram(reading);
}
