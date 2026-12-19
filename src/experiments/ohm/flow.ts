import * as T from 'three';
import { batteryPigtail } from '../../core/BatteryLeads';
import { createSleekChevronGeometry, updateChevronsAlongCurve } from '../../core/OverlayPrimitives';
import { s2t } from '../ampere-force/topology';
import type { OhmBench } from './physics';

type Point = [number, number, number];

class Lead extends T.LineCurve3 {
  override getLength() {
    return this.v1.distanceTo(this.v2);
  }
}

/** Build the fixed leads once. The lower winding shortens by exactly the
 * distance gained on the upper guide. Only the slide's arc positions change. */
class Circuit extends T.CurvePath<T.Vector3> {
  readonly slide: { point: T.Vector3; end: number }[] = [];
  private readonly lengths: number[] = [];

  override getCurveLengths() {
    if (this.lengths.length !== this.curves.length) {
      let total = 0;
      for (const section of this.curves) this.lengths.push((total += section.getLength()));
    }
    return this.lengths;
  }
  setSlide(mm: number) {
    const lengths = this.getCurveLengths();
    const x = mm * 0.001;
    for (let i = 0; i < this.slide.length; i++) {
      const { point, end } = this.slide[i];
      lengths[end] += point.x - x;
      point.x = x;
    }
  }
  // CurvePath.getPoint already samples in proportion to travelled distance.
  override getPointAt(t: number, target?: T.Vector3) {
    return this.getPoint(t, target);
  }
}

/** Trace conventional current from the positive terminal through S,
 * lower B, wiper, upper C, ammeter, R and return. No current flows
 * through an ideal parallel voltmeter. The paths follow ohm-wiring.sculta. */
function circuit(schematic: boolean) {
  const path = new Circuit();
  let tip = schematic ? s2t(85.5, 38, 27) : s2t(84.8, 6, 17.6);
  function through(...points: Point[]) {
    for (const pt of points) {
      const next = s2t(...pt);
      path.add(new Lead(tip, next));
      tip = next;
    }
  }
  function slide(y: number, z: number) {
    through([18, y, z]);
    path.slide.push({ point: tip, end: path.curves.length - 1 });
  }
  function bez(a: Point, b: Point, to: Point) {
    const next = s2t(...to);
    path.add(new T.CubicBezierCurve3(tip, s2t(...a), s2t(...b), next));
    tip = next;
  }
  if (schematic) {
    through([110, 38, 27], [110, -22, 27], [54, -22, 27], [54, -48, 27]);
    slide(-48, 27);
    slide(-48, 39);
    through(
      [-6, -48, 39],
      [-6, -48, 27],
      [-6, 56, 27],
      [-32, 56, 27],
      [-32, -43, 27],
      [-120, -43, 27],
      [-120, 70, 27],
      [44, 70, 27],
      [44, 38, 27],
      [85.5, 38, 27],
    );
  } else {
    through([91.8, 6, 17.6]);
    bez([98, 6, 17.6], [100.5, 6, 15.1], [104, 5.3, 15.1]);
    bez([116.5, 2.8, 15.1], [117, -13.5, 25.7], [99, -13.5, 25.7]);
    through([92, -13.5, 25.7], [92, -22, 27], [72, -22, 27], [65.5, -22, 25.7], [65.5, -29, 25.7]);
    bez([65.5, -43, 25.7], [63, -47, 14.2], [60, -57, 14.2]);
    bez([57.3, -66, 14.2], [53, -73, 14.2], [47, -73, 16]);
    bez([41, -73, 17.8], [37.8, -72, 26.5], [37.8, -65.4, 26.5]);
    through([37.8, -58.4, 26.5], [37.8, -58.4, 24.8], [34, -54.55, 24.8], [33.5, -54.7, 26.5]);
    slide(-54.7, 26.5);
    slide(-55.8, 38);
    slide(-48, 38);
    through([-11.2, -48, 38], [-11.2, -41, 38]);
    bez([-11.2, -29, 38], [-9, -31, 14.6], [-9, -21, 14.6]);
    bez([-9, -13, 14.6], [-6, -12, 26.5], [-6, -3, 26.5]);
    through([-6, 4, 26.5], [-30, 4, 26.5], [-30, -3, 26.5]);
    bez([-30, -17, 26.5], [-29, -20, 14.5], [-31, -30, 14.5]);
    bez([-33, -40, 14.5], [-40, -43, 25.5], [-50, -43, 25.5]);
    through([-57, -43, 25.5], [-65, -43, 27], [-101, -43, 27], [-109, -43, 25.5], [-116, -43, 25.5]);
    bez([-133, -43, 25.5], [-134, -31, 14.6], [-134, -13, 14.6]);
    bez([-134, 6, 14.6], [-134, 36, 14.6], [-134, 55, 14.6]);
    bez([-134, 72, 14.6], [-125, 77, 14.6], [-110, 77, 14.6]);
    bez([-40, 77, 14.6], [-26, 76, 14.6], [18, 76, 14.6]);
    bez([66, 76, 14.6], [22, 6, 17.6], [64.2, 6, 17.6]);
    through([71.2, 6, 17.6], [71.2, 10.3, 17.6]);
    const negative = batteryPigtail(71.2, 38, 13, false);
    path.add(negative);
    tip = negative.v3;
    through(
      [71.2, 18.8, 22.4],
      [71.2, 18.8, 24.8],
      [71.2, 57.2, 24.8],
      [84.8, 57.2, 24.8],
      [84.8, 18.8, 24.8],
      [84.8, 18.8, 22.4],
      [84.8, 15.4, 22.4],
    );
    const positive = batteryPigtail(84.8, 38, 13);
    path.add(positive);
    tip = positive.v3;
    through([84.8, 6, 17.6]);
  }
  return path;
}

export class CurrentFlow {
  readonly mesh = new T.InstancedMesh(
    createSleekChevronGeometry(0.0058, 0.0023, 0.0008),
    new T.MeshBasicMaterial({ color: 0xffae0b, transparent: true, opacity: 0.97, toneMapped: false }),
    44,
  );
  private lastX = NaN;
  private schematic = false;
  private phase = NaN;
  private readonly real = circuit(false);
  private readonly symbolic = circuit(true);
  constructor() {
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.visible = false;
  }
  sync(p: OhmBench, schematic: boolean, enabled: boolean) {
    const visible = p.closed && enabled;
    const changed = visible !== this.mesh.visible;
    this.mesh.visible = visible;
    if (!visible) return changed;
    const path = schematic ? this.symbolic : this.real;
    if (this.lastX !== p.wiperX || this.schematic !== schematic) {
      this.schematic = schematic;
      this.lastX = p.wiperX;
      path.setSlide(this.lastX);
      this.mesh.count = schematic ? 35 : 44;
      this.mesh.position.y = schematic ? 0.0012 : 0.0016;
    } else if (!changed && this.phase === p.phase) return false;
    this.phase = p.phase;
    updateChevronsAlongCurve(this.mesh, path, this.mesh.count, p.phase, 1);
    return true;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
