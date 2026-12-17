import * as THREE from 'three';

/**
 * Authoritative Unified Circuit Topology & Master Geometry Blueprint (V5).
 *
 * Single Source of Truth shared across:
 *  - Sculta V5 3D CAD coordinates (mm, Z-up) -> Three.js (m, Y-up) via s2t()
 *  - Physical State Machine (BellPhysics, Ohm's Law with Sliding Rheostat)
 *  - Streamlined Dynamic Current & Magnetic Field Overlays (PhysicsOverlays)
 *  - Interactive 2D/3D Linked Schematic & Part Focus (SchematicPanel / CameraDirector)
 *
 * Complete Series 3V DC Loop (Conventional Current, +3V -> 0V):
 *   1. Battery Pack (+3V, 2 x 1.5V reversed series) -> Red Binding Post -> Switch S (zero-clipping outer loop)
 *   2. Switch S -> Top Red Binding Post -> Contact Screw Bridge
 *   3. Contact Screw -> Silver Contact Rivet -> Elastic Leaf -> Spring Strip -> Spring Mount (Metal Conduction)
 *   4. Spring Mount -> Mid Red Binding Post -> Left Electromagnet Coil (6.5 turns => Left Pole = N)
 *   5. Inter-Coil Copper Jumper -> Right Electromagnet Coil (6.5 turns => Right Pole = S, MMF reinforces)
 *   6. Right Coil -> Sliding Rheostat Upper-Right Terminal D -> Metal Rod -> Wiper P -> Active Resistance Wire -> Lower-Left Terminal A ("一上一下"!)
 *   7. Rheostat Lower-Left Terminal A -> Black Battery Negative Binding Post -> Battery Pack (0V -)
 */

export type Vec3Mm = readonly [number, number, number];

export function s2t(xMm: number, yMm: number, zMm: number): THREE.Vector3 {
  return new THREE.Vector3(xMm * 0.001, zMm * 0.001, -yMm * 0.001);
}

export function v3MmToThree(p: Vec3Mm): THREE.Vector3 {
  return s2t(p[0], p[1], p[2]);
}

/** Master mechanical & electrical dimensions (Sculta mm, Z-up) — 1:1 synced with electric-bell.sculta */
export const BELL_DIMENSIONS = {
  zBoard: 13.0,
  zMid: 27.0,

  // Battery pack (2 x 1.5V reversed series = 3V DC)
  xBatCenter: -94.0,
  xCell1: -100.8, // Left cell:  (+) front (-Y), (-) back (+Y)
  xCell2: -87.2,  // Right cell: (-) front (-Y), (+) back (+Y)
  yBatFront: -50.6,
  yBatBack: -14.2,

  // Knife switch S
  xSwitch: -94.0,
  ySwitchHinge: 6.0,
  ySwitchJaw: 22.0,

  // Spring mount & moving armature kinematic pivot (at clamp exit edge -> zero clipping!)
  xMount: -74.0,
  xPivot: -63.0,
  yPivot: 21.5,

  // Elastic contact leaf flex pivot (world coords at rest)
  xLeafPivot: 2.0,
  yLeafPivot: 22.0,

  // U-shaped electromagnet
  xMagL: -24.0,
  xMagR: 16.0,
  xMagC: -4.0,
  yPole: 10.2,
  yBend: -34.0,
  coilRadius: 9.2,
  coilTurns: 6.5,

  // Sliding Rheostat (滑线变阻器, 0..20 Ohm, "一上一下": Upper-Right D -> Wiper P -> Lower-Left A)
  xRheoCenter: -14.0,
  yRheo: -74.0,
  zRheoCoil: 24.5,
  zRheoRod: 34.8,
  xRheoMin: -44.0,   // Wiper P at Left (0 Ohm, min resistance, max current!)
  xRheoMax: 16.0,    // Wiper P at Right (20 Ohm, max resistance, min current!)
  rheoTravelMm: 60.0,
  rheoMaxOhm: 10.0,
  coilResistanceOhm: 6.0,

  // Contact screw & pad
  xScrew: 14.0,
  yContactRest: 32.0,

  // Bell dome & hammer
  xBell: 79.0,
  yBell: -14.1,
  rBellOuter: 29.0,
  xHammerRest: 78.0,
  yHammerRest: 25.35,
  rHammer: 4.25,
} as const;

