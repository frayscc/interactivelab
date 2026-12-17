import * as THREE from 'three';
import type { BellSceneEngine } from '../rendering/BellSceneEngine';
import { COMPONENT_SPECS, type ComponentId } from '../physics/CircuitTopology';

export type CameraPresetKey = 'overview' | 'battery' | 'rheostat' | 'contact' | 'magnet' | 'hammer' | 'schematic';

interface CameraPreset {
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

const CAMERA_PRESETS: Record<CameraPresetKey, CameraPreset> = {
  overview: {
    pos: new THREE.Vector3(0.036, 0.292, 0.282),
    target: new THREE.Vector3(0.0, 0.018, 0.010),
  },
  battery: {
    pos: new THREE.Vector3(-0.044, 0.118, 0.124),
    target: new THREE.Vector3(-0.094, 0.025, 0.032),
  },
  rheostat: {
    pos: new THREE.Vector3(-0.012, 0.118, 0.178),
    target: new THREE.Vector3(-0.014, 0.026, 0.074),
  },
  contact: {
    pos: new THREE.Vector3(0.052, 0.082, 0.008),
    target: new THREE.Vector3(0.014, 0.027, -0.038),
  },
  magnet: {
    pos: new THREE.Vector3(0.022, 0.132, 0.092),
    target: new THREE.Vector3(-0.004, 0.026, 0.010),
  },
  hammer: {
    pos: new THREE.Vector3(0.112, 0.105, 0.054),
    target: new THREE.Vector3(0.078, 0.028, -0.006),
  },
  schematic: {
    pos: new THREE.Vector3(0.0, 0.365, 0.052),
    target: new THREE.Vector3(0.0, 0.022, 0.0),
  },
};

export interface CameraDirectorCallbacks {
  onSwitchClick: () => void;
  onComponentSelect: (id: ComponentId | null) => void;
  onComponentHover: (id: ComponentId | null) => void;
  onPresetChanged?: (preset: CameraPresetKey | null) => void;
}

export class CameraDirector {
  private engine: BellSceneEngine;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private downPos = new THREE.Vector2();
  private lastHoverMs = 0;
  private lastHoverId: ComponentId | null = null;

  private anim: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    t: number;
    duration: number;
  } | null = null;

  public activePreset: CameraPresetKey | null = 'overview';

  constructor(
    engine: BellSceneEngine,
    canvas: HTMLCanvasElement,
    callbacks: CameraDirectorCallbacks
  ) {
    this.engine = engine;

    this.engine.controls.addEventListener('start', () => {
      if (this.anim) {
        this.anim = null;
        this.activePreset = null;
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
      this.raycaster.setFromCamera(this.ndc, this.engine.camera);

      // Direct click on Knife Switch S toggles power immediately
      const swHits = this.raycaster.intersectObject(this.engine.switchHitbox, false);
      if (swHits.length > 0) {
        callbacks.onSwitchClick();
        callbacks.onComponentSelect('switch_s');
        return;
      }

      // Click any semantic component -> focus camera + link with schematic!
      const compId = this.pickComponent(e.clientX, e.clientY);
      if (compId) {
        callbacks.onComponentSelect(compId);
        this.focusComponent(compId);
      } else {
        callbacks.onComponentSelect(null);
      }
    });
  }

  private pickComponent(clientX: number, clientY: number): ComponentId | null {
    const meshes = this.engine.getPickableMeshes();
    if (meshes.length === 0) return null;
    this.ndc.set(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1
    );
    this.raycaster.setFromCamera(this.ndc, this.engine.camera);
    const hits = this.raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      let vis = hit.object.visible;
      let p = hit.object.parent;
      while (p && vis) {
        if (!p.visible) vis = false;
        p = p.parent;
      }
      if (!vis) continue;
      const comp = this.engine.getComponentForMesh(hit.object);
      if (comp) return comp;
    }
    return null;
  }

  public flyTo(key: CameraPresetKey): void {
    const preset = CAMERA_PRESETS[key];
    if (!preset) return;
    this.activePreset = key;
    this.startTransition(preset.pos, preset.target);
  }

  public focusComponent(id: ComponentId): void {
    const spec = COMPONENT_SPECS[id];
    if (!spec) return;
    this.activePreset = null;
    this.startTransition(
      new THREE.Vector3(...spec.focusPos),
      new THREE.Vector3(...spec.focusTarget)
    );
  }

  private startTransition(endPos: THREE.Vector3, endTarget: THREE.Vector3): void {
    this.anim = {
      startPos: this.engine.camera.position.clone(),
      endPos: endPos.clone(),
      startTarget: this.engine.controls.target.clone(),
      endTarget: endTarget.clone(),
      t: 0,
      duration: 0.65,
    };
    this.engine.requestRender(45);
  }

  public isAnimating(): boolean {
    return this.anim !== null;
  }

  public update(dt: number): void {
    if (!this.anim) return;
    this.anim.t += dt / this.anim.duration;
    const k = Math.min(1, this.anim.t);
    const ease = 1 - Math.pow(1 - k, 3);
    this.engine.camera.position.lerpVectors(this.anim.startPos, this.anim.endPos, ease);
    this.engine.controls.target.lerpVectors(this.anim.startTarget, this.anim.endTarget, ease);
    if (k >= 1) {
      this.anim = null;
    }
  }
}
