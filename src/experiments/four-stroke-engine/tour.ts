import * as T from 'three';
import type {
  CameraPose,
  ExperimentIntroduction,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
} from '../../core/types';

const shots = [
  [0, '整车', '这辆车的汽油机藏在哪里？按「开始」透过车身观察。'],
  [2.5, '透视车身', '车身变透明了。前轮之间、发动机舱内的金属组件就是发动机。'],
  [5.3, '发动机', '靠近发动机，观察包围气缸的机体。里面的活塞怎样带动同一根轴？'],
  [7.5, '透视机体', '透过外壳，可以看到活塞通过连杆连接到下方的曲轴。'],
  [10, '直列四缸', '四个气缸排成一列。1、4 缸活塞同向运动，2、3 缸与它们反向运动。'],
  [13, '聚焦单缸', '只看 1 号缸。移开前半片缸壁，观察活塞、连杆和曲柄如何联动。'],
  [15, '剖开看四冲程', '进入单缸剖面。'],
] as const;
const duration = shots[shots.length - 1][0];
const { smoothstep, lerp, clamp } = T.MathUtils;
export const tourStages = shots.map(([, label], index) => ({ index, label }));
const ticksPerSecond = 1200;

// One clock drives the lens, visibility and crank. Scrubbing is reversible,
// including over a full two-revolution working cycle.
export class TourClock implements ExperimentIntroduction {
  readonly stages = tourStages;
  private ticks = 0;
  private fraction = 0;
  playing = false;
  revision = 0;
  get time() {
    return this.ticks / ticksPerSecond;
  }
  get active() {
    return this.time < duration;
  }
  get progress() {
    return this.time / duration;
  }
  get index() {
    let i = 0;
    while (i < shots.length - 1 && this.time >= shots[i + 1][0] - 0.55) i++;
    return Math.min(i, shots.length - 2);
  }
  get angle() {
    return 720 * clamp((this.time - 5.3) / 7.7, 0, 1);
  }
  seek(progress: number) {
    if (!Number.isFinite(progress)) return;
    this.ticks = Math.round(clamp(progress, 0, 1) * duration * ticksPerSecond);
    this.fraction = 0;
    this.playing = false;
    this.revision++;
  }
  goTo(i: number) {
    if (shots[i]) this.seek(shots[i][0] / duration);
  }
  step() {
    this.goTo(this.index + 1);
  }
  advance(dt: number, speed: number) {
    if (!this.playing || !this.active || dt <= 0) return false;
    const total = this.fraction + dt * ticksPerSecond * speed;
    const delta = Math.floor(total + 1e-9);
    this.fraction = total - delta;
    this.ticks = Math.min(duration * ticksPerSecond, this.ticks + delta);
    return delta > 0;
  }
  telemetry(speed: number, active: boolean): ExperimentTelemetry {
    const i = this.index;
    return {
      playing: this.playing,
      simSpeed: speed,
      switchClosed: false,
      activeStage: i,
      caption: this.playing && i === 0 ? '从整车开始，在前轮之间寻找发动机。' : shots[i][2],
      showPoleBadges: false,
      hasActiveVisuals: active,
      pills: [
        { text: '整车导览', dotClass: 'on-current' },
        { text: shots[i][1], dotClass: '' },
        { text: i < 2 ? '前置发动机' : i < 5 ? '直列四缸' : '1 号缸', dotClass: '' },
      ],
      actionStates: { tour: { label: '直接看单缸', active: false } },
    };
  }
}

// Preserve the original material state (including transparent smoke glass).
// A hidden casing must neither write depth nor cast a floating shadow.
class Layer {
  private readonly surfaces: {
    mesh: T.Mesh;
    material: T.MeshStandardMaterial;
    alpha: number;
    transparent: boolean;
    write: boolean;
    cast: boolean;
  }[] = [];
  private last = -1;
  add(root: T.Object3D, isolate = true) {
    root.traverse((o) => {
      if (!(o instanceof T.Mesh) || !(o.material instanceof T.MeshStandardMaterial)) return;
      const m = isolate ? o.material.clone() : o.material;
      if (isolate) {
        o.material = m;
        o.castShadow = !m.transparent;
        o.receiveShadow = true;
        if (m.name.startsWith('engine_')) m.envMapIntensity = 1.35;
      }
      this.surfaces.push({
        mesh: o,
        material: m,
        alpha: m.opacity,
        transparent: m.transparent,
        write: m.depthWrite,
        cast: o.castShadow,
      });
    });
  }
  opacity(a: number) {
    if (a === this.last) return;
    this.last = a;
    for (const s of this.surfaces) {
      const m = s.material;
      const translucent = a < 0.999 || s.transparent;
      if (m.transparent !== translucent) {
        m.transparent = translucent;
        m.needsUpdate = true;
      }
      m.depthWrite = s.write && a >= 0.999;
      m.opacity = s.alpha * a;
      s.mesh.castShadow = s.cast && a > 0.72;
      s.mesh.visible = a > 0.001;
    }
  }
}

