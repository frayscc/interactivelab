import * as T from 'three';
import type {
  ExperimentMeta,
  ExperimentModule,
  ExperimentTelemetry,
  StageHostContext,
  VisualSyncOptions,
  CameraPresetSpec,
  LabelDef,
} from '../../core/types';
import { AmpereForceAudio } from '../ampere-force/audio';
import { s2t } from '../ampere-force/topology';
import { Marks } from './signs';
import type { Timeline } from './timeline';

export const label = (id: string, text: string, x: number, y: number, z: number): LabelDef => ({
  id,
  componentId: id,
  text,
  pos: s2t(x, y, z),
  type: 'part',
});

export function metadata(
  id: string,
  title: string,
  subtitle: string,
  stages: string[],
  cameraPresets: CameraPresetSpec[],
  options: Partial<ExperimentMeta>,
): ExperimentMeta {
  return {
    id,
    title,
    subtitle,
    chapter: '电流和电路',
    grade: '初中物理',
    modelUrl: './models/' + id + '.glb',
    cameraPresets,
    defaultSpeed: 1,
    stages: stages.map((label, index) => ({ label, index })),
    pipTargets: cameraPresets.slice(1).map((c) => ({ ...c, title: c.label, tabLabel: c.label, zoom: '2×' })),
    ...options,
  };
}

export function circuitFigure(content: string) {
  return '<g fill="#1f344b" font-size="12" text-anchor="middle">' + content + '</g>';
}
export function wire(d: string, color = '#465a70', width = 2.2) {
  return '<path fill="none" stroke="' + color + '" stroke-width="' + width + '" d="' + d + '"/>';
}
export function note(x: number, y: number, text: string, color = '#20354e') {
  return '<text x="' + x + '" y="' + y + '" fill="' + color + '">' + text + '</text>';
}
export const chargeColor = (q: number) => (!q ? '#526577' : q < 0 ? '#066ad7' : '#cb3341');

