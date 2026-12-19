import * as THREE from 'three';
import { batteryPigtail } from '../../core/BatteryLeads';
import type { CameraPose } from '../../core/types';

/**
 * Authoritative Single-Source-of-Truth Layout & Circuit Topology
 * for Current-Carrying Conductor Rod in Magnetic Field (通电导体棒演示仪).
 *
 * Units: millimeters in Sculta Z-up, converted via s2t(x, y, z) -> Three.js meters Y-up.
 */
export const AMPERE_DIMENSIONS = {
  zBoard: 13.0,
  zSub: 19.0,
  zMid: 27.0,

  // Left Zone: Horseshoe Magnet, Parallel Rails & Conductor Rod ab
  xRailC: -54.0,
  yRailC: 8.0,
  zMagMid: 46.0,
  zRail: 38.0,
  rRail: 1.8,
  rRod: 2.4,
  zRod: 42.2,
  xRod0: -49.5,
  rodMinOffsetMm: -20.5,
  rodMaxOffsetMm: 20.5,
  yRailA: -14.0,
  yRailB: 30.0,

  // Front-Center Zone: J2354 Sliding Rheostat
  xRhC: 18.0,
  yRhC: -48.0,
  zRhCoil: 26.5,
  zRhRod: 38.0,
  wiperHalfTravelMm: 13.5,

  // Back-Right Zone: Reversible 3V Series Battery Pack
  xBatC: 78.0,
  yBatC: 38.0,
  xBatPostL: 71.2,
  xBatPostR: 84.8,
  yBatPost: 6.0,
  zBatClamp: 17.6,
  zBatCenter: 24.8,

  // Front-Right Zone: J2352 Knife Switch S
  xSwC: 84.0,
  ySwC: -22.0,
  xSwHinge: 72.0,
  xSwJaw: 92.0,
  xSwPostL: 65.5,
  ySwPostR: -13.5,
} as const;

export function s2t(xMm: number, yMm: number, zMm: number): THREE.Vector3 {
  return new THREE.Vector3(xMm * 0.001, zMm * 0.001, -yMm * 0.001);
}

export type ComponentId =
  | 'horseshoe_magnet'
  | 'conductor_rod'
  | 'metal_rails'
  | 'rheostat'
  | 'battery_pack'
  | 'switch_s'
  | 'wiring';

export interface ComponentSpec {
  id: ComponentId;
  name: string;
  role: string;
  description: string;
  labelPosMm: readonly [number, number, number];
  focusPose: CameraPose;
  nodePrefixes: readonly string[];
}

export const COMPONENT_SPECS: Record<ComponentId, ComponentSpec> = {
  horseshoe_magnet: {
    id: 'horseshoe_magnet',
    name: '蹄形磁体',
    role: '磁场来源 · 可调强弱与磁极',
    description: '提供上下方向近似均匀的磁场（红色 N 极、蓝色 S 极）。可调换上下磁极改变方向，也可增减磁场强度（磁感线疏密变化）。',
    labelPosMm: [-74.0, 8.0, 82.0],
    focusPose: { pos: [-0.018, 0.128, 0.135], target: [-0.058, 0.046, -0.008] },
    nodePrefixes: ['magnet_assembly', 'magnet_'],
  },
  conductor_rod: {
    id: 'conductor_rod',
    name: '导体棒 ab',
    role: '受力运动核心 · 轻质金属棒',
    description: '架在平行金属导轨上的轻质金属棒。导轨摩擦力恒定，安培力 F=BIL 随电流与磁场变化，直接改变导体棒加速度。',
    labelPosMm: [-49.5, 8.0, 52.0],
    focusPose: { pos: [-0.012, 0.108, 0.102], target: [-0.050, 0.042, -0.008] },
    nodePrefixes: ['conductor_rod'],
  },
  metal_rails: {
    id: 'metal_rails',
    name: '平行金属导轨',
    role: '导电与恒定滚动摩擦支撑',
    description: '两根彼此绝缘的黄铜平行导轨，为导体棒 ab 提供水平滚动轨道并将电流平稳导入导体棒。',
    labelPosMm: [-24.0, -14.0, 44.0],
    focusPose: { pos: [0.012, 0.105, 0.108], target: [-0.044, 0.038, -0.006] },
    nodePrefixes: ['shared_rails', 'realistic_rail_base', 'metal_rails', 'rail_'],
  },
  rheostat: {
    id: 'rheostat',
    name: '滑动变阻器',
    role: '电流调节 · 改变接入阻值',
    description: '串联在回路中的滑动变阻器（一上一下接法）。向右移动滑片减小接入电阻、增大电流；向左移动增大电阻、减小电流。',
    labelPosMm: [18.0, -48.0, 50.0],
    focusPose: { pos: [0.038, 0.105, 0.138], target: [0.018, 0.028, 0.048] },
    nodePrefixes: ['realistic_rheostat', 'rheostat_', 'schem_rheostat'],
  },
  battery_pack: {
    id: 'battery_pack',
    name: '3V 直流电源（可对调正负极）',
    role: '供电电源 · 2 节干电池串联',
    description: '提供 3V 直流电源。对调正、负极可反向改变流过导体棒 ab 的电流方向，使安培力与运动方向随之反转。',
    labelPosMm: [78.0, 38.0, 46.0],
    focusPose: { pos: [0.118, 0.125, 0.064], target: [0.078, 0.026, -0.038] },
    nodePrefixes: ['realistic_battery', 'battery_', 'schem_bat_polarity', 'schem_battery'],
  },
  switch_s: {
    id: 'switch_s',
    name: '单刀闸刀开关 S',
    role: '电路通断控制',
    description: '控制整个串联回路的通断。闭合时电流通过导体棒 ab 产生安培力；断开时电流归零、导体棒在摩擦力作用下减速静止。',
    labelPosMm: [84.0, -22.0, 44.0],
    focusPose: { pos: [0.116, 0.102, 0.102], target: [0.082, 0.028, 0.022] },
    nodePrefixes: ['realistic_switch', 'switch_', 'schem_switch'],
  },
  wiring: {
    id: 'wiring',
    name: '连接导线',
    role: '串联导电回路',
    description: '将电源、开关 S、滑动变阻器与平行金属导轨依次串联成闭合回路。',
    labelPosMm: [50.0, -32.0, 22.0],
    focusPose: { pos: [0.024, 0.255, 0.275], target: [-0.002, 0.032, -0.002] },
    nodePrefixes: ['realistic_wiring', 'wire_', 'schematic_only', 'schem_wires'],
  },
};