// All lengths below are in metres. At the handover, the 45 mm crank is
// scaled to 18 mm and the 135 mm rod to 54 mm, matching the cutaway exactly.
export class EngineTour extends TourClock {
  private readonly car = new Layer();
  private readonly casing = new Layer();
  private readonly neighbours = new Layer();
  private readonly frontWall = new Layer();
  private readonly section: T.Object3D;
  private readonly seated: T.Vector3;
  private readonly first = new Layer();
  private readonly teaching = new Layer();
  private readonly cylinders: { rod: T.Object3D; piston: T.Object3D; liner: T.Object3D; sign: number }[];
  private readonly shafts: T.Object3D[];
  private readonly alternator: T.Object3D;
  private lastDraw = -1;
  private lastRevision = -1;
  private lastLabel = -1;
  private handover = false;
  private target = new T.Vector3();
  private focus = new T.Vector3();
  private readonly up = new T.Vector3(0, 1, 0);
  private engineLabels: LabelDef[] = [{ id: 'engine', text: '发动机', pos: new T.Vector3(), type: 'part' }];
  private numberLabels: LabelDef[] = Array.from({ length: 4 }, (_, i) => ({
    id: 'c' + i,
    text: i + 1 + ' 号缸',
    pos: new T.Vector3(),
    type: 'part',
  }));
  private readonly pose: { pos: [number, number, number]; target: [number, number, number] } = {
    pos: [0, 0, 0],
    target: [0, 0, 0],
  };
  private readonly startCam = new T.Vector3();
  private readonly pathCam = new T.Vector3();
  private readonly resumeOrbit = new T.Spherical();
  private readonly orbit = new T.Spherical();
  private resumeTime = -1;
  private readonly accent = new T.DirectionalLight(0xffefda, 1.12);

  constructor(
    private ctx: StageHostContext,
    private root: T.Group,
    private bench: T.Group,
    private overview: CameraPose,
    private labels: LabelDef[],
  ) {
    super();
    const part = (name: string) => {
      const node = root.getObjectByName(name);
      if (!node) throw new Error('Missing tour part ' + name);
      return node;
    };
    this.section = part('moving_section_window');
    this.seated = this.section.position.clone();
    this.shafts = [
      'moving_engine_crank',
      'moving_engine_throw_1',
      'moving_accessory_damper',
      'moving_accessory_pump',
    ].map(part);
    this.alternator = part('moving_accessory_alt');
    this.cylinders = Array.from({ length: 4 }, (_, i) => ({
      rod: part('moving_engine_rod_' + (i + 1)),
      piston: part('moving_engine_piston_' + (i + 1)),
      liner: part('shared_engine_liner_' + (i + 1)),
      sign: i === 0 || i === 3 ? 1 : -1,
    }));
    for (const node of root.children) {
      const layer =
        node === this.section
          ? this.frontWall
          : node.name.startsWith('realistic_car_')
            ? this.car
            : node.name.startsWith('realistic_engine_') || node.name.startsWith('moving_accessory_')
              ? this.casing
              : node.name.endsWith('_1')
                ? this.first
                : this.neighbours;
      layer.add(node);
    }
    this.accent.position.set(-0.38, 0.65, 0.42);
    ctx.scene.add(root, this.accent);
    this.startCam.fromArray(overview.pos);
    this.pathCam.copy(this.startCam);
  }

  private moveMechanism(yaw: number) {
    const theta = (this.angle * Math.PI) / 180;
    for (const shaft of this.shafts) shaft.rotation.x = theta;
    // Equal belt speed at the pitch circles of the open (uncrossed) drive.
    this.alternator.rotation.x = theta * (55 / 32);
    for (const { rod, piston, liner, sign } of this.cylinders) {
      const offset = sign * 0.045 * Math.sin(theta);
      rod.position.y = 0.32 + sign * 0.045 * Math.cos(theta);
      rod.position.z = 1.32 + offset;
      rod.rotation.x = -Math.asin(offset / 0.135);
      piston.position.y = rod.position.y + Math.sqrt(0.135 ** 2 - offset ** 2);
      // Rotate only the cut plane of the concentric sleeve into the line of sight.
      liner.rotation.y = -yaw;
    }
  }

