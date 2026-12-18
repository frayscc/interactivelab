import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { createFallbackStudioEnvironment, loadStudioHdriEnvironment } from './StudioEnvironment';
import type { CameraPose, DragHandleSpec, LabelDef, PipTargetSpec, StageHostContext, StudioProfile } from './types';

interface FadeMaterialEntry {
  mat: THREE.MeshStandardMaterial;
  baseOpacity: number;
  initiallyTransparent: boolean;
}

export interface RenderDiagnostics {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  dpr: number;
  isIdle: boolean;
  pipEnabled: boolean;
}

function createWorkbenchTableTexture(): THREE.CanvasTexture {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(s / 2, s / 2, 24, s / 2, s / 2, s * 0.52);
  grad.addColorStop(0.0, '#f0efec');
  grad.addColorStop(0.55, '#e7e6e3');
  grad.addColorStop(1.0, '#dcdbe0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  const imgData = ctx.getImageData(0, 0, s, s);
  const d = imgData.data;
  let seed = 1337;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = ((seed >>> 24) / 255 - 0.5) * 6;
    d[i] = Math.min(255, Math.max(0, d[i] + n));
    d[i + 1] = Math.min(255, Math.max(0, d[i + 1] + n));
    d[i + 2] = Math.min(255, Math.max(0, d[i + 2] + n));
  }
  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * InteractiveLab Shared 3D Stage Host.
 * Owns WebGLRenderer, AAA 3-Point Studio Lighting, HDRI Environment, Workbench Desk,
 * On-Demand Rendering, Dynamic DPR Governor, Morph Fade System, and PIP Magnifier.
 */
export class StageHost {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private pipCamera: THREE.PerspectiveCamera;
  private pipFrameEl: HTMLElement | null;
  private pipEnabled = false;
  private pipTarget: PipTargetSpec | null = null;

  private studioTableMesh: THREE.Mesh;
  private defaultTableMaterial: THREE.MeshStandardMaterial;
  private defaultStudioLights = new THREE.Group();
  private defaultEnvironment: THREE.Texture;
  private studioProfile: StudioProfile | null = null;
  private schematicGridGroup: THREE.Group;

  // Per-experiment mounted buckets & interaction targets
  private realisticGroups: THREE.Object3D[] = [];
  private realisticGroupBaseY = new Map<THREE.Object3D, number>();
  private schematicRoots: THREE.Object3D[] = [];
  private realisticFadeMats: FadeMaterialEntry[] = [];
  private schematicFadeMats: FadeMaterialEntry[] = [];
  private morphValue = 0;
  private lastMorph = -1;

  public switchHitbox: THREE.Mesh | null = null;
  public dragHandle: DragHandleSpec | null = null;
  public pickableMeshes: THREE.Mesh[] = [];
  public componentResolver: (mesh: THREE.Object3D) => string | null = () => null;
  private onLabelsUpdate: (defs: LabelDef[]) => void;

  // Dynamic DPR governor
  private maxAllowedDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  private currentDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  private emaFrameMs = 16.6;
  private dprCooldown = 0;

  // On-demand render state
  private lastCamPos = new THREE.Vector3(99, 99, 99);
  private lastCamTarget = new THREE.Vector3(99, 99, 99);
  private dirtyFrames = 6;
  private cameraMoving = false;
  public isIdle = false;

  private readonly bgReal = new THREE.Color('#E6E6EA');
  private readonly bgSchem = new THREE.Color('#EDF2F8');

  constructor(
    canvas: HTMLCanvasElement,
    pipFrameEl: HTMLElement | null,
    onLabelsUpdate: (defs: LabelDef[]) => void
  ) {
    this.pipFrameEl = pipFrameEl;
    this.onLabelsUpdate = onLabelsUpdate;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.autoClear = false;

    this.scene = new THREE.Scene();
    this.scene.background = this.bgReal.clone();
    this.scene.fog = new THREE.Fog(this.bgReal.getHex(), 0.58, 1.35);
    this.defaultEnvironment = createFallbackStudioEnvironment(this.renderer);
    this.scene.environment = this.defaultEnvironment;
    this.scene.environmentIntensity = 1.05;
    this.scene.environmentRotation.y = Math.PI * 0.28;

    loadStudioHdriEnvironment(this.renderer, './env/studio.hdr')
      .then(envTex => {
        this.defaultEnvironment.dispose();
        this.defaultEnvironment = envTex;
        if (!this.studioProfile) this.scene.environment = envTex;
        this.requestRender(6);
      })
      .catch(err => console.warn('Studio HDRI fallback active:', err));

    this.camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.005, 4.0);
    this.camera.position.set(0.036, 0.278, 0.258);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.052;
    this.controls.maxDistance = 0.78;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.target.set(0.0, 0.018, 0.004);
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this.cameraMoving = true;
      this.requestRender(6);
    });
    this.controls.addEventListener('change', () => this.requestRender(4));
    this.controls.addEventListener('end', () => {
      this.cameraMoving = false;
      this.requestRender(12);
    });

    this.pipCamera = new THREE.PerspectiveCamera(26, 4 / 3, 0.004, 2.0);

    // AAA Cinematic 3-Point Product Photography Lighting Rig
    this.defaultStudioLights.add(new THREE.HemisphereLight(0xf6f8fc, 0xbdb9b2, 0.52));

    const keyLight = new THREE.DirectionalLight(0xfff2dc, 2.15);
    keyLight.position.set(0.27, 0.34, 0.25);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 0.08;
    keyLight.shadow.camera.far = 1.2;
    keyLight.shadow.camera.left = -0.20;
    keyLight.shadow.camera.right = 0.20;
    keyLight.shadow.camera.top = 0.16;
    keyLight.shadow.camera.bottom = -0.16;
    keyLight.shadow.bias = -0.00035;
    keyLight.shadow.normalBias = 0.0012;
    keyLight.shadow.radius = 3.2;
    this.defaultStudioLights.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8def8, 0.54);
    fillLight.position.set(-0.30, 0.24, -0.16);
    this.defaultStudioLights.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffe4b8, 0.96);
    rimLight.position.set(0.18, 0.17, -0.32);
    this.defaultStudioLights.add(rimLight);
    this.scene.add(this.defaultStudioLights);

    // Grounded warm-neutral matte studio tabletop surface
    this.defaultTableMaterial = new THREE.MeshStandardMaterial({
      map: createWorkbenchTableTexture(),
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.45,
    });
    this.studioTableMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), this.defaultTableMaterial);
    this.studioTableMesh.rotation.x = -Math.PI / 2;
    this.studioTableMesh.position.y = -0.0036;
    this.studioTableMesh.receiveShadow = true;
    this.scene.add(this.studioTableMesh);

    this.schematicGridGroup = new THREE.Group();
    const grid = new THREE.GridHelper(0.38, 38, 0x94a3b8, 0xdbe3ee);
    grid.position.set(0, 0.0125, 0.004);
    this.schematicGridGroup.add(grid);
    this.schematicGridGroup.visible = false;
    this.scene.add(this.schematicGridGroup);
  }

  public createContext(): StageHostContext {
    return {
      scene: this.scene,
      camera: this.camera,
      loadGltf: async (url: string) => {
        await MeshoptDecoder.ready;
        const loader = new GLTFLoader();
        loader.setMeshoptDecoder(MeshoptDecoder);
        const gltf = await loader.loadAsync(url);
        return gltf.scene;
      },
      requestRender: (frames = 2) => this.requestRender(frames),
      invalidateShadows: () => {
        this.renderer.shadowMap.needsUpdate = true;
      },
      registerFadeBuckets: (realisticRoots, schematicRoots) => {
        this.registerFadeBuckets(realisticRoots, schematicRoots);
      },
      setSwitchHitbox: hitbox => {
        this.switchHitbox = hitbox;
      },
      setDragHandle: spec => {
        this.dragHandle = spec;
      },
      setPickableMeshes: (meshes, resolver) => {
        this.pickableMeshes = meshes;
        this.componentResolver = resolver;
      },
      setLabels: defs => this.onLabelsUpdate(defs),
      applyStudioProfile: create => this.applyStudioProfile(create),
    };
  }

  private applyStudioProfile(create: (renderer: THREE.WebGLRenderer) => StudioProfile): () => void {
    this.restoreStudioProfile();
    const profile = create(this.renderer);
    this.studioProfile = profile;
    this.defaultStudioLights.visible = false;
    this.scene.add(profile.lights);
    this.scene.environment = profile.environment.texture;
    this.scene.environmentIntensity = profile.environmentIntensity;
    this.scene.environmentRotation.set(0, 0, 0);
    this.renderer.toneMapping = profile.toneMapping;
    this.renderer.toneMappingExposure = profile.exposure;
    this.renderer.shadowMap.type = profile.shadowMapType;
    this.studioTableMesh.material = profile.tableMaterial;
    this.lastMorph = -1;
    this.setMorph(this.morphValue);
    return () => {
      if (this.studioProfile === profile) this.restoreStudioProfile();
    };
  }

  private restoreStudioProfile(): void {
    const profile = this.studioProfile;
    if (!profile) return;
    this.studioProfile = null;
    this.scene.remove(profile.lights);
    profile.lights.traverse(object => {
      if (object instanceof THREE.DirectionalLight) object.shadow.dispose();
    });
    this.defaultStudioLights.visible = true;
    this.scene.environment = this.defaultEnvironment;
    this.scene.environmentIntensity = 1.05;
    this.scene.environmentRotation.set(0, Math.PI * 0.28, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.studioTableMesh.material = this.defaultTableMaterial;
    profile.environment.dispose();
    profile.tableMaterial.dispose();
    this.lastMorph = -1;
    this.setMorph(this.morphValue);
  }

  public clearExperimentBindings(): void {
    this.restoreStudioProfile();
    this.realisticGroups = [];
    this.realisticGroupBaseY.clear();
    this.schematicRoots = [];
    this.realisticFadeMats = [];
    this.schematicFadeMats = [];
    this.switchHitbox = null;
    this.dragHandle = null;
    this.pickableMeshes = [];
    this.componentResolver = () => null;
    this.lastMorph = -1;
  }

  private registerFadeBuckets(
    realisticRoots: THREE.Object3D[],
    schematicRoots: Array<THREE.Object3D | null>
  ): void {
    this.realisticGroups = [...realisticRoots];
    this.realisticGroupBaseY.clear();
    for (const grp of this.realisticGroups) {
      this.realisticGroupBaseY.set(grp, grp.position.y);
    }
    this.schematicRoots = schematicRoots.filter((r): r is THREE.Object3D => r !== null);

    const cloneBucketMaterials = (roots: THREE.Object3D[], outList: FadeMaterialEntry[]) => {
      const bucketClones = new Map<THREE.Material, THREE.MeshStandardMaterial>();
      for (const root of roots) {
        root.traverse(o => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh || !mesh.material || Array.isArray(mesh.material)) return;
          const orig = mesh.material as THREE.MeshStandardMaterial;
          if (!orig.isMeshStandardMaterial) return;
          let cloned = bucketClones.get(orig);
          if (!cloned) {
            cloned = orig.clone();
            bucketClones.set(orig, cloned);
            outList.push({
              mat: cloned,
              baseOpacity: cloned.opacity,
              initiallyTransparent: cloned.transparent,
            });
          }
          mesh.material = cloned;
        });
      }
    };

    this.realisticFadeMats = [];
    this.schematicFadeMats = [];
    cloneBucketMaterials(this.realisticGroups, this.realisticFadeMats);
    cloneBucketMaterials(this.schematicRoots, this.schematicFadeMats);

    this.lastMorph = -1;
    this.setMorph(this.morphValue);
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender(6);
  }

  public setCameraPoseImmediate(pose: CameraPose): void {
    this.camera.position.set(...pose.pos);
    this.controls.target.set(...pose.target);
    this.controls.update();
    this.requestRender(4);
  }

  public setMorph(value: number): void {
    const m = Math.min(1, Math.max(0, value));
    if (Math.abs(m - this.morphValue) < 0.0005 && this.lastMorph >= 0) return;
    this.morphValue = m;
    this.lastMorph = m;

    const bg = this.scene.background as THREE.Color;
    bg.lerpColors(this.studioProfile?.background ?? this.bgReal, this.bgSchem, m);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(bg);
    }

    const realAlpha = 1 - THREE.MathUtils.smoothstep(m, 0.1, 0.78);
    const realVis = realAlpha > 0.015;
    for (const grp of this.realisticGroups) {
      grp.visible = realVis;
      const baseY = this.realisticGroupBaseY.get(grp) ?? 0;
      grp.position.y = baseY - m * 0.006;
    }
    const realTransparent = realAlpha < 0.995;
    for (const entry of this.realisticFadeMats) {
      entry.mat.transparent = entry.initiallyTransparent || realTransparent;
      entry.mat.opacity = entry.baseOpacity * realAlpha;
      entry.mat.depthWrite = !realTransparent;
    }

    const schemAlpha = THREE.MathUtils.smoothstep(m, 0.24, 0.9);
    const schemVis = schemAlpha > 0.015;
    for (const grp of this.schematicRoots) {
      if (grp) grp.visible = schemVis;
    }
    this.schematicGridGroup.visible = m > 0.35;
    this.studioTableMesh.visible = realAlpha > 0.2;

    const schemTransparent = schemAlpha < 0.995;
    for (const entry of this.schematicFadeMats) {
      entry.mat.transparent = entry.initiallyTransparent || schemTransparent;
      entry.mat.opacity = entry.baseOpacity * schemAlpha;
      entry.mat.depthWrite = !schemTransparent;
    }

    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender(4);
  }

  public getMorph(): number {
    return this.morphValue;
  }

  public setPipEnabled(enabled: boolean): void {
    this.pipEnabled = enabled;
    this.requestRender(3);
  }

  public setPipTarget(target: PipTargetSpec | null): void {
    this.pipTarget = target;
    this.requestRender(3);
  }

  public requestRender(frames = 2): void {
    this.dirtyFrames = Math.max(this.dirtyFrames, frames);
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.requestRender(4);
  }

  public updateDynamicDpr(frameMs: number): void {
    if (frameMs <= 0 || frameMs > 250) return;
    this.emaFrameMs = this.emaFrameMs * 0.9 + frameMs * 0.1;
    if (this.dprCooldown > 0) {
      this.dprCooldown--;
      return;
    }

    let nextDpr = this.currentDpr;
    if (this.emaFrameMs > 21.5 && this.currentDpr > 1.0) {
      nextDpr = Math.max(1.0, +(this.currentDpr - 0.25).toFixed(2));
    } else if (this.emaFrameMs < 14.5 && this.currentDpr < this.maxAllowedDpr) {
      nextDpr = Math.min(this.maxAllowedDpr, +(this.currentDpr + 0.25).toFixed(2));
    }

    if (Math.abs(nextDpr - this.currentDpr) > 0.01) {
      this.currentDpr = nextDpr;
      this.renderer.setPixelRatio(this.currentDpr);
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.dprCooldown = 90;
    }
  }

  public renderIfNeeded(experimentActive: boolean, cameraAnimating: boolean): boolean {
    this.controls.update();
    const camDelta =
      this.camera.position.distanceToSquared(this.lastCamPos) +
      this.controls.target.distanceToSquared(this.lastCamTarget);
    const controlsMoved = camDelta > 1e-10;
    if (controlsMoved) {
      this.lastCamPos.copy(this.camera.position);
      this.lastCamTarget.copy(this.controls.target);
    }

    const needsFrame =
      this.dirtyFrames > 0 ||
      this.cameraMoving ||
      cameraAnimating ||
      controlsMoved ||
      experimentActive;

    if (!needsFrame) {
      this.isIdle = true;
      return false;
    }

    this.isIdle = false;
    if (this.dirtyFrames > 0) this.dirtyFrames--;

    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // Optional PIP Optical Magnifier
    if (this.pipEnabled && this.pipFrameEl && this.pipTarget) {
      const rect = this.pipFrameEl.getBoundingClientRect();
      if (rect.width > 16 && rect.height > 16) {
        const left = Math.round(rect.left);
        const bottom = Math.round(h - rect.bottom);
        const pw = Math.round(rect.width);
        const ph = Math.round(rect.height);

        this.pipCamera.aspect = pw / ph;
        this.pipCamera.updateProjectionMatrix();
        this.pipCamera.position.set(...this.pipTarget.pos);
        this.pipCamera.lookAt(...this.pipTarget.target);

        const prevShadowUpdate = this.renderer.shadowMap.needsUpdate;
        this.renderer.shadowMap.needsUpdate = false;

        this.renderer.setScissorTest(true);
        this.renderer.setScissor(left, bottom, pw, ph);
        this.renderer.setViewport(left, bottom, pw, ph);
        this.renderer.clear(true, true, false);
        this.renderer.render(this.scene, this.pipCamera);
        this.renderer.setScissorTest(false);
        this.renderer.shadowMap.needsUpdate = prevShadowUpdate;
      }
    }

    return true;
  }

  public getDiagnostics(): RenderDiagnostics {
    const info = this.renderer.info;
    return {
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      dpr: this.currentDpr,
      isIdle: this.isIdle,
      pipEnabled: this.pipEnabled,
    };
  }
}
