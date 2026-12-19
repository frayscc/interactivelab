import * as THREE from 'three';
import { batteryPigtail } from '../../core/BatteryLeads';

/**
 * Single Source of Truth — Current-Carrying Coil in Magnetic Field
 * ================================================================
 * Exact 1:1 millimeter coordinate mirror of `assets/experiments/coil-in-magnetic-field/model.sculta`
 * (Z-up, mm). Converted at runtime to Three.js metric Y-up via `s2t(x, y, z)`.
 */

export const COIL_DIMENSIONS = {
  zBoard: 13.0,
  zSub: 19.0,
  zMid: 27.0,

  // Rotating Coil & Curved Magnet Poles (Left Zone)
  xCoilC: -42.0,
  yCoilC: 10.0,
  zAxis: 54.0,
  rCoil: 18.0,
  yCoilF: -10.0,
  yCoilB: 30.0,
  yBrgF: -21.0,
  yBrgB: 43.0,
  yLeadE: -33.0,
  lugHalfX: 4.0,
  ySocket: -30.6,
  zSocket: 30.5,

  // Fixed front binding posts (anchors for flexible leads)
  xPostA: -52.0,
  xPostD: -32.0,
  yPosts: -37.0,
  zPostTop: 25.5,

  // 3V Series Battery Pack (Back-Right Zone: Left = +, Right = -)
  xBatC: 76.0,
  yBatC: 36.0,
  xCell1: 69.2,
  xCell2: 82.8,

  // J2352 Knife Switch S (Front-Right Zone)
  xSwC: 74.0,
  ySwC: -34.0,
  xSwH: 62.0,
  xSwJ: 82.0,
} as const;

export type ComponentId =
  | 'magnets'
  | 'coil_abcd'
  | 'bearing_leads'
  | 'battery'
  | 'switch_s';

export interface ComponentSpec {
  id: ComponentId;
  label: string;
  labelPosMm: readonly [number, number, number];
  focusPos: readonly [number, number, number];
  focusTarget: readonly [number, number, number];
  nodePrefixes: readonly string[];
}

/** Convert Sculta CAD millimeters (X right, Y back, Z up) to Three.js meters (X right, Y up, Z front) */
export function s2t(xMm: number, yMm: number, zMm: number): THREE.Vector3 {
  return new THREE.Vector3(xMm * 0.001, zMm * 0.001, -yMm * 0.001);
}

/** Compute rotated coil point in Sculta mm for local offset (dx, dz) around (xCoilC, zAxis) */
export function rotateCoilMm(
  dx: number,
  yMm: number,
  dz: number,
  thetaRad: number
): [number, number, number] {
  const D = COIL_DIMENSIONS;
  const c = Math.cos(thetaRad);
  const s = Math.sin(thetaRad);
  // Positive angles are counterclockwise as viewed from the front bearing.
  return [D.xCoilC + dx * c - dz * s, yMm, D.zAxis + dx * s + dz * c];
}

/** Compute rotated coil point directly in Three.js world meters */
export function rotateCoilWorld(
  dx: number,
  yMm: number,
  dz: number,
  thetaRad: number
): THREE.Vector3 {
  const [x, y, z] = rotateCoilMm(dx, yMm, dz, thetaRad);
  return s2t(x, y, z);
}

export const COMPONENT_SPECS: Record<ComponentId, ComponentSpec> = {
  magnets: {
    id: 'magnets',
    label: '永磁体 (S / N)',
    labelPosMm: [-42.0, 10.0, 82.0],
    focusPos: [-0.042, 0.125, 0.148],
    focusTarget: [-0.042, 0.054, -0.010],
    nodePrefixes: ['shared_magnets', 'magnet_pole_', 'magnet_pedestals'],
  },
  coil_abcd: {
    id: 'coil_abcd',
    label: '矩形线圈 abcd',
    labelPosMm: [-42.0, 32.0, 68.0],
    focusPos: [-0.030, 0.118, 0.118],
    focusTarget: [-0.042, 0.054, -0.010],
    nodePrefixes: ['moving_coil', 'coil_winding', 'coil_insulators', 'coil_shaft'],
  },
  bearing_leads: {
    id: 'bearing_leads',
    label: '转轴支架与软导线',
    labelPosMm: [-42.0, -34.0, 40.0],
    focusPos: [-0.006, 0.095, 0.115],
    focusTarget: [-0.042, 0.044, 0.028],
    nodePrefixes: ['shared_coil_frame', 'bearing_stands', 'coil_binding_posts', 'moving_flex', 'coil_crimps'],
  },
  battery: {
    id: 'battery',
    label: '3V 直流电源',
    labelPosMm: [76.0, 36.0, 38.0],
    focusPos: [0.122, 0.115, 0.055],
    focusTarget: [0.076, 0.026, -0.036],
    nodePrefixes: ['realistic_battery', 'battery_', 'schem_battery_'],
  },
  switch_s: {
    id: 'switch_s',
    label: '闸刀开关 S',
    labelPosMm: [74.0, -34.0, 40.0],
    focusPos: [0.112, 0.092, 0.102],
    focusTarget: [0.074, 0.026, 0.034],
    nodePrefixes: ['realistic_switch', 'switch_', 'schem_switch_'],
  },
};

