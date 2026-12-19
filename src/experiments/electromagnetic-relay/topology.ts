import * as THREE from 'three';
import type { CameraPose } from '../../core/types';

/**
 * Authoritative Single-Source-of-Truth Layout & Circuit Topology
 * for the Electromagnetic Relay (电磁继电器演示仪).
 *
 * Units: millimeters in Sculta Z-up, converted via s2t(x, y, z) -> Three.js meters Y-up.
 */
export const RELAY_DIMENSIONS = {
  zBoard: 13.0,
  zSub: 19.0,
  zMid: 27.0,

  // Zone A: Low-Voltage Control Circuit (3V)
  xBatC: -102.0,
  xCell1: -108.8,
  xCell2: -95.2,
  xSw: -102.0,
  ySwHinge: 14.0,
  ySwJaw: 30.0,

  // Zone B: Center Relay
  xSpr: -42.0,
  xPiv: -28.0,
  xCoil: -4.0,
  yCoil: 6.0,
  xCon: 32.0,
  zPole: 52.2,
  zPiv: 59.0,
  zSpringAnchor: 24.0,
  springRestLengthMm: 34.6,
  zContactA: 61.4,
  zContactC: 50.3,

  // Zone C: High-Voltage Working Circuit (12V)
  xLamp: 92.0,
  yGreen: 40.0,
  yRed: -4.0,
  xWp: 92.0,
  yWp: -52.0,
} as const;

export function s2t(xMm: number, yMm: number, zMm: number): THREE.Vector3 {
  return new THREE.Vector3(xMm * 0.001, zMm * 0.001, -yMm * 0.001);
}

export type ComponentId =
  | 'control_battery'
  | 'switch_s'
  | 'electromagnet'
  | 'armature_spring'
  | 'contacts_abc'
  | 'lamp_green'
  | 'lamp_red'
  | 'work_power'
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
  control_battery: {
    id: 'control_battery',
    name: '3V 低压控制电源',
    role: '低压控制电路 · 直流电源',
    description: '2 节 1.5V 干电池反向串联构成 3V 安全低压电源，仅为电磁铁线圈提供微弱控制电流。',
    labelPosMm: [-102.0, -34.0, 40.0],
    focusPose: { pos: [-0.052, 0.125, 0.132], target: [-0.102, 0.028, 0.034] },
    nodePrefixes: ['realistic_battery', 'battery_', 'schem_battery'],
  },
  switch_s: {
    id: 'switch_s',
    name: '控制开关 S',
    role: '低压控制电路 · 闸刀开关',
    description: '控制低压电磁铁线圈通断。闭合时电磁铁得电吸合衔铁；断开时线圈失磁、弹簧拉回衔铁。',
    labelPosMm: [-102.0, 22.0, 44.0],
    focusPose: { pos: [-0.048, 0.120, 0.068], target: [-0.102, 0.030, -0.022] },
    nodePrefixes: ['realistic_switch', 'switch_', 'schem_switch'],
  },
  electromagnet: {
    id: 'electromagnet',
    name: '电磁铁（接线柱 D、E）',
    role: '电磁执行核心 · 通电生磁',
    description: '控制电流经 D、E 流过漆包线绕组，按安培定则使铁芯上端呈 N 极、下端呈 S 极，产生强大磁吸力。',
    labelPosMm: [-4.0, 6.0, 44.0],
    focusPose: { pos: [0.028, 0.118, 0.102], target: [-0.004, 0.042, -0.006] },
    nodePrefixes: ['realistic_electromagnet', 'shared_electromagnet', 'schematic_coils', 'electromagnet_', 'coil_'],
  },
  armature_spring: {
    id: 'armature_spring',
    name: '衔铁与复位弹簧',
    role: '杠杆传动 · 弹性复归',
    description: '软铁衔铁绕支点转动。通电时受磁吸力向下偏转；断电时左侧拉簧释放弹性势能将其拉回常闭位。',
    labelPosMm: [-32.0, 6.0, 72.0],
    focusPose: { pos: [-0.015, 0.128, 0.105], target: [-0.026, 0.054, -0.006] },
    nodePrefixes: ['moving_armature', 'reset_spring', 'shared_spring_mount', 'armature_', 'fulcrum_', 'spring_'],
  },
  contacts_abc: {
    id: 'contacts_abc',
    name: '动静触点（A 常闭 / B 动 / C 常开）',
    role: '高压工作电路 · 自动转换开关',
    description: '常态下动触点 B 与上静触点 A（常闭）接通绿灯；电磁铁吸合后 B 脱离 A 并接通下静触点 C（常开）点亮红灯。',
    labelPosMm: [34.0, 10.0, 74.0],
    focusPose: { pos: [0.078, 0.095, 0.056], target: [0.032, 0.056, -0.006] },
    nodePrefixes: ['shared_contacts', 'realistic_contacts', 'contact_', 'moving_contact_', 'relay_internal_leads'],
  },
  lamp_green: {
    id: 'lamp_green',
    name: '绿灯（常闭工作支路）',
    role: '工作电路 · 待机/正常指示',
    description: '串联在常闭静触点 A 支路中。控制开关 S 断开、电磁铁无磁性时，绿灯回路闭合而发光。',
    labelPosMm: [92.0, 40.0, 48.0],
    focusPose: { pos: [0.132, 0.118, 0.054], target: [0.092, 0.032, -0.040] },
    nodePrefixes: ['realistic_lamp_green', 'shared_lamp_green', 'lamp_green_'],
  },
  lamp_red: {
    id: 'lamp_red',
    name: '红灯（常开工作支路）',
    role: '工作电路 · 启动/报警指示',
    description: '串联在常开静触点 C 支路中。控制开关 S 闭合、衔铁被吸下使 B—C 接通时，红灯回路闭合而发光。',
    labelPosMm: [92.0, -4.0, 48.0],
    focusPose: { pos: [0.136, 0.112, 0.096], target: [0.092, 0.032, 0.004] },
    nodePrefixes: ['realistic_lamp_red', 'shared_lamp_red', 'lamp_red_'],
  },
  work_power: {
    id: 'work_power',
    name: '12V 独立工作电源',
    role: '高压工作电路 · 独立供电',
    description: '与低压控制电路在电气上完全隔离，经继电器动触点 B 分别为绿灯或红灯支路提供工作电流。',
    labelPosMm: [92.0, -52.0, 46.0],
    focusPose: { pos: [0.132, 0.118, 0.148], target: [0.092, 0.028, 0.052] },
    nodePrefixes: ['realistic_work_power', 'work_power_', 'schem_wp_'],
  },
  wiring: {
    id: 'wiring',
    name: '双回路导线与接线柱',
    role: '电气隔离 · 双电路布线',
    description: '左侧低压控制回路与右侧高压工作回路各自成环、互不导通，仅通过继电器磁场与机械衔铁耦合。',
    labelPosMm: [0.0, -50.0, 34.0],
    focusPose: { pos: [0.024, 0.255, 0.245], target: [0.0, 0.030, 0.0] },
    nodePrefixes: ['realistic_wiring', 'realistic_wires_', 'binding_posts_', 'schematic_wires'],
  },
};