export abstract class ChargeScene<P extends Timeline> implements ExperimentModule {
  abstract readonly meta: ExperimentMeta;
  abstract readonly p: P;
  protected model!: T.Group;
  protected marks!: Marks;
  protected ctx?: StageHostContext;
  protected get initialMicro() {
    return true;
  }
  protected micro = this.initialMicro;
  protected get microLabel(): string {
    return this.micro ? '隐藏微观' : '显示微观';
  }
  protected abstract parts: Record<string, string>;
  protected abstract setup(ctx: StageHostContext): void;
  protected abstract draw(opts: VisualSyncOptions): boolean;
  protected abstract diagram(): string;
  protected readonly sound = new AmpereForceAudio();
  protected animate = true;
  private materials = new Map<T.MeshStandardMaterial, string>();
  private hover?: string | null;
  private selection?: string | null;
  private lastFigure = '';
  private active = false;
  private hitbox?: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>;
  protected abstract read(): Pick<ExperimentTelemetry, 'pills' | 'caption' | 'actionStates'>;
  protected part(name: string) {
    const n = this.model.getObjectByName(name);
    if (!n) throw Error(this.meta.id + ' missing ' + name);
    return n;
  }
  protected switchBox(ctx: StageHostContext) {
    this.hitbox = new T.Mesh(
      new T.BoxGeometry(0.05, 0.04, 0.026),
      new T.MeshBasicMaterial({ visible: false }),
    );
    this.hitbox.position.copy(s2t(80, -64, 32));
    ctx.scene.add(this.hitbox);
    ctx.setSwitchHitbox(this.hitbox);
  }
  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    this.marks = new Marks();
    ctx.scene.add(model, this.marks.root);
    const meshes = new Map<T.Mesh, string>();
    const real: T.Object3D[] = [],
      scheme: T.Object3D[] = [],
      moving: T.Object3D[] = [];
    for (const root of model.children) {
      const n = root.name;
      if (/^(realistic_|battery_polarity)/.test(n)) real.push(root);
      if (/^schem/.test(n)) scheme.push(root);
      if (/^(moving_|switch_lever|battery_polarity|shared_glass)/.test(n)) moving.push(root);
      const comp = this.parts[n];
      const groupMaterials = new Map<T.MeshStandardMaterial, T.MeshStandardMaterial>();
      root.traverse((obj) => {
        if (!(obj instanceof T.Mesh)) return;
        obj.castShadow = obj.receiveShadow = n !== 'shared_glass';
        if (!comp) return;
        meshes.set(obj, comp);
        if (!(obj.material instanceof T.MeshStandardMaterial)) return;
        const m = obj.material;
        if (!groupMaterials.has(m)) groupMaterials.set(m, m.clone());
        obj.material = groupMaterials.get(m)!;
      });
    }
    ctx.registerFadeBuckets(real, scheme, 0);
    for (const [mesh, key] of meshes)
      if (mesh.material instanceof T.MeshStandardMaterial) this.materials.set(mesh.material, key);
    ctx.setPickableMeshes([...meshes.keys()], (mesh) => meshes.get(mesh as T.Mesh) ?? null);
    ctx.useClassroomStudio(model, moving, []);
    this.setup(ctx);
  }
  updatePhysics(dt: number) {
    return this.p.advance(dt, this.animate);
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    if (!this.ctx) return false;
    this.marks.begin(this.ctx.camera);
    this.active = this.draw(opts);
    this.marks.flush();
    if (this.active) this.ctx.invalidateShadows();
    return this.active;
  }
  syncDiagram(svg: SVGSVGElement) {
    const markup = this.diagram();
    if (!svg.firstChild || this.lastFigure !== markup) {
      svg.innerHTML = markup;
      this.lastFigure = markup;
    }
  }
  getTelemetry(): ExperimentTelemetry {
    const p = this.p,
      read = this.read();
    return {
      ...read,
      actionStates: { ...read.actionStates, micro: { label: this.microLabel, active: this.micro } },
      playing: p.playing,
      switchClosed: p.switchClosed,
      simSpeed: p.simSpeed,
      activeStage: p.stage,
      showPoleBadges: false,
      faultId: p.fault,
      hasActiveVisuals: this.active,
    };
  }
  triggerAction(id: string) {
    if (id === 'micro') this.micro = !this.micro;
    else {
      this.p.act(id);
      this.sound.playContactTick(false, this.p.simSpeed);
    }
    this.ctx?.requestRender(4);
  }
  setFault(id: string) {
    if (!this.meta.faults?.some((f) => f.id === id)) return;
    const speed = this.p.simSpeed;
    this.p.reset();
    this.p.simSpeed = speed;
    this.p.fault = id;
    this.ctx?.requestRender(4);
  }
  toggleSwitch() {
    this.p.toggleSwitch();
    this.sound.playContactTick(false, this.p.simSpeed);
  }
  setPlaying(value: boolean) {
    this.p.setPlaying(value);
  }
  togglePlay() {
    this.setPlaying(!this.p.playing);
  }
  triggerSingleStep() {
    this.p.singleStep();
  }
  reset() {
    this.p.reset();
    this.micro = this.initialMicro;
  }
  setSpeed(value: number) {
    this.p.simSpeed = value;
  }
  setAudioEnabled(value: boolean) {
    this.sound.enabled = value;
  }
  unlockAudio() {
    this.sound.unlock();
  }
  getAudioPitchMultiplier(speed: number) {
    return this.sound.getPitchMultiplier(speed);
  }
  getComponentFocusPose(id: string) {
    return this.meta.cameraPresets.find((c) => c.id === id) ?? null;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (selected) this.selection = id;
    else this.hover = id;
    const active = this.selection ?? this.hover;
    for (const [m, key] of this.materials) {
      m.emissive.setHex(0x0071e3);
      m.emissiveIntensity = active === key ? 0.18 : 0;
    }
  }
  getDebugApi() {
    return {
      physics: this.p,
      getState: () => ({
        ...this.p.snapshot(),
        micro: this.micro,
        playing: this.p.playing,
        switchClosed: this.p.switchClosed,
        simSpeed: this.p.simSpeed,
        fault: this.p.fault,
      }),
    };
  }
  dispose() {
    this.sound.dispose();
    this.marks?.dispose();
    this.hitbox?.removeFromParent();
    this.hitbox?.geometry.dispose();
    this.hitbox?.material.dispose();
    this.model?.removeFromParent();
    if (this.model) this.ctx?.disposeGltf(this.model);
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setPickableMeshes([], () => null);
    this.ctx?.setLabels([]);
    this.materials.clear();
    this.ctx = undefined;
  }
}
