import type { RotaryPhysics } from './physics';

// Both views look along the shaft from the brush end. A is on the left.
// A dot indicates a current coming toward the viewer, a cross going away.
const motor = `
  <text x="97" y="19">电刷与半环</text>
  <g transform="translate(97 86)">
    <g data-disc>
      <path d="M-5 -37.67 A38 38 0 0 0 -5 37.67" fill="none" stroke="#b76a35" stroke-width="14"/>
      <path d="M5 -37.67 A38 38 0 0 1 5 37.67" fill="none" stroke="#d78c47" stroke-width="14"/>
      <path d="M-32 0H-14V-15H14V0H32" stroke="#ae622a" stroke-width="2.5" fill="none"/>
      <g fill="white"><circle cx="-14" r="7"/><circle cx="14" r="7"/></g>
    </g>
    <text data-a fill="#81360d">a</text><text data-d fill="#81360d">d</text>
    <text data-e fill="#311802" font-size="14" font-weight="700">E</text>
    <text data-f fill="#311802" font-size="14" font-weight="700">F</text>
  </g>
  <path d="M52 86H15v70h16M60 156h30M104 156h75V86h-37" stroke="#586572" fill="none" stroke-width="2.3"/>
  <path data-switch stroke="#586572" stroke-width="3"/>
  <path d="M90 148v16" stroke="#3475c8" stroke-width="4"/>
  <path d="M104 141v30" stroke="#cc4741" stroke-width="3"/>
  <text x="80" y="149" fill="#3475c8">−</text><text x="116" y="149" fill="#cc4741">+</text>
  <g fill="#3c4654"><rect x="26" y="79" width="26" height="14" rx="2"/>
    <rect x="142" y="79" width="26" height="14" rx="2"/></g>
  <text x="39" y="71">A</text><text x="155" y="71">B</text>
  <path data-flow d="M9 111l6 7 6 -7M173 118l6 -7 6 7" stroke="#ee8b0d" fill="none" stroke-width="3"/>
  <text x="274" y="19">线圈端视图</text>
  <path d="M307 32H241l7 -5M241 32l7 5" stroke="#4884be" fill="none" stroke-width="2"/>
  <text x="222" y="41" fill="#3475c8">S</text><text x="325" y="41" fill="#c6403a">N</text>
  <path data-bar stroke="#9a613c" stroke-width="3"/>
  <g data-ab><path data-force fill="none" stroke="#168f6e" stroke-width="2.8" d="M0 -10V-21m-5 6 5 -6 5 6"/>
    <circle r="9.5" stroke="#955629" fill="#fff" stroke-width="2"/>
    <path data-symbol stroke="#823902" fill="#823902" stroke-width="2"/>
    <text x="-21" y="4">ab</text></g>
  <g data-cd><path data-force fill="none" stroke="#168f6e" stroke-width="2.8" d="M0 -10V-21m-5 6 5 -6 5 6"/>
    <circle r="9.5" stroke="#b67232" fill="#fff" stroke-width="2"/>
    <path data-symbol stroke="#823902" fill="#823902" stroke-width="2"/>
    <text x="21" y="4">cd</text></g>
  <text x="274" y="173" fill="#168f6e">绿色箭头表示受力</text>
  <text x="274" y="194" font-size="12">⊙ 流出　⊗ 流入</text>
  <text data-pair x="97" y="194" fill="#9a5422"/>
`;