export type FaultModeId =
  | 'none'
  | 'low_control_battery'
  | 'coil_open'
  | 'spring_broken'
  | 'contact_c_oxidized'
  | 'work_power_off';

export interface FaultDefinition {
  id: FaultModeId;
  label: string;
  symptom: string;
  cause: string;
}

export const FAULT_DEFINITIONS: readonly FaultDefinition[] = [
  {
    id: 'none',
    label: '正常状态（3V 控制 / 12V 工作）',
    symptom: '开关 S 断开时绿灯亮；闭合 S 后电磁铁吸合衔铁，动触点 B 切至常开触点 C，红灯亮、绿灯灭。',
    cause: '低压控制电路与高压工作电路各自完好，电磁铁吸力与复位弹簧弹力配合恰当。',
  },
  {
    id: 'low_control_battery',
    label: '控制电源亏电（1.0V 吸力不足）',
    symptom: '闭合开关 S 后线圈仅有微弱电流与磁场，衔铁拉不动，绿灯始终常亮、红灯无法点亮。',
    cause: '控制电池电压过低导致电流太小，电磁铁产生的磁吸力小于复位弹簧的拉力。',
  },
  {
    id: 'coil_open',
    label: '电磁铁线圈断路',
    symptom: '无论开关 S 闭合还是断开，控制回路均无电流、电磁铁无磁性，始终停在常闭绿灯状态。',
    cause: '电磁铁漆包线或接线柱 D、E 内部断线，控制电路形成断路。',
  },
  {
    id: 'spring_broken',
    label: '复位弹簧失效',
    symptom: '闭合 S 后红灯正常亮起，但断开 S、磁性消失后衔铁无法自动弹回常闭触点 A，绿灯无法恢复。',
    cause: '左侧拉簧脱落或失去弹性，断电后缺少恢复力矩将衔铁拉回原位。',
  },
  {
    id: 'contact_c_oxidized',
    label: '常开静触点 C 氧化',
    symptom: '闭合 S 后衔铁正常吸合、绿灯熄灭，但红灯依然不亮，出现双灯皆灭的异常现象。',
    cause: '下静触点 C 表面氧化形成绝缘层，动触点 B 压下后 B—C 支路仍无法导通。',
  },
  {
    id: 'work_power_off',
    label: '工作电源断电（双回路独立验证）',
    symptom: '闭合/断开 S 时控制电流、电磁铁磁吸与衔铁切换均完全正常，但红灯和绿灯始终不亮。',
    cause: '高压工作电源断电；直观证明控制电路与工作电路相互独立、各自由独立电源供电。',
  },
];

