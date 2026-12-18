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
  xRailC: -48.0,
  yRailC: 6.0,
  zMagMid: 46.0,
  zRail: 38.0,
  rRail: 1.8,
  rRod: 2.4,
  zRod: 42.25,
  xRod0: -43.5,
  rodMinOffsetMm: -20.5, // Stops cleanly just inside left rubber bumper (-69.5 + 1.4 + 2.4 = -65.7 -> offset -22.2)
  rodMaxOffsetMm: 20.5,  // Stops cleanly just inside right rubber bumper (-17.5 - 1.4 - 2.4 = -21.3 -> offset +22.2)
  yRailA: -16.0,         // Front rail a
  yRailB: 28.0,          // Back rail b

  // Back-Right Zone: Reversible 3V Series Battery Pack
  xBatC: 66.0,
  yBatC: 34.0,
  xBatPostL: 41.5,
  xBatPostR: 90.5,

  // Front-Right Zone: J2352 Knife Switch S
  xSwC: 66.0,
  ySwC: -30.0,
  xSwHinge: 54.0,
  xSwJaw: 74.0,
  xSwPostL: 47.5,
  ySwPostR: -21.5,
} as const;

export function s2t(xMm: number, yMm: number, zMm: number): THREE.Vector3 {
  return new THREE.Vector3(xMm * 0.001, zMm * 0.001, -yMm * 0.001);
}

export type ComponentId =
  | 'horseshoe_magnet'
  | 'conductor_rod'
  | 'metal_rails'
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
    role: '磁场来源 · 可调换上下磁极',
    description: '提供上下方向近似均匀的强磁场（红色 N 极、蓝色 S 极）。调换上下磁极可改变磁场方向，从而改变导体棒受力方向。',
    labelPosMm: [-68.0, 6.0, 82.0],
    focusPose: { pos: [-0.012, 0.128, 0.135], target: [-0.052, 0.046, -0.006] },
    nodePrefixes: ['magnet_assembly', 'magnet_'],
  },
  conductor_rod: {
    id: 'conductor_rod',
    name: '导体棒 ab',
    role: '受力运动核心 · 轻质金属棒',
    description: '架在两根平行金属导轨上的轻质金属棒。通电时在磁场中受到水平方向的安培力作用而沿导轨滚动。',
    labelPosMm: [-43.5, 6.0, 52.0],
    focusPose: { pos: [-0.006, 0.108, 0.102], target: [-0.044, 0.042, -0.006] },
    nodePrefixes: ['conductor_rod'],
  },
  metal_rails: {
    id: 'metal_rails',
    name: '平行金属导轨',
    role: '导电与低摩擦支撑',
    description: '两根彼此绝缘的黄铜平行导轨，既为导体棒 ab 提供水平滚动轨道，又将电源电流平稳导入导体棒。',
    labelPosMm: [-18.0, -16.0, 44.0],
    focusPose: { pos: [0.018, 0.105, 0.108], target: [-0.038, 0.038, -0.004] },
    nodePrefixes: ['shared_rails', 'realistic_rail_base', 'metal_rails', 'rail_'],
  },
  battery_pack: {
    id: 'battery_pack',
    name: '3V 直流电源（可对调正负极）',
    role: '供电电源 · 2 节干电池串联',
    description: '提供直流电流。对调电源正、负极可反向改变流过导体棒 ab 的电流方向，使安培力与运动方向随之反转。',
    labelPosMm: [66.0, 34.0, 46.0],
    focusPose: { pos: [0.105, 0.125, 0.068], target: [0.066, 0.026, -0.034] },
    nodePrefixes: ['realistic_battery', 'battery_', 'schem_bat_polarity', 'schem_battery'],
  },
  switch_s: {
    id: 'switch_s',
    name: '单刀闸刀开关 S',
    role: '电路通断控制',
    description: '控制整个串联回路的通断。闭合时电流通过导体棒 ab 产生安培力；断开时电流归零、安培力消失。',
    labelPosMm: [66.0, -30.0, 44.0],
    focusPose: { pos: [0.098, 0.102, 0.112], target: [0.064, 0.028, 0.030] },
    nodePrefixes: ['realistic_switch', 'switch_', 'schem_switch'],
  },
  wiring: {
    id: 'wiring',
    name: '连接导线',
    role: '串联导电回路',
    description: '采用低阻铜芯导线将电源、开关 S 与平行金属导轨依次串联成闭合回路。',
    labelPosMm: [18.0, -40.0, 22.0],
    focusPose: { pos: [0.024, 0.245, 0.268], target: [-0.002, 0.034, -0.002] },
    nodePrefixes: ['realistic_wiring', 'wire_', 'solder_joints', 'schematic_only', 'schem_wires'],
  },
};

const D = AMPERE_DIMENSIONS;

function makeBezierCurve(ptsMm: ReadonlyArray<readonly [number, number, number]>): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const vecs = ptsMm.map(([x, y, z]) => s2t(x, y, z));
  const curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal', 0.25);
  path.add(curve);
  return path;
}

