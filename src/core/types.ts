import * as THREE from 'three';

export interface CameraPose {
  pos: readonly [number, number, number];
  target: readonly [number, number, number];
}

export interface CameraPresetSpec extends CameraPose {
  morph?: number;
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
  /** The right end of the physical slide is the minimum. */
  reversed?: boolean;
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
  /** Approximate vertical bounds of the apparatus in its unobstructed overview. */
  overviewBounds?: readonly [number, number];
  cameraPresets: readonly CameraPresetSpec[];
  pipTargets: readonly PipTargetSpec[];
  stages: readonly StageStepSpec[];
  switchLabelPrefix?: string;
  /** Labels for the inactive and active states of a non-electrical control. */
  switchLabels?: readonly [string, string];
  faults?: readonly { id: string; label: string }[];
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
  faultId?: string;
  actionStates?: Record<string, { label: string; active: boolean; disabled?: boolean }>;
  sliderStates?: Record<string, { value: number; readout: string }>;
}

export interface VisualSyncOptions {
  morphValue: number;
  showCurrent: boolean;
  showMagnet: boolean;
}

export type CacheState = 'hit' | 'build' | 'motion' | 'inactive' | 'limit' | 'unsupported' | 'off';

export interface StudioProfile {
  readonly cacheState?: CacheState;
  /** Rebuild fixed lighting and color/depth when a kit is rewired. */
  invalidateLayout?(): void;
  /** Sampling can vary with motion. Geometry and the simulation never change here. */
  applyQuality?(moving: boolean, level: number, smooth: boolean): void;
  renderFull?(scene: THREE.Scene, camera: THREE.Camera, inset: boolean): void;
  renderSmooth?(scene: THREE.Scene, camera: THREE.Camera, desk: THREE.Mesh, inset: boolean): void;
  beforeDraw?(morph: number, invalidate: boolean, boardVisibility?: number): void;
  dispose?(): void;
  environment?: THREE.WebGLRenderTarget;
  lights: THREE.Group;
  tableMaterial?: THREE.MeshStandardMaterial;
  background: THREE.Color;
  toneMapping: THREE.ToneMapping;
  shadowMapType: THREE.ShadowMapType;
  exposure: number;
  environmentIntensity: number;
}

interface TravelAxis {
  axisDir: THREE.Vector3;
  minCoord: number;
  maxCoord: number;
}

/** A slider, a plane with two orthogonal axes, or a rotating handle. */
export type DragHandleSpec = {
  componentId?: string;
  hitbox: THREE.Mesh;
  onStart?(ray: THREE.Ray, timeMs: number): void;
  onEnd?(): void;
} & ((TravelAxis & {
  axisOrigin: THREE.Vector3;
  secondaryAxis?: TravelAxis;
  onChange(t01: number, t02?: number, timeMs?: number): void;
}) | {
  onMove(ray: THREE.Ray, timeMs: number): void;
});

export interface StageHostContext {
  readonly studioPilot?: boolean;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Match the orbit pivot and table occlusion to a guided camera move. */
  setSceneView(pose: CameraPose, boardVisibility: number): void;
  loadGltf(url: string): Promise<THREE.Group>;
  disposeGltf(model: THREE.Group): void;
  /** Call after registerFadeBuckets. All moving or luminous objects go in dynamicRoots. */
  useClassroomStudio(model: THREE.Group, dynamicRoots: (THREE.Object3D | null)[], receivers: string[], assetId?: string): void;
  requestRender(frames?: number): void;
  invalidateShadows(layoutChanged?: boolean): void;
  registerFadeBuckets(realisticRoots: THREE.Object3D[], schematicRoots: Array<THREE.Object3D | null>, dropMeters?: number): void;
  setSwitchHitbox(hitbox: THREE.Mesh | null): void;
  setDragHandle(spec: DragHandleSpec | null): void;
  setPickableMeshes(meshes: THREE.Mesh[], resolver: (mesh: THREE.Object3D) => string | null): void;
  setLabels(defs: LabelDef[]): void;
  applyStudioProfile(create: (renderer: THREE.WebGLRenderer) => StudioProfile): () => void;
}

export interface ExperimentReading {
  current: number;
  voltage: number;
  resistance: number;
  /** Empty only once the meters settle and the controlled variable is correct. */
  issue: string;
}

export interface ExperimentIntroduction {
  readonly active: boolean;
  readonly stages: readonly StageStepSpec[];
  readonly progress: number;
  seek(progress: number): void;
  goTo(index: number): void;
}

/** Table metadata only. Measurements are entered and owned by the notebook. */
export interface ClassroomTable {
  readonly group: string;
  readonly columns: { name: string; text?: boolean; max?: number; positive?: boolean }[];
  readonly comparison: number;
  readonly warning: string;
  reference(): string;
}

export interface ExperimentModule {
  /** Shown only when an action requires attention, e.g. an unsafe circuit. */
  readonly controlWarning?: string;
  readonly observations?: ClassroomTable;
  readonly separateView?: boolean;
  readonly practiceMode?: boolean;
  readonly introduction?: ExperimentIntroduction;
  getReading?(): ExperimentReading;
  getHeatReading?(): { seconds: number; water: number; oil: number };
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
  setFault?(id: string): void;
  /** Draw a linked 360 × 228 schematic from the current simulation snapshot. */
  syncDiagram?(svg: SVGSVGElement): void;
  setSliderValue?(sliderId: string, value: number): void;
  triggerSingleStep(): void;
  reset(): void;
  setSpeed(speed: number): void;
  setAudioEnabled(enabled: boolean): void;
  unlockAudio(): void;
  getAudioPitchMultiplier(speed: number): number;

  // Component interaction
  onComponentClick?(id: string): void;
  getComponentFocusPose(compId: string): CameraPose | null;
  setHighlightedComponent(compId: string | null, isSelected: boolean): void;

  // Diagnostics & lifecycle
  getDebugApi(): Record<string, unknown>;
  dispose(): void;
}

export interface PlannedExperimentEntry {
  section: string;
  id: string;
  title: string;
  chapter: string;
  status: 'ready' | 'planned';
}
