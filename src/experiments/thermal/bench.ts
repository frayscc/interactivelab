import * as T from 'three';
import { AudioSynthBase } from '../../core/AudioSynth';
import type {
  CameraPose,
  ExperimentMeta,
  ExperimentModule,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { s2t } from '../ampere-force/topology';

export function label(text: string, componentId: string, x: number, y: number, z: number): LabelDef {
  return { id: text, componentId, text, pos: s2t(x, y, z), type: 'part' };
}

export function material(node: T.Object3D) {
  let found: T.MeshStandardMaterial | undefined;
  node.traverse((o) => {
    if (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial) found = o.material;
  });
  if (!found) throw Error('Missing finish ' + node.name);
  return found;
}

/** Common mounting, selection and teardown for the heat and heat-engine kits. */
export abstract class ThermalBench implements ExperimentModule {
  abstract readonly meta: ExperimentMeta;
  protected readonly audio = new AudioSynthBase();
  protected ctx?: StageHostContext;
  protected model?: T.Group;
  protected labels: LabelDef[] = [];
  private selected: string | null = null;
  private hover: string | null = null;
  private highlights = new Map<T.MeshStandardMaterial, string>();
  protected abstract setup(ctx: StageHostContext): LabelDef[];
  protected abstract component(root: string): string | null;
  abstract updatePhysics(dt: number): boolean;
  abstract syncVisuals(dt: number, opts: VisualSyncOptions): boolean;
  abstract syncDiagram(svg: SVGSVGElement): void;
  abstract getTelemetry(): ExperimentTelemetry;
  abstract toggleSwitch(): void;
  abstract setPlaying(run: boolean): void;
  abstract triggerSingleStep(): void;
  abstract reset(): void;
  abstract setSpeed(speed: number): void;
  abstract getDebugApi(): Record<string, unknown>;

  protected node(name: string) {
    const root = this.model?.getObjectByName(name);
    if (!root) throw Error(this.meta.id + ' missing ' + name);
    return root;
  }
  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    const ids = new Map<T.Mesh, string>();
    const dynamic: T.Object3D[] = [];
    for (const root of model.children) {
      const id = this.component(root.name);
      const clear = root.name === 'shared_glass' || root.name.endsWith('_gas');
      const schematic = root.name.startsWith('schem');
      if (root.name.startsWith('moving_') || clear) dynamic.push(root);
      const copies = new Map<T.Material, T.MeshStandardMaterial>();
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return;
        o.castShadow = o.receiveShadow = !clear && !schematic;
        if (clear) {
          // Meshopt can share a finish across both cylinders. Each charge heats independently.
          if (root.name.endsWith('_gas')) o.material = o.material.clone();
          o.material.depthWrite = false;
          return;
        }
        if (!id || !(o.material instanceof T.MeshStandardMaterial)) return;
        ids.set(o, id);
        const m = copies.get(o.material) ?? o.material.clone();
        copies.set(o.material, m);
        o.material = m;
        this.highlights.set(m, id);
      });
    }
    ctx.scene.add(model);
    ctx.registerFadeBuckets(
      model.children.filter((o) => o.name.startsWith('realistic_')),
      [model.getObjectByName('schematic_only') ?? null],
      0,
    );
    ctx.useClassroomStudio(model, dynamic, []);
    ctx.setPickableMeshes([...ids.keys()], (o) => ids.get(o as T.Mesh) ?? null);
    this.labels = this.setup(ctx);
    ctx.setLabels(this.labels);
    ctx.requestRender(6);
  }
  getComponentFocusPose(id: string): CameraPose | null {
    return this.meta.cameraPresets.find((c) => c.id === id) ?? null;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (selected) this.selected = id;
    else this.hover = id;
    for (const [m, key] of this.highlights) {
      m.emissive.setHex(0x1989fa);
      m.emissiveIntensity = key === (this.selected ?? this.hover) ? 0.23 : 0;
    }
  }
  togglePlay() {
    this.setPlaying(!this.getTelemetry().playing);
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
  dispose() {
    this.audio.dispose();
    this.ctx?.setLabels([]);
    this.ctx?.setPickableMeshes([], () => null);
    this.ctx?.setSwitchHitbox(null);
    this.ctx?.setDragHandle(null);
    this.highlights.clear();
    if (this.model) {
      this.model.removeFromParent();
      this.ctx?.disposeGltf(this.model);
    }
    this.model = this.ctx = undefined;
  }
}