export type ComponentId =
  | 'battery_pack'
  | 'switch_s'
  | 'contact_screw'
  | 'spring_contact'
  | 'electromagnet'
  | 'rheostat'
  | 'armature'
  | 'hammer_bell'
  | 'wiring';

export type FaultModeId =
  | 'none'
  | 'cell_reversed'
  | 'weak_battery'
  | 'wire_broken'
  | 'contact_oxidized'
  | 'screw_too_loose'
  | 'screw_too_tight';

export interface FaultDefinition {
  id: FaultModeId;
  label: string;
  symptom: string;
  cause: string;
}

export const FAULT_DEFINITIONS: readonly FaultDefinition[] = [
  {
    id: 'none',
    label: '正常状态',
    symptom: '闭合开关后铃声连续清脆，移动滑线变阻器滑片可调节电流与打铃频率。',
    cause: '两节 1.5 V 电池正确反向串联（3.0 V），回路导通、触点预压适中。',
  },
  {
    id: 'cell_reversed',
    label: '单节电池装反',
    symptom: '闭合开关后电铃完全不响、电磁铁无磁性。',
    cause: '两节 1.5 V 电池电动势相互抵消（1.5 V − 1.5 V = 0 V），回路无电流。',
  },
  {
    id: 'weak_battery',
    label: '电池电量不足 (0.9 V)',
    symptom: '电磁铁仅有微弱磁性，无法克服弹性片弹力吸合衔铁。',
    cause: '电源电压过低导致线圈电流小、磁吸力小于弹性片预紧恢复力。',
  },
  {
    id: 'wire_broken',
    label: '电磁铁回路断线',
    symptom: '开关和触点均闭合，但回路始终断路、无电流与磁性。',
    cause: '滑线变阻器至电源负极的黑色回流导线松脱断路，无法构成闭合回路。',
  },
  {
    id: 'contact_oxidized',
    label: '触点氧化接触不良',
    symptom: '接触螺钉虽顶住弹性片，但接触电阻极大几乎无电流。',
    cause: '长期电火花烧蚀导致银触点表面形成绝缘氧化层，阻碍电流通过。',
  },
  {
    id: 'screw_too_loose',
    label: '接触螺钉旋出过多',
    symptom: '静止时触点就处于悬空断开状态，闭合开关无反应。',
    cause: '螺钉尖端与弹性片触点存在气隙，电路从一开始就无法闭合。',
  },
  {
    id: 'screw_too_tight',
    label: '接触螺钉旋入过紧',
    symptom: '闭合开关后小锤敲响后死死吸住，无法连续打铃。',
    cause: '螺钉将弹性片压得过紧，衔铁敲击铃碗时触点仍未断开，电磁铁持续吸合。',
  },
];

export interface ComponentSpec {
  id: ComponentId;
  name: string;
  shortName: string;
  role: string;
  conductivity: 'conductor' | 'source' | 'switch' | 'magnetic' | 'acoustic' | 'resistor';
  focusPos: readonly [number, number, number];
  focusTarget: readonly [number, number, number];
  labelPosMm: Vec3Mm;
  nodePrefixes: readonly string[];
}

