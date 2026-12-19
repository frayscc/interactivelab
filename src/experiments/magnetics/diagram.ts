import type { MagneticPhysics } from './physics';

const red = '#bf392c';
const blue = '#0963bb';

// Fixed, front-facing projection. The upper winding is viewed from -Y.
// The straight conductor is viewed from +Z, with geographic north at top.
export function createDiagram(svg: SVGSVGElement) {
  svg.innerHTML = `
  <g fill="none" stroke="#526579" stroke-width="2.1" stroke-linejoin="round">
    <path d="M90 185H32V78H86M274 78H328V185H287M240 185H108"/>
    <g data-cell><path stroke="${red}" stroke-width="3" d="M90 165V205"/>
      <path stroke="${blue}" stroke-width="4" d="M108 174V196"/></g>
    <path data-switch/><circle cx="240" cy="185" r="3" fill="white"/>
    <circle cx="287" cy="185" r="3" fill="white"/>
  </g>
  <g font-size="13" text-anchor="middle" fill="#35465a">
    <text data-polarity x="99" y="157"></text>
    <text data-caption font-size="14" font-weight="600" x="180" y="22"></text>
    <text data-note x="180" y="139"></text>
    <text x="263" y="210">S</text>
    <text data-label x="180" y="211" fill="#996100"></text>
  </g>
  <g data-instrument></g>`;
  const get = (name: string) => svg.querySelector<SVGElement>('[data-' + name + ']')!;
  const device = get('instrument');
  const cell = get('cell'),
    polarity = get('polarity'),
    title = get('caption'),
    note = get('note');
  const sw = get('switch'),
    label = get('label');
  let previous = '';
  return (p: MagneticPhysics) => {
    const straight = p.id === 'oersted';
    const deg = straight ? Math.round((p.needles[0].angle * 180) / Math.PI) : 0;
    const key = [
      p.switchClosed,
      p.current,
      p.north,
      p.winding,
      p.polarity,
      p.exchanging,
      p.revealPoles,
      deg,
    ].join('/');
    if (key === previous) return;
    previous = key;
    sw.setAttribute('d', p.switchClosed ? 'M240 185H287' : 'M240 185l39 -23');
    cell.setAttribute('transform', p.polarity > 0 ? '' : 'rotate(180 99 185)');
    cell.style.opacity = p.exchanging ? '0.3' : '1';
    polarity.textContent = p.exchanging ? '换向中' : p.polarity > 0 ? '＋  −' : '−  ＋';
    label.textContent = p.current > 0 ? '← I' : p.current < 0 ? 'I →' : 'I = 0';
    if (straight) {
      title.textContent = '俯视 · 直导线在小磁针上方';
      device.innerHTML = `<path stroke="#526579" stroke-width="2" fill="none" d="M86 78V122H180V34H274V78"/>
        <circle cx="180" cy="78" r="36" fill="#eef3f7" stroke="#adbac8"/>
        <g transform="rotate(${-deg} 180 78)"><path fill="${red}" d="M180 46L186 78H174Z"/>
        <path fill="${blue}" d="M180 110L186 78H174Z"/></g>
        <path stroke="#af571f" stroke-width="3" d="M180 34V122"/>
        <text x="228" y="75" fill="#af571f">${p.current > 0 ? '↑ I' : p.current < 0 ? '↓ I' : ''}</text>`;
      note.textContent = '红端为磁针 N 极 · 图上方为北';
    } else {
      const up = p.north < 0;
      const lead = 'M86 78V112H110V102 M250 102V112H274V78';
      const turns = Array.from({ length: 10 }, (_, i) => 110 + 14 * i);
      const coil = turns
        .map((x) => {
          const back = p.winding > 0 ? x : x + 14;
          const front = p.winding > 0 ? x + 14 : x;
          return `<path stroke="#9eafbe" stroke-width="2" d="M${back} 102L${x + 7} 54"/>
          <path stroke="#bc6224" stroke-width="3" d="M${x + 7} 54L${front} 102"/>`;
        })
        .join('');
      title.textContent = p.revealPoles ? '外部磁感线由 N 极指向 S 极' : '正视 · 观察靠近自己的一侧';
      device.innerHTML = `<rect x="102" y="54" width="156" height="48" rx="4" fill="#e5edf3"/>
        <path d="${lead}" stroke-width="2" stroke="#526579" fill="none"/>${coil}
        ${
          p.current
            ? `<g fill="#703610" text-anchor="middle" font-size="23" font-weight="600">
          ${[134, 176, 218].map((x) => `<text x="${x}" y="86">${up ? '↑' : '↓'}</text>`).join('')}</g>`
            : ''
        }
        ${
          p.revealPoles
            ? `<g font-weight="700" font-size="15"><text x="67" y="70" fill="${up ? red : blue}">${up ? 'N' : 'S'}</text>
          <text x="282" y="70" fill="${up ? blue : red}">${up ? 'S' : 'N'}</text>
          <text x="167" y="44" fill="${blue}">${up ? '→' : '←'}</text></g>`
            : ''
        }`;
      note.textContent = p.current
        ? '前侧电流向' + (up ? '上' : '下') + '，背侧电流向' + (up ? '下' : '上')
        : '合闸后观察电流';
    }
  };
}
