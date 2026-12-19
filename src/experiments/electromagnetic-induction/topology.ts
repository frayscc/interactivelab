import * as T from 'three';
import { s2t } from '../ampere-force/topology';

// Control polygons of the formed jackets in model.sculta (mm, Z up). The
// flexible ends share their tangent with the moving ferrules. Opposite
// tangents stay anchored to the crimp barrels of the stationary terminals.
type Point = [number, number, number];
type Segment = [Point, Point, Point, Point];
const leadA: Segment = [
  [-9, -26, 25.5],
  [-9, -60, 25.5],
  [-54, -62, 46],
  [-54, -30.4, 46],
];
const leadB: Segment = [
  [-54, 46.4, 46],
  [-54, 78, 46],
  [-9, 76, 25.5],
  [-9, 42, 25.5],
];
const positive: Segment[] = [
  [
    [-2, 35, 25.5],
    [11, 35, 25.5],
    [9, 15, 21.2],
    [9, 6, 21.2],
  ],
  [
    [9, 6, 21.2],
    [9, -9, 21.2],
    [15, -20, 25.5],
    [32, -20, 25.5],
  ],
];
const negative: Segment[] = [
  [
    [86, -27, 25.5],
    [86, -37, 25.5],
    [101, -50, 15.2],
    [91, -51, 15.2],
  ],
  [
    [91, -51, 15.2],
    [81, -52, 15.2],
    [77, -47.5, 25.7],
    [67, -47.5, 25.7],
  ],
];
const back: Segment[] = [
  [
    [26.5, -56, 25.7],
    [8, -56, 25.7],
    [0, -50, 13],
    [2, -42, 17],
  ],
  [
    [2, -42, 17],
    [4, -34, 21],
    [7, -19, 25.5],
    [-2, -19, 25.5],
  ],
];

const cubic = (points: Segment) =>
  new T.CubicBezierCurve3(s2t(...points[0]), s2t(...points[1]), s2t(...points[2]), s2t(...points[3]));
// The two leads mirror each other. Solve the common bow of their Bézier
// handles so the length measured between crimp mouths stays constant. Even
// at the far upper corner a simple endpoint interpolation would add 16 mm.
const SEGMENTS = 40;
const bend = (t: number) => 3 * t * (1 - t);
const blend = (t: number) => t * t * (3 - 2 * t);
const profile = cubic(leadA)
  .getPoints(SEGMENTS)
  .map((point, i) => ({
    position: point.z * 1000,
    weight: blend(i / SEGMENTS),
    bow: bend(i / SEGMENTS),
  }));
function cableLength(distanceSquared: number, bow: number) {
  let length = 0;
  for (let i = 1; i <= SEGMENTS; i++) {
    const p = profile[i - 1],
      q = profile[i];
    const dw = q.weight - p.weight;
    const dy = q.position - p.position + bow * (q.bow - p.bow);
    length += Math.sqrt(dw * dw * distanceSquared + dy * dy);
  }
  return length;
}
const rest = cableLength(45 ** 2 + 20.5 ** 2, 0);
export function cableBow(x: number, z: number) {
  const distanceSquared = (45 - x) ** 2 + (20.5 + z) ** 2;
  let lo = -20,
    hi = 16;
  for (let i = 0; i < 14; i++) {
    const mid = (hi + lo) / 2;
    if (cableLength(distanceSquared, mid) < rest) lo = mid;
    else hi = mid;
  }
  return (hi + lo) / 2;
}

/** Each cross section of the original Sculta tube follows the tangent of
 * its deformed centreline. Normals and PBR tangent frames follow the ring.
 * Only the position and direction buffers change, all UVs stay attached. */
