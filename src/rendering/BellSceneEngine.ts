import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { createFallbackStudioEnvironment, loadStudioHdriEnvironment } from './StudioEnvironment';
import { PhysicsOverlays } from './PhysicsOverlays';
import {
  BELL_DIMENSIONS,
  COMPONENT_SPECS,
  type ComponentId,
} from '../physics/CircuitTopology';
import type { BellPhysicsSnapshot } from '../physics/BellPhysics';

export type PipTargetKey = 'contact' | 'hammer' | 'magnet' | 'battery' | 'rheostat';

interface FadeMaterialEntry {
  mat: THREE.MeshStandardMaterial;
  baseOpacity: number;
  initiallyTransparent: boolean;
}

const PIP_TARGETS: Record<PipTargetKey, { pos: THREE.Vector3; target: THREE.Vector3; name: string; zoom: string }> = {
  contact: {
    pos: new THREE.Vector3(0.044, 0.068, -0.004),
    target: new THREE.Vector3(0.014, 0.027, -0.032),
    name: '触点间隙',
    zoom: '3.8×',
  },
  hammer: {
    pos: new THREE.Vector3(0.098, 0.078, 0.020),
    target: new THREE.Vector3(0.078, 0.027, -0.016),
    name: '小锤敲击',
    zoom: '3.2×',
  },
  magnet: {
    pos: new THREE.Vector3(0.018, 0.095, 0.042),
    target: new THREE.Vector3(-0.004, 0.026, -0.012),
    name: '磁极气隙',
    zoom: '2.6×',
  },
  battery: {
    pos: new THREE.Vector3(-0.056, 0.090, 0.096),
    target: new THREE.Vector3(-0.094, 0.025, 0.032),
    name: '串联电池',
    zoom: '2.8×',
  },
  rheostat: {
    pos: new THREE.Vector3(-0.014, 0.088, 0.145),
    target: new THREE.Vector3(-0.014, 0.028, 0.074),
    name: '滑线变阻器',
    zoom: '2.6×',
  },
};

export interface RenderDiagnostics {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  dpr: number;
  isIdle: boolean;
  pipEnabled: boolean;
  wireMeshesVisible: number;
}

/** Procedural grounded studio-workbench matte surface texture (subtle architectural grain + vignette). */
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

  // Ultra-fine natural matte stone/desk speckle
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

