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
  private isDraggingHandle = false;
  private dragPlane = new THREE.Plane();
  private dragIntersect = new THREE.Vector3();
  private dragOffsetCoord = 0;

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

    canvas.addEventListener(
      'pointerdown',
      e => {
        this.downPos.set(e.clientX, e.clientY);
        const dh = this.host.dragHandle;
        if (dh) {
          this.ndc.set(
            (e.clientX / window.innerWidth) * 2 - 1,
            -(e.clientY / window.innerHeight) * 2 + 1
          );
          this.raycaster.setFromCamera(this.ndc, this.host.camera);
          const hits = this.raycaster.intersectObject(dh.hitbox, false);
          if (hits.length > 0) {
            this.isDraggingHandle = true;
            this.host.controls.enabled = false;
            canvas.style.cursor = 'ew-resize';
            // Construct a plane containing axisDir maximally facing the camera
            const camDir = new THREE.Vector3();
            this.host.camera.getWorldDirection(camDir);
            const side = new THREE.Vector3().crossVectors(camDir, dh.axisDir);
            const planeNormal = new THREE.Vector3().crossVectors(dh.axisDir, side).normalize();
            if (planeNormal.lengthSq() < 1e-4) planeNormal.set(0, 1, 0);
            this.dragPlane.setFromNormalAndCoplanarPoint(planeNormal, dh.axisOrigin);
            if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragIntersect)) {
              const curHitCoord = this.dragIntersect.clone().sub(dh.axisOrigin).dot(dh.axisDir);
              const boxCoord = dh.hitbox.position.clone().sub(dh.axisOrigin).dot(dh.axisDir);
              this.dragOffsetCoord = boxCoord - curHitCoord;
            } else {
              this.dragOffsetCoord = 0;
            }
            e.stopPropagation();
            return;
          }
        }
      },
      { capture: true }
    );

    window.addEventListener('pointermove', e => {
      if (this.isDraggingHandle && this.host.dragHandle) {
        const dh = this.host.dragHandle;
        this.ndc.set(
          (e.clientX / window.innerWidth) * 2 - 1,
          -(e.clientY / window.innerHeight) * 2 + 1
        );
        this.raycaster.setFromCamera(this.ndc, this.host.camera);
        if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragIntersect)) {
          const rawCoord =
            this.dragIntersect.clone().sub(dh.axisOrigin).dot(dh.axisDir) + this.dragOffsetCoord;
          const clamped = Math.max(dh.minCoord, Math.min(dh.maxCoord, rawCoord));
          const t01 = (clamped - dh.minCoord) / Math.max(1e-6, dh.maxCoord - dh.minCoord);
          dh.onChange(t01);
          this.host.requestRender(4);
        }
        return;
      }

      const now = performance.now();
      if (now - this.lastHoverMs < 48 || e.buttons !== 0) return;
      this.lastHoverMs = now;

      const dh = this.host.dragHandle;
      if (dh) {
        this.ndc.set(
          (e.clientX / window.innerWidth) * 2 - 1,
          -(e.clientY / window.innerHeight) * 2 + 1
        );
        this.raycaster.setFromCamera(this.ndc, this.host.camera);
        if (this.raycaster.intersectObject(dh.hitbox, false).length > 0) {
          canvas.style.cursor = 'ew-resize';
          if (this.lastHoverId !== 'rheostat') {
            this.lastHoverId = 'rheostat';
            callbacks.onComponentHover('rheostat');
          }
          return;
        }
      }

      const hitId = this.pickComponent(e.clientX, e.clientY);
      if (hitId !== this.lastHoverId) {
        this.lastHoverId = hitId;
        canvas.style.cursor = hitId ? 'pointer' : 'grab';
        callbacks.onComponentHover(hitId);
      }
    });

    const endDrag = () => {
      if (!this.isDraggingHandle) return;
      this.isDraggingHandle = false;
      this.host.controls.enabled = true;
      canvas.style.cursor = 'grab';
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('pointerup', e => {
      if (this.isDraggingHandle) return;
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
    this.anim = null;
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
