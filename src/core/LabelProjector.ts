import * as THREE from 'three';
import type { LabelDef } from './types';

interface LabelItem extends LabelDef {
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

/**
 * InteractiveLab Shared Zero-Reflow 3D Label Projector.
 * Projects experiment-supplied 3D part tags and magnetic pole badges onto the HUD
 * without triggering DOM reflows or colliding with floating UI chrome.
 */
export class LabelProjector {
  private container: HTMLElement;
  private items: LabelItem[] = [];
  private hudRects: CachedRect[] = [];
  private viewportW = window.innerWidth;
  private viewportH = window.innerHeight;
  private trackedHudElements: HTMLElement[] = [];

  constructor(container: HTMLElement, hudElements: HTMLElement[]) {
    this.container = container;
    this.trackedHudElements = hudElements;
    this.invalidateLayoutCache();
  }

  public setItems(defs: LabelDef[]): void {
    this.clear();
    for (const def of defs) {
      const el = document.createElement('div');
      el.className = `label-3d ${def.type === 'pole-n' ? 'pole-n' : def.type === 'pole-s' ? 'pole-s' : 'part-tag'}`;
      el.textContent = def.text;
      el.style.display = 'none';
      this.container.appendChild(el);
      this.items.push({ ...def, el, lastX: -9999, lastY: -9999, lastVisible: false });
    }
    this.invalidateLayoutCache();
  }

  public clear(): void {
    for (const item of this.items) {
      item.el.remove();
    }
    this.items = [];
  }

  public setHighlightedComponent(id: string | null): void {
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
