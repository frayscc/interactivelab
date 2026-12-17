import {
  COMPONENT_SPECS,
  type ComponentId,
} from '../physics/CircuitTopology';
import type { BellPhysicsSnapshot } from '../physics/BellPhysics';

/**
 * V5 Interactive Linked 2D Circuit Schematic Panel (with Live Sliding Rheostat P!).
 */
export class SchematicPanel {
  private rootEl: HTMLElement;
  private svgEl!: SVGSVGElement;
  private infoTitleEl!: HTMLElement;
  private infoDescEl!: HTMLElement;
  private statusBadgeEl!: HTMLElement;

  private elWireLoop!: SVGPathElement;
  private elCurrentFlow!: SVGPathElement;
  private elSwitchBlade!: SVGLineElement;
  private elContactLeaf!: SVGLineElement;
  private elArmatureGroup!: SVGGElement;
  private elRheoWiper!: SVGGElement;
  private elRheoText!: SVGTextElement;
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
  private lastRheo = -1;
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
        <svg id="schem-svg" viewBox="0 0 340 232" role="img" aria-label="直流电铃与滑线变阻器电路原理图">
          <!-- Static base circuit wires -->
          <g class="schem-comp" data-comp="wiring">
            <path id="sc-wire-loop" class="sc-wire"
              d="M 42 152 L 42 204 L 18 204 L 18 106 L 42 106
                 M 42 70 L 42 24 L 194 24 L 194 48
                 M 102 84 L 102 116 L 138 116
                 M 164 160 L 196 160
                 M 222 116 L 246 116 L 246 184 L 154 184
                 M 142 204 L 66 204 L 66 122 L 42 122" />
            <!-- Animated conventional current flow overlay -->
            <path id="sc-current-flow" class="sc-current-flow"
              d="M 42 152 L 42 204 L 18 204 L 18 106 L 42 106 L 42 70 L 42 24 L 194 24 L 194 60 L 180 82 L 102 84 L 102 116 L 138 116 L 138 160 L 222 160 L 222 116 L 246 116 L 246 184 L 154 184 L 154 204 L 66 204 L 66 122 L 42 122" />
            <g id="sc-fault-wire-x" class="hidden">
              <circle cx="98" cy="204" r="9" fill="#fef2f2" stroke="#dc2626" stroke-width="1.6" />
              <path d="M 94 200 L 102 208 M 102 200 L 94 208" stroke="#dc2626" stroke-width="1.8" stroke-linecap="round" />
            </g>
          </g>

          <!-- 1. Reversed 2 x 1.5V = 3V Series Battery Pack (Top -, Bottom + clearly distinct!) -->
          <g class="schem-comp" data-comp="battery_pack">
            <rect x="24" y="118" width="54" height="44" rx="5" class="sc-hitbox" />
            <!-- Top cell: short thick BLUE (-) at y=126, long thin RED (+) at y=134 -->
            <line x1="36" y1="126" x2="48" y2="126" stroke="#2563eb" stroke-width="3.6" />
            <line x1="31" y1="134" x2="53" y2="134" stroke="#dc2626" stroke-width="2.2" />
            <!-- Internal series link -->
            <line x1="42" y1="134" x2="42" y2="142" stroke="#334155" stroke-width="1.6" />
            <!-- Bottom cell: short thick BLUE (-) at y=142, long thin RED (+) at y=150 -->
            <line x1="36" y1="142" x2="48" y2="142" stroke="#2563eb" stroke-width="3.6" />
            <line x1="31" y1="150" x2="53" y2="150" stroke="#dc2626" stroke-width="2.2" />
            <text x="22" y="129" class="sc-sign-neg">−</text>
            <text x="22" y="155" class="sc-sign-pos">+</text>
            <text x="42" y="172" text-anchor="middle" class="sc-label" id="sc-bat-volt">3V 串联</text>
          </g>

          <!-- 2. Knife Switch S -->
          <g class="schem-comp" data-comp="switch_s">
            <rect x="26" y="62" width="34" height="50" rx="5" class="sc-hitbox" />
            <circle cx="42" cy="106" r="3.2" fill="#ffffff" stroke="#1d1d1f" stroke-width="1.8" />
            <circle cx="42" cy="70" r="3.2" fill="#ffffff" stroke="#1d1d1f" stroke-width="1.8" />
            <line id="sc-switch-blade" x1="42" y1="106" x2="42" y2="70" stroke="#b45309" stroke-width="2.8" stroke-linecap="round" />
            <text x="58" y="92" class="sc-label">开关 S</text>
          </g>

