import { KIT, type JoulePhysics } from './physics';

/** Separate the two heat-producing elements in the jars from the bypass. */
export function createDiagram(svg: SVGSVGElement, p: JoulePhysics) {
  svg.innerHTML = `
    <g font-family="system-ui,sans-serif" font-size="13" fill="#243647" text-anchor="middle">
      <g fill="#f2f7ff" stroke="#bdcee4" stroke-dasharray="5 3">
        <rect x="60" y="3" width="96" height="72" rx="10"/>
        <rect x="204" y="3" width="96" height="72" rx="10"/>
      </g>
      <text x="108" y="20">左罐　${KIT.leftOhm} Ω</text>
      <text x="252" y="20">右罐　${p.rightOhm} Ω</text>
      <g stroke="#465769" fill="none" stroke-width="2" stroke-linejoin="round">
        <path d="M80 39H24V141H110 M142 141H168 M182 141H336V39H280"/>
        <path data-id="main"/>
        <path data-id="switch"/>
        <circle cx="110" cy="141" r="2" fill="white"/>
        <circle cx="142" cy="141" r="2" fill="white"/>
        <path d="M168 127V155" stroke="#c93f38" stroke-width="2.5"/>
        <path d="M182 134V148" stroke="#245faa" stroke-width="4"/>
        <rect data-id="left" x="80" y="31" width="56" height="16"/>
        <rect data-id="right" x="224" y="31" width="56" height="16"/>
        ${
          p.parallel
            ? `
          <path data-id="bypass"/>
          <circle cx="188" cy="39" r="2" fill="#465769"/>
          <circle cx="313" cy="39" r="2" fill="#465769"/>
          <rect data-id="outside" x="224" y="92" width="56" height="16"/>
        `
            : ''
        }
      </g>
      <g font-weight="600">
        <text x="151" y="131" fill="#c93f38">+</text>
        <text x="195" y="131" fill="#245faa">−</text>
        <text x="174" y="169">${KIT.voltage} V</text>
        <text x="110" y="163">S</text>
        <text data-id="leftI" x="108" y="65"/>
        <text data-id="rightI" x="252" y="65"/>
        ${
          p.parallel
            ? `
          <text x="252" y="89" font-size="11">罐外　${KIT.shuntOhm} Ω</text>
          <text data-id="outsideI" x="252" y="124"/>
        `
            : ''
        }
      </g>
      <g fill="none" stroke="#0079f6" stroke-width="2.4" stroke-linecap="round">
        <path data-id="flow" d="M41 34l6 5 -6 5 M209 34l6 5 -6 5 M331 112l5 6 5-6 M275 136l-6 5 6 5"/>
        ${p.parallel ? '<path data-id="extra" d="M205 95l6 5 -6 5"/>' : ''}
      </g>
      <text x="94" y="97">Q = I²Rt</text>
      <path d="M12 176H348 M180 181V225" stroke="#dce3ed"/>
      <text data-id="leftQ" x="90" y="194"/>
      <text data-id="rightQ" x="270" y="194"/>
      <text data-id="leftLevel" x="90" y="216" fill="#036d9c"/>
      <text data-id="rightLevel" x="270" y="216" fill="#036d9c"/>
    </g>`;
  const byId = new Map(Array.from(svg.querySelectorAll<SVGElement>('[data-id]'), el => [el.dataset.id!, el]));
  const set = (id: string, property: string, value: string) => byId.get(id)!.setAttribute(property, value);
  const label = (id: string, value: string) => {
    byId.get(id)!.textContent = value;
  };
  function resistor(id: string, amps: number) {
    set(id, 'fill', amps ? '#ffe0b8' : '#fff');
    label(id + 'I', amps.toFixed(2) + ' A');
  }
  return () => {
    set('main', 'd', p.fault === 'broken' ? 'M136 39H161 M175 39H224' : 'M136 39H224');
    set(
      'switch',
      'd',
      'M110 141L' + (110 + 32 * Math.cos(p.switchAngle)) + ' ' + (141 - 32 * Math.sin(p.switchAngle)),
    );
    set('flow', 'display', p.closed ? 'inline' : 'none');
    resistor('left', p.currentLeft);
    resistor('right', p.currentRight);
    if (p.parallel) {
      resistor('outside', p.currentShunt);
      set(
        'bypass',
        'd',
        p.shunting ? 'M188 39V100H224 M280 100H313V39' : 'M188 39V100H199 M211 100H224 M280 100H313V39',
      );
      set('extra', 'display', p.currentShunt ? 'inline' : 'none');
    }
    label('leftQ', '左罐　' + p.heatLeft.toFixed(2) + ' J');
    label('rightQ', '右罐　' + p.heatRight.toFixed(2) + ' J');
    label('leftLevel', '液面差 ' + (2 * p.riseLeft).toFixed(1) + ' mm');
    label('rightLevel', '液面差 ' + (2 * p.riseRight).toFixed(1) + ' mm');
  };
}