export function bindFlex(root: T.Object3D) {
  const updates: Array<(x: number, z: number, bow: number) => void> = [];
  root.updateWorldMatrix(true, true);
  root.traverse(mesh => {
    if (!(mesh instanceof T.Mesh)) return;
    const g = mesh.geometry;
    const inverse = mesh.matrixWorld.clone().invert();
    const basis = new T.Matrix3().setFromMatrix4(inverse);
    const fromPost = mesh.name === 'wire_flex_a';
    const side = fromPost ? 1 : -1;
    const curve = cubic(fromPost ? leadA : [leadB[3], leadB[2], leadB[1], leadB[0]]);
    const rings = curve.getPoints(SEGMENTS).map((centre, i) => {
      const t = i / SEGMENTS;
      const slope = 6 * t * (1 - t);
      // Derivative along the outside of each post. Both end tangents are
      // axial and the handles on the rod end move rigidly with the ferrules.
      const dy = 3 * (34 * (1 - t) ** 2 + 4 * t * (1 - t) - 31.6 * t * t);
      const initial = new T.Vector3(-45 * slope, 20.5 * slope, side * dy).applyMatrix3(basis).normalize();
      return {
        centre: centre.applyMatrix4(inverse),
        initial,
        weight: blend(t),
        bow: side * bend(t),
        slope,
        dy,
        db: 3 * (1 - 2 * t),
        rotation: new T.Quaternion(),
        position: new T.Vector3(),
      };
    });
    const v = new T.Vector3();
    const original = g.getAttribute('position');
    const ringIndex = new Uint8Array(original.count);
    for (let i = 0; i < original.count; i++) {
      v.fromBufferAttribute(original, i);
      let min = Infinity;
      for (let j = 0; j < rings.length; j++) {
        const d = rings[j].centre.distanceToSquared(v);
        if (d < min) {
          min = d;
          ringIndex[i] = j;
        }
      }
    }
    const streams = ['position', 'normal', 'tangent']
      .filter(key => g.hasAttribute(key))
      .map(key => {
        const attr = g.getAttribute(key);
        const base = new Float32Array(attr.count * attr.itemSize);
        for (let i = 0; i < attr.count; i++) {
          if (key === 'position') v.fromBufferAttribute(attr, i).sub(rings[ringIndex[i]].centre);
          else v.fromBufferAttribute(attr, i);
          v.toArray(base, i * attr.itemSize);
          if (attr.itemSize === 4) base[4 * i + 3] = attr.getW(i);
        }
        const updated = new T.BufferAttribute(base.slice(), attr.itemSize).setUsage(T.DynamicDrawUsage);
        g.setAttribute(key, updated);
        return { base, updated, isPosition: key === 'position' };
      });
    // Recompute once with the original centre, then conservatively bound
    // the entire displacement for camera, reflection and shadow passes.
    if (!g.boundingSphere) {
      g.setAttribute('position', original);
      g.computeBoundingSphere();
      g.setAttribute('position', streams[0].updated);
    }
    g.boundingSphere.radius += v.set(0.018, 0.009, 0.015).applyMatrix3(basis).length();
    updates.push((x, z, bow) => {
      for (const r of rings) {
        r.position
          .set(r.weight * x, r.weight * z, r.bow * bow)
          .multiplyScalar(0.001)
          .applyMatrix3(basis)
          .add(r.centre);
        v.set((x - 45) * r.slope, (z + 20.5) * r.slope, side * (r.dy + bow * r.db))
          .applyMatrix3(basis)
          .normalize();
        r.rotation.setFromUnitVectors(r.initial, v);
      }
      for (const s of streams) {
        const attr = s.updated;
        for (let i = 0; i < attr.count; i++) {
          const r = rings[ringIndex[i]];
          v.fromArray(s.base, i * attr.itemSize).applyQuaternion(r.rotation);
          if (s.isPosition) v.add(r.position);
          attr.setXYZ(i, v.x, v.y, v.z);
        }
        attr.needsUpdate = true;
      }
    });
  });
  return (x: number, z: number, bow: number) => {
    for (const apply of updates) apply(x, z, bow);
  };
}

/** Dynamic-current path without per-frame curve construction or arc caches.
 * Positive traversal follows a→b, then the red terminal, G, S and back to a. */
export class InductionLoop extends T.Curve<T.Vector3> {
  private points: T.Vector3[] = [];
  private base: T.Vector3[] = [];
  private weights: number[] = [];
  private bends: number[] = [];
  private distances: number[] = [];
  backwards = false;

  constructor(schematic: boolean) {
    super();
    const add = (p: T.Vector3, w = 0, bow = 0) => {
      // Place the animated annotation just above the insulating jacket.
      p.y += 0.0026;
      this.base.push(p);
      this.points.push(p.clone());
      this.weights.push(w);
      this.bends.push(bow);
    };
    const line = (...args: Point) => add(s2t(...args));
    const wire = (curve: Segment, flex = false) => {
      cubic(curve)
        .getPoints(24)
        .forEach((v, i) => {
          const side = curve === leadA ? 1 : -1;
          const t = side > 0 ? i / 24 : 1 - i / 24;
          add(v, flex ? blend(t) : 0, flex ? side * bend(t) : 0);
        });
    };
    wire(leadB, true);
    line(-9, 35, 25.5);
    if (schematic) {
      line(11, 35, 25.5);
      line(11, -20, 25.5);
    } else for (const c of positive) wire(c);
    line(39, -20, 25.5);
    line(39, 0, 40);
    line(86, 0, 40);
    line(86, -20, 25.5);
    if (schematic) line(86, -56, 27);
    else {
      for (const c of negative) wire(c);
      line(60, -47.5, 25.7);
    }
    line(60, -56, 27);
    line(40, -56, 27);
    if (schematic) line(-9, -56, 27);
    else {
      line(33.5, -56, 25.7);
      for (const c of back) wire(c);
    }
    line(-9, -19, 25.5);
    wire(leadA, true);
    add(s2t(...leadB[0]), 1);
    this.move(0, 0);
  }

  move(x: number, z: number, bow = 0) {
    let distance = 0;
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i].copy(this.base[i]);
      p.x += this.weights[i] * x * 0.001;
      p.y += this.weights[i] * z * 0.001;
      p.z += this.bends[i] * bow * 0.001;
      if (i > 0) distance += this.points[i - 1].distanceTo(p);
      this.distances[i] = distance;
    }
  }

  getPointAt(t: number, out = new T.Vector3()) {
    let hi = this.points.length - 1;
    const d = (this.backwards ? 1 - t : t) * this.distances[hi];
    let lo = 0;
    while (lo < hi - 1) {
      const mid = (hi + lo) >> 1;
      if (this.distances[mid] > d) hi = mid;
      else lo = mid;
    }
    const delta = this.distances[hi] - this.distances[lo];
    return out.lerpVectors(this.points[lo], this.points[hi], delta > 0 ? (d - this.distances[lo]) / delta : 0);
  }
}
