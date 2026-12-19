import * as T from 'three';
import type { VisualSyncOptions } from '../../core/types';
import { createSleekChevronGeometry } from '../../core/OverlayPrimitives';
import { s2t } from '../ampere-force/topology';
import { AXIS, externalField, type Direction, type FieldId, type MagneticPhysics } from './physics';

type Point = [number, number, number];
const pts = (...list: Point[]) => list.map((p) => s2t(...p));
function cubic(a: Point, b: Point, c: Point, d: Point) {
  return new T.CubicBezierCurve3(
    ...(pts(a, b, c, d) as [T.Vector3, T.Vector3, T.Vector3, T.Vector3]),
  ).getPoints(28);
}

// Follow CAD centrelines to both cell tabs. The active wire / helix below
// is sampled separately so its pitch, endpoint and reversal remain exact.
function leads(id: FieldId, schematic: boolean) {
  const sol = id !== 'oersted';
  const [y, z] = sol ? AXIS[id] : [0, 0];
  const py = y - 17.5;
  if (schematic) {
    return [
      sol
        ? pts(
            [-87.5, -51, 27],
            [-113, -51, 27],
            [-113, y, 27],
            [-92, y, 27],
            [-92, y, z - 28.4],
            [-76, y, z - 28.4],
            [-76, y, z - 20.5],
          )
        : pts(
            [-87.5, -51, 27],
            [-106, -51, 27],
            [-106, -10, 27],
            [-40, -10, 27],
            [-40, -38, 27],
            [-40, -38, 47.5],
            [0, -38, 47.5],
            [0, -24, 52],
          ),
      sol
        ? pts(
            [76, y, z - 20.5],
            [76, y, z - 28.4],
            [92, y, z - 28.4],
            [92, y, 27],
            [113, y, 27],
            [113, -64, 27],
            [88, -64, 27],
          )
        : pts([0, 48, 52], [0, 62, 47.5], [110, 62, 47.5], [110, 62, 27], [110, -64, 27], [88, -64, 27]),
      pts([88, -64, 27], [46, -64, 27], [46, -68, 27], [-50, -68, 27], [-50, -51, 27], [-72.5, -51, 27]),
    ];
  }
  return [
    [
      ...pts([-86.8, -73.3, 22.4], [-86.8, -83, 17.6]),
      ...(sol
        ? [
            ...cubic([-93.8, -83, 17.6], [-114, -83, 17.6], [-117, -68, 14.25], [-117, -54, 14.25]),
            ...cubic([-117, -54, 14.25], [-117, -33, 14.25], [-121, py, 26.5], [-99, py, 26.5]),
            ...pts(
              [-92, py, 26.5],
              [-92, py, 19.5],
              [-92, y, 19.5],
              [-92, y, z - 28.4],
              [-76, y, z - 28.4],
              [-76, y, z - 20.5],
            ),
          ]
        : [
            ...cubic([-93.8, -83, 17.6], [-124, -83, 17.6], [-121, -10, 15], [-83, -10, 15]),
            ...cubic([-83, -10, 15], [-46, -10, 15], [-42, -38, 47.5], [-7, -38, 47.5]),
            ...pts([0, -38, 47.5], [0, -31, 47.5], [0, -24, 52]),
          ]),
    ],
    [
      ...(sol
        ? [
            ...pts(
              [76, y, z - 20.5],
              [76, y, z - 28.4],
              [92, y, z - 28.4],
              [92, y, 19.5],
              [92, py, 19.5],
              [92, py, 26.5],
            ),
            ...cubic([99, py, 26.5], [113, py, 26.5], [118, py - 8, 14.25], [118, py - 17, 14.25]),
            ...cubic([118, py - 17, 14.25], [118, -49, 14.25], [115, -55.5, 25.7], [95, -55.5, 25.7]),
          ]
        : [
            ...pts([0, 48, 52], [0, 55, 47.5], [0, 62, 47.5]),
            ...cubic([7, 62, 47.5], [46, 62, 47.5], [100, 54, 14.25], [111, 17, 14.25]),
            ...cubic([111, 17, 14.25], [120, -14, 14.25], [126, -55.5, 25.7], [95, -55.5, 25.7]),
          ]),
      ...pts([88, -55.5, 25.7], [88, -64, 27]),
    ],
    [
      ...pts([88, -64, 27], [68, -64, 27], [61.5, -64, 25.7]),
      ...cubic([-24, -79, 14.25], [16, -79, 14.25], [34, -64, 25.7], [54.5, -64, 25.7]).reverse(),
      ...cubic([-66.2, -83, 17.6], [-50, -83, 17.6], [-47, -79, 14.25], [-24, -79, 14.25]).reverse(),
      ...pts([-73.2, -83, 17.6], [-73.2, -73.3, 22.4]),
    ],
  ];
}