export class BellSceneEngine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;
  public readonly overlays: PhysicsOverlays;

  private pipCamera: THREE.PerspectiveCamera;
  private pipFrameEl: HTMLElement | null = null;
  private pipEnabled = false;
  private pipTarget: PipTargetKey = 'contact';

  // Named kinematic nodes
  public movingArmatureNode: THREE.Object3D | null = null;
  public contactLeafNode: THREE.Object3D | null = null;
  public switchLeverNode: THREE.Object3D | null = null;
  public bellGongNode: THREE.Object3D | null = null;
  public contactScrewNode: THREE.Object3D | null = null;
  public rheostatSliderNode: THREE.Object3D | null = null;
  public schemRheostatWiperNode: THREE.Object3D | null = null;
  public switchHitbox: THREE.Mesh;

  private contactScrewBasePos = new THREE.Vector3();
  private rheostatSliderBaseX = 0;
  private schemWiperBaseX = 0;

  private realisticGroups: THREE.Object3D[] = [];
  private realisticGroupBaseY = new Map<THREE.Object3D, number>();
  private schematicOnlyGroup: THREE.Object3D | null = null;
  private schematicCoilsGroup: THREE.Object3D | null = null;
  private schematicGridGroup: THREE.Group;
  private studioTableMesh: THREE.Mesh;

  // Semantic component registry
  private pickableMeshes: THREE.Mesh[] = [];
  private meshToComponent = new Map<THREE.Mesh, ComponentId>();
  private componentMeshes = new Map<ComponentId, THREE.Mesh[]>();
  private highlightedComponent: ComponentId | null = null;
  private selectedComponent: ComponentId | null = null;
  private wireMeshes: THREE.Mesh[] = [];

  private realisticFadeMats: FadeMaterialEntry[] = [];
  private schematicFadeMats: FadeMaterialEntry[] = [];
  private morphValue = 0;

  // Dynamic DPR governor
  private maxAllowedDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  private currentDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  private emaFrameMs = 16.6;
  private dprCooldown = 0;

  // On-demand shadow & render state
  private lastShadowTheta = -999;
  private lastShadowSwitch = -999;
  private lastShadowScrew = -999;
  private lastShadowRheo = -999;
  private lastMorph = -1;
  private lastCamPos = new THREE.Vector3(99, 99, 99);
  private lastCamTarget = new THREE.Vector3(99, 99, 99);
  private dirtyFrames = 6;
  private cameraMoving = false;
  public isIdle = false;

  private readonly bgReal = new THREE.Color('#E6E6EA');
  private readonly bgSchem = new THREE.Color('#EDF2F8');
  private readonly highlightEmissive = new THREE.Color('#0071E3');
  private readonly zeroEmissive = new THREE.Color('#000000');

  constructor(canvas: HTMLCanvasElement, pipFrameEl: HTMLElement | null) {
    this.pipFrameEl = pipFrameEl;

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
    this.scene.environment = createFallbackStudioEnvironment(this.renderer);
    this.scene.environmentIntensity = 1.05;
    this.scene.environmentRotation.y = Math.PI * 0.28;

    loadStudioHdriEnvironment(this.renderer, './env/studio.hdr')
      .then(envTex => {
        const old = this.scene.environment;
        this.scene.environment = envTex;
        old?.dispose();
        this.requestRender(6);
      })
      .catch(err => {
        console.warn('Studio HDRI fallback active:', err);
      });

    this.camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.005, 4.0);
    this.camera.position.set(0.036, 0.292, 0.282);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.052;
    this.controls.maxDistance = 0.78;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.target.set(0.0, 0.018, 0.010);
    this.controls.update();

    this.controls.addEventListener('start', () => {
      this.cameraMoving = true;
      this.requestRender(6);
    });
    this.controls.addEventListener('change', () => {
      this.requestRender(4);
    });
    this.controls.addEventListener('end', () => {
      this.cameraMoving = false;
      this.requestRender(12);
    });

    this.pipCamera = new THREE.PerspectiveCamera(26, 4 / 3, 0.004, 2.0);

    // -----------------------------------------------------------------------
    // AAA Cinematic 3-Point Product Photography Lighting Rig
    // (Raking warm key + cool sky fill + warm silhouette rim + 2K soft shadow!)
    // -----------------------------------------------------------------------
    const hemi = new THREE.HemisphereLight(0xf6f8fc, 0xbdb9b2, 0.52);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff2dc, 2.15);
    keyLight.position.set(0.27, 0.34, 0.25); // Raking 3/4 angle carves micro-relief across wood & metal!
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048); // Crisp AAA shadows (on-demand only -> 0 GPU idle!)
    keyLight.shadow.camera.near = 0.08;
    keyLight.shadow.camera.far = 1.2;
    keyLight.shadow.camera.left = -0.20;
    keyLight.shadow.camera.right = 0.20;
    keyLight.shadow.camera.top = 0.16;
    keyLight.shadow.camera.bottom = -0.16;
    keyLight.shadow.bias = -0.00035;
    keyLight.shadow.normalBias = 0.0012;
    keyLight.shadow.radius = 3.2;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8def8, 0.54);
    fillLight.position.set(-0.30, 0.24, -0.16);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffe4b8, 0.96);
    rimLight.position.set(0.18, 0.17, -0.32);
    this.scene.add(rimLight);

    // Grounded warm-neutral matte studio tabletop surface (replaces floating-in-white void!)
    const deskTex = createWorkbenchTableTexture();
    this.studioTableMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.8, 1.8),
      new THREE.MeshStandardMaterial({
        map: deskTex,
        roughness: 0.88,
        metalness: 0.0,
        envMapIntensity: 0.45,
      })
    );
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

    // Invisible raycast target for toggling Knife Switch S directly
    this.switchHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.030, 0.034),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.switchHitbox.position.set(-0.094, 0.028, -0.014);
    this.scene.add(this.switchHitbox);

    this.overlays = new PhysicsOverlays();
    this.scene.add(this.overlays.group);
  }

  private resolveComponentId(obj: THREE.Object3D): ComponentId | null {
    const ids = Object.keys(COMPONENT_SPECS) as ComponentId[];
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      const name = cur.name;
      if (name === 'realistic_baseboard' || name.startsWith('base_')) return null;
      if (name.startsWith('realistic_battery') || name.startsWith('battery_') || name.startsWith('schem_battery')) return 'battery_pack';
      if (name.startsWith('switch_') || name.startsWith('realistic_switch') || name.startsWith('schem_switch')) return 'switch_s';
      if (name.startsWith('realistic_rheostat') || name.startsWith('rheostat_') || name.startsWith('schem_rheostat')) return 'rheostat';
      if (name.startsWith('contact_screw') || name.startsWith('contact_locknut') || name.startsWith('shared_contact_post') || name.startsWith('realistic_contact_post') || name.startsWith('contact_bridge') || name.startsWith('contact_pillar')) return 'contact_screw';
      if (name.startsWith('contact_leaf') || name.startsWith('contact_pad') || name.startsWith('spring_') || name.startsWith('shared_spring_mount') || name.startsWith('realistic_spring_mount')) return 'spring_contact';
      if (name.startsWith('realistic_electromagnet') || name.startsWith('shared_electromagnet') || name.startsWith('schematic_coils') || name.startsWith('u_core') || name.startsWith('coil_') || name.startsWith('core_strap')) return 'electromagnet';
      if (name.startsWith('armature_')) return 'armature';
      if (name.startsWith('bell_') || name.startsWith('shared_bell_mount') || name.startsWith('realistic_bell_mount') || name.startsWith('hammer_')) return 'hammer_bell';
      if (name.startsWith('realistic_wiring') || name.startsWith('realistic_wires') || name.startsWith('schematic_wires') || name.startsWith('binding_posts') || name.startsWith('wire_')) return 'wiring';
      for (const id of ids) {
        if (COMPONENT_SPECS[id].nodePrefixes.some(p => name.startsWith(p))) return id;
      }
      cur = cur.parent;
    }
    return null;
  }

  public async loadBellModel(url: string): Promise<void> {
    await MeshoptDecoder.ready;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    const gltf = await loader.loadAsync(url);
    const model = gltf.scene;
    model.name = 'electric_bell_root';

    this.realisticGroups = [];
    this.realisticGroupBaseY.clear();
    this.pickableMeshes = [];
    this.meshToComponent.clear();
    this.componentMeshes.clear();
    this.wireMeshes = [];

    model.traverse(obj => {
      const n = obj.name;
      if (n.startsWith('moving_armature')) this.movingArmatureNode = obj;
      else if (n.startsWith('contact_leaf')) this.contactLeafNode = obj;
      else if (n.startsWith('switch_lever')) this.switchLeverNode = obj;
      else if (n.startsWith('bell_gong')) this.bellGongNode = obj;
      else if (n === 'contact_screw' || (n.startsWith('contact_screw') && !this.contactScrewNode)) {
        this.contactScrewNode = obj;
      } else if (n === 'rheostat_slider' || (n.startsWith('rheostat_slider') && !this.rheostatSliderNode && obj.parent === model)) {
        this.rheostatSliderNode = obj;
        this.realisticGroups.push(obj);
        this.realisticGroupBaseY.set(obj, obj.position.y);
      } else if (n.startsWith('schem_rheostat_wiper') && obj.parent === model) {
        this.schemRheostatWiperNode = obj;
      } else if (n.startsWith('realistic_') && obj.parent === model) {
        this.realisticGroups.push(obj);
        this.realisticGroupBaseY.set(obj, obj.position.y);
      } else if (n.startsWith('schematic_only')) this.schematicOnlyGroup = obj;
      else if (n.startsWith('schematic_coils')) this.schematicCoilsGroup = obj;

      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        if (n.includes('wire') || n.includes('jumper')) {
          this.wireMeshes.push(mesh);
        }

        const compId = this.resolveComponentId(mesh);
        if (compId) {
          this.pickableMeshes.push(mesh);
          this.meshToComponent.set(mesh, compId);
          const list = this.componentMeshes.get(compId) ?? [];
          list.push(mesh);
          this.componentMeshes.set(compId, list);
        }
      }
    });

    if (this.contactScrewNode) {
      this.contactScrewBasePos.copy(this.contactScrewNode.position);
    }
    if (this.rheostatSliderNode) {
      this.rheostatSliderBaseX = this.rheostatSliderNode.position.x;
    }
    if (this.schemRheostatWiperNode) {
      this.schemWiperBaseX = this.schemRheostatWiperNode.position.x;
    }

    this.scene.add(model);

    // Strict per-component & per-bucket material isolation (ZERO fade collision!)
    const cloneBucketMaterials = (roots: Array<THREE.Object3D | null>, outList: FadeMaterialEntry[]) => {
      const bucketClones = new Map<THREE.Material, THREE.MeshStandardMaterial>();
      for (const root of roots) {
        if (!root) continue;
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

    for (const [, meshes] of this.componentMeshes) {
      const compClones = new Map<THREE.Material, THREE.Material>();
      for (const mesh of meshes) {
        if (!mesh.material || Array.isArray(mesh.material)) continue;
        let c = compClones.get(mesh.material);
        if (!c) {
          c = mesh.material.clone();
          compClones.set(mesh.material, c);
        }
        mesh.material = c;
      }
    }

    this.realisticFadeMats = [];
    this.schematicFadeMats = [];
    cloneBucketMaterials(this.realisticGroups, this.realisticFadeMats);
    cloneBucketMaterials(
      [this.schematicOnlyGroup, this.schematicCoilsGroup, this.schemRheostatWiperNode],
      this.schematicFadeMats
    );

    this.lastMorph = -1;
    this.setMorph(0);
    this.renderer.shadowMap.needsUpdate = true;
    this.requestRender(6);
  }

  public getPickableMeshes(): THREE.Mesh[] {
    return this.pickableMeshes;
  }

  public getComponentForMesh(mesh: THREE.Object3D): ComponentId | null {
    return this.meshToComponent.get(mesh as THREE.Mesh) ?? this.resolveComponentId(mesh);
  }

  public setHighlightedComponent(id: ComponentId | null, isSelected = false): void {
    if (isSelected) this.selectedComponent = id;
    else this.highlightedComponent = id;

    const activeId = this.highlightedComponent ?? this.selectedComponent;
    for (const [compId, meshes] of this.componentMeshes) {
      const active = compId === activeId;
      for (const mesh of meshes) {
        const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
        if (mat && mat.isMeshStandardMaterial) {
          if (active) {
            mat.emissive.copy(this.highlightEmissive);
            mat.emissiveIntensity = 0.14;
          } else {
            mat.emissive.copy(this.zeroEmissive);
            mat.emissiveIntensity = 0.0;
          }
        }
      }
    }
    this.requestRender(3);
  }

  public setMorph(value: number): void {
    const m = Math.min(1, Math.max(0, value));
    if (Math.abs(m - this.morphValue) < 0.0005 && this.lastMorph >= 0) return;
    this.morphValue = m;
    this.lastMorph = m;

    const bg = this.scene.background as THREE.Color;
    bg.lerpColors(this.bgReal, this.bgSchem, m);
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
    if (this.schematicOnlyGroup) this.schematicOnlyGroup.visible = schemVis;
    if (this.schematicCoilsGroup) this.schematicCoilsGroup.visible = schemVis;
    if (this.schemRheostatWiperNode) this.schemRheostatWiperNode.visible = schemVis;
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

  public setPipTarget(target: PipTargetKey): { name: string; zoom: string } {
    this.pipTarget = target;
    this.requestRender(3);
    const cfg = PIP_TARGETS[target];
    return { name: cfg.name, zoom: cfg.zoom };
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

  public syncAndRender(
    dt: number,
    snap: BellPhysicsSnapshot,
    showCurrent: boolean,
    showMagnet: boolean,
    cameraAnimating: boolean
  ): boolean {
    this.controls.update();
    const camDelta =
      this.camera.position.distanceToSquared(this.lastCamPos) +
      this.controls.target.distanceToSquared(this.lastCamTarget);
    const controlsMoved = camDelta > 1e-10;
    if (controlsMoved) {
      this.lastCamPos.copy(this.camera.position);
      this.lastCamTarget.copy(this.controls.target);
    }

    const activeSim = snap.playing || snap.isStepping;
    const overlaysActive =
      activeSim &&
      ((showCurrent && snap.currentLevel > 0.05) ||
        (showMagnet && snap.magnetism > 0.04) ||
        snap.sparkIntensity > 0.01 ||
        this.overlays.hasActiveTransients());

    const needsFrame =
      this.dirtyFrames > 0 ||
      this.cameraMoving ||
      cameraAnimating ||
      controlsMoved ||
      activeSim ||
      overlaysActive ||
      Math.abs(snap.theta - this.lastShadowTheta) > 0.0002 ||
      Math.abs(snap.switchAngle - this.lastShadowSwitch) > 0.0005 ||
      Math.abs(snap.screwOffsetMm - this.lastShadowScrew) > 0.01 ||
      Math.abs(snap.rheostatNorm - this.lastShadowRheo) > 0.005;

    if (!needsFrame) {
      this.isIdle = true;
      return false;
    }

    this.isIdle = false;
    if (this.dirtyFrames > 0) this.dirtyFrames--;

    // 1. Exact V5 Kinematics (including live Sliding Rheostat slider & 3D schematic wiper!)
    if (this.movingArmatureNode) {
      this.movingArmatureNode.rotation.y = -snap.theta;
    }
    if (this.contactLeafNode) {
      this.contactLeafNode.rotation.y = snap.contactLeafFlexRad;
    }
    if (this.contactScrewNode) {
      this.contactScrewNode.position.z = this.contactScrewBasePos.z - snap.screwOffsetMm * 0.001;
      this.contactScrewNode.rotation.z = -(snap.screwOffsetMm / 1.5) * Math.PI * 2;
    }
    const rheoOffsetM = snap.rheostatNorm * BELL_DIMENSIONS.rheoTravelMm * 0.001;
    if (this.rheostatSliderNode) {
      this.rheostatSliderNode.position.x = this.rheostatSliderBaseX + rheoOffsetM;
    }
    if (this.schemRheostatWiperNode) {
      this.schemRheostatWiperNode.position.x = this.schemWiperBaseX + rheoOffsetM;
    }
    if (this.switchLeverNode) {
      this.switchLeverNode.rotation.y = snap.switchAngle;
    }
    if (this.bellGongNode) {
      if (snap.bellVib > 0.002) {
        const s = 1 + Math.sin(snap.bellVibPhase) * 0.007 * snap.bellVib;
        this.bellGongNode.scale.set(s, 1, 1 / Math.sqrt(s));
      } else {
        this.bellGongNode.scale.set(1, 1, 1);
      }
    }

    // 2. Update Sleek InstancedMesh Overlays
    this.overlays.update(
      dt,
      snap.effectiveSpeed,
      activeSim,
      this.morphValue,
      snap.currentLevel,
      snap.magnetism,
      snap.sparkIntensity,
      snap.screwOffsetMm,
      snap.rheostatNorm,
      showCurrent,
      showMagnet
    );

    // 3. On-demand shadow map regeneration
    if (
      Math.abs(snap.theta - this.lastShadowTheta) > 0.0004 ||
      Math.abs(snap.switchAngle - this.lastShadowSwitch) > 0.001 ||
      Math.abs(snap.screwOffsetMm - this.lastShadowScrew) > 0.02 ||
      Math.abs(snap.rheostatNorm - this.lastShadowRheo) > 0.008
    ) {
      this.renderer.shadowMap.needsUpdate = true;
      this.lastShadowTheta = snap.theta;
      this.lastShadowSwitch = snap.switchAngle;
      this.lastShadowScrew = snap.screwOffsetMm;
      this.lastShadowRheo = snap.rheostatNorm;
    }

    // 4. Main Viewport Render
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // 5. Optional Independent PIP Optical Magnifier
    if (this.pipEnabled && this.pipFrameEl) {
      const rect = this.pipFrameEl.getBoundingClientRect();
      if (rect.width > 16 && rect.height > 16) {
        const left = Math.round(rect.left);
        const bottom = Math.round(h - rect.bottom);
        const pw = Math.round(rect.width);
        const ph = Math.round(rect.height);

        const cfg = PIP_TARGETS[this.pipTarget];
        this.pipCamera.aspect = pw / ph;
        this.pipCamera.updateProjectionMatrix();
        this.pipCamera.position.copy(cfg.pos);
        this.pipCamera.lookAt(cfg.target);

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
    let visibleWires = 0;
    for (const m of this.wireMeshes) {
      const mat = m.material as THREE.MeshStandardMaterial | undefined;
      let vis = m.visible;
      let p = m.parent;
      while (p && vis) {
        if (!p.visible) vis = false;
        p = p.parent;
      }
      if (vis && (!mat || mat.opacity > 0.05)) visibleWires++;
    }
    return {
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      dpr: this.currentDpr,
      isIdle: this.isIdle,
      pipEnabled: this.pipEnabled,
      wireMeshesVisible: visibleWires,
    };
  }
}
