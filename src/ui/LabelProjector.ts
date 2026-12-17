import * as THREE from 'three';
import { BELL_DIMENSIONS, COMPONENT_SPECS, s2t, type ComponentId } from '../physics/CircuitTopology';

interface LabelItem {
  id: string;
  componentId?: ComponentId;
  text: string;
  pos: THREE.Vector3;
  type: 'part' | 'pole-n' | 'pole-s';
  el: HTMLDivElement;
  lastX: number;
  lastY: number;
  lastVisible: boolean;
}

interface CachedRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const _proj = new THREE.Vector3();
const D = BELL_DIMENSIONS;

/**
 * Zero-Reflow 3D Label Projector (V4).
 *
 * Fixes over V3:
 *  - Magnetic pole N/S positions read strictly from unified CircuitTopology (Left = N, Right = S!).
 *  - Uses `display = 'grid'` for circular pole badges (fixing V3's `display = 'block'` off-center bug).
 *  - Supports active component highlight class for bidirectional 3D <-> Schematic linkage.
 */
export class LabelProjector {
  private items: LabelItem[] = [];
  private hudRects: CachedRect[] = [];
  private viewportW = window.innerWidth;
  private viewportH = window.innerHeight;
  private trackedHudElements: HTMLElement[] = [];

  constructor(container: HTMLElement, hudElements: HTMLElement[]) {
    this.trackedHudElements = hudElements;

    const defs: Array<{
      id: string;
      componentId?: ComponentId;
      text: string;
      pos: THREE.Vector3;
      type: 'part' | 'pole-n' | 'pole-s';
    }> = [
      { id: 'lbl-battery', componentId: 'battery_pack', text: '3V 串联电池组', pos: s2t(...COMPONENT_SPECS.battery_pack.labelPosMm), type: 'part' },
      { id: 'lbl-switch', componentId: 'switch_s', text: '开关 S', pos: s2t(...COMPONENT_SPECS.switch_s.labelPosMm), type: 'part' },
      { id: 'lbl-spring', componentId: 'spring_contact', text: '弹性片', pos: s2t(...COMPONENT_SPECS.spring_contact.labelPosMm), type: 'part' },
      { id: 'lbl-screw', componentId: 'contact_screw', text: '接触螺钉', pos: s2t(...COMPONENT_SPECS.contact_screw.labelPosMm), type: 'part' },
      { id: 'lbl-magnet', componentId: 'electromagnet', text: 'U 形电磁铁', pos: s2t(...COMPONENT_SPECS.electromagnet.labelPosMm), type: 'part' },
      { id: 'lbl-rheostat', componentId: 'rheostat', text: '滑线变阻器', pos: s2t(...COMPONENT_SPECS.rheostat.labelPosMm), type: 'part' },
      { id: 'lbl-armature', componentId: 'armature', text: '软铁衔铁', pos: s2t(...COMPONENT_SPECS.armature.labelPosMm), type: 'part' },
      { id: 'lbl-bell', componentId: 'hammer_bell', text: '黄铜铃碗 · 小锤', pos: s2t(...COMPONENT_SPECS.hammer_bell.labelPosMm), type: 'part' },
      // Verified Ampère Right-Hand Rule: Left Pole (xMagL = -24) = N, Right Pole (xMagR = +16) = S!
      { id: 'lbl-pole-n', text: 'N', pos: s2t(D.xMagL, D.yPole, 39), type: 'pole-n' },
      { id: 'lbl-pole-s', text: 'S', pos: s2t(D.xMagR, D.yPole, 39), type: 'pole-s' },
    ];

    for (const def of defs) {
      const el = document.createElement('div');
      el.className = `label-3d ${def.type === 'pole-n' ? 'pole-n' : def.type === 'pole-s' ? 'pole-s' : 'part-tag'}`;
      el.textContent = def.text;
      el.style.display = 'none';
      container.appendChild(el);
      this.items.push({ ...def, el, lastX: -9999, lastY: -9999, lastVisible: false });
    }

    this.invalidateLayoutCache();
  }

  public setHighlightedComponent(id: ComponentId | null): void {
    for (const item of this.items) {
      if (item.type === 'part') {
        item.el.classList.toggle('is-highlighted', item.componentId === id);
      }
    }
  }

  public invalidateLayoutCache(): void {
    this.viewportW = window.innerWidth;
    this.viewportH = window.innerHeight;
    this.hudRects = [];
    for (const el of this.trackedHudElements) {
      if (el.classList.contains('hidden') || el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.hudRects.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
      }
    }
  }

  private hitsHud(x: number, y: number): boolean {
    for (let i = 0; i < this.hudRects.length; i++) {
      const r = this.hudRects[i];
      if (x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 10 && y <= r.bottom + 10) {
        return true;
      }
    }
    return false;
  }

  public update(camera: THREE.Camera, showParts: boolean, showPoles: boolean): void {
    const w = this.viewportW;
    const h = this.viewportH;

    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      const shouldShow = item.type === 'part' ? showParts : showPoles;

      if (!shouldShow) {
        if (item.lastVisible) {
          item.el.style.display = 'none';
          item.lastVisible = false;
        }
        continue;
      }

      _proj.copy(item.pos).project(camera);
      if (_proj.z > 1 || _proj.z < -1) {
        if (item.lastVisible) {
          item.el.style.display = 'none';
          item.lastVisible = false;
        }
        continue;
      }

      const x = (_proj.x * 0.5 + 0.5) * w;
      const y = (-_proj.y * 0.5 + 0.5) * h;

      const out = x < 34 || x > w - 34 || y < 24 || y > h - 24 || this.hitsHud(x, y);
      if (out) {
        if (item.lastVisible) {
          item.el.style.display = 'none';
          item.lastVisible = false;
        }
        continue;
      }

      if (!item.lastVisible) {
        item.el.style.display = item.type === 'part' ? 'block' : 'grid';
        item.lastVisible = true;
      }

      if (Math.abs(x - item.lastX) > 0.5 || Math.abs(y - item.lastY) > 0.5) {
        item.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
        item.lastX = x;
        item.lastY = y;
      }
    }
  }
}
