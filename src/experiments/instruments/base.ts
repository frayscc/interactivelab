import * as T from 'three';
import type {
  CameraPose,
  ExperimentMeta,
  ExperimentModule,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { AudioSynthBase } from '../../core/AudioSynth';
import { s2t } from '../ampere-force/topology';

export const H = 1 / 1600;
export const clamp = (v: number, max = 1) => Math.max(0, Math.min(max, v));
export const stages = (...labels: string[]) => labels.map((label, index) => ({ label, index }));
export const bench = {
  chapter: '电压与电阻',
  grade: '初中物理',
  defaultSpeed: 1,
  overviewBounds: [0.19, 0.94] as const,
};
export function label(componentId: string, text: string, x: number, y: number, z: number): LabelDef {
  return { id: text, componentId, text, pos: s2t(x, y, z), type: 'part' };
}

/** The shell provides rendering on demand. Return to idle once inertia has died away. */
export abstract class Instrument implements ExperimentModule {
  abstract readonly meta: ExperimentMeta;
  protected ctx?: StageHostContext;
  private model?: T.Group;
  protected audio: AudioSynthBase = new AudioSynthBase();
  protected active = false;
  protected playing = false;
  protected closed = false;
  protected speed = 1;
  protected fault = 'normal';
  protected remainder = 0;
  private boxes: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>[] = [];
  private surfaces = new Map<string, T.MeshStandardMaterial[]>();
  private selected: string | null = null;
  private hovered: string | null = null;
  private lastDiagram = '';

  protected node(name: string) {
    const obj = this.model?.getObjectByName(name);
    if (!obj) throw new Error(this.meta.id + ' missing node ' + name);
    return obj;
  }
  protected box(mm: [number, number, number], centre: T.Vector3) {
    const b = new T.Mesh(
      new T.BoxGeometry(mm[0] * 0.001, mm[1] * 0.001, mm[2] * 0.001),
      new T.MeshBasicMaterial({ visible: false }),
    );
    b.position.copy(centre);
    this.boxes.push(b);
    this.ctx!.scene.add(b);
    return b;
  }
  protected async load(ctx: StageHostContext, names: Record<string, string>, fade: string[]) {
    this.ctx = ctx;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    const picks = new Map<T.Mesh, string>();
    for (const root of model.children) {
      const key = names[root.name];
      const cache = new Map<T.Material, T.MeshStandardMaterial>();
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return;
        o.castShadow = o.receiveShadow = !o.material.transparent;
        if (!key || !(o.material instanceof T.MeshStandardMaterial)) return;
        if (!cache.has(o.material)) cache.set(o.material, o.material.clone());
        o.material = cache.get(o.material)!;
        picks.set(o, key);
      });
    }
    ctx.scene.add(model);
    ctx.setPickableMeshes([...picks.keys()], (o) => picks.get(o as T.Mesh) ?? null);
    const dynamic = model.children.filter((n) => /^(moving_|shared_glass|switch_lever)/.test(n.name));
    ctx.registerFadeBuckets(
      fade.map((name) => this.node(name)),
      model.children.filter((n) => n.name.startsWith('schem')),
      0,
    );
    ctx.useClassroomStudio(model, dynamic, []);
    // Both the fade buckets and the studio can replace a material. Save the
    // final references so hover works on a removable cover as well as a brush.
    for (const [mesh, key] of picks) {
      const surfaces = this.surfaces.get(key) ?? [];
      if (mesh.material instanceof T.MeshStandardMaterial && !surfaces.includes(mesh.material))
        surfaces.push(mesh.material);
      this.surfaces.set(key, surfaces);
    }
    ctx.requestRender(6);
  }
  protected emit(key: string, strength: number, color = 0xff6622) {
    const list = this.surfaces.get(key);
    if (!list) return;
    for (const m of list) {
      m.emissive.setHex(color);
      m.emissiveIntensity = strength;
    }
  }
  protected tick(dt: number, integrate: () => void) {
    this.remainder += Math.min(dt, 0.1) * this.speed;
    while (this.remainder >= H - 1e-11) {
      this.remainder -= H;
      integrate();
    }
  }
  protected resetClock() {
    this.playing = this.closed = this.active = false;
    this.speed = this.meta.defaultSpeed;
    this.remainder = 0;
    this.fault = 'normal';
    this.ctx?.requestRender(6);
  }
  protected status() {
    return {
      playing: this.playing,
      switchClosed: this.closed,
      simSpeed: this.speed,
      showPoleBadges: false,
      hasActiveVisuals: this.active,
      faultId: this.fault,
    };
  }
  protected diagram(svg: SVGSVGElement, title: string, shapes: string, values: string) {
    const inner = `<g font-family="system-ui,sans-serif" font-size="12" text-anchor="middle" fill="#334155">
      <text x="180" y="21" font-size="14" font-weight="600">${title}</text>
      ${shapes}
      <rect x="13" y="192" width="334" height="28" fill="#eaf3ff" rx="7" />
      <text x="180" y="211" font-weight="600" fill="#005bb6">${values}</text></g>`;
    if (this.lastDiagram === inner && svg.firstChild) return;
    svg.setAttribute('viewBox', '0 0 360 228');
    svg.innerHTML = this.lastDiagram = inner;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (selected) this.selected = id;
    else this.hovered = id;
    for (const key of this.surfaces.keys()) {
      if (key !== 'lamp') this.emit(key, (this.selected ?? this.hovered) === key ? 0.2 : 0, 0x0675cf);
    }
  }
  setPlaying(run: boolean) {
    this.playing = run;
  }
  togglePlay() {
    this.setPlaying(!this.playing);
  }
  setAudioEnabled(enabled: boolean) {
    this.audio.enabled = enabled;
  }
  unlockAudio() {
    this.audio.unlock();
  }
  getAudioPitchMultiplier(speed: number) {
    return this.audio.getPitchMultiplier(speed);
  }
  setSpeed(speed: number) {
    if (speed > 0) this.speed = Math.min(speed, 2);
  }
  getComponentFocusPose(id: string): CameraPose | null {
    return this.meta.cameraPresets.find((p) => p.id === id) ?? this.meta.cameraPresets[0];
  }
  abstract mount(ctx: StageHostContext): Promise<void>;
  abstract toggleSwitch(): void;
  abstract triggerSingleStep(): void;
  abstract getTelemetry(): ExperimentTelemetry;
  abstract updatePhysics(dt: number): boolean;
  abstract syncVisuals(dt: number, opts: VisualSyncOptions): boolean;
  abstract reset(): void;
  abstract getDebugApi(): Record<string, unknown>;
  dispose() {
    this.audio.dispose();
    this.ctx?.setLabels([]);
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setDragHandle(null);
    this.ctx?.setPickableMeshes([], () => null);
    for (const b of this.boxes) {
      b.removeFromParent();
      b.geometry.dispose();
      b.material.dispose();
    }
    this.boxes = [];
    if (this.model) {
      this.model.removeFromParent();
      this.ctx?.disposeGltf(this.model);
    }
    this.model = this.ctx = undefined;
    this.surfaces.clear();
  }
}
