import type { ExperimentMeta, ExperimentModule } from '../../core/types';
import { AcousticExperiment, acousticMeta } from '../acoustics';

const META: ExperimentMeta = {
  title: '动圈式麦克风的原理',
  ...acousticMeta('dynamic-microphone'),
};

export function createDynamicMicrophoneExperiment(): ExperimentModule {
  return new AcousticExperiment(META);
}
