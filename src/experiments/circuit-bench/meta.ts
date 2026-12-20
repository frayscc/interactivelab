import type { CameraPose, ExperimentMeta, ExperimentTelemetry } from '../../core/types';
import { info } from './lessons';
import { layout } from './layout';
import { pairs, type Circuit } from './physics';
const overview: CameraPose = { pos: [0.025, 0.346, 0.247], target: [0, 0.021, 0.001] };
function close(x: number, y: number): CameraPose {
  return { pos: [x / 1000, 0.136, 0.109 - y / 1000], target: [x / 1000, 0.028, -y / 1000] };
}
const dial = (x: number): CameraPose => ({
  pos: [x / 1000, 0.148, 0.014],
  target: [x / 1000, 0.042, -0.039],
});
const actions: Record<string, string> = {
  baseline: '基准样线',
  heat: '加热对照',
  graphite: '铅笔芯',
  mode: '改为并联',
  range: '换量程',
  point: '换测点',
  variant: '换灯泡',
  practice: '读数练习',
  spring: '动圈特写',
  inside: '内部结构',
  wiring: '接线',
  reverse: '反接',
  pair: '换接法',
  pulse: '试触',
  rated: '调至额定',
  side1: '支路 S₁',
  side2: '支路 S₂',
};
function controls(p: Circuit) {
  switch (p.id) {
    case 'circuit-states':
      return ['variant'];
    case 'series-parallel-circuit':
      return ['mode', 'side1', 'side2'];
    case 'ammeter':
      return ['range', 'pulse', 'reverse', 'variant', 'inside', 'practice', 'spring'];
    case 'voltmeter':
      return ['range', 'point', 'reverse', 'inside', 'practice', 'spring'];
    case 'current-law':
    case 'voltage-law':
      return ['mode', 'point', 'variant'];
    case 'resistance-factors':
      return ['variant', 'baseline', 'heat'];
    case 'rheostat':
      return ['pair', 'variant', 'graphite'];
    case 'resistance-measurement':
      return ['variant'];
    case 'lamp-power':
      return ['variant', 'rated'];
  }
}
export function meta(p: Circuit): ExperimentMeta {
  const l = layout(p);
  const stages = p.regulator
    ? ['检查接线', '闭合开关', '调节滑片', '记录与比较']
    : p.meterLesson
      ? ['检查量程', '闭合开关', '观察偏转', '读数与分析']
      : ['检查接线', '闭合开关', '观察现象', '比较结果'];
  const cameras = [{ id: 'overview', label: '全景', ...overview }];
  if (p.hasA) cameras.push({ id: 'ammeter', label: '电流表', ...dial(l.ax) });
  if (p.hasV) cameras.push({ id: 'voltmeter', label: '电压表', ...dial(l.vx) });
  if (p.regulator) cameras.push({ id: 'slide', label: '滑片', ...close(18, -48) });
  else
    cameras.push({ id: 'load', label: p.id === 'resistance-factors' ? '样线' : '负载', ...close(l.x, l.y) });
  if (!p.regulator) cameras.push({ id: 'top', label: '俯视', pos: [0, 0.417, 0.001], target: [0, 0, 0] });
  const faults = [
    { id: 'normal', label: '正常接线' },
    { id: 'open', label: '干路断路' },
  ];
  if (p.id === 'circuit-states')
    faults.push(
      { id: 'bypass', label: '局部短路 · 旁路第一只灯' },
      { id: 'short', label: '电源短路 · 模拟保护' },
    );
  return {
    ...info(p.id),
    grade: '九年级',
    defaultSpeed: 1,
    modelUrl: './models/circuit-bench.glb',
    overviewBounds: [0.12, 0.89],
    stages: stages.map((label, index) => ({ label, index })),
    switchLabelPrefix: '开关 S',
    faults,
    cameraPresets: cameras,
    pipTargets: cameras.slice(1).map((c) => ({ ...c, title: c.label, tabLabel: c.label, zoom: '3×' })),
    extraActions: [...controls(p), 'wiring'].map((id) => ({ id, label: actions[id] })),
    extraSliders: p.regulator
      ? [
          {
            id: 'slide',
            label: '滑片位置',
            min: 0,
            max: 100,
            step: 0.1,
            value: 0,
            title: '从左端 A 向右端 B 拖动，亦可直接拖实物滑片',
          },
        ]
      : [],
  };
}
export function telemetry(
  p: Circuit,
  active: boolean,
  inside: boolean,
  message: string,
): ExperimentTelemetry {
  const state: NonNullable<ExperimentTelemetry['actionStates']> = {};
  const set = (id: string, label: string, active = false) => {
    state[id] = { label, active };
  };
  const current = p.hasA ? p.a : (p.result.current.S ?? 0);
  const voltage = p.hasV ? p.v : p.result.drop.load;
  const R = p.effective;
  const label =
    p.id === 'resistance-factors'
      ? p.sample.material
      : p.id === 'circuit-states'
        ? ['双灯', '电机', '蜂鸣器'][p.variant]
        : p.law
          ? p.variant
            ? '异规格'
            : '同规格'
          : p.id === 'lamp-power'
            ? p.lamp.volts + ' V 灯'
            : p.resistor
              ? '定值电阻'
              : '小灯泡';
  let caption = info(p.id).subtitle as string;
  let first = p.parallel ? '并联' : '串联',
    second = current.toFixed(3) + ' A',
    third = voltage.toFixed(2) + ' V';
  const hasPower = p.energised;
  switch (p.id) {
    case 'circuit-states':
      first = p.result.short ? '短路保护' : hasPower ? '通路' : '断路';
      third = label;
      caption =
        p.fault === 'bypass' && !p.switchClosed
          ? '合闸后，观察旁路对两只灯泡亮度的影响。'
          : p.fault === 'bypass'
            ? '电流经旁路绕过 L₁，L₁ 两端几乎没有电压，仅 L₂ 发光。'
            : p.fault === 'open'
              ? '干路有断点，无法形成持续电流。'
              : p.load === 'motor'
                ? '电动机将电能转化为机械能。'
                : p.load === 'buzzer'
                  ? '闭合开关，蜂鸣器将电信号转化为声音。'
                  : '试试「显示设置」里的断路和短路，比较两只灯的亮度。';
      break;
    case 'series-parallel-circuit':
      third =
        [p.result.current.load, p.result.current.lamp2].filter((i) => Math.abs(i) > 0.001).length + ' 灯亮';
      caption = p.parallel
        ? '分别断开 S₁ 或 S₂，另一条支路仍可独立工作。'
        : '串联电路只有一条电流路径，断开任意一个开关，两灯都熄灭。';
      break;
    case 'ammeter':
    case 'voltmeter': {
      const unit = p.hasA ? 'A' : 'V',
        range = p.hasA ? p.aRange : p.vRange;
      first = range + ' ' + unit + ' 量程';
      second = p.hasA ? second : third;
      third = '每格 ' + Number((range / 30).toFixed(2)) + ' ' + unit;
      caption = p.hasA
        ? '电流表串联接入。先用 3 A 量程试触，再选量程读对应的一排刻度。'
        : '电压表并联在被测元件两端，切换灯泡和电源，比较两次示数。';
      set('range', range + ' ' + unit + ' ⇄');
      break;
    }
    case 'current-law':
    case 'voltage-law':
      second = p.pointLabel + ' · ' + (p.hasA ? second : third);
      third = label;
      caption = p.hasA
        ? p.parallel
          ? 'A 在干路，B、C 分别在两条支路。换接后记录并比较三处电流。'
          : '将同一电流表依次串入两灯前、中、后三处，每次稳定后记录。'
        : p.point === 3
          ? '测量串联电池组中的一节，再与整组电压比较。'
          : '依次测 L₁、L₂ 和电源电压，换一只不同规格的灯，再做一轮。';
      break;
    case 'resistance-factors':
      first = p.sample.material;
      third = p.sample.length + ' L · ' + p.sample.area + ' S';
      caption =
        p.variant >= 4
          ? '比较同一种材料受热前后的电流，注意金属和玻璃的变化方向不同。'
          : '以镍铬样线为基准，控制长度 L、横截面积 S 或材料，按相同电压比较电流。';
      break;
    case 'rheostat':
      first = pairs[p.pair] + ' · ' + R.toFixed(1) + ' Ω';
      caption = p.graphite
        ? '青色标出接入段。向右拖动接触片，接入的铅笔芯变长，电流减小，灯光变暗。'
        : p.pair === 4
          ? '接下方 A、B，整段电阻丝接入，移动滑片不起作用。'
          : p.pair === 5
            ? '接上方 C、D，两端由金属杆相连，滑片不能调节阻值。'
            : '青色标出接入的电阻丝，从 ' + pairs[p.pair][0] + ' 端延伸到滑片，拖动滑片观察示数。';
      break;
    case 'resistance-measurement':
      first = label;
      caption = p.resistor
        ? '调节滑片，记录三组 U、I，用各次 U/I 的平均值估算未知电阻。'
        : '选取不同亮度，比较各次 U/I。温度改变时灯丝电阻也会改变。';
      break;
    case 'lamp-power':
      first = (p.v * p.a).toFixed(3) + ' W';
      caption =
        '额定电压 ' +
        p.lamp.volts +
        ' V。' +
        (p.v > p.lamp.volts + 0.01
          ? '高于额定电压，亮度增加，灯丝有过热风险。'
          : p.v < p.lamp.volts - 0.01
            ? '向右移动滑片，提高小灯泡两端的电压。'
            : '灯泡正常发光，记录此时的电压、电流和功率。');
      break;
  }
  if (p.custom) {
    first = '自主接线';
    caption = '根据实际接线计算。点击「接线」可修改导线或恢复示范接线。';
  }
  if (p.result.short || p.backwards || p.overload || (p.custom && p.switchClosed && p.steady && p.issue))
    caption = p.issue;
  if (message) caption = message;
  set('mode', p.parallel ? '改为串联' : '改为并联', p.parallel);
  set('inside', inside ? '返回实物' : '内部结构', inside);
  set('reverse', p.reverse ? '恢复正接' : '反接', p.reverse);
  set('side1', 'S₁ ' + (p.sides[0] ? '闭合' : '断开'), p.sides[0]);
  set('side2', 'S₂ ' + (p.sides[1] ? '闭合' : '断开'), p.sides[1]);
  set(
    'variant',
    p.id === 'ammeter'
      ? p.variant
        ? '换小功率灯'
        : '换大功率灯'
      : p.id === 'resistance-factors'
        ? '换样线'
        : p.id === 'circuit-states'
          ? '换用电器'
          : p.law
            ? '换灯泡'
            : p.id === 'lamp-power'
              ? '换 ' + (p.third ? '2.5' : '3.8') + ' V 灯'
              : p.resistor
                ? '换小灯泡'
                : '换定值电阻',
  );
  set('graphite', p.graphite ? '换滑动变阻器' : '铅笔芯', p.graphite);
  set('heat', p.variant < 4 ? '加热对照' : p.variant % 2 ? '冷却' : '加热');
  set('pair', '接法 ' + pairs[p.pair] + ' ⇄');
  set('point', '测 ' + p.pointLabel + ' ⇄');
  if (p.graphite) {
    state.pair = { label: '接法 AC', active: false, disabled: true };
    state.variant = { label: '小灯泡', active: false, disabled: true };
  }
  return {
    playing: p.playing,
    switchClosed: p.switchClosed,
    simSpeed: p.speed,
    caption,
    activeStage: !p.switchClosed ? 0 : p.angle > 0 ? 1 : p.steady ? 3 : 2,
    showPoleBadges: false,
    hasActiveVisuals: active,
    faultId: p.fault,
    actionStates: state,
    sliderStates: p.regulator ? { slide: { value: p.slide * 100, readout: R.toFixed(1) + ' Ω' } } : {},
    pills: [
      { text: first, dotClass: p.live ? 'on-contact' : '' },
      { text: second, dotClass: hasPower ? 'on-current' : '' },
      { text: third, dotClass: '' },
    ],
  };
}