export const COMPONENT_SPECS: Record<ComponentId, ComponentSpec> = {
  battery_pack: {
    id: 'battery_pack',
    name: '3 V 串联电池组',
    shortName: '电源 3V',
    role: '两节 1.5 V 干电池反向串联（经后端黄铜串联片连接），提供 3 V 直流电源。',
    conductivity: 'source',
    focusPos: [-0.044, 0.118, 0.124],
    focusTarget: [-0.094, 0.025, 0.032],
    labelPosMm: [-94, -32, 39],
    nodePrefixes: ['realistic_battery', 'battery_', 'schem_battery'],
  },
  switch_s: {
    id: 'switch_s',
    name: '单刀闸刀开关 S',
    shortName: '开关 S',
    role: '控制整个直流回路的通断；闸刀嵌入黄铜弹性夹口即接通电源。',
    conductivity: 'switch',
    focusPos: [-0.050, 0.104, 0.058],
    focusTarget: [-0.094, 0.028, -0.014],
    labelPosMm: [-94, 16, 42],
    nodePrefixes: ['switch_lever', 'realistic_switch', 'switch_', 'schem_switch'],
  },
  contact_screw: {
    id: 'contact_screw',
    name: '调节接触螺钉',
    shortName: '接触螺钉',
    role: '带六角锁紧螺母的黄铜螺钉，与弹性片触点构成自动断续开关，可微调通断行程。',
    conductivity: 'conductor',
    focusPos: [0.052, 0.082, 0.008],
    focusTarget: [0.014, 0.027, -0.038],
    labelPosMm: [14, 58, 36],
    nodePrefixes: ['contact_screw', 'contact_locknut', 'shared_contact_post', 'realistic_contact_post', 'contact_bridge', 'contact_pillar'],
  },
  spring_contact: {
    id: 'spring_contact',
    name: '弹性片与触点',
    shortName: '弹性片',
    role: '发蓝弹簧钢主片提供复位弹力；磷青铜副接触片保证吸合初期贴合、随后干脆断路。',
    conductivity: 'conductor',
    focusPos: [-0.018, 0.092, 0.028],
    focusTarget: [-0.026, 0.027, -0.025],
    labelPosMm: [-42, 23, 36],
    nodePrefixes: ['contact_leaf', 'spring_strip', 'shared_spring_mount', 'realistic_spring_mount', 'spring_mount', 'spring_clamp'],
  },
  electromagnet: {
    id: 'electromagnet',
    name: 'U 形电磁铁',
    shortName: '电磁铁',
    role: '左右双绕组反向串联绕制在 U 形软铁芯上，磁动势叠加：通电时左极 N、右极 S。',
    conductivity: 'magnetic',
    focusPos: [0.022, 0.132, 0.092],
    focusTarget: [-0.004, 0.026, 0.010],
    labelPosMm: [-4, -46, 36],
    nodePrefixes: ['realistic_electromagnet', 'shared_electromagnet', 'schematic_coils', 'u_core', 'coil_', 'core_strap'],
  },
  rheostat: {
    id: 'rheostat',
    name: '滑线变阻器 (0–10 Ω)',
    shortName: '滑线变阻器',
    role: '采用“一上一下”（右上 D → 滑片 P → 左下 A）串联接入回路；右移滑片增大电阻、减小电流与磁性。',
    conductivity: 'resistor',
    focusPos: [-0.012, 0.118, 0.178],
    focusTarget: [-0.014, 0.026, 0.074],
    labelPosMm: [-14, -74, 44],
    nodePrefixes: ['realistic_rheostat', 'rheostat_', 'schem_rheostat'],
  },
  armature: {
    id: 'armature',
    name: '软铁衔铁',
    shortName: '衔铁',
    role: '受电磁铁磁吸力吸引而向磁极摆动，底面装有黄铜防粘销避免剩磁粘连。',
    conductivity: 'magnetic',
    focusPos: [0.014, 0.098, 0.044],
    focusTarget: [-0.004, 0.027, -0.017],
    labelPosMm: [-4, 18, 38],
    nodePrefixes: ['armature_bar', 'armature_rivets'],
  },
  hammer_bell: {
    id: 'hammer_bell',
    name: '小锤与黄铜铃碗',
    shortName: '小锤 / 铃碗',
    role: '薄壁空腔黄铜铃碗由中心立柱与螺母紧固，小锤摆至极限位置轻击碗沿发声。',
    conductivity: 'acoustic',
    focusPos: [0.112, 0.105, 0.054],
    focusTarget: [0.078, 0.028, -0.006],
    labelPosMm: [79, -14, 49],
    nodePrefixes: ['bell_gong', 'bell_dome', 'bell_cap_nut', 'bell_pillar', 'shared_bell_mount', 'realistic_bell_mount', 'hammer_'],
  },
  wiring: {
    id: 'wiring',
    name: '连接导线与接线柱',
    shortName: '连接导线',
    role: '红色正极导线、黑色回流导线与金属支架共同构成完整串联导电回路。',
    conductivity: 'conductor',
    focusPos: [0.036, 0.285, 0.275],
    focusTarget: [0.0, 0.018, 0.008],
    labelPosMm: [40, -64, 34],
    nodePrefixes: ['realistic_wiring', 'realistic_wires', 'schematic_wires', 'binding_posts', 'wire_'],
  },
};

