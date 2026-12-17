import {
  COMPONENT_SPECS,
  type ComponentId,
} from '../physics/CircuitTopology';
import type { BellPhysicsSnapshot } from '../physics/BellPhysics';

/**
 * Interactive Linked 2D Circuit Schematic Panel (P2.1).
 *
 * Shares the EXACT unified CircuitTopology & BellPhysicsSnapshot state with the 3D scene:
 *  - Shows real 2 x 1.5V reversed series battery (3V), Knife Switch S, Contact Screw,
 *    Elastic Contact Leaf, U-Core Electromagnet (Left N / Right S), Armature & Bell.
 *  - Dynamically animates switch blade, mechanical contact gap, N/S magnetic glow,
 *    current flow direction, and active fault markers.
 *  - Bidirectional linkage: hovering/clicking any schematic symbol highlights & focuses
 *    the corresponding 3D component; clicking any 3D part highlights it here!
 */
export class SchematicPanel {
  private rootEl: HTMLElement;
  private svgEl!: SVGSVGElement;
  private infoTitleEl!: HTMLElement;
  private infoDescEl!: HTMLElement;
  private statusBadgeEl!: HTMLElement;

  // Dynamic SVG element refs
  private elWireLoop!: SVGPathElement;
  private elCurrentFlow!: SVGPathElement;
  private elSwitchBlade!: SVGLineElement;
  private elContactLeaf!: SVGLineElement;
  private elArmatureGroup!: SVGGElement;
  private elPoleN!: SVGGElement;
  private elPoleS!: SVGGElement;
  private elFluxArc!: SVGPathElement;
  private elSpark!: SVGCircleElement;
  private elFaultWireX!: SVGGElement;
  private elFaultBatNote!: SVGTextElement;
  private elFaultOxidized!: SVGCircleElement;

  private compGroups = new Map<ComponentId, SVGGElement>();
  private lastSwitch = true;
  private lastContact = true;
  private lastCircuit = false;
  private lastMag = -1;
  private lastTheta = -1;
  private lastFault = '';

  constructor(
    container: HTMLElement,
    onSelect: (id: ComponentId) => void,
    onHover: (id: ComponentId | null) => void
  ) {
    this.rootEl = container;
    this.renderMarkup();
    this.bindInteractions(onSelect, onHover);
  }