/**
 * Builds the continuous closed current path (in Three.js meters) for the
 * CURRENT position of the conductor rod `xRodMm`!
 * Direction returned is the default polarity (Battery + at right -> Switch -> Rail a -> Rod a->b -> Rail b -> Battery - at left).
 * When `currentReversed` is true, chevrons march backward along the exact same loop!
 */
export function buildRealisticCurrentLoop(xRodMm: number): THREE.CurvePath<THREE.Vector3> {
  const loop = new THREE.CurvePath<THREE.Vector3>();

  // 1. Battery Right Post -> Switch Clip Side Post
  loop.add(
    makeBezierCurve([
      [90.5, 34.0, D.zBoard + 11.5],
      [102.0, 28.0, D.zBoard + 2.5],
      [102.0, -8.0, D.zBoard + 2.5],
      [92.0, -18.5, D.zBoard + 2.5],
      [74.0, -21.5, D.zBoard + 11.0],
    ])
  );
  // 2. Across Switch S (Clip -> Blade -> Hinge -> Left Post)
  loop.add(new THREE.LineCurve3(s2t(74.0, -21.5, D.zBoard + 11.0), s2t(74.0, -30.0, D.zMid)));
  loop.add(new THREE.LineCurve3(s2t(74.0, -30.0, D.zMid), s2t(54.0, -30.0, D.zMid)));
  loop.add(new THREE.LineCurve3(s2t(54.0, -30.0, D.zMid), s2t(47.5, -30.0, D.zBoard + 11.0)));

  // 3. Switch Left Post -> Front Rail a Terminal
  loop.add(
    makeBezierCurve([
      [47.5, -30.0, D.zBoard + 11.0],
      [36.0, -40.0, D.zBoard + 2.5],
      [18.0, -42.0, D.zBoard + 2.5],
      [4.0, -30.0, D.zBoard + 2.5],
      [-3.0, D.yRailA, D.zSub + 6.2],
    ])
  );

  // 4. Front Rail a up to rod contact point (xRodMm, yRailA, zRail)
  loop.add(new THREE.LineCurve3(s2t(-3.0, D.yRailA, D.zSub + 6.2), s2t(-11.0, D.yRailA, D.zRail)));
  loop.add(new THREE.LineCurve3(s2t(-11.0, D.yRailA, D.zRail), s2t(xRodMm, D.yRailA, D.zRail)));

  // 5. Across Conductor Rod ab (a -> b)
  loop.add(new THREE.LineCurve3(s2t(xRodMm, D.yRailA, D.zRod), s2t(xRodMm, D.yRailB, D.zRod)));

  // 6. Back Rail b down to Terminal b
  loop.add(new THREE.LineCurve3(s2t(xRodMm, D.yRailB, D.zRail), s2t(-11.0, D.yRailB, D.zRail)));
  loop.add(new THREE.LineCurve3(s2t(-11.0, D.yRailB, D.zRail), s2t(-3.0, D.yRailB, D.zSub + 6.2)));

  // 7. Back Rail b Terminal -> Battery Left Post
  loop.add(
    makeBezierCurve([
      [-3.0, D.yRailB, D.zSub + 6.2],
      [6.0, 44.0, D.zBoard + 2.5],
      [24.0, 48.0, D.zBoard + 2.5],
      [34.0, 40.0, D.zBoard + 2.5],
      [41.5, 34.0, D.zBoard + 11.5],
    ])
  );

  // 8. Internal bridge through Battery Pack (Left -> Right)
  loop.add(new THREE.LineCurve3(s2t(41.5, 34.0, D.zBoard + 11.5), s2t(90.5, 34.0, D.zBoard + 11.5)));

  return loop;
}

export function buildSchematicCurrentLoop(xRodMm: number): THREE.CurvePath<THREE.Vector3> {
  const loop = new THREE.CurvePath<THREE.Vector3>();
  const pts: Array<readonly [number, number, number]> = [
    [D.xBatC + 7.5, D.yBatC, D.zMid],
    [94.0, D.yBatC, D.zMid],
    [94.0, D.ySwC, D.zMid],
    [D.xSwJaw, D.ySwC, D.zMid],
    [D.xSwHinge, D.ySwC, D.zMid],
    [14.0, D.ySwC, D.zMid],
    [14.0, D.yRailA, D.zMid],
    [-11.0, D.yRailA, D.zMid],
    [-11.0, D.yRailA, D.zRail],
    [xRodMm, D.yRailA, D.zRod],
    [xRodMm, D.yRailB, D.zRod],
    [-11.0, D.yRailB, D.zRail],
    [-11.0, D.yRailB, D.zMid],
    [14.0, D.yRailB, D.zMid],
    [14.0, D.yBatC, D.zMid],
    [D.xBatC - 8.5, D.yBatC, D.zMid],
    [D.xBatC + 7.5, D.yBatC, D.zMid],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    loop.add(new THREE.LineCurve3(s2t(...pts[i]), s2t(...pts[i + 1])));
  }
  return loop;
}
