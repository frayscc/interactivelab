import * as T from 'three';
import type {
  ExperimentMeta,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { ThermalBench } from '../thermal/bench';
import { ContactDetail } from './lens';
import { diagram } from './diagram';
import { MicroParticles } from './particles';
import { MatterPhysics, type MatterKind } from './physics';

export type MatterSpec = Pick<
  ExperimentMeta,
  'title' | 'subtitle' | 'cameraPresets' | 'faults' | 'overviewBounds'
> & {
  id: MatterKind;
  steps: string[];
  groups: Record<string, string>;
  labels: () => LabelDef[];
};

export abstract class MatterBench extends ThermalBench {
  readonly meta: ExperimentMeta;
  protected readonly p: MatterPhysics;
  protected readonly particles: MicroParticles;
  private micro = false;
  private detail?: ContactDetail;
  private lastMode = false;
  private lastTime = NaN;
  private lastFault = '';
  private lastMicro?: boolean;
  private lastMorph = NaN;
  private lastSVG?: SVGSVGElement;
  private draw?: () => void;
  protected readonly labels: LabelDef[];
  private updateModel?: (micro: boolean) => void;

  constructor(private readonly spec: MatterSpec) {
    super();
    this.p = new MatterPhysics(spec.id);
    this.labels = spec.labels();
    this.particles = new MicroParticles(spec.id);
    this.meta = {
      id: spec.id,
      title: spec.title,
      subtitle: spec.subtitle,
      modelUrl: './models/' + spec.id + '.glb',
      chapter: '内能',
      grade: '初中物理',
      defaultSpeed: 1,
      switchLabels: ['微观放大', '关闭微观'],
      stages: spec.steps.map((label, index) => ({ label, index })),
      faults: spec.faults,
      overviewBounds: spec.overviewBounds,
      cameraPresets: spec.cameraPresets,
      pipTargets: spec.cameraPresets.slice(1).map(({ pos, target, id, label }) => ({
        id,
        tabLabel: label,
        title: label,
        pos,
        target,
        zoom: '特写',
      })),
    };
  }
  protected invalidateVariant() {
    this.lastTime = NaN;
    this.lastSVG = undefined;
    this.ctx?.invalidateShadows();
    this.ctx?.requestRender(4);
  }
  protected syncParticles(micro:boolean) { this.particles.sync(this.p,micro); }
  protected component(root: string) {
    return this.spec.groups[root] ?? null;
  }
  protected abstract modelSync(): (micro: boolean) => void;

  protected setup(ctx: StageHostContext) {
    if (this.p.kind !== 'diffusion') this.detail = new ContactDetail(ctx.scene, this.p.kind);
    this.updateModel = this.modelSync();
    this.updateModel(false);
    ctx.scene.add(this.particles.mesh);
    return this.labels;
  }
  protected transparent(group: string, order: number) {
    this.node(group).traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      o.castShadow = o.receiveShadow = false;
      o.material.transparent = true;
      o.material.depthWrite = false;
      o.renderOrder = order;
    });
  }
  protected offset(group: string) {
    const obj = this.node(group);
    const { x, y, z } = obj.position;
    return (horizontal = 0, depth = 0, height = 0) => {
      obj.position.set(x + 0.001 * horizontal, y + 0.001 * height, z - 0.001 * depth);
    };
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    const mode = opts.morphValue > 0.25;
    if (mode !== this.lastMode) this.micro = this.lastMode = mode;
    if (this.ctx) this.detail?.sync(this.ctx.camera, this.p, this.micro);
    if (
      this.lastTime === this.p.elapsed &&
      this.lastFault === this.p.fault &&
      this.lastMicro === this.micro &&
      this.lastMorph === opts.morphValue
    )
      return false;
    this.updateModel?.(this.micro);
    this.syncParticles(this.micro);
    if (
      this.p.kind !== 'diffusion' ||
      this.p.elapsed <= 1.25 ||
      this.lastMicro !== this.micro ||
      this.lastTime <= 1.25
    )
      this.ctx?.invalidateShadows();
    this.lastTime = this.p.elapsed;
    this.lastFault = this.p.fault;
    this.lastMicro = this.micro;
    this.lastMorph = opts.morphValue;
    return true;
  }
  updatePhysics(dt: number) {
    const { stage, loaded, contact } = this.p;
    const changed = this.p.update(dt);
    if (
      changed &&
      ((this.p.kind === 'lead-cohesion' && (stage !== this.p.stage || loaded !== this.p.loaded)) ||
        (this.p.kind === 'water-adhesion' && contact !== this.p.contact) ||
        (this.p.kind === 'diffusion' && stage === 0 && this.p.open))
    )
      this.audio.playContactTick(false, this.p.simSpeed);
    return changed;
  }
  syncDiagram(svg: SVGSVGElement) {
    if (this.lastSVG !== svg || !svg.firstChild) {
      this.lastSVG = svg;
      this.draw = diagram(svg, this.p);
    }
    this.draw!();
  }
  toggleSwitch() {
    this.micro = !this.micro;
    this.ctx?.requestRender(3);
  }
  setPlaying(run: boolean) {
    this.p.setPlaying(run);
  }
  triggerSingleStep() {
    this.p.singleStep();
  }
  reset() {
    this.p.reset();
    this.micro = this.lastMode;
  }
  setSpeed(speed: number) {
    this.p.setSpeed(speed);
  }
  setFault(id: string) {
    this.p.setFault(id);
  }
  protected abstract pills(): ExperimentTelemetry['pills'];
  getTelemetry(): ExperimentTelemetry {
    const p = this.p;
    return {
      caption: p.caption,
      activeStage: p.stage,
      playing: p.playing,
      simSpeed: p.simSpeed,
      switchClosed: this.micro,
      showPoleBadges: false,
      hasActiveVisuals: p.playing,
      faultId: p.fault,
      pills: this.pills(),
    };
  }
  getDebugApi() {
    const p = this.p;
    return {
      physics: p,
      getState: () => ({
        kind: p.kind,
        stage: p.stage,
        elapsed: p.elapsed,
        playing: p.playing,
        complete: p.complete,
        fault: p.fault,
        micro: this.micro,
        particles: this.particles.mesh.visible ? this.particles.mesh.count : 0,
        ...(p.kind === 'water-adhesion'
          ? { force: p.force, contact: p.contact, film: p.film, plateTravel: p.plateTravel }
          : p.kind === 'lead-cohesion'
            ? { loaded: p.loaded, bonded: p.bonded, lap: p.lap, lift: p.slugLift }
            : { gas: p.gasMix, liquid: p.liquidMix, solid: p.solidMix, open: p.open }),
      }),
    };
  }
  dispose() {
    this.detail?.dispose();
    this.detail = undefined;
    this.particles.dispose();
    this.lastSVG = this.draw = this.updateModel = undefined;
    super.dispose();
  }
}