export type LeadSide = 'a' | 'd';

// Flex wire rest pose, in the same 48 intervals as the two Sculta sweeps.
// Keep its fixed socket tangent upright and its rotor tangent along the axis.
export const LEAD_SEGMENTS = 48;
const outerBend = { a: 16, d: 29 } as const;
function lead(side: LeadSide, theta: number): THREE.CubicBezierCurve3 {
  const d = COIL_DIMENSIONS;
  const x = side === 'a' ? d.xPostA : d.xPostD;
  const end = rotateCoilWorld(side === 'a' ? -d.lugHalfX : d.lugHalfX, d.yLeadE, 0, theta);
  const control = end.clone();
  control.z += outerBend[side] * 0.001;
  return new THREE.CubicBezierCurve3(
    s2t(x, d.ySocket, d.zSocket),
    s2t(x, d.ySocket, d.zSocket + 9),
    control,
    end,
  );
}

const point = new THREE.Vector3();
const previous = new THREE.Vector3();
function leadLength(c: THREE.CubicBezierCurve3): number {
  let length = 0;
  previous.copy(c.v0);
  for (let i = 1; i <= LEAD_SEGMENTS; i++) {
    c.getPoint(i / LEAD_SEGMENTS, point);
    length += previous.distanceTo(point);
    previous.copy(point);
  }
  return length;
}
const restLength = { a: leadLength(lead('a', 0)), d: leadLength(lead('d', 0)) };

/** Solve front-loop slack while preserving each cut length throughout the stroke. */
export function buildFlexLeadCurve(side: LeadSide, thetaRad: number): THREE.CubicBezierCurve3 {
  const curve = lead(side, thetaRad);
  if (!thetaRad) return curve;
  let lo = 0.002;
  let hi = 0.04;
  for (let i = 0; i < 16; i++) {
    const slack = (lo + hi) / 2;
    curve.v2.z = curve.v3.z + slack;
    if (leadLength(curve) < restLength[side]) lo = slack;
    else hi = slack;
  }
  return curve;
}

type XYZ = [number, number, number];
const D = COIL_DIMENSIONS;

// The static routes mirror the three long cables and two short battery leads.
// Reuse their arc-length tables as the coil moves.
function cable(start: XYZ, ...sections: [XYZ, XYZ, XYZ][]) {
  return sections.map(([a, b, end]) => {
    const c = new THREE.CubicBezierCurve3(s2t(...start), s2t(...a), s2t(...b), s2t(...end));
    start = end;
    return c;
  });
}
const postY = D.yBatC - 32;
const clampZ = D.zBoard + 4.6;
const positivePost = s2t(D.xCell1, postY, clampZ);
const negativePost = s2t(D.xCell2, postY, clampZ);
const positiveTab = s2t(D.xCell1, D.yBatC - 22.3, D.zBoard + 9.4);
const negativeTab = s2t(D.xCell2, D.yBatC - 22.3, D.zBoard + 9.4);
const positiveLead = batteryPigtail(D.xCell1, D.yBatC, D.zBoard);
const negativeLead = batteryPigtail(D.xCell2, D.yBatC, D.zBoard, false);
const supply = cable([D.xCell1 - 7, postY, clampZ],
  [[52.2, postY, clampZ], [48.5, -2, 14.35], [43, -6, 14.35]],
  [[32, -14, 14.35], [29, -30, 25.4], [16, -34, 25.4]],
  [[3, -38, 25.4], [-16, -37, 25.5], [-25, -37, 25.5]]);
const fromPost = cable([-52, -44, 25.5],
  [[-52, -54, 25.5], [-43, -54, 14.35], [-24, -54, 14.35]],
  [[-10, -54, 14.35], [8, -56, 14.35], [20, -53, 14.35]],
  [[36, -49, 14.35], [32, -34, 25.7], [48.5, -34, 25.7]]);
