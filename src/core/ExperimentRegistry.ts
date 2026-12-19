import type { ExperimentModule, PlannedExperimentEntry } from './types';
import { createElectricBellExperiment } from '../experiments/electric-bell';
import { createElectromagneticRelayExperiment } from '../experiments/electromagnetic-relay';
import { createAmpereForceExperiment } from '../experiments/ampere-force';
import { createCoilInMagneticFieldExperiment } from '../experiments/coil-in-magnetic-field';
import { createDcMotorExperiment } from '../experiments/dc-motor';
import { createLoudspeakerExperiment } from '../experiments/loudspeaker';
import { createElectromagneticInductionExperiment } from '../experiments/electromagnetic-induction';
import { createAcGeneratorExperiment } from '../experiments/ac-generator';
import { createDynamicMicrophoneExperiment } from '../experiments/dynamic-microphone';
import { createOerstedExperiment } from '../experiments/oersted';
import { createSolenoidFieldExperiment } from '../experiments/solenoid-field';
import { createAmpereRuleExperiment } from '../experiments/ampere-rule';
import { createJouleResistanceExperiment } from '../experiments/joule-resistance';
import { createJouleCurrentExperiment } from '../experiments/joule-current';
import { createCurrentVoltageExperiment } from '../experiments/current-voltage';
import { createCurrentResistanceExperiment } from '../experiments/current-resistance';

export interface RegisteredExperiment {
  id: string;
  title: string;
  chapter: string;
  create: () => ExperimentModule;
}

/**
 * Authoritative Multi-Experiment Registry.
 * To add a new physics experiment:
 *   1. Implement `ExperimentModule` in `src/experiments/<id>/index.ts`
 *   2. Register its factory below — zero changes needed in StageHost or LabShell!
 */
export const EXPERIMENT_REGISTRY: readonly RegisteredExperiment[] = [
  {
    id: 'electric-bell',
    title: '直流电铃',
    chapter: '电与磁',
    create: createElectricBellExperiment,
  },
  {
    id: 'electromagnetic-relay',
    title: '电磁继电器',
    chapter: '电与磁',
    create: createElectromagneticRelayExperiment,
  },
  {
    id: 'ampere-force',
    title: '通电导体棒在磁场中运动',
    chapter: '电与磁',
    create: createAmpereForceExperiment,
  },
  {
    id: 'coil-in-magnetic-field',
    title: '通电线圈在磁场中转动',
    chapter: '电与磁',
    create: createCoilInMagneticFieldExperiment,
  },
  {
    id: 'dc-motor',
    title: '直流电动机与换向器',
    chapter: '电与磁',
    create: createDcMotorExperiment,
  },
  {
    id: 'loudspeaker',
    title: '扬声器的发声原理',
    chapter: '电与磁',
    create: createLoudspeakerExperiment,
  },
  {
    id: 'electromagnetic-induction',
    title: '感应电流的产生条件',
    chapter: '电与磁',
    create: createElectromagneticInductionExperiment,
  },
  {
    id: 'ac-generator',
    title: '交流发电机的原理',
    chapter: '电与磁',
    create: createAcGeneratorExperiment,
  },
  {
    id: 'dynamic-microphone',
    title: '动圈式麦克风的原理',
    chapter: '电与磁',
    create: createDynamicMicrophoneExperiment,
  },
  {
    id: 'oersted',
    title: '奥斯特实验',
    chapter: '电与磁',
    create: createOerstedExperiment,
  },
  {
    id: 'solenoid-field',
    title: '通电螺线管外部磁场的方向',
    chapter: '电与磁',
    create: createSolenoidFieldExperiment,
  },
  {
    id: 'ampere-rule',
    title: '安培定则',
    chapter: '电与磁',
    create: createAmpereRuleExperiment,
  },
  {
    id: 'joule-resistance',
    title: '电热与电阻的关系',
    chapter: '电功率',
    create: createJouleResistanceExperiment,
  },
  {
    id: 'joule-current',
    title: '电热与电流的关系',
    chapter: '电功率',
    create: createJouleCurrentExperiment,
  },
  {
    id: 'current-voltage',
    title: '电流与电压的关系',
    chapter: '欧姆定律',
    create: createCurrentVoltageExperiment,
  },
  {
    id: 'current-resistance',
    title: '电流与电阻的关系',
    chapter: '欧姆定律',
    create: createCurrentResistanceExperiment,
  },
];

/** Classroom catalog showing ready experiments + upcoming junior-high physics roadmap */
export const EXPERIMENT_CATALOG: readonly PlannedExperimentEntry[] = [
  ...EXPERIMENT_REGISTRY.map(({ id, title, chapter }) => ({ id, title, chapter, status: 'ready' as const })),
  { id: 'series-parallel-circuit', title: '串并联电路规律', chapter: '电路与欧姆定律', status: 'planned' },
];

export function resolveInitialExperimentId(): string {
  const params = new URLSearchParams(window.location.search);
  const queryExp = params.get('exp');
  if (queryExp && EXPERIMENT_REGISTRY.some(e => e.id === queryExp)) {
    return queryExp;
  }

  const pathMatch = window.location.pathname.match(/\/exp\/([a-z0-9-]+)/i);
  if (pathMatch && EXPERIMENT_REGISTRY.some(e => e.id === pathMatch[1])) {
    return pathMatch[1];
  }

  return EXPERIMENT_REGISTRY[0].id;
}

export function createExperimentById(id: string): ExperimentModule {
  const entry = EXPERIMENT_REGISTRY.find(e => e.id === id) ?? EXPERIMENT_REGISTRY[0];
  return entry.create();
}