export interface ConductorSegment {
  id: string;
  label: string;
  from: string;
  to: string;
  kind: 'wire_pos' | 'wire_neg' | 'coil_left' | 'coil_right' | 'coil_jumper' | 'rheostat' | 'metal_structure';
  realisticPtsMm: Vec3Mm[];
  schematicPtsMm: Vec3Mm[];
}

function sampleCubicBezier(p0: Vec3Mm, p1: Vec3Mm, p2: Vec3Mm, p3: Vec3Mm, segs = 20): Vec3Mm[] {
  const out: Vec3Mm[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const mt = 1 - t;
    out.push([
      mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0],
      mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1],
      mt * mt * mt * p0[2] + 3 * mt * mt * t * p1[2] + 3 * mt * t * t * p2[2] + t * t * t * p3[2],
    ]);
  }
  return out;
}

function sampleQuadBezier(p0: Vec3Mm, p1: Vec3Mm, p2: Vec3Mm, segs = 14): Vec3Mm[] {
  const out: Vec3Mm[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const mt = 1 - t;
    out.push([
      mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
      mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
      mt * mt * p0[2] + 2 * mt * t * p1[2] + t * t * p2[2],
    ]);
  }
  return out;
}

/**
 * Generates clean 3D helical coil points matching electric-bell.sculta.
 * Left coil:  enters outer-left (a=pi) at y=+3, spirals -6.5 turns to inner-right (a=-12pi=0) at y=-28 -> Left Pole = N.
 * Right coil: enters inner-left (a=pi) at y=-28, spirals +6.5 turns to outer-right (a=14pi=0) at y=+3 -> Right Pole = S.
 */
export function sampleCoilHelixMm(side: 'left' | 'right', radiusMm: number, turns: number = BELL_DIMENSIONS.coilTurns, segsPerTurn = 16): Vec3Mm[] {
  const { xMagL, xMagR, zMid } = BELL_DIMENSIONS;
  const xc = side === 'left' ? xMagL : xMagR;
  const y0 = side === 'left' ? 3.0 : -28.0;
  const y1 = side === 'left' ? -28.0 : 3.0;
  const sign = side === 'left' ? -1 : 1;
  const totalSteps = Math.round(turns * segsPerTurn);
  const pts: Vec3Mm[] = [];
  for (let i = 0; i <= totalSteps; i++) {
    const t = i / totalSteps;
    const a = Math.PI + sign * 2 * Math.PI * turns * t;
    pts.push([
      xc + radiusMm * Math.cos(a),
      y0 + (y1 - y0) * t,
      zMid + radiusMm * Math.sin(a),
    ]);
  }
  return pts;
}

const D = BELL_DIMENSIONS;

/**
 * Builds the complete series circuit path dynamically (accounting for live sliding rheostat wiper P!).
 * Coordinates match assets/source/sculta/electric-bell.sculta 1:1 with ZERO wire clipping!
 */