  private renderMarkup(): void {
    this.rootEl.innerHTML = `
      <div class="schem-header">
        <div class="schem-title-row">
          <span class="schem-title">同步电路原理图</span>
          <span class="schem-badge" id="schem-status-badge">3.0 V 通路</span>
        </div>
        <button class="schem-close-btn" id="btn-close-schem" aria-label="收起原理图">×</button>
      </div>
      <div class="schem-svg-wrap">
        <svg id="schem-svg" viewBox="0 0 340 218" role="img" aria-label="直流电铃电路原理图">
          <defs>
            <marker id="arr-cur" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#d97706" />
            </marker>
          </defs>

          <!-- Static base circuit wires (series loop) -->
          <g class="schem-comp" data-comp="wiring">
            <!-- Battery(+) -> Switch S -> Contact Screw -> Spring -> Left Coil -> Jumper -> Right Coil -> Battery(-) -->
            <path id="sc-wire-loop" class="sc-wire"
              d="M 42 152 L 42 192 L 22 192 L 22 110 L 42 110
                 M 42 74 L 42 28 L 194 28 L 194 52
                 M 102 88 L 102 122 L 138 122
                 M 164 166 L 196 166
                 M 222 122 L 246 122 L 246 192 L 66 192 L 66 152" />
            <!-- Animated conventional current flow overlay -->
            <path id="sc-current-flow" class="sc-current-flow"
              d="M 42 152 L 42 192 L 22 192 L 22 110 L 42 110 L 42 74 L 42 28 L 194 28 L 194 64 L 180 86 L 102 88 L 102 122 L 138 122 L 138 166 L 222 166 L 222 122 L 246 122 L 246 192 L 66 192 L 66 152" />
            <!-- Wire broken fault marker -->
            <g id="sc-fault-wire-x" class="hidden">
              <circle cx="165" cy="192" r="9" fill="#fef2f2" stroke="#dc2626" stroke-width="1.6" />
              <path d="M 161 188 L 169 196 M 169 188 L 161 196" stroke="#dc2626" stroke-width="1.8" stroke-linecap="round" />
            </g>
          </g>

          <!-- 1. Reversed 2 x 1.5V = 3V Series Battery Pack -->
          <g class="schem-comp" data-comp="battery_pack">
            <rect x="26" y="122" width="54" height="36" rx="5" class="sc-hitbox" />
            <!-- Series bridge across top of two cells -->
            <line x1="42" y1="130" x2="66" y2="130" stroke="#b45309" stroke-width="2.2" />
            <!-- Cell 1 (Left): + bottom, - top -->
            <line x1="34" y1="149" x2="50" y2="149" stroke="#dc2626" stroke-width="2.2" />
            <line x1="37" y1="139" x2="47" y2="139" stroke="#2563eb" stroke-width="3.4" />
            <line x1="42" y1="130" x2="42" y2="139" stroke="#334155" stroke-width="1.5" />
            <!-- Cell 2 (Right): + top, - bottom -->
            <line x1="58" y1="139" x2="74" y2="139" stroke="#dc2626" stroke-width="2.2" />
            <line x1="61" y1="149" x2="71" y2="149" stroke="#2563eb" stroke-width="3.4" />
            <line x1="66" y1="130" x2="66" y2="139" stroke="#334155" stroke-width="1.5" />
            <text x="31" y="162" class="sc-sign-pos">+</text>
            <text x="72" y="162" class="sc-sign-neg">−</text>
            <text x="54" y="182" text-anchor="middle" class="sc-label" id="sc-bat-volt">3V 串联</text>
          </g>

          <!-- 2. Knife Switch S -->
          <g class="schem-comp" data-comp="switch_s">
            <rect x="26" y="66" width="32" height="50" rx="5" class="sc-hitbox" />
            <circle cx="42" cy="110" r="3.2" fill="#ffffff" stroke="#1d1d1f" stroke-width="1.8" />
            <circle cx="42" cy="74" r="3.2" fill="#ffffff" stroke="#1d1d1f" stroke-width="1.8" />
            <line id="sc-switch-blade" x1="42" y1="110" x2="42" y2="74" stroke="#b45309" stroke-width="2.8" stroke-linecap="round" />
            <text x="58" y="96" class="sc-label">开关 S</text>
          </g>

          <!-- 3. Contact Screw -->
          <g class="schem-comp" data-comp="contact_screw">
            <rect x="176" y="42" width="36" height="34" rx="5" class="sc-hitbox" />
            <rect x="184" y="46" width="20" height="7" rx="1.5" fill="#d9a441" stroke="#7c5612" stroke-width="1" />
            <line x1="194" y1="53" x2="194" y2="66" stroke="#b45309" stroke-width="2.8" />
            <polygon points="190,65 198,65 194,70" fill="#94a3b8" stroke="#475569" stroke-width="0.8" />
            <circle id="sc-fault-oxidized" cx="194" cy="70" r="5.5" fill="rgba(120,53,15,0.28)" stroke="#92400e" stroke-width="1.4" class="hidden" />
            <circle id="sc-spark" cx="194" cy="71" r="6" fill="#38bdf8" opacity="0" />
            <text x="210" y="54" class="sc-label">接触螺钉</text>
          </g>

          <!-- 4. Spring & Elastic Contact Leaf -->
          <g class="schem-comp" data-comp="spring_contact">
            <rect x="94" y="72" width="112" height="24" rx="5" class="sc-hitbox" />
            <rect x="96" y="83" width="12" height="10" rx="1.5" fill="#475569" />
            <line id="sc-contact-leaf" x1="176" y1="86" x2="194" y2="71" stroke="#b45309" stroke-width="2.2" stroke-linecap="round" />
            <text x="122" y="77" class="sc-label">弹性片</text>
          </g>

          <!-- 5. Moving Armature + Hammer Rod -->
          <g id="sc-armature-group" class="schem-comp" data-comp="armature">
            <line x1="108" y1="88" x2="210" y2="88" stroke="#1e3a5f" stroke-width="2.6" stroke-linecap="round" />
            <rect x="132" y="90" width="96" height="9" rx="2" fill="#94a3b8" stroke="#475569" stroke-width="1.2" />
            <line x1="228" y1="94" x2="274" y2="94" stroke="#64748b" stroke-width="2" />
            <circle cx="277" cy="94" r="5" fill="#cbd5e1" stroke="#475569" stroke-width="1.2" />
            <text x="180" y="109" text-anchor="middle" class="sc-label-sm">软铁衔铁</text>
          </g>

          <!-- 6. U-Core Electromagnet (Left = N, Right = S!) -->
          <g class="schem-comp" data-comp="electromagnet">
            <rect x="126" y="114" width="108" height="68" rx="6" class="sc-hitbox" />
            <!-- U-Core Iron -->
            <path d="M 151 118 L 151 164 Q 151 178 180 178 Q 209 178 209 164 L 209 118"
                  fill="none" stroke="#64748b" stroke-width="11" stroke-linecap="butt" />
            <!-- Left Coil Windings -->
            <rect x="138" y="122" width="26" height="42" rx="3" fill="#c25e28" stroke="#7c2d12" stroke-width="1.2" />
            <path d="M 138 129 L 164 129 M 138 136 L 164 136 M 138 143 L 164 143 M 138 150 L 164 150 M 138 157 L 164 157" stroke="#fed7aa" stroke-width="1" opacity="0.7" />
            <!-- Right Coil Windings -->
            <rect x="196" y="122" width="26" height="42" rx="3" fill="#c25e28" stroke="#7c2d12" stroke-width="1.2" />
            <path d="M 196 129 L 222 129 M 196 136 L 222 136 M 196 143 L 222 143 M 196 150 L 222 150 M 196 157 L 222 157" stroke="#fed7aa" stroke-width="1" opacity="0.7" />
            <!-- Magnetic Flux Arch Left(N) -> Right(S) -->
            <path id="sc-flux-arc" d="M 151 116 Q 180 96 209 116" fill="none" stroke="#0071e3" stroke-width="1.8" stroke-dasharray="4 3" opacity="0" />
            <!-- Left Pole N (Red) -->
            <g id="sc-pole-n" opacity="0">
              <circle cx="151" cy="116" r="8.5" fill="#dc2626" />
              <text x="151" y="120" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700">N</text>
            </g>
            <!-- Right Pole S (Blue) -->
            <g id="sc-pole-s" opacity="0">
              <circle cx="209" cy="116" r="8.5" fill="#2563eb" />
              <text x="209" y="120" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700">S</text>
            </g>
            <text x="180" y="191" text-anchor="middle" class="sc-label">U 形电磁铁</text>
          </g>

          <!-- 7. Brass Bell Dome -->
          <g class="schem-comp" data-comp="hammer_bell">
            <rect x="268" y="84" width="60" height="84" rx="6" class="sc-hitbox" />
            <path d="M 272 138 A 28 28 0 0 1 328 138 Z" fill="#e5b84b" stroke="#926b14" stroke-width="1.6" />
            <circle cx="300" cy="138" r="4" fill="#94a3b8" stroke="#475569" stroke-width="1" />
            <text x="300" y="156" text-anchor="middle" class="sc-label">黄铜铃碗</text>
          </g>
        </svg>
      </div>
      <div class="schem-footer" id="schem-part-info">
        <div class="schem-part-name" id="schem-part-name">点击任意元件聚焦观察</div>
        <div class="schem-part-desc" id="schem-part-desc">实物 3D 模型与本原理图双向同步联动。</div>
      </div>
    `;

    this.svgEl = this.rootEl.querySelector('#schem-svg') as SVGSVGElement;
    this.infoTitleEl = this.rootEl.querySelector('#schem-part-name') as HTMLElement;
    this.infoDescEl = this.rootEl.querySelector('#schem-part-desc') as HTMLElement;
    this.statusBadgeEl = this.rootEl.querySelector('#schem-status-badge') as HTMLElement;

    this.elWireLoop = this.svgEl.querySelector('#sc-wire-loop') as SVGPathElement;
    this.elCurrentFlow = this.svgEl.querySelector('#sc-current-flow') as SVGPathElement;
    this.elSwitchBlade = this.svgEl.querySelector('#sc-switch-blade') as SVGLineElement;
    this.elContactLeaf = this.svgEl.querySelector('#sc-contact-leaf') as SVGLineElement;
    this.elArmatureGroup = this.svgEl.querySelector('#sc-armature-group') as SVGGElement;
    this.elPoleN = this.svgEl.querySelector('#sc-pole-n') as SVGGElement;
    this.elPoleS = this.svgEl.querySelector('#sc-pole-s') as SVGGElement;
    this.elFluxArc = this.svgEl.querySelector('#sc-flux-arc') as SVGPathElement;
    this.elSpark = this.svgEl.querySelector('#sc-spark') as SVGCircleElement;
    this.elFaultWireX = this.svgEl.querySelector('#sc-fault-wire-x') as SVGGElement;
    this.elFaultBatNote = this.svgEl.querySelector('#sc-bat-volt') as SVGTextElement;
    this.elFaultOxidized = this.svgEl.querySelector('#sc-fault-oxidized') as SVGCircleElement;

    this.svgEl.querySelectorAll<SVGGElement>('.schem-comp').forEach(g => {
      const id = g.dataset.comp as ComponentId;
      if (id) this.compGroups.set(id, g);
    });
  }

