import type { ExperimentModule, StageHostContext, VisualSyncOptions } from '../../core/types';
import { AmpereForceAudio } from '../ampere-force/audio';
import { MeterMovement } from '../meter-movement';
import { Circuit } from './physics';
import type { Lesson } from './lessons';
import { Bench } from './bench';
import { Wiring } from './wiring';
import { ReadingPractice } from './reading';
import { Observations } from './records';
import { meta, telemetry } from './meta';
import { textbook } from './textbook';
import { diagram } from './symbols';

class Audio extends AmpereForceAudio {
  private buzzer?: OscillatorNode;
  buzz(on: boolean) {
    if (on && this.enabled && this.ctx && this.masterGain) {
      if (this.buzzer) return;
      const voice = (this.buzzer = this.ctx.createOscillator()),
        vol = this.ctx.createGain();
      voice.frequency.value = 650;
      voice.type = 'triangle';
      vol.gain.value = 0.075;
      voice.connect(vol).connect(this.masterGain);
      voice.start();
    } else if (this.buzzer) {
      this.buzzer.stop();
      this.buzzer.disconnect();
      this.buzzer = undefined;
    }
  }
}
export class CircuitExperiment implements ExperimentModule {
  readonly meta;
  readonly observations?: Observations;
  private readonly p: Circuit;
  private readonly audio = new Audio();
  private ctx?: StageHostContext;
  private bench?: Bench;
  private wiring?: Wiring;
  private reading?: ReadingPractice;
  private magnified = false;
  get controlWarning() {
    const p = this.p;
    const wire = this.wiring?.message ?? '';
    if (this.message) return this.message;
    if (wire.includes('请先拆')) return wire;
    return p.result.short || p.backwards || p.overload || (p.custom && p.switchClosed && p.steady)
      ? p.issue : '';
  }
  get practiceMode() {
    return !!this.reading?.active;
  }
  private movement?: MeterMovement;
  private active = false;
  private loading = false;
  private disposed = false;
  private message = '';
  private diagramRevision = -1;
  private lastDiagram?: SVGSVGElement;
  get separateView() {
    return !!this.movement?.visible && !this.loading;
  }
  constructor(id: Lesson) {
    this.p = new Circuit(id);
    this.meta = meta(this.p);
    if (this.p.hasA || this.p.hasV) this.observations = new Observations(this.p);
  }
  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const model = await ctx.loadGltf(this.meta.modelUrl);
    this.bench = new Bench(ctx, model, this.p);
    this.wiring = new Wiring(this.p, () => ctx.requestRender(3));
    if (this.p.meterLesson) this.reading = new ReadingPractice(this.p);
    if (this.p.meterLesson) this.movement = new MeterMovement(ctx, this.p.hasA ? 'A' : 'V');
    ctx.requestRender(8);
  }
  updatePhysics(dt: number) {
    return this.p.update(dt);
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    const p = this.p;
    this.reading?.sync();
    this.audio.buzz(p.playing && p.load === 'buzzer' && p.energised);
    const moved = this.movement?.sync(
      p.hasA ? p.a : p.v,
      p.hasA ? p.aRange : p.vRange,
      p.hasA ? p.ammeter.deflection : p.voltmeter.deflection,
      opts.showCurrent,
    );
    this.active = !!this.bench?.sync(opts) || !!moved;
    if (this.wiring?.active && this.bench && this.ctx) this.wiring.update(this.bench.l, this.ctx.camera);
    return this.active;
  }
  syncDiagram(svg: SVGSVGElement) {
    if (this.separateView) {
      this.movement?.syncDiagram(svg);
      this.diagramRevision = -1;
      return;
    }
    if (!this.bench) return;
    if (this.lastDiagram !== svg || this.p.revision !== this.diagramRevision || !svg.firstChild) {
      svg.innerHTML = this.p.custom ? diagram(this.p, this.bench.l) : textbook(this.p);
      this.diagramRevision = this.p.revision;
      this.lastDiagram = svg;
    }
  }
  getTelemetry() {
    const notice = this.separateView
      ? this.movement!.caption
      : this.loading
        ? '正在加载表头剖面…'
        : this.message || this.wiring?.message || '';
    const t = telemetry(this.p, this.active, this.separateView, notice);
    t.actionStates!.wiring = {
      label: this.wiring?.active ? '结束接线' : '接线',
      active: !!this.wiring?.active,
    };
    if (this.practiceMode) {
      t.pills[1].text = '请读表';
      t.pills[2].text = '估读';
    }
    t.actionStates!.practice = {
      label: this.practiceMode ? '退出练习' : '读数练习',
      active: this.practiceMode,
    };
    t.actionStates!.spring = { label: this.magnified ? '表头全景' : '动圈特写', active: this.magnified };
    return t;
  }
  private async expose(show: boolean) {
    const meter = this.movement;
    if (!meter || !this.ctx) return;
    this.loading = show;
    this.magnified = false;
    this.reading?.hide();
    this.wiring?.set(false);
    try {
      await meter.setVisible(show);
      if (this.disposed || show !== meter.visible) return;
      this.loading = false;
      this.ctx.setSceneView(show ? meter.pose : this.meta.cameraPresets[0], show ? 0 : 1);
      this.bench?.setVisible(!show);
      if (show) this.ctx.setLabels(meter.labels);
    } catch {
      if (this.disposed) return;
      this.loading = false;
      await meter.setVisible(false);
      this.message = '表头剖面未能加载，可再次点「内部结构」重试。';
      this.ctx.requestRender(4);
    }
  }
  triggerAction(id: string) {
    this.message = '';
    if (id === 'spring' && this.separateView) {
      this.magnified = !this.magnified;
      this.ctx?.setLabels(this.magnified ? this.movement!.labels.slice(1, 4) : this.movement!.labels);
      this.ctx?.setSceneView(
        this.magnified ? { pos: [0.019, 0.182, 0.1], target: [0, 0.054, 0.032] } : this.movement!.pose,
        0,
      );
      return;
    }
    if (id === 'practice') {
      this.wiring?.set(false);
      this.reading?.toggle();
      return;
    }
    if (id === 'inside') {
      void this.expose(!this.movement?.visible);
      return;
    }
    if (id === 'wiring') {
      if (this.separateView) return;
      this.reading?.hide();
      this.wiring?.set(!this.wiring.active);
      return;
    }
    if (this.wiring?.active) this.wiring.set(false);
    if (
      this.p.custom &&
      (id === 'point' ||
        id === 'mode' ||
        id === 'pair' ||
        id === 'graphite' ||
        id === 'heat' ||
        id === 'baseline' ||
        (id === 'variant' && this.p.id === 'circuit-states'))
    ) {
      this.message = '当前是自主接线。请在「接线」中恢复示范接线后切换。';
      return;
    }
    if (this.p.custom && id === 'rated') {
      this.message = '请先在「接线」中恢复示范接线，再自动调至额定电压。';
      return;
    }
    this.p.action(id);
    this.audio.playFlipThud(this.p.speed);
    this.ctx?.requestRender(5);
  }
  togglePlay() {
    this.setPlaying(!this.p.playing);
  }
  setPlaying(playing: boolean) {
    if (playing && !this.p.switchClosed) this.toggleSwitch();
    else this.p.playing = playing;
  }
  toggleSwitch() {
    if (this.wiring?.active) this.wiring.set(false);
    this.message = '';
    this.p.setSwitch(!this.p.switchClosed);
    this.audio.playFlipThud(this.p.speed);
    this.ctx?.requestRender(4);
  }
  setSliderValue(_id: string, value: number) {
    this.p.setSlide(value / 100);
  }
  setFault(id: string) {
    this.wiring?.set(false);
    this.p.setFault(id);
  }
  setSpeed(n: number) {
    if (Number.isFinite(n)) this.p.speed = Math.min(2, Math.max(0.05, n));
  }
  triggerSingleStep() {
    this.wiring?.set(false);
    this.p.step();
  }
  reset() {
    this.reading?.hide();
    this.wiring?.set(false);
    this.message = '';
    if (this.movement?.visible) void this.expose(false);
    this.p.reset();
    this.diagramRevision = -1;
    this.ctx?.requestRender(4);
  }
  onComponentClick(id: string) {
    if (this.separateView) return;
    if (this.wiring?.active) {
      if (id.startsWith('lead-')) this.wiring.remove(Number(id.slice(5)));
      return;
    }
    if (id === 'switch') this.toggleSwitch();
    if (id === 'side1' || id === 'side2') this.triggerAction(id);
    if (id === 'sample') this.triggerAction('variant');
    if (id === 'meter' && this.movement) this.triggerAction('inside');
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
  getComponentFocusPose() {
    return null;
  }
  setHighlightedComponent() {}
  getDebugApi() {
    return {
      getCircuit: () => ({
        id: this.p.id,
        steady: this.p.steady,
        closed: this.p.switchClosed,
        wires: this.p.wires,
        ports: this.bench?.l.posts,
        current: this.p.a,
        voltage: this.p.v,
        deflection: [this.p.ammeter.deflection, this.p.voltmeter.deflection],
        slide: this.p.slide,
        inside: this.separateView,
        variant: this.p.variant,
        point: this.p.point,
        issue: this.p.issue,
        active: this.active,
        result: this.p.result,
      }),
      getTelemetry: () => this.getTelemetry(),
    };
  }
  dispose() {
    this.disposed = true;
    this.audio.buzz(false);
    this.audio.dispose();
    this.wiring?.dispose();
    this.reading?.dispose();
    this.movement?.dispose();
    this.bench?.dispose();
    this.ctx?.setDragHandle(null);
    this.ctx?.setPickableMeshes([], () => null);
  }
}