// A unit cosine over one turn. Rescale the same path to the instantaneous
// signed speed instead of allocating another path on every pointer sample.
const cycle = Array.from({length:81}, (_,i) => (205 + 137 * i / 80) + ' ' + (48 * Math.cos(i * Math.PI / 40))).join('L');
const generator = `
  <text x="92" y="19">滑环与电刷</text>
  <g fill="none" stroke-width="2.5" stroke="#606c79">
    <path d="M36 83H15v73h16M60 156h19M107 156h66V108h-22"/>
    <path data-switch/>
    <g data-lamp><circle cx="93" cy="156" r="14" data-bulb/>
    <path d="M83 146l20 20M83 166l20 -20"/></g>
    <g data-meter>
      <circle cx="93" cy="156" r="14"/>
      <text x="93" y="152" font-size="10" stroke="none" fill="#505d6e">G</text>
      <path data-needle d="M93 165V154" stroke="#ce2d24"/>
      <text x="72" y="143" stroke="none" fill="#505d6e">−</text>
      <text x="115" y="143" stroke="none" fill="#ce2d24">+</text>
    </g>
    <g data-diodes stroke-width="1.8">
      <path d="M79 156V143H107V169H79Z"/>
      <path data-green d="M87 137L99 143L87 149ZM99 137v12" stroke="#10965c"/>
      <path data-red d="M99 163L87 169L99 175ZM87 163v12" stroke="#c83a33"/>
      <path d="M91 136l6 -6h-4m4 0v4M97 136l6 -6h-4m4 0v4" stroke="#10965c"/>
      <path d="M89 162l6 -6h-4m4 0v4M95 162l6 -6h-4m4 0v4" stroke="#c83a33"/>
    </g>
  </g>
  <g stroke="#ac6226" fill="none" stroke-width="3.1">
    <path d="M68 77V37h50v26"/>
    <ellipse cx="93" cy="83" rx="34" ry="9" stroke-width="6"/>
    <ellipse cx="93" cy="108" rx="34" ry="9" stroke-width="6"/>
  </g>
  <path d="M118 62V102" fill="none" stroke="#fff" stroke-width="8"/>
  <path d="M118 62V102" fill="none" stroke="#ac6226" stroke-width="3.1"/>
  <g fill="#394451"><rect x="34" y="77" width="22" height="12" rx="2"/>
    <rect x="130" y="102" width="22" height="12" rx="2"/></g>
  <text x="44" y="70">A</text><text x="144" y="96">B</text>
  <text x="78" y="58">a</text><text x="107" y="58">d</text>
  <g data-flow stroke="#ee8b0d" stroke-width="3" fill="none"><path d="M9 111l6 7 6 -7M167 118l6 -7 6 7"/></g>
  <text x="92" y="192">滑环分别接 a、d 端</text>
  <text data-wave-title x="268" y="19">感应电动势</text>
  <path d="M205 36V151M205 93H345M274 41V145M342 41V145" stroke="#bec9d6" stroke-dasharray="3 3" fill="none"/>
  <text x="194" y="53">+</text><text x="194" y="98">0</text><text x="194" y="143">−</text>
  <path data-wave d="M${cycle}" stroke="#1272cb" fill="none" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
  <circle data-dot r="5" fill="#e98314" stroke="#fff" stroke-width="1.5"/>
  <text x="205" y="165">0</text><text x="274" y="165">半周</text><text x="333" y="165">一周</text>
  <text data-pair x="274" y="192" fill="#1272cb"/>
`;

export class RotaryDiagram {
  private root?: SVGSVGElement;
  private parts = new Map<string, SVGElement>();
  private lastAmplitude = NaN;
  private element(id: string) {
    let element = this.parts.get(id);
    if (!element) {
      element = this.root!.querySelector<SVGElement>('[data-' + id + ']')!;
      this.parts.set(id, element);
    }
    return element;
  }

