import type { ExperimentMeta } from '../../core/types';
import { RotaryExperiment, bench } from '../rotary';

const GENERATOR_META: ExperimentMeta = {
  id: 'ac-generator',
  title: '交流发电机的原理',
  subtitle: '摇动线圈，观察两个完整滑环怎样把交变电流送到不同的负载。',
  modelUrl: './models/ac-generator.glb',
  ...bench('ac-generator'),
  stages: [
    { index: 0, label: '正向半周' },
    { index: 1, label: '首次过零' },
    { index: 2, label: '反向半周' },
    { index: 3, label: '再次过零' },
  ],
  extraActions: [
    { id:'load', label:'换负载', title:'在灯泡、零中位电流计和反向并联双 LED 之间切换' },
    { id: 'drive', label: '自动摇动', title: '自动驱动线圈，也可拖动红色手柄接管转动' },
    { id: 'reverse', label: '反转', title: '改变手摇方向，比较同一位置的感应电流方向' },
    { id: 'fast', label: '加快转速', title: '比较转速变化对电动势峰值和频率的影响' },
  ],
};
export const createAcGeneratorExperiment = () => new RotaryExperiment(GENERATOR_META);