  private bindInteractions(
    onSelect: (id: ComponentId) => void,
    onHover: (id: ComponentId | null) => void
  ): void {
    for (const [id, g] of this.compGroups) {
      g.addEventListener('pointerenter', () => onHover(id));
      g.addEventListener('pointerleave', () => onHover(null));
      g.addEventListener('click', e => {
        e.stopPropagation();
        onSelect(id);
      });
    }
  }

  public setHighlightedComponent(id: ComponentId | null): void {
    for (const [compId, g] of this.compGroups) {
      g.classList.toggle('is-active', compId === id);
    }
    if (id) {
      const spec = COMPONENT_SPECS[id];
      this.infoTitleEl.textContent = spec.name;
      this.infoDescEl.textContent = spec.role;
    } else {
      this.infoTitleEl.textContent = '点击任意元件聚焦观察';
      this.infoDescEl.textContent = '实物 3D 模型与本原理图双向同步联动。';
    }
  }

  public sync(snap: BellPhysicsSnapshot): void {
    if (this.rootEl.classList.contains('hidden')) return;

    // 1. Switch blade open / closed
    if (snap.switchClosed !== this.lastSwitch) {
      this.lastSwitch = snap.switchClosed;
      this.elSwitchBlade.setAttribute('x2', snap.switchClosed ? '42' : '24');
      this.elSwitchBlade.setAttribute('y2', snap.switchClosed ? '74' : '82');
    }

    // 2. Armature downward displacement & elastic contact leaf separation
    if (Math.abs(snap.thetaNormalized - this.lastTheta) > 0.015 || snap.mechanicalContactClosed !== this.lastContact) {
      this.lastTheta = snap.thetaNormalized;
      this.lastContact = snap.mechanicalContactClosed;
      const dy = snap.thetaNormalized * 10.5;
      this.elArmatureGroup.setAttribute('transform', `translate(0, ${dy.toFixed(2)})`);
      const leafEndY = snap.mechanicalContactClosed ? 71 : 71 + Math.max(4.5, dy * 1.05);
      this.elContactLeaf.setAttribute('y1', (86 + dy * 0.85).toFixed(2));
      this.elContactLeaf.setAttribute('y2', leafEndY.toFixed(2));
    }

    // 3. Current flow animation (strictly driven by unified topology!)
    const hasCurrent = snap.currentLevel > 0.05;
    if (hasCurrent !== this.lastCircuit || snap.faultMode !== this.lastFault) {
      this.lastCircuit = hasCurrent;
      this.lastFault = snap.faultMode;
      this.elCurrentFlow.classList.toggle('flowing', hasCurrent);
      this.elWireLoop.classList.toggle('energized', hasCurrent);
      this.elFaultWireX.classList.toggle('hidden', snap.faultMode !== 'wire_broken');
      this.elFaultOxidized.classList.toggle('hidden', snap.faultMode !== 'contact_oxidized');
      this.elFaultBatNote.textContent =
        snap.faultMode === 'cell_reversed'
          ? '0V (装反!)'
          : snap.faultMode === 'weak_battery'
            ? '0.9V (欠压)'
            : '3V 串联';
      this.statusBadgeEl.textContent = snap.topology.statusSummary;
      this.statusBadgeEl.classList.toggle('is-on', snap.circuitClosed);
    }

    // 4. Magnetic polarity N (Left) / S (Right) & flux arch
    const magQuant = Math.round(snap.magnetism * 20) / 20;
    if (magQuant !== this.lastMag) {
      this.lastMag = magQuant;
      const op = snap.magnetism > 0.06 ? String(Math.min(1, snap.magnetism * 1.15).toFixed(2)) : '0';
      this.elPoleN.setAttribute('opacity', op);
      this.elPoleS.setAttribute('opacity', op);
      this.elFluxArc.setAttribute('opacity', snap.magnetism > 0.06 ? (snap.magnetism * 0.85).toFixed(2) : '0');
    }

    // 5. Contact spark flash
    this.elSpark.setAttribute('opacity', snap.sparkIntensity > 0.05 ? snap.sparkIntensity.toFixed(2) : '0');
  }
}
