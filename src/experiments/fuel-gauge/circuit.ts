import * as T from 'three';
import { batteryPigtail } from '../../core/BatteryLeads';
import { createSleekChevronGeometry, updateChevronsAlongCurve } from '../../core/OverlayPrimitives';
import { s2t } from '../ampere-force/topology';
import { clamp, H } from '../instruments/base';

export const LIMIT = Math.asin(24 / 64);
export const OPEN = 0.96;

/** Lever rotates in the XZ plane. The 64 mm drop rod stays plumb.
 * The scale spans the marked working range, including a small reserve. */
function sender(level: number, out = { z: 0, theta: 0, floatX: 0, r: 0 }) {
  out.z = 24 + 0.48 * level;
  out.theta = Math.asin((48 - out.z) / 64);
  out.floatX = -32 - 64 * Math.cos(out.theta);
  out.r = 20 * clamp((out.theta + LIMIT) / (2 * LIMIT));
  return out;
}

/** Ideal 0–0.6 A ammeter with the same damped movement as the Ohm bench. */
export class Gauge {
  level = 50;
  desired = 50;
  angle = OPEN;
  read = 0;
  velocity = 0;
  phase = 0;
  readonly input = sender(50);
  get current() {
    return this.angle === 0 && !this.broken ? 3 / (5 + this.input.r) : 0;
  }
  broken = false;
  get settled() {
    return this.level === this.desired && this.velocity === 0 && this.read === this.current;
  }
  setLevel(value: number, direct: boolean) {
    if (!Number.isFinite(value)) return;
    this.desired = clamp(value, 100);
    if (direct) sender((this.level = this.desired), this.input);
  }
  tick(closed: boolean, animate: boolean) {
    this.angle = clamp(this.angle + (closed ? -1 : 1) * H * 6, OPEN);
    if (this.level !== this.desired) {
      const delta = this.desired - this.level;
      this.level += Math.sign(delta) * Math.min(Math.abs(delta), H * 42);
      sender(this.level, this.input);
    }
    const target = this.current;
    if (this.read !== target || this.velocity !== 0) {
      const omega = 17.2;
      this.velocity += H * (omega ** 2 * (target - this.read) - 2 * 0.73 * omega * this.velocity);
      this.read = clamp(this.read + H * this.velocity, 0.6);
      if (Math.abs(this.velocity) < 0.0024 && Math.abs(this.read - target) < 0.00042) {
        this.read = target;
        this.velocity = 0;
      }
    }
    if (animate && target) this.phase = (this.phase + H * (0.04 + 0.23 * target)) % 1;
  }
}

