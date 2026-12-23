import { EXPERIMENT_CATALOG } from '../core/ExperimentRegistry';

const lessons = [
  {
    id: 'current-voltage', subject: '电学', type: '学生实验',
    question: '电阻不变时，电压加倍，电流会怎样变化？',
    keywords: '电流表 电压表 滑动变阻器 电源 定值电阻 伏安法',
  },
  {
    id: 'coil-in-magnetic-field', subject: '电与磁', type: '演示实验',
    question: '线圈转过平衡位置后，为什么又转了回来？',
    keywords: '电动机 磁体 磁铁 力矩 安培力 平衡 转轴',
  },
  {
    id: 'electric-bell', subject: '电与磁', type: '演示实验',
    question: '开关一直闭合，小锤为什么能反复敲响铃碗？',
    keywords: '电磁铁 自动断续器 衔铁 触点 弹性片 电铃 小锤',
  },
];

export const pilots = lessons.map((lesson, i) => ({
  ...EXPERIMENT_CATALOG.find(exp => exp.id === lesson.id)!,
  ...lesson, number: String(i + 1).padStart(2, '0'),
}));

export const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none"
  stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
