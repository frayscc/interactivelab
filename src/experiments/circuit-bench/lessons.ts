// One reusable kit, ordered by the printed sections of the Grade 9 book.
export const lessons = {
  'circuit-states': ['15.2', '通路、断路与短路', '切换故障，看看电流绕过哪只灯。'],
  'series-parallel-circuit': ['15.3', '连接串联电路和并联电路', '点击各支路开关，比较它们能控制哪些灯。'],
  ammeter: ['15.4', '用电流表测量电流', '先用大量程试触，选择合适的量程后再读数。'],
  'current-law': ['15.5', '串、并联电路中电流的规律', '把电流表依次换接到 A、B、C 处，换灯再测。'],
  voltmeter: ['16.1', '用电压表测量电压', '把电压表并接到灯泡或电源两端，比较示数。'],
  'voltage-law': ['16.2', '串、并联电路中电压的规律', '分别测两只灯泡与电源的电压，再换规格重复。'],
  'resistance-factors': ['16.3', '影响导体电阻大小的因素', '保持电压相同，每次只改变导体的一个条件。'],
  rheostat: ['16.4', '滑动变阻器的接线与使用', '换一对接线柱，拖动滑片，观察哪段电阻丝接入。'],
  'resistance-measurement': ['17.3', '伏安法测电阻', '换三个工作点，记录 U 和 I，计算电阻。'],
  'lamp-power': ['18.2', '小灯泡的实际功率与额定功率', '调节滑片，比较低于、等于和略高于额定电压时的亮度。'],
} as const;
export type Lesson = keyof typeof lessons;
export const chapters: Record<string, string> = {
  '15': '电流和电路',
  '16': '电压与电阻',
  '17': '欧姆定律',
  '18': '电功率',
};
export function info(id: Lesson) {
  const [section, title, subtitle] = lessons[id];
  return { id, section, title, subtitle, chapter: chapters[section.slice(0, 2)] };
}