const D = AMPERE_DIMENSIONS;

type PointMm = readonly [number, number, number];

// Both assemblies must clear their seats before they can turn. The battery
// clears the fixed cell partitions and the magnet slides out past the left rail
// supports before rotating, then returns along the same line.
export const CHANGEOVER = {
  batteryLiftMm: 19,
  magnetTravelMm: 63,
  magnetLiftMm: 8,
} as const;

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function withdrawal(t: number): number {
  return smoothstep(Math.min(t, 1 - t) / 0.28);
}

export function turnAngle(t: number): number {
  return Math.PI * smoothstep((t - 0.28) / 0.44);
}

function cubic(a: PointMm, b: PointMm, c: PointMm, d: PointMm): THREE.CubicBezierCurve3 {
  return new THREE.CubicBezierCurve3(s2t(...a), s2t(...b), s2t(...c), s2t(...d));
}

// Exact Sculta control polygons. The fixed leads share immutable curves so
// moving the rod or wiper does not resample the jacket centerlines.
const toClip = [
  cubic([91.8, 6, 17.6], [98, 6, 17.6], [100.5, 6, 15.1], [104, 5.3, 15.1]),
  cubic([104, 5.3, 15.1], [116.5, 2.8, 15.1], [117, -13.5, 25.7], [99, -13.5, 25.7]),
];
const toB = [
  cubic([65.5, -29, 25.7], [65.5, -43, 25.7], [63, -47, 14.2], [60, -57, 14.2]),
  cubic([60, -57, 14.2], [57.3, -66, 14.2], [53, -73, 14.2], [47, -73, 16]),
  cubic([47, -73, 16], [41, -73, 17.8], [37.8, -72, 26.5], [37.8, -65.4, 26.5]),
];
const toFront = [
  cubic([-11.2, -41, 38], [-11.2, -35, 38], [-16.8, -36, 28], [-16.8, -30, 26.5]),
  cubic([-16.8, -30, 26.5], [-16.8, -24, 25], [-9, -27, 27.3], [-9, -21, 27.3]),
];
const toLeft = [
  cubic([-2, 30, 27.3], [12, 30, 27.3], [20, 15, 14.2], [32, 10, 14.2]),
  cubic([32, 10, 14.2], [44, 5, 14.2], [54, 6, 17.6], [64.2, 6, 17.6]),
];
const toLeftTab = [batteryPigtail(D.xBatPostL, D.yBatC, D.zBoard, false)];
const fromRightTab = [batteryPigtail(D.xBatPostR, D.yBatC, D.zBoard)];