  draw() {
    if (this.lastRevision === this.revision && this.lastDraw === this.time) return false;
    const t = this.time;
    const seek = this.lastRevision !== this.revision;
    if (
      !seek &&
      this.playing &&
      this.lastDraw >= 0 &&
      this.startCam.distanceToSquared(this.ctx.camera.position) > 1e-7
    ) {
      // Orbit back around the subject, even when resuming from the opposite side.
      this.resumeOrbit.setFromVector3(this.focus.subVectors(this.ctx.camera.position, this.target));
      this.resumeTime = t;
    }
    if (seek) this.resumeTime = -1;
    this.lastRevision = this.revision;
    this.lastDraw = t;

    const reveal = smoothstep(t, 0.75, 2.42);
    const close = smoothstep(t, 2.9, 5.25);
    // Pass the drive side while the casing is still opaque, then expose
    // the shared crankshaft. The normal front stop stays at 5.3 seconds.
    const swing = smoothstep(t, 5.3, 6.92) * (1 - smoothstep(t, 7.02, 9.8));
    const open = smoothstep(t, 6.55, 7.48);
    const row = smoothstep(t, 7.9, 9.8);
    const select = smoothstep(t, 10.6, 12.95);
    const match = smoothstep(t, 13.35, 14.8);
    const hand = smoothstep(t, 13.96, 14.86);
    const yaw = -0.94 + 0.18 * reveal + 0.34 * close + 0.42 * row + 0.99 * swing + Math.PI * 0.5 * select;
    const scale = 0.076 + 0.27 * close + 0.054 * row;
    // Track a point on the car as it turns, keeping the chosen cylinder in frame.
    const x = -0.144 * select;
    const z = 1.32 * (0.28 * reveal + 0.72 * close * (2 - close));
    const base = lerp(-0.0036, 0.06 - 0.32 * 0.4, close);
    this.root.scale.setScalar(scale);
    this.root.rotation.y = yaw;
    this.focus.set(x, 0, z).applyQuaternion(this.root.quaternion);
    this.root.position.set(-scale * this.focus.x, base, -scale * this.focus.z);
    this.moveMechanism(yaw);

    this.car.opacity((1 - 0.86 * reveal) * (1 - smoothstep(t, 3, 4.5)));
    this.casing.opacity((1 - 0.925 * open) * (1 - row));
    this.neighbours.opacity(1 - smoothstep(t, 10.6, 12.35));
    // Lift the cut half forward beyond the outer radius (46 mm) before
    // translating across the open section. Both moves reverse on rewind.
    const lift = smoothstep(t, 12.96, 13.42);
    const remove = smoothstep(t, 13.42, 14.28);
    this.section.rotation.y = -yaw;
    this.section.position
      .copy(this.seated)
      .add(this.focus.set(0.153 * remove, 0, 0.063 * lift).applyAxisAngle(this.up, -yaw));
    this.frontWall.opacity(0.7 * smoothstep(t, 11.76, 12.78) * (1 - smoothstep(t, 13.8, 14.33)));
    this.first.opacity(1 - hand);
    this.root.visible = hand < 1;
    this.accent.visible = this.root.visible;
    this.accent.intensity = (1 - hand) * (1.12 + 0.26 * open + 0.26 * close * (1 - open));
    this.bench.visible = hand > 0;
    if (hand > 0 && !this.handover) {
      // Snapshot only after the studio and the physical mechanism have been mounted.
      this.teaching.add(this.bench, false);
      this.handover = true;
    }
    if (this.handover) this.teaching.opacity(hand);
    const height = lerp(0.052, 0.098, close) + 0.014 * row;
    const length = 0.5 - 0.033 * reveal + 0.105 * close - 0.157 * row - 0.057 * select;
    const elevation =
      0.3 + 0.16 * reveal - 0.14 * close - 0.18 * row - 0.045 * select + 0.235 * swing * (1 - open);
    this.target.set(0, height, 0);
    this.pathCam.set(0, height + length * Math.sin(elevation), length * Math.cos(elevation));
    this.pathCam.lerp(this.focus.fromArray(this.overview.pos), match);
    this.target.lerp(this.focus.fromArray(this.overview.target), match);
    if (this.resumeTime >= 0) {
      const u = smoothstep(t, this.resumeTime, Math.min(duration, this.resumeTime + 0.85));
      const a = this.resumeOrbit;
      const b = this.orbit.setFromVector3(this.pathCam.sub(this.target));
      const angle = b.theta - a.theta;
      this.pathCam
        .setFromSphericalCoords(
          lerp(a.radius, b.radius, u),
          lerp(a.phi, b.phi, u),
          a.theta + u * Math.atan2(Math.sin(angle), Math.cos(angle)),
        )
        .add(this.target);
      if (u === 1) this.resumeTime = -1;
    }
    this.startCam.copy(this.pathCam);
    this.pathCam.toArray(this.pose.pos);
    this.target.toArray(this.pose.target);
    this.ctx.setSceneView(this.pose, hand);
    this.ctx.invalidateShadows();

    const labelMode = !this.active
      ? 4
      : t >= 1.8 && t < 4.5
        ? 1
        : t >= 7.1 && t < 11.3
          ? 2
          : t >= 11.3 && t < 13.7
            ? 3
            : 0;
    this.root.updateMatrix();
    this.engineLabels[0].pos.set(0, 0.94, 1.32).applyMatrix4(this.root.matrix);
    for (let i = 0; i < 4; i++)
      this.numberLabels[i].pos.set((i - 1.5) * 0.096, 0.582, 1.32).applyMatrix4(this.root.matrix);
    if (labelMode !== this.lastLabel) {
      this.lastLabel = labelMode;
      this.ctx.setLabels(
        labelMode === 1
          ? this.engineLabels
          : labelMode === 2
            ? this.numberLabels
            : labelMode === 3
              ? [this.numberLabels[0]]
              : labelMode === 4
                ? this.labels
                : [],
      );
    }
    return true;
  }

  dispose() {
    this.root.removeFromParent();
    this.accent.removeFromParent();
    this.accent.dispose();
    this.ctx.disposeGltf(this.root);
  }
}