          <!-- 3. Contact Screw -->
          <g class="schem-comp" data-comp="contact_screw">
            <rect x="176" y="38" width="38" height="34" rx="5" class="sc-hitbox" />
            <rect x="184" y="42" width="20" height="7" rx="1.5" fill="#d9a441" stroke="#7c5612" stroke-width="1" />
            <line x1="194" y1="49" x2="194" y2="62" stroke="#b45309" stroke-width="2.8" />
            <polygon points="190,61 198,61 194,66" fill="#94a3b8" stroke="#475569" stroke-width="0.8" />
            <circle id="sc-fault-oxidized" cx="194" cy="66" r="5.5" fill="rgba(120,53,15,0.28)" stroke="#92400e" stroke-width="1.4" class="hidden" />
            <circle id="sc-spark" cx="194" cy="67" r="6" fill="#38bdf8" opacity="0" />
            <text x="210" y="50" class="sc-label">接触螺钉</text>
          </g>

          <!-- 4. Spring & Elastic Contact Leaf -->
          <g class="schem-comp" data-comp="spring_contact">
            <rect x="94" y="68" width="112" height="24" rx="5" class="sc-hitbox" />
            <rect x="96" y="79" width="12" height="10" rx="1.5" fill="#475569" />
            <line id="sc-contact-leaf" x1="176" y1="82" x2="194" y2="67" stroke="#b45309" stroke-width="2.2" stroke-linecap="round" />
            <text x="122" y="73" class="sc-label">弹性片</text>
          </g>

          <!-- 5. Moving Armature + Hammer -->
          <g id="sc-armature-group" class="schem-comp" data-comp="armature">
            <line x1="108" y1="84" x2="210" y2="84" stroke="#1e3a5f" stroke-width="2.6" stroke-linecap="round" />
            <rect x="132" y="86" width="96" height="9" rx="2" fill="#94a3b8" stroke="#475569" stroke-width="1.2" />
            <line x1="228" y1="90" x2="274" y2="90" stroke="#64748b" stroke-width="2" />
            <circle cx="277" cy="90" r="5" fill="#cbd5e1" stroke="#475569" stroke-width="1.2" />
            <text x="180" y="105" text-anchor="middle" class="sc-label-sm">软铁衔铁</text>
          </g>

          <!-- 6. U-Core Electromagnet (Left = N, Right = S!) -->
          <g class="schem-comp" data-comp="electromagnet">
            <rect x="126" y="110" width="108" height="64" rx="6" class="sc-hitbox" />
            <path d="M 151 114 L 151 158 Q 151 170 180 170 Q 209 170 209 158 L 209 114"
                  fill="none" stroke="#64748b" stroke-width="10.5" stroke-linecap="butt" />
            <rect x="138" y="117" width="26" height="40" rx="3" fill="#b85622" stroke="#7c2d12" stroke-width="1.2" />
            <path d="M 138 124 L 164 124 M 138 131 L 164 131 M 138 138 L 164 138 M 138 145 L 164 145 M 138 152 L 164 152" stroke="#fed7aa" stroke-width="1" opacity="0.65" />
            <rect x="196" y="117" width="26" height="40" rx="3" fill="#b85622" stroke="#7c2d12" stroke-width="1.2" />
            <path d="M 196 124 L 222 124 M 196 131 L 222 131 M 196 138 L 222 138 M 196 145 L 222 145 M 196 152 L 222 152" stroke="#fed7aa" stroke-width="1" opacity="0.65" />
            <path id="sc-flux-arc" d="M 151 112 Q 180 94 209 112" fill="none" stroke="#0071e3" stroke-width="1.8" stroke-dasharray="4 3" opacity="0" />
            <g id="sc-pole-n" opacity="0">
              <circle cx="151" cy="112" r="8.2" fill="#dc2626" />
              <text x="151" y="116" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700">N</text>
            </g>
            <g id="sc-pole-s" opacity="0">
              <circle cx="209" cy="112" r="8.2" fill="#2563eb" />
              <text x="209" y="116" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700">S</text>
            </g>
          </g>

          <!-- 7. NEW! Sliding Rheostat (滑线变阻器, 0-20 Ohm, "一上一下") -->
          <g class="schem-comp" data-comp="rheostat">
            <rect x="134" y="178" width="90" height="44" rx="5" class="sc-hitbox" />
            <!-- Standard rectangle resistor symbol -->
            <rect x="142" y="197" width="74" height="14" rx="2" fill="#f1f5f9" stroke="#334155" stroke-width="1.8" />
            <!-- Movable Wiper Arrow P -->
            <g id="sc-rheo-wiper" transform="translate(0, 0)">
              <line x1="150" y1="184" x2="150" y2="195" stroke="#dc2626" stroke-width="2" />
              <polygon points="146,192 154,192 150,197" fill="#dc2626" />
              <text x="150" y="181" text-anchor="middle" fill="#dc2626" font-size="9" font-weight="700">P</text>
            </g>
            <text x="179" y="224" text-anchor="middle" class="sc-label" id="sc-rheo-val">滑线变阻器 0.0 Ω</text>
          </g>

