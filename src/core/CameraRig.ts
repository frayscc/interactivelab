import * as THREE from 'three';
import type { StageHost } from './StageHost';
import type { CameraPose, CameraPresetSpec, DragHandleSpec } from './types';

function dragCursor(dh: DragHandleSpec, held: boolean) {
  if ('onMove' in dh) return held ? 'grabbing' : 'grab';
  if (dh.secondaryAxis) return 'move';
  return Math.abs(dh.axisDir.y) > 0.7 ? 'ns-resize' : 'ew-resize';
}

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
  private drag: { pointer: number; handle: DragHandleSpec; canvas: HTMLCanvasElement } | null = null;
  private dragPlane = new THREE.Plane();
  private dragIntersect = new THREE.Vector3();
  private dragOffset = new THREE.Vector3();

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

    const pointRay = (e: PointerEvent) => {
      this.ndc.set(e.clientX / window.innerWidth * 2 - 1, 1 - e.clientY / window.innerHeight * 2);
      this.raycaster.setFromCamera(this.ndc, this.host.camera);
      return this.raycaster.ray;
    };
    canvas.addEventListener('pointerdown', e => {
      if (this.drag || !e.isPrimary || e.button !== 0) return;
      this.downPos.set(e.clientX, e.clientY);
      const dh = this.host.dragHandle;
      if (!dh) return;
      const ray = pointRay(e);
      dh.hitbox.updateWorldMatrix(true, false);
      const hit = this.raycaster.intersectObject(dh.hitbox, false)[0];
      if (!hit) return;
      if ('onChange' in dh) {
        // The plane passes through the actual contact point, so grabbing the
        // end of a long rod does not snap its centre to the cursor.
        const normal = new THREE.Vector3();
        if (dh.secondaryAxis) normal.crossVectors(dh.axisDir, dh.secondaryAxis.axisDir);
        else normal.copy(ray.direction).addScaledVector(dh.axisDir, -ray.direction.dot(dh.axisDir));
        if (Math.abs(normal.normalize().dot(ray.direction)) < 0.015) return;
        this.dragPlane.setFromNormalAndCoplanarPoint(normal, hit.point);
        dh.hitbox.getWorldPosition(this.dragOffset).sub(hit.point).sub(dh.axisOrigin);
      }
      this.anim = null;
      this.drag = {pointer: e.pointerId, handle: dh, canvas};
      this.host.controls.enabled = false;
      canvas.style.cursor = dragCursor(dh, true);
      canvas.setPointerCapture(e.pointerId);
      dh.onStart?.(ray, e.timeStamp);
      this.host.requestRender(3);
      e.stopPropagation();
    }, {capture: true});

    window.addEventListener('pointermove', e => {
      if (this.drag) {
        if (e.pointerId !== this.drag.pointer) return;
        const dh = this.drag.handle;
        if (dh !== this.host.dragHandle) return this.cancelDrag();
        const ray = pointRay(e);
        if ('onMove' in dh) dh.onMove(ray, e.timeStamp);
        else if (ray.intersectPlane(this.dragPlane, this.dragIntersect)) {
          const v = this.dragIntersect.add(this.dragOffset);
          const u = THREE.MathUtils.inverseLerp(dh.minCoord, dh.maxCoord, v.dot(dh.axisDir));
          const axis = dh.secondaryAxis;
          const t = axis && THREE.MathUtils.inverseLerp(axis.minCoord, axis.maxCoord, v.dot(axis.axisDir));
          dh.onChange(THREE.MathUtils.clamp(u, 0, 1), t === undefined ? t : THREE.MathUtils.clamp(t, 0, 1), e.timeStamp);
        }
        this.host.requestRender(4);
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
          canvas.style.cursor = dragCursor(dh, false);
          const componentId = dh.componentId ?? 'rheostat';
          if (this.lastHoverId !== componentId) {
            this.lastHoverId = componentId;
            callbacks.onComponentHover(componentId);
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

    const endDrag = (e: PointerEvent) => {
      if (e.pointerId === this.drag?.pointer) this.cancelDrag();
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('lostpointercapture', endDrag);
    window.addEventListener('blur', () => this.cancelDrag());

    canvas.addEventListener('pointerup', e => {
      if (this.drag || !e.isPrimary || e.button !== 0) return;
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

  public cancelDrag(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (drag.canvas.hasPointerCapture(drag.pointer)) drag.canvas.releasePointerCapture(drag.pointer);
    this.host.controls.enabled = true;
    drag.canvas.style.cursor = 'grab';
    if (drag.handle === this.host.dragHandle) drag.handle.onEnd?.();
    this.host.requestRender(4);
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
