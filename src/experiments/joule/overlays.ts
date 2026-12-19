import * as T from 'three';
import { createSleekChevronGeometry } from '../../core/OverlayPrimitives';
import type { VisualSyncOptions } from '../../core/types';
import { s2t } from '../ampere-force/topology';
import type { JoulePhysics } from './physics';

type Point = [number, number, number];

/** Sample each CAD lead only once, at constant centreline distance. */
class Lead {
  readonly path = new T.CurvePath<T.Vector3>();
  constructor(private from: Point) {}
  line(...next: Point[]) {
    for (const to of next) {
      this.path.add(new T.LineCurve3(s2t(...this.from), s2t(...to)));
      this.from = to;
    }
    return this;
  }
  bend(a: Point, b: Point, to: Point) {
    this.path.add(new T.CubicBezierCurve3(s2t(...this.from), s2t(...a), s2t(...b), s2t(...to)));
    this.from = to;
    return this;
  }
}

export function leadPaths(schematic: boolean) {
  // Junctions A and B are the two right jar posts, regardless of branch state.
  const main = schematic
    ? new Lead([-99.5, -40, 27]).line([-109, -40, 27], [-109, 8, 27], [-109, 8, 100.5])
    : new Lead([-98.8, -72, 17.6])
        .line([-105.8, -72, 17.6])
        .bend([-126, -72, 17.6], [-116, -46, 15], [-116, -35, 22])
        .bend([-116, -13, 36], [-123, 8, 100.5], [-86, 8, 100.5]);
  main.line([-79, 8, 100.5], [-79, 8, 55], [-55, 8, 55], [-55, 8, 100.5]);
  const branch = new Lead([55, 8, 100.5]).line([55, 8, 55], [79, 8, 55], [79, 8, 100.5]);
  const external = new Lead([55, 8, 100.5]);
  const back = new Lead([79, 8, 100.5]);
  if (schematic) {
    main.line([-39, 8, 100.5], [-39, 8, 28], [39, 8, 28], [39, 8, 100.5], [55, 8, 100.5]);
    external.line(
      [55, -20, 100.5],
      [51, -20, 100.5],
      [51, -20, 31.5],
      [51, -33, 31.5],
      [51, -33, 26.45],
      [85, -33, 26.45],
      [85, -33, 31.5],
      [85, -20, 31.5],
      [85, -20, 100.5],
      [79, -20, 100.5],
      [79, 8, 100.5],
    );
    back.line(
      [115, 8, 100.5],
      [115, 8, 27],
      [115, -61, 27],
      [74, -61, 27],
      [74, -66, 27],
      [-69, -66, 27],
      [-69, -40, 27],
      [-83.5, -40, 27],
    );
  } else {
    main
      .line([-48, 8, 100.5])
      .bend([-26, 8, 100.5], [-32, -15, 33], [-18, -15, 28])
      .bend([-4, -15, 23], [4, -15, 23], [18, -15, 28])
      .bend([32, -15, 33], [26, 8, 100.5], [48, 8, 100.5])
      .line([55, 8, 100.5]);
    external
      .line([55, 1, 100.5])
      .bend([55, -26, 100.5], [47, -10, 31.5], [51, -26, 31.5])
      .line([51, -33, 31.5], [51, -33, 26.45], [85, -33, 26.45], [85, -33, 31.5], [85, -26, 31.5])
      .bend([89, -10, 31.5], [79, -26, 100.5], [79, 1, 100.5])
      .line([79, 8, 100.5]);
    back
      .line([86, 8, 100.5])
      .bend([119, 8, 100.5], [122, -12, 69], [126, -23, 43])
      .bend([128, -28.5, 30], [129, -52.5, 25.7], [113, -52.5, 25.7])
      .line([106, -52.5, 25.7], [106, -61, 27], [86, -61, 27], [72.5, -61, 25.7])
      .bend([60, -61, 25.7], [77, -80, 14.6], [35, -80, 14.6])
      .bend([-63, -80, 14.6], [-49, -72, 17.6], [-78.2, -72, 17.6])
      .line([-85.2, -72, 17.6]);
  }
  return [main.path, branch.path, external.path, back.path];
}

function loop(schematic: boolean) {
  return leadPaths(schematic).map(path => {
    const distance = path.getLength();
    return {
      distance,
      count: Math.round(distance / 0.023),
      pts: path.getSpacedPoints(600),
    };
  });
}

export class JouleFlow {
  private readonly real = loop(false);
  private readonly symbol = loop(true);
  private readonly axis = new T.Vector3(0, 1, 0);
  private readonly dir = new T.Vector3();
  private readonly point = new T.Vector3();
  private readonly rotation = new T.Quaternion();
  private readonly scale = new T.Vector3(1, 1, 1);
  private readonly matrix = new T.Matrix4();
  readonly mesh = new T.InstancedMesh(
    createSleekChevronGeometry(0.006, 0.0026, 0.001),
    new T.MeshBasicMaterial({
      color: 0x0077f4,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    }),
    96,
  );
  private lastTime = -1;
  private lastPath = this.real;
  constructor() {
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.renderOrder = 10;
  }
  sync(p: JoulePhysics, opts: VisualSyncOptions) {
    this.mesh.visible = p.closed && opts.showCurrent;
    if (!this.mesh.visible) {
      this.lastTime = -1;
      return;
    }
    const paths = opts.morphValue >= 0.7 ? this.symbol : this.real;
    if (this.lastTime === p.elapsed && this.lastPath === paths) return;
    this.lastTime = p.elapsed;
    this.lastPath = paths;
    let count = 0;
    for (let k = 0; k < paths.length; k++) {
      const amps = k === 1 ? p.currentRight : k === 2 ? p.currentShunt : p.currentLeft;
      if (!amps) continue;
      const { pts, distance, count: n } = paths[k];
      const offset = (p.elapsed * amps * 0.17) / distance;
      for (let i = 0; i < n; i++) {
        const x = ((i / n + offset) % 1) * (pts.length - 1);
        const j = Math.floor(x);
        this.point.lerpVectors(pts[j], pts[j + 1], x - j);
        this.dir.subVectors(pts[j + 1], pts[j]).normalize();
        this.rotation.setFromUnitVectors(this.axis, this.dir);
        this.matrix.compose(this.point, this.rotation, this.scale);
        this.mesh.setMatrixAt(count++, this.matrix);
      }
    }
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