export function helix(id: Exclude<FieldId, 'oersted'>, winding: Direction) {
  const [y, z] = AXIS[id];
  return Array.from({ length: 241 }, (_, i) => {
    const a = (i * Math.PI) / 12;
    return s2t(-76 + (152 * i) / 240, y + winding * 20.5 * Math.sin(a), z - 20.5 * Math.cos(a));
  });
}

// Trace backwards from the midplane, then reflect. Both halves are tangent
// to the same external field that the magnetic needles sample.
function loop(radius: number, cy: number, z: number) {
  let x = 0,
    y = radius;
  const left = [],
    right = [];
  for (let i = 0; i < 155; i++) {
    left.push(s2t(-x, cy + y, z));
    if (i) right.push(s2t(x, cy + y, z));
    if (Math.hypot(x - 86, y) < 2) break;
    const [bx, by] = externalField(x, y);
    const step = 2 / Math.hypot(bx, by);
    x -= bx * step;
    y -= by * step;
  }
  return right.reverse().concat(left);
}
function flux(id: FieldId) {
  if (id === 'oersted')
    return [-12, 12, 36].map((y) =>
      Array.from({ length: 65 }, (_, i) => {
        const a = (Math.PI * i) / 32,
          r = y === 12 ? 11 : 19;
        return s2t(r * Math.cos(a), y, 52 - r * Math.sin(a));
      }),
    );
  const [y, z] = AXIS[id];
  if (id === 'ampere-rule') return [pts([-156, y, z], [-97, y, z]), pts([97, y, z], [156, y, z])];
  return [-86, -53, -34, 34, 53, 86].map((r) => loop(r, y, z));
}

