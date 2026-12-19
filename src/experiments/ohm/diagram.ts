import type { OhmBench } from './physics';

/** Same connections as on the bench, with A in series and V across R only. */
export function makeDiagram(svg: SVGSVGElement) {
  svg.innerHTML = `
    <g font-family="system-ui,sans-serif" font-size="13" text-anchor="middle" fill="#25364b">
      <g fill="none" stroke="#34465c" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round">
        <path d="M146 32H30V174H112M156 32H226M268 32H326V86M326 120V174H289"/>
        <path d="M146 24V40M156 16V48" stroke-width="3.3"/>
        <path data-part="lead" d="M196 174H212V141H234V165m-6-7l6 7 6-7"/>
        <path d="M77 174V103H128M162 103H196V174H178"/>
        <rect x="112" y="165" width="66" height="18" fill="#fff"/>
        <circle cx="77" cy="174" r="2.6" fill="#34465c"/>
        <circle cx="196" cy="174" r="2.6" fill="#34465c"/>
        <circle cx="145" cy="103" r="17" fill="#fff"/>
        <circle cx="326" cy="103" r="17" fill="#fff"/>
        <rect x="234" y="165" width="55" height="18" fill="#fff"/>
        <path data-part="blade" d="M268 32L226 32"/>
        <circle cx="268" cy="32" r="3.1" fill="white"/>
        <circle cx="226" cy="32" r="3.1" fill="white"/>
      </g>
      <g font-size="16" font-weight="600">
        <text x="145" y="109">V</text><text x="326" y="109">A</text>
        <text x="176" y="26" fill="#d74d3f">+</text><text x="126" y="26">−</text>
      </g>
      <text x="151" y="64">3 V</text><text x="249" y="55">S</text>
      <text data-part="load" x="145" y="207"/>
      <text data-part="rheostat" x="262" y="207"/>
      <text data-part="voltage" x="145" y="81" fill="#1265b6"/>
      <text data-part="current" x="258" y="108" fill="#1265b6"/>
      <path data-part="flow" d="M192 26L199 32L192 38M320 60L326 67L332 60M54 168L47 174L54 180M24 91L30 84L36 91"
        stroke="#cb7400" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      <path data-part="fault" stroke="#d74d3f" stroke-width="3" stroke-linecap="round"/>
    </g>`;
  const part = (name: string) => svg.querySelector<SVGElement>('[data-part="' + name + '"]')!;
  return (p: OhmBench) => {
    part('blade').setAttribute('transform', 'rotate(' + p.switchAngle * 29 + ' 268 32)');
    part('load').textContent = 'R = ' + p.resistance + ' Ω';
    part('rheostat').textContent = '滑变 ' + p.rheostat.toFixed(1) + ' Ω';
    part('current').textContent = (p.ammeter.deflection * 0.6).toFixed(3) + ' A';
    part('voltage').textContent = (p.voltmeter.deflection * 3).toFixed(2) + ' V';
    part('flow').style.display = p.closed ? '' : 'none';
    part('fault').setAttribute(
      'd',
      p.fault === 'broken'
        ? 'M24 120L36 132M24 132L36 120'
        : p.fault === 'volt-open'
          ? 'M71 116L83 128M71 128L83 116'
          : '',
    );
    const x = 289 - (p.rheostat * 55) / 50;
    part('lead').setAttribute('d', 'M196 174H212V141H' + x + 'V165m-6-7l6 7 6-7');
  };
}