export interface RelayTopologyInput {
  switchClosed: boolean;
  contactAClosed: boolean;
  contactCClosed: boolean;
  faultMode: FaultModeId;
}

export interface RelayTopologyResult {
  controlVoltageV: number;
  controlCircuitClosed: boolean;
  controlSteadyCurrentNorm: number;
  workPowerAvailable: boolean;
  greenLampLit: boolean;
  redLampLit: boolean;
  activeWorkBranch: 'none' | 'green' | 'red';
  springActive: boolean;
}

export function evaluateRelayTopology(input: RelayTopologyInput): RelayTopologyResult {
  const { switchClosed, contactAClosed, contactCClosed, faultMode } = input;

  const controlVoltageV = faultMode === 'low_control_battery' ? 1.0 : 3.0;
  const controlCircuitClosed = switchClosed && faultMode !== 'coil_open';
  const controlSteadyCurrentNorm = controlCircuitClosed
    ? faultMode === 'low_control_battery'
      ? 0.28
      : 1.0
    : 0.0;

  const workPowerAvailable = faultMode !== 'work_power_off';
  const greenLampLit = workPowerAvailable && contactAClosed;
  const redLampLit = workPowerAvailable && contactCClosed && faultMode !== 'contact_c_oxidized';

  const activeWorkBranch: 'none' | 'green' | 'red' = redLampLit
    ? 'red'
    : greenLampLit
      ? 'green'
      : 'none';

  return {
    controlVoltageV,
    controlCircuitClosed,
    controlSteadyCurrentNorm,
    workPowerAvailable,
    greenLampLit,
    redLampLit,
    activeWorkBranch,
    springActive: faultMode !== 'spring_broken',
  };
}

function buildPolylineCurve(pointsMm: ReadonlyArray<readonly [number, number, number]>): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < pointsMm.length - 1; i++) {
    path.add(new THREE.LineCurve3(s2t(...pointsMm[i]), s2t(...pointsMm[i + 1])));
  }
  return path;
}

/** Control Circuit Current Curve: 3V(+) -> Switch S -> D -> Coil -> E -> 3V(-) */
export function buildControlCircuitCurve(mode: 'realistic' | 'schematic'): THREE.CurvePath<THREE.Vector3> {
  const D = RELAY_DIMENSIONS;
  if (mode === 'schematic') {
    const z = D.zMid + 1.4;
    return buildPolylineCurve([
      [D.xBatC, -43.5, z],
      [D.xBatC, -62.5, z],
      [-124.0, -62.5, z],
      [-124.0, 14.0, z],
      [D.xSw, 14.0, z],
      [D.xSw, 30.0, z],
      [D.xSw, 50.0, z],
      [-26.0, 50.0, z],
      [-26.0, 25.2, z],
      [D.xCoil - 11.8, D.yCoil, 26.5],
      [D.xCoil, D.yCoil - 11.8, 34.0],
      [D.xCoil + 11.8, D.yCoil, 41.0],
      [D.xCoil, D.yCoil + 11.8, 48.0],
      [D.xCoil - 11.8, D.yCoil, 49.6],
      [-26.0, -34.0, 49.6],
      [-26.0, -34.0, z],
      [-76.0, -34.0, z],
      [-76.0, -22.0, z],
      [D.xBatC, -22.0, z],
      [D.xBatC, -27.5, z],
    ]);
  }

  return buildPolylineCurve([
    [D.xCell1, -56.1, D.zBoard + 11.0],
    [D.xCell1, -62.5, D.zBoard + 9.0],
    [-125.0, -62.5, D.zBoard + 6.5],
    [-126.5, -18.0, D.zBoard + 4.4],
    [-125.5, 5.4, D.zBoard + 6.5],
    [D.xSw, 9.8, D.zBoard + 8.0],
    [D.xSw, 14.0, D.zMid + 1.2],
    [D.xSw, 30.0, D.zMid + 1.2],
    [D.xSw, 50.0, D.zBoard + 9.4],
    [-68.0, 54.0, D.zBoard + 8.5],
    [-26.0, 42.0, D.zSub + 9.2],
    [D.xCoil - 14.5, D.yCoil + 6.0, 27.5],
    [D.xCoil, D.yCoil - 14.8, 34.5],
    [D.xCoil + 14.8, D.yCoil, 41.5],
    [D.xCoil, D.yCoil + 14.8, 47.5],
    [D.xCoil - 14.5, D.yCoil - 6.0, 48.5],
    [-26.0, -34.0, D.zSub + 9.2],
    [-64.0, -58.0, D.zBoard + 7.2],
    [D.xCell2, -62.5, D.zBoard + 9.2],
    [D.xCell2, -56.1, D.zBoard + 11.0],
  ]);
}

