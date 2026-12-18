import * as THREE from 'three';
import type { StageHost } from './StageHost';
import type { CameraPose, CameraPresetSpec } from './types';

export interface CameraRigCallbacks {
  onSwitchClick: () => void;
  onComponentSelect: (id: string | null) => void;
  onComponentHover: (id: string | null) => void;
  onPresetChanged?: (presetId: string | null) => void;
}

/**
 * InteractiveLab Shared Camera Rig & Semantic Component Raycaster.
 * Handles smooth cubic camera transitions, preset flying, switch clicking, and hover/pick.
 */
export class CameraRig {
  private host: StageHost;
  private presets = new Map<string, CameraPresetSpec>();
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private downPos = new THREE.Vector2();
  private lastHoverMs = 0;
  private lastHoverId: string | null = null;

  private anim: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    t: number;
    duration: number;
  } | null = null;

  public activePresetId: string | null = null;

  constructor(host: StageHost, canvas: HTMLCanvasElement, callbacks: CameraRigCallbacks) {
    this.host = host;

    this.host.controls.addEventListener('start', () => {
      if (this.anim) {
        this.anim = null;
        this.activePresetId = null;
        callbacks.onPresetChanged?.(null);
      }
    });

    canvas.addEventListener('pointerdown', e => {
      this.downPos.set(e.clientX, e.clientY);
    });

    canvas.addEventListener('pointermove', e => {
      const now = performance.now();
      if (now - this.lastHoverMs < 48 || e.buttons !== 0) return;
      this.lastHoverMs = now;
      const hitId = this.pickComponent(e.clientX, e.clientY);
      if (hitId !== this.lastHoverId) {
        this.lastHoverId = hitId;
        canvas.style.cursor = hitId ? 'pointer' : 'grab';
        callbacks.onComponentHover(hitId);
      }
    });

    canvas.addEventListener('pointerup', e => {
      if (Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y) > 6) return;

      this.ndc.set(
        (e.clientX / window.innerWidth) * 2 - 1,
        -(e.clientY / window.innerHeight) * 2 + 1
      );
      this.raycaster.setFromCamera(this.ndc, this.host.camera);

      if (this.host.switchHitbox) {
        const swHits = this.raycaster.intersectObject(this.host.switchHitbox, false);
        if (swHits.length > 0) {
          callbacks.onSwitchClick();
          callbacks.onComponentSelect('switch_s');
          return;
        }
      }

      const compId = this.pickComponent(e.clientX, e.clientY);
      callbacks.onComponentSelect(compId);
    });
  }

  public setPresets(presets: readonly CameraPresetSpec[]): void {
    this.presets.clear();
    for (const p of presets) {
      this.presets.set(p.id, p);
    }
    this.activePresetId = presets[0]?.id ?? null;
  }

  private pickComponent(clientX: number, clientY: number): string | null {
    const meshes = this.host.pickableMeshes;
    if (meshes.length === 0) return null;
    this.ndc.set(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndc, this.host.camera);
    const hits = this.raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      let vis = hit.object.visible;
      let p = hit.object.parent;
      while (p && vis) {
        if (!p.visible) vis = false;
        p = p.parent;
      }
      if (!vis) continue;
      const comp = this.host.componentResolver(hit.object);
      if (comp) return comp;
    }
    return null;
  }

  public flyToPreset(presetId: string): void {
    const preset = this.presets.get(presetId);
    if (!preset) return;
    this.activePresetId = presetId;
    this.startTransition(preset);
  }

  public flyToPose(pose: CameraPose): void {
    this.activePresetId = null;
    this.startTransition(pose);
  }

  private startTransition(pose: CameraPose): void {
    this.anim = {
      startPos: this.host.camera.position.clone(),
      endPos: new THREE.Vector3(...pose.pos),
      startTarget: this.host.controls.target.clone(),
      endTarget: new THREE.Vector3(...pose.target),
      t: 0,
      duration: 0.65,
    };
    this.host.requestRender(45);
  }

  public isAnimating(): boolean {
    return this.anim !== null;
  }

  public update(dt: number): void {
    if (!this.anim) return;
    this.anim.t += dt / this.anim.duration;
    const k = Math.min(1, this.anim.t);
    const ease = 1 - Math.pow(1 - k, 3);
    this.host.camera.position.lerpVectors(this.anim.startPos, this.anim.endPos, ease);
    this.host.controls.target.lerpVectors(this.anim.startTarget, this.anim.endTarget, ease);
    if (k >= 1) {
      this.anim = null;
    }
  }
}
