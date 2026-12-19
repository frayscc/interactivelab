import type { ExperimentMeta, ExperimentModule } from '../../core/types';
import { AcousticExperiment, acousticMeta } from '../acoustics';

const META: ExperimentMeta = {
  title: '扬声器的发声原理',
  ...acousticMeta('loudspeaker'),
};

export function createLoudspeakerExperiment(): ExperimentModule {
  return new AcousticExperiment(META);
}