/** Working Circuit Current Curve for Green (NC, Branch A) or Red (NO, Branch C)
 *  Strictly isolated on the RIGHT half (x >= 24mm) — NEVER crosses onto the left electromagnet or fulcrum!
 */
export function buildWorkingCircuitCurve(
  branch: 'green' | 'red',
  mode: 'realistic' | 'schematic'
): THREE.CurvePath<THREE.Vector3> {
  const D = RELAY_DIMENSIONS;
  if (mode === 'schematic') {
    const z = D.zMid + 1.4;
    if (branch === 'green') {
      return buildPolylineCurve([
        [D.xWp - 11.0, D.yWp, z],
        [24.5, D.yWp, z],
        [24.5, D.yCoil, z],
        [24.5, D.yCoil, D.zPiv + 1.0],
        [D.xCon, D.yCoil, D.zContactA + 1.6],
        [36.0, 22.0, 65.8],
        [36.0, 40.0, 65.8],
        [36.0, 40.0, z],
        [D.xLamp - 13.5, D.yGreen, z],
        [D.xLamp + 13.5, D.yGreen, z],
        [120.0, D.yGreen, z],
        [120.0, D.yWp, z],
        [D.xWp + 4.0, D.yWp, z],
      ]);
    }
    return buildPolylineCurve([
      [D.xWp - 11.0, D.yWp, z],
      [24.5, D.yWp, z],
      [24.5, D.yCoil, z],
      [24.5, D.yCoil, D.zPiv],
      [D.xCon, D.yCoil, D.zContactC + 1.0],
      [36.0, 22.0, 48.2],
      [36.0, -4.0, 48.2],
      [36.0, -4.0, z],
      [D.xLamp - 13.5, D.yRed, z],
      [D.xLamp + 13.5, D.yRed, z],
      [120.0, D.yRed, z],
      [120.0, D.yWp, z],
      [D.xWp + 4.0, D.yWp, z],
    ]);
  }

  if (branch === 'green') {
    return buildPolylineCurve([
      [D.xWp - 12.0, D.yWp + 2.0, D.zBoard + 26.5],
      [60.0, -46.0, D.zBoard + 24.0],
      [36.0, -34.0, D.zSub + 9.2],
      [28.0, -24.0, 31.5],
      [24.5, -10.0, 43.0],
      [24.5, D.yCoil, D.zPiv + 0.8],
      [D.xCon, D.yCoil, D.zContactA + 2.0],
      [36.0, 32.0, 56.0],
      [36.0, 42.0, D.zSub + 9.5],
      [58.0, 43.0, D.zBoard + 10.5],
      [D.xLamp - 13.5, D.yGreen, D.zBoard + 12.0],
      [D.xLamp + 13.5, D.yGreen, D.zBoard + 12.0],
      [122.0, 18.0, D.zBoard + 7.0],
      [122.0, -14.0, D.zBoard + 15.0],
      [122.0, -46.0, D.zBoard + 26.0],
      [D.xWp + 12.0, D.yWp + 2.0, D.zBoard + 26.5],
    ]);
  }

  return buildPolylineCurve([
    [D.xWp - 12.0, D.yWp + 2.0, D.zBoard + 26.5],
    [60.0, -46.0, D.zBoard + 24.0],
    [36.0, -34.0, D.zSub + 9.2],
    [28.0, -24.0, 31.5],
    [24.5, -10.0, 43.0],
    [24.5, D.yCoil, D.zPiv - 0.5],
    [D.xCon, D.yCoil, D.zContactC + 1.0],
    [39.0, 4.0, 38.0],
    [36.0, -10.0, D.zSub + 9.5],
    [58.0, -8.0, D.zBoard + 10.5],
    [D.xLamp - 13.5, D.yRed, D.zBoard + 12.0],
    [D.xLamp + 13.5, D.yRed, D.zBoard + 12.0],
    [122.0, -16.0, D.zBoard + 15.5],
    [122.0, -46.0, D.zBoard + 26.0],
    [D.xWp + 12.0, D.yWp + 2.0, D.zBoard + 26.5],
  ]);
}
