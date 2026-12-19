import type { ExperimentMeta } from '../../core/types';
import { RotaryExperiment, bench } from '../rotary';

const MOTOR_META: ExperimentMeta = {
  id: 'dc-motor',
  title: '直流电动机与换向器',
  subtitle: '观察两片铜半环每转半周交换电刷，使线圈持续同向转动。',
  modelUrl: './models/dc-motor.glb',
  ...bench('dc-motor'),
  stages: [
    { index: 0, label: '电刷接通' },
    { index: 1, label: '受力转动' },
    { index: 2, label: '惯性越过', isHighlightStrike: true },
    { index: 3, label: '换向续转' },
  ],
  extraActions: [
    { id: 'commutate', label: '看换向', title: '放慢到换向前，逐步观察电刷与半环的接触' },
    { id: 'neutral', label: '停在平衡位', title: '线圈停在绝缘缝对准电刷的位置，再尝试合闸' },
    { id: 'push', label: '轻推转子', title: '给转子一个初速度，观察它能否持续转动' },
  ],
};
export const createDcMotorExperiment = () => new RotaryExperiment(MOTOR_META);