function path(points: T.Vector3[], spacing: number) {
  const curve = new T.CurvePath<T.Vector3>();
  for (let i = 1; i < points.length; i++) {
    if (points[i].distanceToSquared(points[i - 1]) > 1e-14)
      curve.add(new T.LineCurve3(points[i - 1], points[i]));
  }
  const length = curve.getLength();
  // A uniformly spaced lookup avoids a new curve or tangent allocation
  // per frame, even on the helical part of the current path.
  const samples = curve.getPoints(1);
  const n = Math.ceil(length * 1000);
  const samplesByLength = Array.from({ length: n + 1 }, (_, i) => curve.getPoint(i / n));
  return { samples, samplesByLength, length, n, count: Math.max(2, Math.round(length / spacing)) };
}
function arrows(count: number, color: number, length: number) {
  const mesh = new T.InstancedMesh(
    createSleekChevronGeometry(length, length * 0.43, length * 0.17),
    new T.MeshBasicMaterial({ color, toneMapped: false, transparent: true, depthWrite: false }),
    count,
  );
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  return mesh;
}
type Path = ReturnType<typeof path>;
export class FieldOverlay {
  readonly root = new T.Group();
  private readonly fields: Path[];
  private readonly cables: [Path[], Path[]];
  private readonly turns: [Path, Path];
  private readonly electricity = arrows(112, 0xffb500, 0.0072);
  private readonly magnetism = arrows(84, 0x007cc2, 0.0058);
  private readonly lines: T.LineSegments;
  private readonly matrix = new T.Matrix4();
  private readonly direction = new T.Vector3();
  private readonly pos = new T.Vector3();
  private readonly side = new T.Vector3();
  private readonly forward = new T.Vector3();
  private readonly eye = new T.Vector3(Infinity, 0, 0);
  private phase = -1;
  private flags = -1;
  constructor(id: FieldId) {
    this.cables = [leads(id, false).map((l) => path(l, 0.028)), leads(id, true).map((l) => path(l, 0.028))];
    const turn = (w: Direction) =>
      id === 'oersted' ? path(pts([0, -24, 52], [0, 48, 52]), 0.018) : path(helix(id, w), 0.032);
    this.turns = [turn(1), turn(-1)];
    this.fields = flux(id).map((l) => path(l, 0.037));
    const segments: T.Vector3[] = [];
    for (const f of this.fields) {
      for (let i = 1; i < f.samples.length; i++) segments.push(f.samples[i - 1], f.samples[i]);
    }
    this.lines = new T.LineSegments(
      new T.BufferGeometry().setFromPoints(segments),
      new T.LineBasicMaterial({
        color: 0x0086d7,
        opacity: 0.71,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.root.add(this.lines, this.electricity, this.magnetism);
  }
  private place(mesh: T.InstancedMesh, path: Path, offset: number, sign: number, lift: number) {
    const points = path.samplesByLength;
    for (let i = 0; i < path.count; i++) {
      const a = ((i + offset) % path.count) / path.count;
      const u = (sign > 0 ? a : 1 - a) * path.n;
      const j = Math.min(path.n - 1, Math.floor(u));
      this.pos.lerpVectors(points[j], points[j + 1], u - j);
      this.direction
        .subVectors(points[Math.min(path.n, j + 2)], points[Math.max(0, j - 1)])
        .normalize()
        .multiplyScalar(sign);
      this.forward.subVectors(this.eye, this.pos).normalize();
      this.pos.addScaledVector(this.forward, lift);
      this.side.crossVectors(this.direction, this.forward).normalize();
      this.forward.crossVectors(this.side, this.direction);
      this.matrix.makeBasis(this.side, this.direction, this.forward).setPosition(this.pos);
      mesh.setMatrixAt(mesh.count++, this.matrix);
    }
  }
  sync(p: MagneticPhysics, camera: T.Camera, opts: VisualSyncOptions) {
    const real = opts.morphValue < 0.53;
    const showB = opts.showMagnet && !!p.current && (p.id !== 'ampere-rule' || p.revealPoles);
    const showI = opts.showCurrent && !!p.current;
    const flags =
      Number(real) +
      Number(showB) * 2 +
      Number(showI) * 4 +
      Number(p.polarity < 0) * 8 +
      Number(p.winding < 0) * 16;
    if (this.phase === p.elapsed && flags === this.flags && this.eye.equals(camera.position)) return;
    this.eye.copy(camera.position);
    this.phase = p.elapsed;
    this.flags = flags;
    this.lines.visible = this.magnetism.visible = showB;
    this.electricity.visible = showI;
    if (showI) {
      const offset = (p.elapsed * 2.25) % 1;
      this.electricity.count = 0;
      for (const cable of this.cables[real ? 0 : 1])
        this.place(this.electricity, cable, offset, p.polarity, 0.0022);
      this.place(this.electricity, this.turns[p.winding > 0 ? 0 : 1], offset, p.polarity, 0.0023);
      this.electricity.instanceMatrix.needsUpdate = true;
    }
    if (showB) {
      // Static arrows denote field direction; only charge flow is animated.
      this.magnetism.count = 0;
      for (const f of this.fields) this.place(this.magnetism, f, 0.5, p.north, 0.0002);
      this.magnetism.instanceMatrix.needsUpdate = true;
    }
  }
  dispose() {
    this.root.removeFromParent();
    for (const obj of [this.lines, this.electricity, this.magnetism]) {
      obj.geometry.dispose();
      (obj.material as T.Material).dispose();
      if (obj instanceof T.InstancedMesh) obj.dispose();
    }
  }
}
