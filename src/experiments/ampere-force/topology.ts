import * as THREE from 'three';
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
  zRod: 42.25,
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
  xBatPostL: 53.5,
  xBatPostR: 102.5,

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
    nodePrefixes: ['realistic_wiring', 'wire_', 'solder_joints', 'schematic_only', 'schem_wires'],
  },
};

const D = AMPERE_DIMENSIONS;

function makeSmoothCurve(ptsMm: ReadonlyArray<readonly [number, number, number]>): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const vecs = ptsMm.map(([x, y, z]) => s2t(x, y, z));
  path.add(new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.25));
  return path;
}

/**
 * Builds the continuous closed current path (in Three.js meters) synced to BOTH:
 *  - moving conductor rod `xRodMm`
 *  - moving rheostat wiper `xWiperMm` (shows exact active resistance segment!)
 */
export function buildRealisticCurrentLoop(xRodMm: number, xWiperMm: number): THREE.CurvePath<THREE.Vector3> {
  const loop = new THREE.CurvePath<THREE.Vector3>();

  // 1. Battery Right Post -> Switch Clip Side Post
  loop.add(
    makeSmoothCurve([
      [102.5, 38.0, D.zBoard + 11.5],
      [114.0, 30.0, D.zBoard + 2.5],
      [114.0, -2.0, D.zBoard + 2.5],
      [106.0, -11.5, D.zBoard + 2.5],
      [92.0, -13.5, D.zBoard + 11.0],
    ])
  );
  // 2. Across Switch S
  loop.add(new THREE.LineCurve3(s2t(92.0, -13.5, D.zBoard + 11.0), s2t(92.0, -22.0, D.zMid)));
  loop.add(new THREE.LineCurve3(s2t(92.0, -22.0, D.zMid), s2t(72.0, -22.0, D.zMid)));
  loop.add(new THREE.LineCurve3(s2t(72.0, -22.0, D.zMid), s2t(65.5, -22.0, D.zBoard + 11.0)));

  // 3. Switch Hinge Post -> Rheostat Right Front Lower Post B (37.8, -55.6)
  loop.add(
    makeSmoothCurve([
      [65.5, -22.0, D.zBoard + 11.0],
      [56.0, -32.0, D.zBoard + 2.5],
      [50.0, -56.0, D.zBoard + 2.5],
      [42.0, -58.5, D.zBoard + 8.0],
      [37.8, -55.6, D.zRhCoil - 0.5],
    ])
  );

  // 4. Through active turns of Rheostat -> up Wiper P -> along Chrome Slide Rod -> Left Upper Post C
  loop.add(new THREE.LineCurve3(s2t(37.8, -55.6, D.zRhCoil - 0.5), s2t(34.0, D.yRhC, D.zRhCoil + 6.6)));
  if (Math.abs(34.0 - xWiperMm) > 0.5) {
    loop.add(new THREE.LineCurve3(s2t(34.0, D.yRhC, D.zRhCoil + 6.6), s2t(xWiperMm, D.yRhC, D.zRhCoil + 6.6)));
  }
  loop.add(new THREE.LineCurve3(s2t(xWiperMm, D.yRhC, D.zRhCoil + 6.6), s2t(xWiperMm, D.yRhC, D.zRhRod)));
  loop.add(new THREE.LineCurve3(s2t(xWiperMm, D.yRhC, D.zRhRod), s2t(-13.0, D.yRhC, D.zRhRod)));

  // 5. Rheostat Left Upper Post C -> Front Rail a Terminal
  loop.add(
    makeSmoothCurve([
      [-13.0, -48.0, D.zRhRod],
      [-16.0, -48.0, D.zBoard + 12.0],
      [8.0, -34.0, D.zBoard + 3.0],
      [4.0, -20.0, D.zBoard + 8.0],
      [-9.0, D.yRailA, D.zSub + 6.2],
    ])
  );

  // 6. Front Rail a -> Conductor Rod ab -> Back Rail b
  loop.add(new THREE.LineCurve3(s2t(-9.0, D.yRailA, D.zSub + 6.2), s2t(-17.0, D.yRailA, D.zRail)));
  loop.add(new THREE.LineCurve3(s2t(-17.0, D.yRailA, D.zRail), s2t(xRodMm, D.yRailA, D.zRail)));
  loop.add(new THREE.LineCurve3(s2t(xRodMm, D.yRailA, D.zRod), s2t(xRodMm, D.yRailB, D.zRod)));
  loop.add(new THREE.LineCurve3(s2t(xRodMm, D.yRailB, D.zRail), s2t(-17.0, D.yRailB, D.zRail)));
  loop.add(new THREE.LineCurve3(s2t(-17.0, D.yRailB, D.zRail), s2t(-9.0, D.yRailB, D.zSub + 6.2)));

  // 7. Back Rail b Terminal -> Battery Left Post
  loop.add(
    makeSmoothCurve([
      [-9.0, D.yRailB, D.zSub + 6.2],
      [6.0, 46.0, D.zBoard + 2.5],
      [30.0, 50.0, D.zBoard + 2.5],
      [44.0, 44.0, D.zBoard + 2.5],
      [53.5, 38.0, D.zBoard + 11.5],
    ])
  );

  // 8. Internal bridge through Battery Pack
  loop.add(new THREE.LineCurve3(s2t(53.5, 38.0, D.zBoard + 11.5), s2t(102.5, 38.0, D.zBoard + 11.5)));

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
    [xRodMm, D.yRailA, D.zRod],
    [xRodMm, D.yRailB, D.zRod],
    [-17.0, D.yRailB, D.zRail],
    [-17.0, D.yRailB, D.zMid],
    [14.0, D.yRailB, D.zMid],
    [14.0, D.yBatC, D.zMid],
    [D.xBatC - 8.5, D.yBatC, D.zMid],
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
