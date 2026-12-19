import { CubicBezierCurve3, Vector3 } from 'three';

/** Curved part of the insulated lead in assets/shared/sculta/battery-posts.sculta.
 * The mounting point is the cell axis, pack center and board surface in CAD mm.
 * A 0.30 mm straight section meets the flat tab at yCenterMm - 22.30.
 * Current leaves the positive tab and returns through the negative one. */
export function batteryPigtail(xMm: number, yCenterMm: number, zBoardMm: number, toPost = true) {
  const point = (dy: number, dz: number) =>
    new Vector3(xMm * 0.001, (zBoardMm + dz) * 0.001, -(yCenterMm + dy) * 0.001);
  const a = point(-22.6, 9.4);
  const b = point(-24.55, 9.4);
  const c = point(-24.65, 4.6);
  const d = point(-27.7, 4.6);
  return toPost ? new CubicBezierCurve3(a, b, c, d) : new CubicBezierCurve3(d, c, b, a);
}
