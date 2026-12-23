import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { createStudioPilot, studioPixelRatio } from './StudioPilot';
import { ClassroomPacer } from './ClassroomPacer';
import { createClassroomStudio, loadStudioAssets, disposeGltf } from './ClassroomStudio';
import { createFallbackStudioEnvironment } from './StudioEnvironment';
import type { CacheState, CameraPose, DragHandleSpec, LabelDef, PipTargetSpec, StageHostContext, StudioProfile } from './types';

import { opaqueShadow } from './OpaqueShadow';

interface FadeMaterialEntry {
  mat: THREE.MeshStandardMaterial;
  baseOpacity: number;
  initiallyTransparent: boolean;
}

export interface RenderDiagnostics {
  cache: CacheState;
  frames: number;
  lastFrameTime: number;
  targetFps: number;
  moving: boolean;
  level: number;
  studio: boolean;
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
  public renderer: THREE.WebGLRenderer;
  private bellSurface: boolean;
  private readonly pilotExperiment: string | null;
  private studioPilot = false;

  private spare?: { renderer: THREE.WebGLRenderer; environment: THREE.Texture };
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
  private fadeDrop = 0.006;
  private lastMorph = -1;

  public switchHitbox: THREE.Mesh | null = null;
  public dragHandle: DragHandleSpec | null = null;
  public pickableMeshes: THREE.Mesh[] = [];
  public componentResolver: (mesh: THREE.Object3D) => string | null = () => null;
  private onLabelsUpdate: (defs: LabelDef[]) => void;

  private readonly pacing = new ClassroomPacer();
  private currentDpr = 1;
  private frames = 0;
  private lastFrameTime = 0;
  private mountId = 0;

  // On-demand render state
  private lastCamPos = new THREE.Vector3(99, 99, 99);
  private lastCamTarget = new THREE.Vector3(99, 99, 99);
  private dirtyFrames = 6;
  public isIdle = false;

  private readonly bgReal = new THREE.Color('#E6E6EA');
  private readonly bgSchem = new THREE.Color('#EDF2F8');

  constructor(
    canvas: HTMLCanvasElement,
    pipFrameEl: HTMLElement | null,
    onLabelsUpdate: (defs: LabelDef[]) => void,
    initialExperiment: string,
    pilot = false,
    private readonly pilotMode: 'standard' | 'optimized' | 'adaptive' | 'efficient' = 'standard',
    private readonly testResolution: 'default' | '1080p' | '1440p' | 'native' = 'default',
  ) {
    this.pipFrameEl = pipFrameEl;
    this.onLabelsUpdate = onLabelsUpdate;

    this.pilotExperiment = pilot ? initialExperiment : null;
    this.bellSurface = initialExperiment === 'electric-bell' && !pilot;
    this.renderer = this.createRenderer(canvas, this.bellSurface);
    // Studio diagnostics count the complete frame, including snapshot, copy
    // and magnifier passes. Three's default resets counters on every render().
    if (pilot) this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.scene.background = this.bgReal.clone();
    this.scene.fog = new THREE.Fog(this.bgReal.getHex(), 0.58, 1.35);
    this.defaultEnvironment = createFallbackStudioEnvironment(this.renderer);
    this.scene.environment = this.defaultEnvironment;
    this.scene.environmentIntensity = 1.05;
    this.scene.environmentRotation.y = Math.PI * 0.28;

    this.camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.005, 4.0);
    this.camera.position.set(0.036, 0.278, 0.258);