  sync(svg: SVGSVGElement, p: RotaryPhysics) {
    if (this.root !== svg || !svg.firstElementChild) {
      this.root = svg;
      this.parts.clear();
      this.lastAmplitude = NaN;
      svg.innerHTML = `<g fill="#364252" font-size="13" font-weight="500" text-anchor="middle">
        ${p.motor ? motor : generator}
        <text x="180" y="218" data-status fill="#1364a7" font-weight="600" font-size="14"/>
      </g>`;
    }
    this.element('switch').setAttribute('d', 'M31 156L60 ' + (136 + p.switchAnim * 20));
    const flow = this.element('flow');
    flow.style.display = p.brushCurrent ? '' : 'none';
    flow.setAttribute('transform', p.brushCurrent < 0 ? 'translate(0 229) scale(1 -1)' : '');
    const pair = this.element('pair');
    if (p.motor) {
      this.element('disc').setAttribute('transform', 'rotate(' + (-p.angle * 180 / Math.PI) + ')');
      const x = 38 * p.cos, y = -38 * Math.sin(p.theta);
      this.element('a').setAttribute('transform', `translate(${-x*14/38} ${4-y*14/38})`);
      this.element('d').setAttribute('transform', `translate(${x*14/38} ${4+y*14/38})`);
      this.element('e').setAttribute('transform', `translate(${-x} ${4-y})`);
      this.element('f').setAttribute('transform', `translate(${x} ${4+y})`);
      this.element('bar').setAttribute('d', `M${274-x} ${98-y}L${274+x} ${98+y}`);
      for (const side of [-1,1]) {
        const group = this.element(side < 0 ? 'ab' : 'cd');
        group.setAttribute('transform', `translate(${274 + side*x} ${98 + side*y})`);
        const force = group.querySelector<SVGPathElement>('[data-force]')!;
        const symbol = group.querySelector<SVGPathElement>('[data-symbol]')!;
        force.style.display = p.current ? '' : 'none';
        force.setAttribute('transform', side * p.current > 0 ? '' : 'scale(1 -1)');
        symbol.setAttribute('d', !p.current ? '' : side * p.current > 0
          ? 'M-4 -4L4 4M-4 4L4 -4' : 'M-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0');
        group.querySelector('text')!.setAttribute('x', side * (p.cos || 1) * 21 > 0 ? '21' : '-21');
      }
      pair.textContent = !p.connection ? '绝缘缝正对电刷' : p.connection > 0 ? 'A 接 E　B 接 F' : 'A 接 F　B 接 E';
    } else {
      const speed = p.omega / (2 * Math.PI);
      const range = Math.max(1,Math.ceil(Math.abs(speed) - 1e-6));
      const amplitude = speed / range;
      if (this.lastAmplitude !== amplitude) {
        this.element('wave').setAttribute('transform', 'translate(0 93) scale(1 ' + amplitude + ')');
        this.lastAmplitude = amplitude;
      }
      this.element('wave-title').textContent = !p.driving && p.omega ? '按当前转速推算' : '感应电动势';
      const phase = (p.angle * (p.reversed ? 1 : -1) + 2 * Math.PI) % (2 * Math.PI);
      this.element('dot').setAttribute('cx', String(205 + (137 * phase) / (2 * Math.PI)));
      this.element('dot').setAttribute('cy', String(93 - 48 * p.emf / range));
      this.element('lamp').style.display = p.load==='lamp'?'':'none';
      this.element('meter').style.display = p.load==='meter'?'':'none';
      this.element('diodes').style.display = p.load==='led'?'':'none';
      this.element('needle').setAttribute('transform','rotate('+p.meter.pointerDeg+' 93 165)');
      this.element('red').setAttribute('fill',p.ledColor==='red'?'#ff4a37':'white');
      this.element('green').setAttribute('fill',p.ledColor==='green'?'#34e78d':'white');
      this.element('bulb').setAttribute('fill', 'rgba(25,197,116,' + Math.sqrt(p.brightness) + ')');
      pair.textContent = !p.omega ? '线圈静止' : '转角 ' + (Math.round(phase * 180 / Math.PI) % 360) + '°'
        + (range > 1 ? '　纵轴 ×' + range : '');
    }
    this.element('status').textContent = !p.current ? '回路中无电流'
      : p.current > 0 ? '线圈电流　d → c → b → a' : '线圈电流　a → b → c → d';
  }
}