// Sample static leads once. Only the sweep of the brass slider and
// the active arc are recomputed as fuel moves.
type P = [number, number, number];
class Route extends T.Curve<T.Vector3> {
  private pts: T.Vector3[] = [];
  private lengths: number[] = [];
  private first = 0;
  private end = 0;
  private length = 0;
  constructor(symbol: boolean) {
    super();
    const add = (...points: P[]) => {
      for (const p of points) this.pts.push(s2t(...p));
    };
    const curve = (c: T.CubicBezierCurve3) => {
      for (let i = 1; i <= 16; i++) this.pts.push(c.getPoint(i / 16));
    };
    const bez = (a: P, b: P, c: P) =>
      curve(new T.CubicBezierCurve3(this.pts.at(-1)!, s2t(...a), s2t(...b), s2t(...c)));
    if (symbol) add([85.5, 38, 27], [108, 38, 27], [108, -13.5, 27], [92, -13.5, 25.7]);
    else {
      add([84.8, 6, 17.6], [91.8, 6, 17.6]);
      bez([98, 6, 17.6], [100.5, 6, 15.1], [104, 5.3, 15.1]);
      bez([116.5, 2.8, 15.1], [117, -13.5, 25.7], [99, -13.5, 25.7]);
      add([92, -13.5, 25.7]);
    }
    add([92, -22, 27], [72, -22, 27], [65.5, -22, 25.7], [65.5, -29, 25.7]);
    bez([65.5, -45, 13], [72, -58, 19], [50, -58, 25.5]);
    add([43, -58, 25.5], [35, -58, 27], [-1, -58, 27], [-9, -58, 25.5], [-16, -58, 25.5]);
    bez([-28, -58, 21], [-32, -53, 22], [-32, -44, 25.5]);
    add([-32, -37, 25.5], [-32, -23, 20], [-32, -23, 112], [-32, -34.5, 112]);
    this.first = this.pts.length;
    for (let i = 0; i <= 16; i++) add([13, -34.5, 112]);
    this.end = this.pts.length;
    add([9.716, -20.3, 95.125]);
    bez([9.716, -7, 95.125], [-6, -24, 26.5], [-6, -3, 26.5]);
    add([-6, 4, 26.5], [-30, 4, 26.5], [-30, -3, 26.5]);
    if (symbol) add([-30, -13, 26.5], [51, -13, 26.5], [51, 38, 27], [70.5, 38, 27], [85.5, 38, 27]);
    else {
      bez([-30, -18, 26.5], [-12, -14.5, 15.6], [12, -14.5, 15.6]);
      bez([58, -14.5, 15.6], [39, 6, 17.6], [64.2, 6, 17.6]);
      add([71.2, 6, 17.6], [71.2, 10.3, 17.6]);
      curve(batteryPigtail(71.2, 38, 13, false));
      add(
        [71.2, 18.8, 22.4],
        [71.2, 18.8, 24.8],
        [71.2, 57.2, 24.8],
        [84.8, 57.2, 24.8],
        [84.8, 18.8, 24.8],
        [84.8, 18.8, 22.4],
        [84.8, 15.4, 22.4],
      );
      curve(batteryPigtail(84.8, 38, 13));
      add([84.8, 6, 17.6]);
    }
    this.adjust(0);
  }
  adjust(theta: number) {
    for (let j = this.first; j < this.end; j++) {
      const t = theta - ((theta + LIMIT) * (j - this.first)) / 16;
      this.pts[j].set(
        -0.032 + 0.045 * Math.cos(t),
        0.112 + 0.045 * Math.sin(t),
        j === this.first ? 0.0345 : 0.032,
      );
    }
    this.length = 0;
    for (let i = 1; i < this.pts.length; i++)
      this.lengths[i] = this.length += this.pts[i].distanceTo(this.pts[i - 1]);
  }
  override getPointAt(t: number, out = new T.Vector3()) {
    let lo = 1,
      hi = this.pts.length - 1;
    const d = t * this.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.lengths[m] >= d) hi = m;
      else lo = m + 1;
    }
    const offset = this.lengths[lo - 1] || 0;
    return out.lerpVectors(this.pts[lo - 1], this.pts[lo], (d - offset) / (this.lengths[lo] - offset || 1));
  }
}

export class Current {
  private routes = [new Route(false), new Route(true)];
  private angle = NaN;
  private schematic = false;
  private phase = NaN;
  readonly mesh = new T.InstancedMesh(
    createSleekChevronGeometry(0.0058, 0.0023, 0.0008),
    new T.MeshBasicMaterial({ color: 0xffaa08, toneMapped: false, transparent: true, opacity: 0.98 }),
    52,
  );
  constructor() {
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.position.y = 0.0017;
  }
  sync(g: Gauge, schematic: boolean, enabled: boolean) {
    const visible = enabled && g.current > 0;
    const changed = visible !== this.mesh.visible;
    this.mesh.visible = visible;
    if (!visible) return changed;
    const path = this.routes[schematic ? 1 : 0];
    if (this.angle !== g.input.theta || this.schematic !== schematic) {
      this.schematic = schematic;
      path.adjust((this.angle = g.input.theta));
    } else if (!changed && this.phase === g.phase) return false;
    this.phase = g.phase;
    updateChevronsAlongCurve(this.mesh, path, 52, this.phase, 1);
    return true;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