export function getCircuitSegments(rheostatNorm = 0): ConductorSegment[] {
  const xWiper = D.xRheoMin + Math.max(0, Math.min(1, rheostatNorm)) * D.rheoTravelMm;

  return [
    {
      id: 'seg_bat_pos_to_post',
      label: '电池正极至红接线柱',
      from: 'battery_pos',
      to: 'post_bat_pos',
      kind: 'wire_pos',
      realisticPtsMm: sampleQuadBezier(
        [D.xCell1, -51.5, D.zBoard + 9.5],
        [D.xCell1, -56.0, D.zBoard + 10.6],
        [D.xCell1, -60.5, D.zMid - 1.2],
        10
      ),
      schematicPtsMm: [
        [D.xBatCenter, -42.0, D.zMid],
        [D.xBatCenter, -60.5, D.zMid],
        [-116.0, -60.5, D.zMid],
      ],
    },
    {
      id: 'seg_pos_to_switch',
      label: '电源正极至开关 S（绕行外侧零穿模）',
      from: 'post_bat_pos',
      to: 'switch_hinge',
      kind: 'wire_pos',
      realisticPtsMm: [
        ...sampleQuadBezier(
          [D.xCell1, -60.5, D.zMid - 1.2],
          [-114.5, -60.5, D.zBoard + 6.5],
          [-118.5, -50.0, D.zBoard + 3.2],
          12
        ),
        ...sampleQuadBezier(
          [-118.5, -50.0, D.zBoard + 3.2],
          [-119.5, -28.0, D.zBoard + 2.4],
          [-118.5, -6.0, D.zBoard + 3.2],
          14
        ),
        ...sampleQuadBezier(
          [-118.5, -6.0, D.zBoard + 3.2],
          [-115.5, 6.0, D.zBoard + 7.5],
          [D.xSwitch - 1.8, D.ySwitchHinge, D.zMid - 1.2],
          12
        ),
      ],
      schematicPtsMm: [
        [-116.0, -60.5, D.zMid],
        [-116.0, D.ySwitchHinge, D.zMid],
        [D.xSwitch, D.ySwitchHinge, D.zMid],
      ],
    },
    {
      id: 'seg_switch_blade',
      label: '闸刀开关 S 导电刀片',
      from: 'switch_hinge',
      to: 'switch_jaw',
      kind: 'metal_structure',
      realisticPtsMm: [
        [D.xSwitch, D.ySwitchHinge, D.zMid],
        [D.xSwitch, D.ySwitchJaw, D.zMid],
      ],
      schematicPtsMm: [
        [D.xSwitch, D.ySwitchHinge, D.zMid],
        [D.xSwitch, D.ySwitchJaw, D.zMid],
      ],
    },
    {
      id: 'seg_switch_to_top_post',
      label: '开关 S 至上方红接线柱',
      from: 'switch_jaw',
      to: 'post_top_left',
      kind: 'wire_pos',
      realisticPtsMm: sampleQuadBezier(
        [D.xSwitch, D.ySwitchJaw, D.zMid - 1.5],
        [D.xSwitch + 2.5, 33.0, D.zBoard + 7.5],
        [D.xSwitch, 44.0, D.zMid - 1.2],
        12
      ),
      schematicPtsMm: [
        [D.xSwitch, D.ySwitchJaw, D.zMid],
        [D.xSwitch, 55.0, D.zMid],
      ],
    },
    {
      id: 'seg_top_post_to_screw',
      label: '开关至接触螺钉座',
      from: 'post_top_left',
      to: 'contact_bridge',
      kind: 'wire_pos',
      realisticPtsMm: sampleCubicBezier(
        [D.xSwitch, 44.0, D.zMid - 1.2],
        [-58.0, 58.0, D.zBoard + 6.0],
        [-12.0, 56.5, D.zBoard + 6.8],
        [D.xScrew - 6.0, 44.2, D.zMid],
        24
      ),
      schematicPtsMm: [
        [D.xSwitch, 55.0, D.zMid],
        [-12.0, 55.0, D.zMid],
        [4.0, 44.2, D.zMid],
        [D.xScrew, 44.2, D.zMid],
      ],
    },
    {
      id: 'seg_screw_to_spring',
      label: '接触螺钉 → 触点 → 弹性片 → 固定座',
      from: 'contact_bridge',
      to: 'spring_mount',
      kind: 'metal_structure',
      realisticPtsMm: [
        [D.xScrew, 44.2, D.zMid],
        [D.xScrew, D.yContactRest, D.zMid],
        [D.xLeafPivot, D.yLeafPivot, D.zMid],
        [D.xPivot, D.yPivot, D.zMid],
        [D.xMount, 21.5, D.zMid],
      ],
      schematicPtsMm: [
        [D.xScrew, 44.2, D.zMid],
        [D.xScrew, D.yContactRest, D.zMid],
        [D.xLeafPivot, D.yLeafPivot, D.zMid],
        [D.xMount, 21.5, D.zMid],
      ],
    },
    {
      id: 'seg_mount_to_post',
      label: '弹性片固定座至中继接线柱',
      from: 'spring_mount',
      to: 'post_spring',
      kind: 'wire_pos',
      realisticPtsMm: sampleQuadBezier(
        [D.xMount, 16.5, D.zMid - 0.8],
        [D.xMount - 1.5, 12.5, D.zMid - 2.2],
        [D.xMount, 8.5, D.zMid - 1.2],
        10
      ),
      schematicPtsMm: [
        [D.xMount, 21.5, D.zMid],
        [D.xMount, 3.0, D.zMid],
      ],
    },
    {
      id: 'seg_post_to_left_coil',
      label: '触点回路至左电磁铁绕组',
      from: 'post_spring',
      to: 'coil_left_in',
      kind: 'wire_pos',
      realisticPtsMm: sampleCubicBezier(
        [D.xMount, 8.5, D.zMid - 1.2],
        [-58.0, 2.5, D.zBoard + 6.5],
        [-44.0, 4.5, D.zMid - 1.8],
        [D.xMagL - 10.6, 3.0, D.zMid],
        18
      ),
      schematicPtsMm: [
        [D.xMount, 3.0, D.zMid],
        [D.xMagL - D.coilRadius, 3.0, D.zMid],
      ],
    },
    {
      id: 'seg_coil_left',
      label: '左电磁铁绕组（产生 N 极）',
      from: 'coil_left_in',
      to: 'coil_left_out',
      kind: 'coil_left',
      // Use clean 2.5-turn representative helix on realistic overlay so energy pulses stay crisp & readable
      realisticPtsMm: sampleCoilHelixMm('left', 11.4, 2.5, 18),
      schematicPtsMm: sampleCoilHelixMm('left', D.coilRadius + 0.5, 6.5, 14),
    },
    {
      id: 'seg_coil_jumper',
      label: '左右绕组串联跨接线',
      from: 'coil_left_out',
      to: 'coil_right_in',
      kind: 'coil_jumper',
      realisticPtsMm: sampleCubicBezier(
        [D.xMagL + 10.6, -28.0, D.zMid],
        [D.xMagL + 13.5, -31.8, D.zMid + 4.8],
        [D.xMagR - 13.5, -31.8, D.zMid + 4.8],
        [D.xMagR - 10.6, -28.0, D.zMid],
        16
      ),
      schematicPtsMm: sampleCubicBezier(
        [D.xMagL + D.coilRadius, -28.0, D.zMid],
        [D.xMagL + 13.0, -31.5, D.zMid + 4.5],
        [D.xMagR - 13.0, -31.5, D.zMid + 4.5],
        [D.xMagR - D.coilRadius, -28.0, D.zMid],
        14
      ),
    },
    {
      id: 'seg_coil_right',
      label: '右电磁铁绕组（产生 S 极）',
      from: 'coil_right_in',
      to: 'coil_right_out',
      kind: 'coil_right',
      realisticPtsMm: sampleCoilHelixMm('right', 11.4, 2.5, 18),
      schematicPtsMm: sampleCoilHelixMm('right', D.coilRadius + 0.5, 6.5, 14),
    },
    {
      id: 'seg_right_coil_to_rheo_d',
      label: '右绕组至滑线变阻器右上接线柱 D',
      from: 'coil_right_out',
      to: 'rheo_d',
      kind: 'wire_neg',
      realisticPtsMm: [
        ...sampleCubicBezier(
          [D.xMagR + 10.6, 3.0, D.zMid],
          [38.5, -4.0, D.zMid - 2.5],
          [42.5, -38.0, D.zBoard + 5.0],
          [40.0, -74.0, D.zMid - 1.2],
          22
        ),
        ...sampleQuadBezier(
          [40.0, -74.0, D.zMid - 1.2],
          [35.0, -81.0, D.zBoard + 7.5],
          [26.0, -81.0, D.zMid - 2.0],
          10
        ),
      ],
      schematicPtsMm: [
        [D.xMagR + D.coilRadius, 3.0, D.zMid],
        [38.0, 3.0, D.zMid],
        [38.0, -64.0, D.zMid],
        [xWiper, -64.0, D.zMid],
      ],
    },
    {
      id: 'seg_rheostat_active',
      label: '滑线变阻器（右上 D → 滑杆 → 滑片 P → 有效电阻丝 → 左下 A）',
      from: 'rheo_d',
      to: 'rheo_a',
      kind: 'rheostat',
      realisticPtsMm: [
        [26.0, -81.0, D.zMid - 2.0],
        [26.0, D.yRheo, D.zRheoRod],
        [xWiper, D.yRheo, D.zRheoRod],
        [xWiper, D.yRheo, D.zRheoCoil + 6.5],
        [D.xRheoMin - 4.0, D.yRheo, D.zRheoCoil + 6.5],
        [-54.0, -67.0, D.zMid - 2.0],
      ],
      schematicPtsMm: [
        [xWiper, -64.0, D.zMid],
        [xWiper, D.yRheo, D.zMid],
        [-42.0, D.yRheo, D.zMid],
      ],
    },
    {
      id: 'seg_rheo_a_to_bat_neg',
      label: '滑线变阻器左下 A 回电源负极',
      from: 'rheo_a',
      to: 'battery_neg',
      kind: 'wire_neg',
      realisticPtsMm: [
        ...sampleQuadBezier(
          [-54.0, -67.0, D.zMid - 2.0],
          [-70.0, -67.5, D.zBoard + 5.5],
          [D.xCell2, -60.5, D.zMid - 1.2],
          14
        ),
        ...sampleQuadBezier(
          [D.xCell2, -60.5, D.zMid - 1.2],
          [D.xCell2, -56.0, D.zBoard + 10.6],
          [D.xCell2, -51.5, D.zBoard + 9.5],
          10
        ),
      ],
      // In 3D Schematic mode, return wire approaches TOP BLUE (-) plate cleanly from the right — ZERO short-circuit!
      schematicPtsMm: [
        [-42.0, D.yRheo, D.zMid],
        [-74.0, D.yRheo, D.zMid],
        [-74.0, -19.0, D.zMid],
        [D.xBatCenter, -19.0, D.zMid],
        [D.xBatCenter, -26.0, D.zMid],
      ],
    },
  ];
}