    this.controls = new OrbitControls(this.camera, canvas.parentElement!);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.052;
    this.controls.maxDistance = 0.78;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.target.set(0.0, 0.018, 0.004);
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this.requestRender(6);
    });
    this.controls.addEventListener('change', () => this.requestRender(4));
    this.controls.addEventListener('end', () => {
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

  private createRenderer(canvas: HTMLCanvasElement, bell: boolean) {
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !bell,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.setPixelRatio(this.currentDpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;

    return renderer;
  }

  // Default framebuffer MSAA is immutable after context creation. Keep just
  // one canvas in the DOM and reuse the other context at 1×1 across visits.
  // Select before loading any GL resources for the new experiment.
  private selectSurface(bell: boolean) {
    if (this.bellSurface === bell) return;
    const old = this.renderer;
    const next = this.spare?.renderer ?? this.createRenderer(document.createElement('canvas'), bell);
    const environment = this.spare?.environment ?? createFallbackStudioEnvironment(next);
    next.domElement.id = old.domElement.id;
    old.domElement.replaceWith(next.domElement);
    old.setSize(1, 1, false);
    this.spare = { renderer: old, environment: this.defaultEnvironment };
    this.renderer = next;
    this.defaultEnvironment = this.scene.environment = environment;
    next.setPixelRatio(this.currentDpr);
    next.setSize(window.innerWidth, window.innerHeight, false);
    next.shadowMap.needsUpdate = true;
    this.bellSurface = bell;
  }

  private boardVisibility = 1;

  public createContext(experimentId: string): StageHostContext {
    this.studioPilot = this.pilotExperiment === experimentId;
    this.selectSurface(experimentId === 'electric-bell' && !this.studioPilot);
    if (this.studioPilot) this.pacing.smooth = true;
    return {
      studioPilot: this.studioPilot,
      scene: this.scene,
      camera: this.camera,
      setSceneView: (pose, boardVisibility) => {
        this.boardVisibility = boardVisibility;
        const table = this.studioProfile?.tableMaterial;
        if (table?.aoMap) table.aoMapIntensity = boardVisibility;
        this.setCameraPoseImmediate(pose);
      },
      loadGltf: async (url: string) => {
        await MeshoptDecoder.ready;
        const loader = new GLTFLoader();
        loader.setMeshoptDecoder(MeshoptDecoder);
        const gltf = await loader.loadAsync(url);
        gltf.scene.traverse(node => {
          if (node instanceof THREE.Mesh && !node.customDepthMaterial) node.onBeforeShadow = opaqueShadow;
        });
        return gltf.scene;
      },
      disposeGltf,
      useClassroomStudio: (model, dynamicRoots, receivers, assetId = experimentId) => {
        if (this.studioPilot) {
          this.applyStudioProfile(renderer => createStudioPilot(
            renderer, assetId, model, dynamicRoots, this.defaultEnvironment, () => this.requestRender(), this.pilotMode,
          ));
          return;
        }
        // First paint may use the built-in studio. A late HDRI must never
        // install lights or own resources in a subsequently mounted scene.
        const mounted = this.mountId;
        void loadStudioAssets(assetId).then(assets => {
          if (mounted !== this.mountId || model.parent !== this.scene) {
            assets[4]?.image.close();
            return;
          }
          this.applyStudioProfile(renderer => createClassroomStudio(renderer, model, dynamicRoots, receivers, assets));
        }).catch(error => console.warn('Using fallback lighting', error));
      },
      requestRender: (frames = 2) => this.requestRender(frames),
      invalidateShadows: (layoutChanged = false) => {
        if (layoutChanged) this.studioProfile?.invalidateLayout?.();
        this.renderer.shadowMap.needsUpdate = true;
      },
      registerFadeBuckets: (realisticRoots, schematicRoots, dropMeters = 0.006) => {
        this.fadeDrop = dropMeters;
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
    this.scene.environment = profile.environment?.texture ?? null;
    this.scene.environmentIntensity = profile.environmentIntensity;
    this.scene.environmentRotation.set(0, 0, 0);
    this.renderer.toneMapping = profile.toneMapping;
    this.renderer.toneMappingExposure = profile.exposure;
    this.renderer.shadowMap.type = profile.shadowMapType;
    this.studioTableMesh.material = profile.tableMaterial ?? this.defaultTableMaterial;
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
    profile.dispose?.();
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
    profile.environment?.dispose();
    profile.tableMaterial?.dispose();
    this.lastMorph = -1;
    this.setMorph(this.morphValue);
  }

  public clearExperimentBindings(): void {
    this.boardVisibility = 1;
    this.mountId++;
    this.pacing.reset();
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
    if (Math.abs(m - this.morphValue) < 1e-7 && this.lastMorph >= 0) return;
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
      grp.position.y = baseY - m * this.fadeDrop;
    }
    const realTransparent = realAlpha < 0.995;
    for (const entry of this.realisticFadeMats) {
      const transparent = entry.initiallyTransparent || realTransparent;
      if (entry.mat.transparent !== transparent) {
        entry.mat.transparent = transparent;
        entry.mat.needsUpdate = true;
      }
      entry.mat.opacity = entry.baseOpacity * realAlpha;
      entry.mat.depthWrite = !realTransparent;
    }

    const schemAlpha = THREE.MathUtils.smoothstep(m, 0.24, 0.9);
    const schemVis = schemAlpha > 0.015;
    for (const grp of this.schematicRoots) {
      if (grp) grp.visible = schemVis;
    }
    this.schematicGridGroup.visible = m > 0.35;
    this.studioTableMesh.visible = realAlpha > 0.2 && (!this.studioProfile || !!this.studioProfile.tableMaterial);
    if (this.studioProfile?.tableMaterial?.aoMap) {
      this.studioProfile.tableMaterial.aoMapIntensity = realAlpha * this.boardVisibility;
    }

    const schemTransparent = schemAlpha < 0.995;
    for (const entry of this.schematicFadeMats) {
      const transparent = entry.initiallyTransparent || schemTransparent;
      if (entry.mat.transparent !== transparent) {
        entry.mat.transparent = transparent;
        entry.mat.needsUpdate = true;
      }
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
    // Ongoing motion is tracked by the solver, camera and visual sync.
    // A legacy request for 45 frames should not keep a settled stage alive.
    this.dirtyFrames = Math.max(this.dirtyFrames, Math.min(frames, 3));
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.testResolution === 'default') this.renderer.setSize(width, height, false);
    this.requestRender(4);
  }

  public setSmoothMotion(enabled: boolean): void {
    if (this.studioPilot) return;
    if (this.pacing.smooth === enabled) return;
    this.pacing.smooth = enabled;
    // Let opaque apparatus depth reject hidden desk fragments before shading.
    this.studioTableMesh.renderOrder = enabled ? 2 : 0;
    this.resetPacing();
  }

  public resetPacing(): void {
    this.pacing.reset();
    this.requestRender(2);
  }

  private drawView(camera: THREE.Camera, inset: boolean): void {
    if (this.pacing.smooth && this.studioProfile?.renderSmooth) {
      this.studioProfile.renderSmooth(this.scene, camera, this.studioTableMesh, inset);
    } else if (this.studioProfile?.renderFull) {
      this.studioProfile.renderFull(this.scene, camera, inset);
    } else {
      this.renderer.render(this.scene, camera);
    }
  }

  public renderIfNeeded(experimentActive: boolean, cameraAnimating: boolean, now = performance.now()): boolean {
    this.controls.update();
    const camDelta =
      this.camera.position.distanceToSquared(this.lastCamPos) +
      this.controls.target.distanceToSquared(this.lastCamTarget);
    const controlsMoved = camDelta > 1e-10;
    if (controlsMoved) {
      this.lastCamPos.copy(this.camera.position);
      this.lastCamTarget.copy(this.controls.target);
    }

    const moving = cameraAnimating || controlsMoved || experimentActive;
    const needsFrame = this.dirtyFrames > 0 || moving;
    if (!this.pacing.shouldDraw(now, moving, needsFrame)) {
      this.isIdle = !needsFrame && !this.pacing.moving;
      return false;
    }
    this.isIdle = false;
    if (this.dirtyFrames > 0) this.dirtyFrames--;
    this.lastFrameTime = now;
    this.frames++;
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Keep the camera and picking in CSS coordinates. Benchmarks only
    // change backing pixels, even for a scaled desktop or a non-16:9 window.
    const testing = this.studioPilot && this.testResolution !== 'default';
    const fixed = this.testResolution === '1080p';
    const qhd = this.testResolution === '1440p';
    const width = !testing ? w : fixed ? 1920 : qhd ? 2560 : Math.round(w * window.devicePixelRatio);
    const height = !testing ? h : fixed ? 1080 : qhd ? 1440 : Math.round(h * window.devicePixelRatio);
    if (testing && (width !== this.renderer.domElement.width || height !== this.renderer.domElement.height)) {
      this.renderer.setSize(width, height, false);
    }
    const dpr = testing ? 1 : this.studioPilot
      ? studioPixelRatio(w, h, window.devicePixelRatio)
      : this.pacing.pixelRatio(w, h, window.devicePixelRatio);
    if (this.currentDpr !== dpr) {
      this.currentDpr = dpr;
      this.renderer.setPixelRatio(this.currentDpr);
    }
    this.studioProfile?.applyQuality?.(this.pacing.moving, this.pacing.level, this.pacing.smooth);
    if (this.studioPilot) this.renderer.info.reset();
    this.studioProfile?.beforeDraw?.(this.morphValue, this.renderer.shadowMap.needsUpdate, this.boardVisibility);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, width, height);
    // Three clears a Color background even with autoClear off. D also
    // clears depth explicitly when copying its full-screen snapshot.
    const handlesClear = this.studioPilot && this.pilotMode === 'efficient' && this.scene.background instanceof THREE.Color;
    if (!handlesClear && (!this.pacing.smooth || !this.studioProfile?.renderSmooth)) this.renderer.clear();
    this.drawView(this.camera, false);

    // Optional PIP Optical Magnifier
    if (this.pipEnabled && this.pipFrameEl && this.pipTarget) {
      const rect = this.pipFrameEl.getBoundingClientRect();
      if (rect.width > 16 && rect.height > 16) {
        const left = Math.round(rect.left * width / w);
        const bottom = Math.round((h - rect.bottom) * height / h);
        const pw = Math.round(rect.width * width / w);
        const ph = Math.round(rect.height * height / h);

        this.pipCamera.aspect = testing ? rect.width / rect.height : pw / ph;
        this.pipCamera.updateProjectionMatrix();
        this.pipCamera.position.set(...this.pipTarget.pos);
        this.pipCamera.lookAt(...this.pipTarget.target);

        const prevShadowUpdate = this.renderer.shadowMap.needsUpdate;
        this.renderer.shadowMap.needsUpdate = false;

        this.renderer.setScissorTest(true);
        this.renderer.setScissor(left, bottom, pw, ph);
        this.renderer.setViewport(left, bottom, pw, ph);
        this.renderer.clear(true, true, false);
        this.drawView(this.pipCamera, true);
        this.renderer.setScissorTest(false);
        this.renderer.shadowMap.needsUpdate = prevShadowUpdate;
      }
    }

    return true;
  }

  public get cacheStatus(): CacheState { return this.studioProfile?.cacheState ?? 'off'; }

  public getDiagnostics(): RenderDiagnostics {
    const info = this.renderer.info;
    return {
      cache: this.cacheStatus,
      frames: this.frames,
      lastFrameTime: this.lastFrameTime,
      targetFps: this.pacing.targetFps,
      moving: this.pacing.moving,
      level: this.pacing.level,
      studio: !!this.studioProfile,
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