          <!-- 8. Brass Bell Dome -->
          <g class="schem-comp" data-comp="hammer_bell">
            <rect x="268" y="80" width="60" height="84" rx="6" class="sc-hitbox" />
            <path d="M 272 134 A 28 28 0 0 1 328 134 Z" fill="#d9aa43" stroke="#855e14" stroke-width="1.6" />
            <circle cx="300" cy="134" r="4" fill="#94a3b8" stroke="#475569" stroke-width="1" />
            <text x="300" y="152" text-anchor="middle" class="sc-label">黄铜铃碗</text>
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
    this.elRheoWiper = this.svgEl.querySelector('#sc-rheo-wiper') as SVGGElement;
    this.elRheoText = this.svgEl.querySelector('#sc-rheo-val') as SVGTextElement;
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

    if (snap.switchClosed !== this.lastSwitch) {
      this.lastSwitch = snap.switchClosed;
      this.elSwitchBlade.setAttribute('x2', snap.switchClosed ? '42' : '24');
      this.elSwitchBlade.setAttribute('y2', snap.switchClosed ? '70' : '78');
    }

    if (Math.abs(snap.thetaNormalized - this.lastTheta) > 0.015 || snap.mechanicalContactClosed !== this.lastContact) {
      this.lastTheta = snap.thetaNormalized;
      this.lastContact = snap.mechanicalContactClosed;
      const dy = snap.thetaNormalized * 10.0;
      this.elArmatureGroup.setAttribute('transform', `translate(0, ${dy.toFixed(2)})`);
      const leafEndY = snap.mechanicalContactClosed ? 67 : 67 + Math.max(4.5, dy * 1.05);
      this.elContactLeaf.setAttribute('y1', (82 + dy * 0.85).toFixed(2));
      this.elContactLeaf.setAttribute('y2', leafEndY.toFixed(2));
    }

    // Live Sliding Rheostat wiper P movement!
    if (Math.abs(snap.rheostatNorm - this.lastRheo) > 0.008) {
      this.lastRheo = snap.rheostatNorm;
      const dx = snap.rheostatNorm * 58.0;
      this.elRheoWiper.setAttribute('transform', `translate(${dx.toFixed(1)}, 0)`);
      this.elRheoText.textContent = `滑线变阻器 ${snap.rheostatOhm.toFixed(1)} Ω`;
      // Update top wire connection to wiper P dynamically
      const wx = (150 + dx).toFixed(1);
      this.elWireLoop.setAttribute(
        'd',
        `M 42 152 L 42 204 L 18 204 L 18 106 L 42 106 ` +
        `M 42 70 L 42 24 L 194 24 L 194 48 ` +
        `M 102 84 L 102 116 L 138 116 ` +
        `M 164 160 L 196 160 ` +
        `M 222 116 L 246 116 L 246 184 L ${wx} 184 ` +
        `M 142 204 L 66 204 L 66 122 L 42 122`
      );
      this.elCurrentFlow.setAttribute(
        'd',
        `M 42 152 L 42 204 L 18 204 L 18 106 L 42 106 L 42 70 L 42 24 L 194 24 L 194 60 L 180 82 L 102 84 L 102 116 L 138 116 L 138 160 L 222 160 L 222 116 L 246 116 L 246 184 L ${wx} 184 L ${wx} 204 L 66 204 L 66 122 L 42 122`
      );
    }

    const hasCurrent = snap.currentLevel > 0.05;
    if (hasCurrent !== this.lastCircuit || snap.faultMode !== this.lastFault || Math.abs(snap.rheostatNorm - this.lastRheo) <= 0.008) {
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

    const magQuant = Math.round(snap.magnetism * 20) / 20;
    if (magQuant !== this.lastMag) {
      this.lastMag = magQuant;
      const op = snap.magnetism > 0.06 ? String(Math.min(1, snap.magnetism * 1.15).toFixed(2)) : '0';
      this.elPoleN.setAttribute('opacity', op);
      this.elPoleS.setAttribute('opacity', op);
      this.elFluxArc.setAttribute('opacity', snap.magnetism > 0.06 ? (snap.magnetism * 0.85).toFixed(2) : '0');
    }

    this.elSpark.setAttribute('opacity', snap.sparkIntensity > 0.05 ? snap.sparkIntensity.toFixed(2) : '0');
  }
}