export function buildRealisticCurrentLoop(
  xRodMm: number, xWiperMm: number,
): THREE.CurvePath<THREE.Vector3> {
  const loop = new THREE.CurvePath<THREE.Vector3>();
  const right = s2t(D.xBatPostR, D.yBatPost, D.zBatClamp);
  let tip = right;
  const line = (x: number, y: number, z: number) => {
    const end = s2t(x, y, z);
    loop.add(new THREE.LineCurve3(tip, end));
    tip = end;
  };
  const lead = (curves: THREE.CubicBezierCurve3[]) => {
    loop.add(new THREE.LineCurve3(tip, curves[0].v0));
    for (const curve of curves) loop.add(curve);
    tip = curves[curves.length - 1].v3;
  };

  lead(toClip);
  line(D.xSwJaw, D.ySwPostR, 25.7);
  line(D.xSwJaw, D.ySwC, D.zMid);
  line(D.xSwHinge, D.ySwC, D.zMid);
  line(D.xSwPostL, D.ySwC, 25.7);
  lead(toB);

  // B -> exposed front turns -> spring shoe -> chrome bar -> axial clamp C.
  line(37.8, -58.4, D.zRhCoil);
  line(37.8, -58.4, 24.8);
  line(34, -54.55, 24.8);
  line(33.5, -54.7, D.zRhCoil);
  line(xWiperMm, -54.7, D.zRhCoil);
  line(xWiperMm, -55.8, D.zRhRod);
  line(xWiperMm, D.yRhC, D.zRhRod);
  line(-11.2, D.yRhC, D.zRhRod);
  lead(toFront);

  // Travel up the two risers. Include the rail-to-rod contacts explicitly.
  line(-9, D.yRailA, 27.3);
  line(-9, D.yRailA, 21.1);
  line(-17, D.yRailA, 21.1);
  line(-17, D.yRailA, D.zRail);
  line(xRodMm, D.yRailA, D.zRail);
  line(xRodMm, D.yRailA, D.zRod);
  line(xRodMm, D.yRailB, D.zRod);
  line(xRodMm, D.yRailB, D.zRail);
  line(-17, D.yRailB, D.zRail);
  line(-17, D.yRailB, 21.1);
  line(-9, D.yRailB, 21.1);
  line(-9, D.yRailB, 27.3);
  lead(toLeft);

  // Only the cell pair exchanges places. Both end tabs and the rear
  // bridge remain fixed. Signed current controls direction on this path.
  const front = D.yBatC - 19.2;
  const back = D.yBatC + 19.2;
  line(D.xBatPostL, D.yBatPost, D.zBatClamp);
  lead(toLeftTab);
  line(D.xBatPostL, D.yBatC - 22.3, D.zBoard + 9.4);
  line(D.xBatPostL, front, D.zBoard + 9.4);
  line(D.xBatPostL, front, D.zBatCenter);
  line(D.xBatPostL, back, D.zBatCenter);
  line(D.xBatPostR, back, D.zBatCenter);
  line(D.xBatPostR, front, D.zBatCenter);
  line(D.xBatPostR, front, D.zBoard + 9.4);
  line(D.xBatPostR, D.yBatC - 22.3, D.zBoard + 9.4);
  lead(fromRightTab);
  loop.add(new THREE.LineCurve3(tip, right));
  return loop;
}

export function buildSchematicCurrentLoop(xRodMm: number, xWiperMm: number): THREE.CurvePath<THREE.Vector3> {
  const loop = new THREE.CurvePath<THREE.Vector3>();
  const pts: Array<readonly [number, number, number]> = [
    [D.xBatC + 7.5, D.yBatC, D.zMid],
    [110.0, D.yBatC, D.zMid],
    [110.0, D.ySwC, D.zMid],
    [D.xSwJaw, D.ySwC, D.zMid],
    [D.xSwHinge, D.ySwC, D.zMid],
    [54.0, D.ySwC, D.zMid],
    [54.0, D.yRhC, D.zMid],
    [D.xRhC + 18.0, D.yRhC, D.zMid],
    [xWiperMm, D.yRhC, D.zMid],
    [xWiperMm, D.yRhC, D.zMid + 12.0],
    [-6.0, D.yRhC, D.zMid + 12.0],
    [-6.0, D.yRhC, D.zMid],
    [-6.0, D.yRailA, D.zMid],
    [-17.0, D.yRailA, D.zMid],
    [-17.0, D.yRailA, D.zRail],
    [xRodMm, D.yRailA, D.zRail],
    [xRodMm, D.yRailA, D.zRod],
    [xRodMm, D.yRailB, D.zRod],
    [xRodMm, D.yRailB, D.zRail],
    [-17.0, D.yRailB, D.zRail],
    [-17.0, D.yRailB, D.zMid],
    [14.0, D.yRailB, D.zMid],
    [14.0, D.yBatC, D.zMid],
    [D.xBatC - 7.5, D.yBatC, D.zMid],
    [D.xBatC + 7.5, D.yBatC, D.zMid],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = s2t(...pts[i]);
    const b = s2t(...pts[i + 1]);
    if (a.distanceToSquared(b) > 1e-8) {
      loop.add(new THREE.LineCurve3(a, b));
    }
  }
  return loop;
}
