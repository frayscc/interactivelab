import * as T from 'three';
import type {
  ExperimentMeta,
  ExperimentTelemetry,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { createSleekChevronGeometry, createSparkTexture } from '../../core/OverlayPrimitives';
import { ThermalBench, label, material } from '../thermal/bench';
import { Cycle, chamber, strokes } from './physics';
import { drawEngine } from './diagram';
import { EngineTour } from './tour';

function description(pair: boolean): ExperimentMeta {
  const id = pair ? 'engine-comparison' : 'four-stroke-engine';
  const head = pair ? -0.063 : 0;
  return {
    id,
    title: pair ? '汽油机与柴油机' : '四冲程汽油机',
    grade: '初中物理',
    chapter: '内能的利用',
    subtitle: '转动曲轴，观察气门、活塞和连杆的一次完整循环',
    modelUrl: './models/' + id + '.glb',
    defaultSpeed: 1,
    overviewBounds: [0.18, 0.92],
    stages: strokes.map((label, index) => ({ label, index })),
    switchLabels: ['外力带转', '正常供油'],
    extraActions: pair ? [] : [{ id: 'tour', label: '整车导览', title: '切换整车导览和单缸剖面' }],
    extraSliders: [
      {
        id: 'angle',
        label: '曲轴转角',
        min: 0,
        max: 719.9,
        step: 0.1,
        value: 0,
        title: '拖动时暂停，可观察压缩末期',
      },
    ],
    cameraPresets: [
      { id: 'overview', label: '全景', pos: [0.072, 0.203, 0.515], target: [0, 0.112, 0] },
      { id: 'front', label: '正视', pos: [0, 0.121, 0.461], target: [0, 0.121, 0] },
      {
        id: 'head',
        label: pair ? '点火对比' : '气门',
        pos: [0, 0.155, pair ? 0.296 : 0.208],
        target: [0, 0.154, 0],
      },
      { id: 'link', label: '曲柄连杆', pos: [head - 0.028, 0.095, 0.178], target: [head, 0.084, 0] },
      { id: 'back', label: '飞轮', pos: [head + 0.143, 0.127, -0.203], target: [head, 0.073, -0.023] },
    ],
    pipTargets: [
      {
        id: 'plug',
        tabLabel: '火花塞',
        title: '压缩末期 · 电火花',
        zoom: '3.4×',
        pos: [head, 0.134, 0.084],
        target: [head, 0.141, 0],
      },
      ...(pair
        ? [
            {
              id: 'jet',
              tabLabel: '喷油嘴',
              title: '压缩末期 · 喷入柴油',
              zoom: '3.4×',
              pos: [0.063, 0.132, 0.084],
              target: [0.063, 0.141, 0],
            } as const,
          ]
        : []),
      {
        id: 'pin',
        tabLabel: '连杆',
        title: '活塞销与曲柄销',
        zoom: '2.1×',
        pos: [head, 0.092, 0.158],
        target: [head, 0.092, 0],
      },
    ],
  };
}

const ports = [0x299ae6, 0xa26221, 0xfe540c, 0x667684];
const gases = [0x54b8fc, 0xffb040, 0xff5e20, 0x959ead];
const rigMatrix = new T.Matrix4();

/** Markers are cutaway annotations, never baked surfaces. */
function flowMarkers(ctx: StageHostContext, x: number, deck: number, diesel: boolean) {
  const mat = new T.MeshBasicMaterial({ depthTest: false, toneMapped: false });
  const arrows = new T.InstancedMesh(createSleekChevronGeometry(0.006, 0.0024), mat, 6);
  arrows.frustumCulled = false;
  arrows.renderOrder = 11;
  const sparkle = new T.Sprite(
    new T.SpriteMaterial({
      map: createSparkTexture(),
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: T.AdditiveBlending,
      color: diesel ? 0xffb044 : 0x76caff,
    }),
  );
  sparkle.position.set(x / 1000, (deck - 2) / 1000, 0.001);
  sparkle.scale.setScalar(0.018);
  sparkle.renderOrder = 13;
  // The injector fan stays in the actual 2–4 mm clearance volume at TDC.
  const drops = new T.BufferAttribute(new Float32Array(diesel ? 180 : 0), 3);
  const plume = new T.Points(
    new T.BufferGeometry().setAttribute('position', drops),
    new T.PointsMaterial({
      color: 0xffad28,
      size: 0.0017,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  plume.frustumCulled = false;
  plume.renderOrder = 12;
  arrows.visible = sparkle.visible = plume.visible = false;
  ctx.scene.add(arrows, sparkle, plume);
  return {
    draw(p: Cycle, show: boolean) {
      const intake = p.stage === 0;
      const vent = p.stage === 3;
      const spray = diesel && p.injecting;
      sparkle.visible = !diesel && p.spark;
      plume.visible = spray;
      if (spray) {
        const spread = Math.min(1, (p.degrees - 345) / 4);
        const depth = chamber(true) + p.travel - 0.38;
        for (let i = 0; i < drops.count; i++) {
          const t = ((i * 0.618 + p.degrees / 9) % 1) * spread;
          const offset = (i % 2 ? 1 : -1) * (2 + (i % 11));
          drops.setXYZ(i, (x + t * offset) / 1000, (deck - 0.18 - t * depth) / 1000, 0.001);
        }
        drops.needsUpdate = true;
      }
      arrows.visible = show && p.lift > 0.03 && (intake || vent || p.burning);
      if (!arrows.visible) return;
      arrows.count = intake || vent ? 5 : 3;
      mat.color.setHex(ports[p.stage]);
      for (let i = 0; i < arrows.count; i++) {
        const t = (i / arrows.count + 2 * p.phase) % 1;
        if (intake || vent) {
          const u = intake ? t : 1 - t;
          const bend = Math.max(0, (u - 0.66) / 0.34);
          const dx = (intake ? -1 : 1) * (12 + 40 * Math.max(0, 1 - u / 0.66));
          rigMatrix.makeRotationZ(bend > 0 ? (intake ? Math.PI : 0) : -Math.PI / 2);
          rigMatrix.setPosition(
            (x + dx) / 1000,
            (deck + 8 - bend * (9 + Math.min(8, p.travel))) / 1000,
            0.014,
          );
        } else {
          rigMatrix.makeRotationZ(Math.PI);
          rigMatrix.setPosition((x + (i - 1) * 10) / 1000, (deck - 5 - p.travel * 0.62) / 1000, 0.022);
        }
        arrows.setMatrixAt(i, rigMatrix);
      }
      arrows.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      plume.removeFromParent();
      plume.geometry.dispose();
      plume.material.dispose();
      arrows.removeFromParent();
      arrows.dispose();
      arrows.geometry.dispose();
      mat.dispose();
      sparkle.removeFromParent();
      sparkle.material.map?.dispose();
      sparkle.material.dispose();
    },
  };
}

export class Engine extends ThermalBench {
  readonly meta: ExperimentMeta;
  private readonly p = new Cycle();
  private parts: ReturnType<Engine['cylinder']>[] = [];
  private readonly fill = new T.DirectionalLight(0xfff7ef, 0.78);
  private readonly pistonTag = label('活塞', 'link', 0, 0, 0);
  private readonly rodTag = label('连杆', 'link', 0, 0, 0);
  private last = -1;
  private lastFuel = false;
  private lastShow = false;
  private active = false;
  introduction?: EngineTour;
  constructor(
    private readonly pair: boolean,
    private guided = false,
  ) {
    super();
    this.meta = description(pair);
  }
  override async mount(ctx: StageHostContext) {
    await super.mount(ctx);
    if (this.guided && !this.pair) {
      try {
        const tour = await ctx.loadGltf('./models/four-stroke-engine-tour.glb');
        this.introduction = new EngineTour(ctx, tour, this.model!, this.meta.cameraPresets[0], this.labels);
      } catch (err) {
        // The original apparatus can still be used on an older asset deployment.
        console.warn('Vehicle introduction unavailable', err);
        this.meta.extraActions = [];
      }
    }
  }
  protected component(root: string) {
    if (root.endsWith('_gas')) return null;
    if (/(plug|injector|_in|_out|liner)/.test(root)) return 'head';
    if (/(_rod|_piston|_crank)/.test(root)) return 'link';
    return null;
  }
  protected setup(ctx: StageHostContext) {
    const x = this.pair ? -63 : 0;
    // Bring out the front faces inside the milled crankcase.
    this.fill.position.set(-0.25, 0.19, 1);
    ctx.scene.add(this.fill);
    this.parts.push(this.cylinder(ctx, false, x));
    if (this.pair) this.parts.push(this.cylinder(ctx, true, 63));
    return [
      label(this.pair ? '汽油机 · 火花塞' : '火花塞', 'head', x, 0, 184),
      label('进气门', 'head', x - 34, 0, 168),
      label('排气门', 'head', this.pair ? 97 : 34, 0, 168),
      this.pistonTag,
      this.rodTag,
      label('曲轴', 'link', x - 30, 0, 52),
      ...(this.pair ? [label('柴油机 · 喷油嘴', 'head', 63, 0, 180)] : [label('飞轮', 'back', 26, 42, 64)]),
    ];
  }
  private cylinder(ctx: StageHostContext, diesel: boolean, x: number) {
    const part = (id: string) => this.node('moving_' + (diesel ? 'd' : 'g') + '_' + id);
    const crank = part('crank'),
      rod = part('rod'),
      piston = part('piston'),
      gas = part('gas');
    const gasMat = material(gas);
    gasMat.transparent = true;
    const valves = ['in', 'out'].map((id) => {
      const valve = part(id),
        spring = part(id + '_spring'),
        origin = valve.position.y;
      return (lift: number) => {
        valve.position.y = origin - 0.001 * lift;
        spring.scale.y = 1 - lift / 14;
      };
    });
    const pistonHome = piston.position.y;
    const journal = rod.position.clone();
    const v = chamber(diesel);
    const overlay = flowMarkers(ctx, x, 142 + v, diesel);
    return {
      draw: (p: Cycle, show: boolean) => {
        if (!diesel) {
          this.pistonTag.pos.set((x - 29) / 1000, (p.pinZ + 6) / 1000, 0);
          this.rodTag.pos.set((x + p.crankX / 2 + 10) / 1000, (p.pinZ + p.crankZ) / 2000, 0);
        }
        crank.rotation.z = -p.radians;
        rod.position.x = journal.x + 0.001 * p.crankX;
        rod.position.y = journal.y + 0.001 * (p.crankZ - 78);
        rod.rotation.z = p.tilt;
        piston.position.y = pistonHome - 0.001 * p.travel;
        valves[0](p.inlet);
        valves[1](p.exhaust);
        gas.scale.y = 1 + p.travel / v;
        const hot = p.burning;
        gasMat.color.setHex(!p.firing ? gases[0] : diesel && p.stage === 0 ? 0xa6ddfa : gases[p.stage]);
        gasMat.opacity = hot ? 0.67 - 0.27 * p.phase : 0.37;
        gasMat.emissive.setHex(hot ? 0xff4808 : 0x116ab2);
        gasMat.emissiveIntensity = hot ? 1.15 - 0.94 * p.phase : 0.05;
        overlay.draw(p, show);
      },
      dispose: overlay.dispose,
    };
  }
  updatePhysics(dt: number) {
    const tour = this.introduction;
    if (tour?.active) {
      const changed = tour.advance(dt, this.p.speed);
      if (!tour.active) {
        // The cutaway inherits the playback state at the end of the guided zoom.
        this.p.playing = tour.playing;
        tour.playing = false;
      }
      return changed;
    }
    const before = this.p.stage;
    const moved = this.p.update(dt);
    if (before !== this.p.stage) this.audio.playContactTick(this.p.burning, this.p.speed);
    return moved;
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    const p = this.p;
    const tour = this.introduction;
    const moved = tour?.draw() ?? false;
    if (tour?.active) {
      if (this.last !== -1) {
        this.last = -1;
        for (const part of this.parts) part.draw(p, false);
      }
      return (this.active = moved);
    }
    this.active =
      moved || this.last !== p.degrees || this.lastFuel !== p.firing || this.lastShow !== opts.showCurrent;
    if (!this.active) return false;
    this.last = p.degrees;
    this.lastFuel = p.firing;
    this.lastShow = opts.showCurrent;
    for (const part of this.parts) part.draw(p, opts.showCurrent);
    this.ctx?.invalidateShadows();
    return true;
  }
  syncDiagram(svg: SVGSVGElement) {
    drawEngine(svg, this.p, this.pair);
  }
  getTelemetry(): ExperimentTelemetry {
    const p = this.p;
    if (this.introduction?.active) return this.introduction.telemetry(p.speed, this.active);
    return {
      actionStates: this.introduction ? { tour: { label: '整车导览', active: false } } : undefined,
      pills: [
        { text: strokes[p.stage] + '冲程', dotClass: p.burning ? 'on-contact' : 'on-current' },
        {
          text: p.inlet ? '进气门开' : p.exhaust ? '排气门开' : '两门关闭',
          dotClass: p.inlet || p.exhaust ? 'on-current' : '',
        },
        {
          text: !p.firing
            ? '停止供油'
            : this.pair && p.injecting
              ? '喷油 · 压燃'
              : p.spark
                ? '火花塞放电'
                : !p.phase
                  ? p.stage % 2
                    ? '下止点'
                    : '上止点'
                  : p.stage % 2
                    ? '活塞上行'
                    : '活塞下行',
          dotClass: p.spark ? 'on-contact' : '',
        },
      ],
      activeStage: p.stage,
      caption: p.caption(this.pair),
      playing: p.playing,
      switchClosed: p.firing,
      simSpeed: p.speed,
      showPoleBadges: false,
      hasActiveVisuals: this.active,
      sliderStates: { angle: { value: p.degrees, readout: Math.floor(p.degrees) + '°' } },
    };
  }
  triggerAction(id: string) {
    const tour = this.introduction;
    if (id !== 'tour' || !tour) return;
    this.p.reset();
    tour.seek(tour.active ? 1 : 0);
    this.ctx?.requestRender(5);
  }
  setPlaying(run: boolean) {
    if (this.introduction?.active) this.introduction.playing = run;
    else this.p.playing = run;
  }
  toggleSwitch() {
    if (!this.introduction?.active) this.p.firing = !this.p.firing;
  }
  triggerSingleStep() {
    if (this.introduction?.active) this.introduction.step();
    else this.p.step();
  }
  setSliderValue(id: string, v: number) {
    if (id === 'angle' && !this.introduction?.active) this.p.seek(v);
  }
  setSpeed(s: number) {
    this.p.speed = s;
  }
  reset() {
    if (this.introduction?.active) this.introduction.seek(0);
    this.p.reset();
  }
  getDebugApi() {
    const p = this.p;
    return {
      physics: p,
      getState: () => ({
        angle: p.degrees,
        stage: p.stage,
        firing: p.firing,
        playing: this.introduction?.active ? this.introduction.playing : p.playing,
        tour: this.introduction?.active
          ? {
              index: this.introduction.index,
              seconds: this.introduction.time,
              angle: this.introduction.angle,
            }
          : null,
        spark: p.spark,
        injecting: this.pair && p.injecting,
        pinZ: p.pinZ,
        inlet: p.inlet,
        exhaust: p.exhaust,
      }),
    };
  }
  dispose() {
    this.introduction?.dispose();
    this.introduction = undefined;
    this.fill.removeFromParent();
    this.fill.dispose();
    for (const part of this.parts) part.dispose();
    this.parts = [];
    super.dispose();
  }
}
export const createFourStrokeEngineExperiment = () => new Engine(false, true);
