import type { InductionPhysics } from './physics';

/** Same rod, viewed from the near end (left) and from above (right). */
export function createDiagram(svg: SVGSVGElement) {
  svg.innerHTML = `
    <g font-family="system-ui,sans-serif" font-size="13" text-anchor="middle" fill="#354457">
      <text x="87" y="16">从 a 端看向 b 端</text>
      <text x="267" y="16">俯视回路</text>
      <path d="M174 6V182M12 190H348" stroke="#dfe5eb"/>
      <g data-part="magnet" fill="#fff" font-weight="bold">
        <rect data-part="top" x="17" y="26" width="140" height="22" rx="4"/>
        <rect data-part="bottom" x="17" y="144" width="140" height="22" rx="4"/>
        <text data-part="north" x="87" y="42"/>
        <text data-part="south" x="87" y="160"/>
        <g data-part="field" fill="none" stroke="#4096dd" stroke-width="1.65">
          ${[31, 59, 87, 115, 143].map(x => `<path d="M${x} 51v90m-5-45l5 6 5-6"/>`).join('')}
        </g>
      </g>
      <g data-part="rod">
        <circle r="10" stroke="#965224" stroke-width="2.5" fill="#fff6e8"/>
        <path data-part="away" d="M-5-5L5 5M-5 5L5-5" stroke="#934605" stroke-width="2.5"/>
        <circle data-part="toward" r="3.3" fill="#934605"/>
        <path data-part="motion" d="M14 0H34M27-6L34 0L27 6" stroke="#008a69" stroke-width="3"
          stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      </g>
      <text data-part="direction" x="87" y="182" fill="#008360"/>
      <g fill="none" stroke="#34465c" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path data-part="circuit"/>
        <path data-part="return" d="M294 150H320V130"/>
        <path data-part="switch" d="M250 150H294"/>
        <circle cx="250" cy="150" r="3" fill="white"/>
        <circle cx="294" cy="150" r="3" fill="white"/>
        <g data-part="ab">
          <path d="M0 43V150" stroke="#bd7139" stroke-width="6"/>
          <path data-part="current" d="M-6 88L0 81L6 88M-6 115L0 108L6 115"
            stroke="#fff1ae" stroke-width="3.5"/>
          <g fill="#253549" stroke="none" font-style="italic">
            <text x="-12" y="48">b</text><text x="-12" y="154">a</text>
          </g>
        </g>
        <circle cx="320" cy="97" r="25" fill="#fff"/>
        <path d="M301 96Q320 73 339 96" stroke="#6d7d8e" stroke-width="1.4"/>
        <path data-part="needle" stroke="#d74a42" d="M320 105V84"/>
      </g>
      <text x="333" y="68" fill="#c53129" font-size="16">+</text>
      <text x="333" y="137" font-size="16">−</text>
      <text x="320" y="118" font-weight="bold">G</text>
      <text x="272" y="170" font-style="italic">S</text>
      <text data-part="flow" x="265" y="74" fill="#9a530c"/>
      <text data-part="emf" x="89" y="213" font-weight="600"/>
      <text data-part="reading" x="268" y="213" fill="#996016" font-weight="600"/>
    </g>`;
  const elements = new Map<string, SVGElement>();
  svg.querySelectorAll<SVGElement>('[data-part]').forEach(el => elements.set(el.dataset.part!, el));
  const attr = (name: string, key: string, val: string) => elements.get(name)!.setAttribute(key, val);
  const text = (name: string, val: string) => {
    elements.get(name)!.textContent = val;
  };
  const show = (name: string, on: boolean) => {
    elements.get(name)!.style.display = on ? '' : 'none';
  };
  const rotate = (name: string, a: number, centre = '0 0') => attr(name, 'transform', `rotate(${a} ${centre})`);
  const signed = (n: number, d: number) =>
    Math.abs(n) < 0.5 * 10 ** -d ? '0' : (n > 0 ? '+' : '') + n.toFixed(d);
  return (p: InductionPhysics) => {
    const i = p.currentUA;
    const moving = p.vx !== 0 || p.vz !== 0;
    const x = 215 + p.x * 0.9;
    show('magnet', p.field !== 0 && !p.exchanging);
    attr('top', 'fill', p.flipped ? '#3179cd' : '#d0534c');
    attr('bottom', 'fill', p.flipped ? '#d0534c' : '#3179cd');
    text('north', p.flipped ? 'S' : 'N');
    text('south', p.flipped ? 'N' : 'S');
    rotate('field', p.flipped ? 180 : 0, '87 96');
    attr('field', 'stroke-width', String(0.8 + p.field));
    attr('rod', 'transform', `translate(${87 + p.x * 2} ${96 - p.z * 2})`);
    show('motion', moving);
    rotate('motion', Math.atan2(-p.vz, p.vx) * 180 / Math.PI);
    show('away', i > 0);
    show('toward', i < 0);
    text(
      'direction',
      p.exchanging
        ? '更换磁极'
        : !moving
          ? '静止'
          : p.field === 0
            ? '磁体已移开'
            : p.vx !== 0
              ? p.vz ? '斜向切割' : '切割磁感线'
              : '平行于磁感线',
    );
    attr('ab', 'transform', `translate(${x} 0)`);
    attr('circuit', 'd', `M250 150H${x}M${x} 43H320V72`);
    attr('return', 'd', p.fault === 'broken' ? 'M294 150H301M313 150H320V122' : 'M294 150H320V122');
    rotate('switch', p.switchClosed && p.switchAngle === 0 ? 0 : -29, '250 150');
    show('current', i !== 0);
    rotate('current', i > 0 ? 0 : 180, '0 98');
    rotate('needle', p.pointerDeg, '320 105');
    text('flow', !p.closed ? '断路' : i === 0 ? '无电流' : i > 0 ? 'a → b' : 'b → a');
    text('emf', p.exchanging ? '暂停测量' : '电动势 ' + signed(p.emfMv, 3) + ' mV');
    text('reading', p.exchanging ? '—' : '电流 ' + signed(i, 2) + ' μA');
  };
}
