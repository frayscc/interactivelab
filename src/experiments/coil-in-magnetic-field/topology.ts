import * as THREE from 'three';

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
  yLeadE: -29.2,
  lugHalfX: 4.6,

  // Fixed front binding posts (anchors for flexible leads)
  xPostA: -52.0,
  xPostD: -32.0,
  yPosts: -37.0,
  zPostTop: 25.5,

  // 3V Series Battery Pack (Back-Right Zone: Left = +, Right = -)
  xBatC: 76.0,
  yBatC: 36.0,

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
  return [D.xCoilC + dx * c + dz * s, yMm, D.zAxis - dx * s + dz * c];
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
    nodePrefixes: ['shared_coil_frame', 'bearing_stands', 'coil_binding_posts'],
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

/**
 * Compute flexible lead curve from fixed binding post (A or D) to rotating lug (a or d).
 * Ensures smooth, realistic flexing and crossing (as in PEP Fig. 20.4-3丙) with ZERO clipping!
 */
export function buildFlexLeadCurve(
  side: 'a' | 'd',
  thetaRad: number
): THREE.CubicBezierCurve3 {
  const D = COIL_DIMENSIONS;
  const isA = side === 'a';
  const postX = isA ? D.xPostA : D.xPostD;
  const lugDx = isA ? -D.lugHalfX : D.lugHalfX;

  const p0 = s2t(postX, D.yPosts, D.zPostTop);
  const [lx, ly, lz] = rotateCoilMm(lugDx, D.yLeadE, 0, thetaRad);
  const p3 = s2t(lx, ly, lz);

  // Subtle front-back separation when wires cross beyond 90 deg (Fig 丙) so the two leads never self-clip!
  const crossFactor = Math.max(0, Math.sin(Math.max(0, thetaRad - Math.PI * 0.35)));
  const ySep = isA ? -2.2 * crossFactor : 2.2 * crossFactor;

  // Control points: rise smoothly from fixed post, then curve forward into rotating lug
  const c1 = s2t(
    postX + (isA ? -2.5 : 2.5),
    D.yPosts - 1.5 + ySep * 0.6,
    D.zPostTop + 12.0
  );
  const c2 = s2t(
    lx + (isA ? -3.0 : 3.0) * Math.cos(thetaRad * 0.5),
    ly - 6.5 + ySep,
    lz - 4.0
  );

  return new THREE.CubicBezierCurve3(p0, c1, c2, p3);
}

/**
 * Build the complete closed series current loop (conventional current + -> -):
 *   Battery Left (+) -> Wire 1 -> Post D -> Flex Lead D -> Coil (d -> c -> b -> a)
 *   -> Flex Lead A -> Post A -> Wire 2 -> Switch S -> Wire 3 -> Battery Right (-)
 *
 * Strictly verifies PEP Figure 20.4-3 current direction:
 *   cd side: front -> back (+Y, into page) => F_cd points DOWN
 *   ab side: back -> front (-Y, out of page) => F_ab points UP
 */
export function buildCurrentLoop(
  mode: 'realistic' | 'schematic',
  thetaRad: number
): THREE.CurvePath<THREE.Vector3> {
  const D = COIL_DIMENSIONS;
  const path = new THREE.CurvePath<THREE.Vector3>();
  const addPoly = (pts: readonly THREE.Vector3[]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
    }
  };

  const lugD = rotateCoilWorld(D.lugHalfX, D.yLeadE, 0, thetaRad);
  const ptD = rotateCoilWorld(D.rCoil, D.yCoilF, 0, thetaRad);
  const ptC = rotateCoilWorld(D.rCoil, D.yCoilB, 0, thetaRad);
  const ptB = rotateCoilWorld(-D.rCoil, D.yCoilB, 0, thetaRad);
  const ptA = rotateCoilWorld(-D.rCoil, D.yCoilF, 0, thetaRad);
  const lugA = rotateCoilWorld(-D.lugHalfX, D.yLeadE, 0, thetaRad);

  if (mode === 'realistic') {
    // 1. Battery Left (+) -> Fixed Post D
    const w1 = new THREE.CatmullRomCurve3([
      s2t(51.5, 36.0, D.zBoard + 11.5),
      s2t(36.0, 26.0, D.zBoard + 4.0),
      s2t(34.0, -34.0, D.zSub + 5.5),
      s2t(12.0, -37.0, D.zSub + 8.0),
      s2t(D.xPostD, D.yPosts, D.zPostTop),
    ]);
    path.add(w1);

    // 2. Flex Lead D -> Rotating Lug D
    path.add(buildFlexLeadCurve('d', thetaRad));

    // 3. Through Rotating Coil: lugD -> d -> c -> b -> a -> lugA
    addPoly([lugD, ptD, ptC, ptB, ptA, lugA]);

    // 4. Rotating Lug A -> Flex Lead A (reversed) -> Fixed Post A
    const leadA = buildFlexLeadCurve('a', thetaRad);
    path.add(new THREE.CubicBezierCurve3(leadA.v3, leadA.v2, leadA.v1, leadA.v0));

    // 5. Fixed Post A -> Switch Hinge Post (55.5, -34)
    const w2 = new THREE.CatmullRomCurve3([
      s2t(D.xPostA, D.yPosts, D.zPostTop),
      s2t(-52.0, -54.0, D.zBoard + 2.2),
      s2t(8.0, -55.0, D.zBoard + 2.2),
      s2t(44.0, -48.0, D.zBoard + 2.2),
      s2t(55.5, -34.0, D.zBoard + 11.0),
    ]);
    path.add(w2);

    // 6. Through closed Switch S
    addPoly([
      s2t(55.5, -34.0, D.zBoard + 11.0),
      s2t(D.xSwH, D.ySwC, D.zMid),
      s2t(D.xSwJ, D.ySwC, D.zMid),
      s2t(82.0, -25.5, D.zBoard + 11.0),
    ]);

    // 7. Switch Clip Post -> Battery Right (-)
    const w3 = new THREE.CatmullRomCurve3([
      s2t(82.0, -25.5, D.zBoard + 11.0),
      s2t(106.0, -16.0, D.zBoard + 2.2),
      s2t(112.0, 10.0, D.zBoard + 2.2),
      s2t(110.0, 28.0, D.zBoard + 2.2),
      s2t(100.5, 36.0, D.zBoard + 11.5),
    ]);
    path.add(w3);
  } else {
    // Schematic 3D clean orthogonal loop
    addPoly([
      s2t(D.xBatC - 7.5, D.yBatC, D.zMid),
      s2t(28.0, D.yBatC, D.zMid),
      s2t(28.0, D.yPosts, D.zMid),
      s2t(D.xPostD, D.yPosts, D.zMid),
    ]);
    path.add(buildFlexLeadCurve('d', thetaRad));
    addPoly([lugD, ptD, ptC, ptB, ptA, lugA]);
    const leadA = buildFlexLeadCurve('a', thetaRad);
    path.add(new THREE.CubicBezierCurve3(leadA.v3, leadA.v2, leadA.v1, leadA.v0));
    addPoly([
      s2t(D.xPostA, D.yPosts, D.zMid),
      s2t(D.xPostA, -54.0, D.zMid),
      s2t(48.0, -54.0, D.zMid),
      s2t(48.0, D.ySwC, D.zMid),
      s2t(D.xSwH, D.ySwC, D.zMid),
      s2t(D.xSwJ, D.ySwC, D.zMid),
      s2t(108.0, D.ySwC, D.zMid),
      s2t(108.0, D.yBatC, D.zMid),
      s2t(D.xBatC + 8.5, D.yBatC, D.zMid),
    ]);
  }

  return path;
}