const returnWire = cable([89, -25.5, 25.7],
  [[104, -25.5, 25.7], [112, -21.6, 14.35], [112, -10, 14.35]],
  [[112, 1.6, 14.35], [99, postY, clampZ], [D.xCell2 + 7, postY, clampZ]]);

// Paths through the actual twin sleeve and bent copper corners, from d to a.
// Four samples per quarter-turn keep the arrow centre within 0.05 mm of copper.
function windingPath(): XYZ[] {
  const pts: XYZ[] = [[4, D.yLeadE, 0], [4, -29, 0], [1.1, -26, 0], [1.1, -13.7, 0],
    [2, -11, 0], [4.6, -10, 0]];
  for (const [k, dx, dy] of [[-1, 15.4, -17.4], [0, 15.4, 17.4], [1, -15.4, 17.4], [2, -15.4, -17.4]]) {
    for (let i = 0; i <= 4; i++) {
      const a = (k + i / 4) * Math.PI / 2;
      pts.push([dx + 2.6 * Math.cos(a), D.yCoilC + dy + 2.6 * Math.sin(a), 0]);
    }
  }
  return pts.concat(pts.slice(0, 6).reverse().map(([x, y, z]): XYZ => [-x, y, z]));
}
const winding = windingPath();

/** Conventional current goes from the positive post through d-c-b-a and the switch. */
export function buildCurrentLoop(
  mode: 'realistic' | 'schematic',
  thetaRad: number,
): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const add = (pts: THREE.Vector3[]) => {
    for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
  };
  const postD = s2t(D.xPostD, D.yPosts, D.zPostTop);
  const postA = s2t(D.xPostA, D.yPosts, D.zPostTop);
  if (mode === 'realistic') {
    add([positiveTab, positiveLead.v0]);
    path.add(positiveLead);
    add([positiveLead.v3, positivePost, supply[0].v0]);
    for (const c of supply) path.add(c);
    add([supply[2].v3, postD]);
  } else {
    add([
      s2t(D.xBatC - 7.5, D.yBatC, D.zMid), s2t(28, D.yBatC, D.zMid),
      s2t(28, D.yPosts, D.zMid), s2t(D.xPostD, D.yPosts, D.zMid), postD,
    ]);
  }

  const flexD = buildFlexLeadCurve('d', thetaRad);
  const flexA = buildFlexLeadCurve('a', thetaRad);
  add([postD, s2t(D.xPostD, D.ySocket, D.zPostTop), flexD.v0]);
  path.add(flexD);
  add(winding.map(([dx, y, dz]) => rotateCoilWorld(dx, y, dz, thetaRad)));
  path.add(new THREE.CubicBezierCurve3(flexA.v3, flexA.v2, flexA.v1, flexA.v0));
  add([flexA.v0, s2t(D.xPostA, D.ySocket, D.zPostTop), postA]);

  const hinge = s2t(D.xSwH, D.ySwC, D.zMid);
  const jaw = s2t(D.xSwJ, D.ySwC, D.zMid);
  if (mode === 'realistic') {
    add([postA, fromPost[0].v0]);
    for (const c of fromPost) path.add(c);
    add([fromPost[2].v3, s2t(55.5, -34, 25.7), hinge, jaw, s2t(82, -25.5, 25.7), returnWire[0].v0]);
    for (const c of returnWire) path.add(c);
    add([returnWire[1].v3, negativePost, negativeLead.v0]);
    path.add(negativeLead);
    add([negativeLead.v3, negativeTab]);
  } else {
    add([
      postA, s2t(D.xPostA, D.yPosts, D.zMid), s2t(D.xPostA, -54, D.zMid),
      s2t(48, -54, D.zMid), s2t(48, D.ySwC, D.zMid), hinge, jaw,
      s2t(108, D.ySwC, D.zMid), s2t(108, D.yBatC, D.zMid),
      s2t(D.xBatC + 8.5, D.yBatC, D.zMid),
    ]);
  }

  return path;
}

// The identical physical bench is also fitted with a commutator or two slip
// rings. Share the terminal, cable and winding paths before adding the brush
// connections specific to those experiments.
export const benchPaths = {
  positiveTab, positiveLead, positivePost, supply, fromPost, returnWire,
  negativePost, negativeLead, negativeTab, winding,
} as const;
