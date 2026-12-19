import * as THREE from 'three';

export interface CameraPose {
  pos: readonly [number, number, number];
  target: readonly [number, number, number];
}

export interface CameraPresetSpec extends CameraPose {
  id: string;
  label: string;
}

export interface PipTargetSpec extends CameraPose {
  id: string;
  tabLabel: string;
  title: string;
  zoom: string;
}

export interface StageStepSpec {
  index: number;
  label: string;
  isHighlightStrike?: boolean;
}

export interface LabelDef {
  id: string;
  componentId?: string;
  text: string;
  pos: THREE.Vector3;
  type: 'part' | 'pole-n' | 'pole-s';
}

export interface ExperimentActionSpec {
  id: string;
  label: string;
  title?: string;
}

export interface ExperimentSliderSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  title?: string;
}

export interface ExperimentMeta {
  id: string;
  title: string;
  subtitle: string;
  grade: string;
  chapter: string;
  modelUrl: string;
  defaultSpeed: number;
  cameraPresets: readonly CameraPresetSpec[];
  pipTargets: readonly PipTargetSpec[];
  stages: readonly StageStepSpec[];
  switchLabelPrefix?: string;
  extraActions?: readonly ExperimentActionSpec[];
  extraSliders?: readonly ExperimentSliderSpec[];
}

export interface TelemetryPillItem {
  text: string;
  dotClass: '' | 'on-contact' | 'on-current' | 'on-magnet';
}

export interface ExperimentTelemetry {
  pills: readonly [TelemetryPillItem, TelemetryPillItem, TelemetryPillItem];
  activeStage: number; // -1 if idle/off
  caption: string;
  playing: boolean;
  switchClosed: boolean;
  simSpeed: number;
  showPoleBadges: boolean;
  hasActiveVisuals: boolean;
  actionStates?: Record<string, { label: string; active: boolean }>;
  sliderStates?: Record<string, { value: number; readout: string }>;
}

export interface VisualSyncOptions {
  morphValue: number;
  showCurrent: boolean;
  showMagnet: boolean;
}

export interface StudioProfile {
  /** Sampling can vary with motion. Geometry and the simulation never change here. */
  applyQuality?(moving: boolean, level: number): void;
  beforeDraw?(morph: number, invalidate: boolean): void;
  dispose?(): void;
  environment: THREE.WebGLRenderTarget;
  lights: THREE.Group;
  tableMaterial: THREE.MeshStandardMaterial;
  background: THREE.Color;
  toneMapping: THREE.ToneMapping;
  shadowMapType: THREE.ShadowMapType;
  exposure: number;
  environmentIntensity: number;
}

export interface DragHandleSpec {
  hitbox: THREE.Mesh;
  axisOrigin: THREE.Vector3;
  axisDir: THREE.Vector3;
  minCoord: number;
  maxCoord: number;
  onChange: (t01: number) => void;
}

export interface StageHostContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  loadGltf(url: string): Promise<THREE.Group>;
  disposeGltf(model: THREE.Group): void;
  /** Call after registerFadeBuckets. All moving or luminous objects go in dynamicRoots. */
  useClassroomStudio(model: THREE.Group, dynamicRoots: (THREE.Object3D | null)[], receivers: string[]): void;
  requestRender(frames?: number): void;
  invalidateShadows(): void;
  registerFadeBuckets(realisticRoots: THREE.Object3D[], schematicRoots: Array<THREE.Object3D | null>): void;
  setSwitchHitbox(hitbox: THREE.Mesh | null): void;
  setDragHandle(spec: DragHandleSpec | null): void;
  setPickableMeshes(meshes: THREE.Mesh[], resolver: (mesh: THREE.Object3D) => string | null): void;
  setLabels(defs: LabelDef[]): void;
  applyStudioProfile(create: (renderer: THREE.WebGLRenderer) => StudioProfile): () => void;
}

export interface ExperimentModule {
  readonly meta: ExperimentMeta;

  mount(ctx: StageHostContext): Promise<void>;
  updatePhysics(dtRealSec: number): boolean;
  syncVisuals(dtRealSec: number, opts: VisualSyncOptions): boolean;
  getTelemetry(): ExperimentTelemetry;

  // Core classroom actions
  togglePlay(): void;
  setPlaying(playing: boolean): void;
  toggleSwitch(): void;
  triggerAction?(actionId: string): void;
  setSliderValue?(sliderId: string, value: number): void;
  triggerSingleStep(): void;
  reset(): void;
  setSpeed(speed: number): void;
  setAudioEnabled(enabled: boolean): void;
  unlockAudio(): void;
  getAudioPitchMultiplier(speed: number): number;

  // Component interaction
  getComponentFocusPose(compId: string): CameraPose | null;
  setHighlightedComponent(compId: string | null, isSelected: boolean): void;

  // Diagnostics & lifecycle
  getDebugApi(): Record<string, unknown>;
  dispose(): void;
}

export interface PlannedExperimentEntry {
  id: string;
  title: string;
  chapter: string;
  status: 'ready' | 'planned';
}
