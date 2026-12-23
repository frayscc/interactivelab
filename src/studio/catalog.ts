import { EXPERIMENT_CATALOG } from '../core/ExperimentRegistry';

// The registry owns titles, chapter order and availability. Metadata here is
// used only by the classroom directory, never to import a lesson's 3D assets.
const prompts: Record<string, [question: string, keywords: string, student?: boolean]> = {
  'specific-heat': ['等质量的水和油吸收相同热量，哪杯升温更多？', '吸热能力 温度计 食用油 加热', true],
  diffusion: ['在冷热水中各滴一滴墨水，哪杯中扩散得更快？', '分子热运动 气体 液体 固体 温度'],
  'lead-cohesion': ['两个铅柱压紧前，为什么要先打磨接触面？', '分子引力 分子间作用力 砝码'],
  'water-adhesion': ['玻璃板刚要离开水面时，测力计示数怎样变化？', '分子引力 水膜 弹簧测力计'],
  'four-stroke-engine': ['曲轴转两周，活塞对外做功几次？', '热机 内燃机 吸气 压缩 做功 排气 气门'],
  'engine-comparison': ['压缩冲程末，汽油机和柴油机如何点燃燃料？', '热机 内燃机 压燃 点燃 火花塞 喷油嘴'],
  'static-electricity': ['摩擦后的两根玻璃棒靠近时会怎样？', '静电 电子 正电荷 负电荷 吸引 排斥 橡胶棒'],
  electroscope: ['带电棒先靠近再移走，金属箔会怎样变化？', '静电 电荷 导体 绝缘体 箔片 感应'],
  'led-polarity': ['调换电源的正负极，发光二极管还会亮吗？', 'LED 半导体 极性 电流方向'],
  'circuit-states': ['两只灯串联，其中一只被短接，另一只还亮吗？', '接线 灯泡 电源 导线 故障'],
  'series-parallel-circuit': ['怎样接线，才能用两个开关分别控制两盏灯？', '串并联 灯泡 干路 支路 导线'],
  ammeter: ['换用小量程后，每一小格表示多少安？', '接线 量程 分度值 指针 串联', true],
  'current-law': ['并联电路中，干路电流和各支路电流有什么关系？', '电流表 串联 并联 串并联 灯泡', true],
  voltmeter: ['要测灯泡两端的电压，电压表应该怎么接？', '接线 量程 分度值 指针 并联', true],
  'voltage-law': ['并联的两盏灯规格不同，灯两端的电压相等吗？', '电压表 串联 并联 串并联 灯泡', true],
  'resistance-factors': ['材料和粗细相同，改变导线长度会怎样影响电阻？', '控制变量 材料 长度 横截面积 电流表 电阻丝', true],
  rheostat: ['滑片向左移动，接入电路的电阻一定变小吗？', '接线 一上一下 接线柱 电阻丝'],
  potentiometer: ['旋转旋钮时，接入电路的是哪一段电阻体？', '滑动变阻器 触点 电阻片'],
  'resistance-box': ['怎样从各个旋钮的位置读出总电阻？', '变阻器 旋盘式 倍率 阻值'],
  'fuel-gauge': ['油面升高时，浮子如何带动油量表指针偏转？', '滑动变阻器 油箱 杠杆 电流表'],
  'current-voltage': ['电阻不变时，电压加倍，电流会怎样变化？', '电流表 电压表 滑动变阻器 电源 定值电阻 伏安法', true],
  'current-resistance': ['电压不变时，电阻加倍，电流会怎样变化？', '电流表 电压表 滑动变阻器 定值电阻 控制变量', true],
  'resistance-measurement': ['怎样用电流表和电压表测出未知电阻的阻值？', '滑动变阻器 定值电阻 灯丝 欧姆定律', true],
  'lamp-power': ['实际电压低于额定电压时，灯泡亮度怎样变化？', '伏安法 电压表 电流表 滑动变阻器 电功率', true],
  'joule-resistance': ['电流和通电时间相同时，哪个电阻产生的热量更多？', '焦耳定律 电流的热效应 U形管 串联'],
  'joule-current': ['电阻和通电时间相同时，电流大小怎样影响发热？', '焦耳定律 电流的热效应 U形管 分流'],
  oersted: ['反向通电后，小磁针的偏转方向会改变吗？', '电流的磁效应 奥斯特 直导线 磁场'],
  'solenoid-field': ['如何用小磁针判断通电螺线管的两极？', '电磁铁 线圈 磁感线 条形磁体'],
  'ampere-rule': ['右手四指沿电流方向弯曲，大拇指指向哪一极？', '右手螺旋定则 螺线管 线圈 磁极'],
  'electromagnetic-relay': ['控制电路接通时，衔铁怎样改变工作电路？', '电磁铁 常开 常闭 触点 开关'],
  'electric-bell': ['开关一直闭合，小锤为什么能反复敲响铃碗？', '电磁铁 自动断续器 衔铁 触点 弹性片 电铃 小锤'],
  'ampere-force': ['只改变电流方向，导体棒的运动方向会怎样变化？', '磁场对电流的作用 安培力 金属棒 受力'],
  'coil-in-magnetic-field': ['线圈转过平衡位置后，为什么又转了回来？', '电动机 磁体 磁铁 力矩 安培力 平衡 转轴'],
  'dc-motor': ['线圈每转半周，换向器怎样让它继续转动？', '电机 直流电动机 电刷 半环 安培力'],
  loudspeaker: ['电流方向反复改变时，纸盆为什么会振动？', '喇叭 音圈 永磁体 声音 交流电'],
  'electromagnetic-induction': ['导体在磁场中运动，电流表指针一定会偏转吗？', '电磁感应 切割磁感线 闭合电路 灵敏电流计'],
  'ac-generator': ['线圈转动时，感应电流的方向何时改变？', '电磁感应 交流电 滑环 电刷 手摇发电机'],
  'dynamic-microphone': ['声音引起的膜片振动，怎样转化成电信号？', '话筒 麦克风 电磁感应 声波 音圈'],
};

export const lessons = EXPERIMENT_CATALOG.filter(p => p.status === 'ready').map((entry, i) => {
  const [question, keywords, student] = prompts[entry.id];
  const chapter = Number(entry.section.split('.')[0]);
  const subject = chapter < 15 ? '热学' : chapter === 20 ? '电与磁' : '电学';
  return {
    ...entry, question, keywords, subject,
    type: student ? '学生实验' : '演示实验',
    number: String(i + 1).padStart(2, '0'),
  };
});

// The diagnostic runner and its summaries depend on this exact order.
export const pilots = ['current-voltage', 'coil-in-magnetic-field', 'electric-bell'].map((id, i) => ({
  ...lessons.find(p => p.id === id)!,
  number: String(i + 1).padStart(2, '0'),
}));

export const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"
  stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