export interface CircuitEvaluationInput {
  switchClosed: boolean;
  mechanicalContactClosed: boolean;
  rheostatOhm: number;
  faultMode: FaultModeId;
}

export interface CircuitEvaluationResult {
  batteryVoltageV: number;
  totalResistanceOhm: number;
  rheostatOhm: number;
  currentAmp: number;
  switchClosed: boolean;
  mechanicalContactClosed: boolean;
  wireContinuity: boolean;
  contactConductive: boolean;
  circuitClosed: boolean;
  /** Target steady-state normalized current (0..1, 1.0 = 0.50 A at 3V / 6 Ohm) */
  targetCurrentNorm: number;
  leftPole: 'N' | 'S' | 'NONE';
  rightPole: 'N' | 'S' | 'NONE';
  statusSummary: string;
}

export function evaluateCircuitTopology(input: CircuitEvaluationInput): CircuitEvaluationResult {
  const { switchClosed, mechanicalContactClosed, rheostatOhm, faultMode } = input;

  let batteryVoltageV = 3.0;
  if (faultMode === 'cell_reversed') batteryVoltageV = 0.0;
  else if (faultMode === 'weak_battery') batteryVoltageV = 0.9;

  const wireContinuity = faultMode !== 'wire_broken';
  const contactConductive = mechanicalContactClosed && faultMode !== 'contact_oxidized';

  const electricallyClosed = switchClosed && contactConductive && wireContinuity;
  const circuitClosed = electricallyClosed && batteryVoltageV > 0.1;

  const clampedRheo = Math.max(0, Math.min(D.rheoMaxOhm, rheostatOhm));
  const totalResistanceOhm = D.coilResistanceOhm + clampedRheo;
  const nominalMaxAmp = 3.0 / D.coilResistanceOhm; // 0.50 A

  let currentAmp = 0;
  if (switchClosed && wireContinuity && mechanicalContactClosed) {
    if (faultMode === 'contact_oxidized') {
      currentAmp = (batteryVoltageV / (totalResistanceOhm + 140));
    } else {
      currentAmp = batteryVoltageV / totalResistanceOhm;
    }
  }

  const targetCurrentNorm = Math.min(1.0, currentAmp / nominalMaxAmp);

  const leftPole: 'N' | 'S' | 'NONE' = targetCurrentNorm > 0.08 ? 'N' : 'NONE';
  const rightPole: 'N' | 'S' | 'NONE' = targetCurrentNorm > 0.08 ? 'S' : 'NONE';

  let statusSummary = `通路 · ${currentAmp.toFixed(2)} A (R=${totalResistanceOhm.toFixed(1)} Ω)`;
  if (!switchClosed) statusSummary = '电源开关 S 断开';
  else if (!wireContinuity) statusSummary = '故障：回流导线断路';
  else if (faultMode === 'cell_reversed') statusSummary = '故障：单节电池装反（0 V）';
  else if (!mechanicalContactClosed) statusSummary = '机械触点分离 · 回路断开';
  else if (faultMode === 'contact_oxidized') statusSummary = '故障：触点氧化阻断电流';
  else if (faultMode === 'weak_battery') statusSummary = '故障：电池电压过低（0.9 V）';

  return {
    batteryVoltageV,
    totalResistanceOhm,
    rheostatOhm: clampedRheo,
    currentAmp,
    switchClosed,
    mechanicalContactClosed,
    wireContinuity,
    contactConductive,
    circuitClosed,
    targetCurrentNorm,
    leftPole,
    rightPole,
    statusSummary,
  };
}

export function buildCircuitCurvePath(mode: 'realistic' | 'schematic', rheostatNorm = 0): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  let prevPt: THREE.Vector3 | null = null;
  for (const seg of getCircuitSegments(rheostatNorm)) {
    const rawPts = mode === 'realistic' ? seg.realisticPtsMm : seg.schematicPtsMm;
    for (const pMm of rawPts) {
      const pt = v3MmToThree(pMm);
      if (prevPt && prevPt.distanceToSquared(pt) > 1e-10) {
        path.add(new THREE.LineCurve3(prevPt, pt));
      }
      prevPt = pt;
    }
  }
  return path;
}
