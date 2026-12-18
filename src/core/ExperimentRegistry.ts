import type { ExperimentModule, PlannedExperimentEntry } from './types';
import { createElectricBellExperiment } from '../experiments/electric-bell';
import { createElectromagneticRelayExperiment } from '../experiments/electromagnetic-relay';
import { createAmpereForceExperiment } from '../experiments/ampere-force';
import { createCoilInMagneticFieldExperiment } from '../experiments/coil-in-magnetic-field';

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
];

/** Classroom catalog showing ready experiments + upcoming junior-high physics roadmap */
export const EXPERIMENT_CATALOG: readonly PlannedExperimentEntry[] = [
  { id: 'electric-bell', title: '直流电铃', chapter: '电与磁', status: 'ready' },
  { id: 'electromagnetic-relay', title: '电磁继电器', chapter: '电与磁', status: 'ready' },
  { id: 'ampere-force', title: '通电导体棒在磁场中运动', chapter: '电与磁', status: 'ready' },
  { id: 'coil-in-magnetic-field', title: '通电线圈在磁场中转动', chapter: '电与磁', status: 'ready' },
  { id: 'oersted-experiment', title: '奥斯特电流磁效应', chapter: '电与磁', status: 'planned' },
  { id: 'dc-motor', title: '直流电动机与换向器', chapter: '电与磁', status: 'planned' },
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
