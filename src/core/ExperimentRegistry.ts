import {info as circuitInfo} from '../experiments/circuit-bench/lessons';
import type { ExperimentModule, PlannedExperimentEntry } from './types';

export interface RegisteredExperiment {
  id: string;
  title: string;
  chapter: string;
  section: string;
  create: () => Promise<ExperimentModule>;
}

/**
 * The menu loads eagerly. Only the selected kit imports its simulation and visual assets.
 * To add a new physics experiment:
 *   1. Implement `ExperimentModule` in `src/experiments/<id>/index.ts`
 *   2. Register its factory below — zero changes needed in StageHost or LabShell!
 */
export const EXPERIMENT_REGISTRY: readonly RegisteredExperiment[] = [
  {
    id: 'specific-heat',
    title: '比较不同物质的比热容',
    section: '13.1',
    chapter: '内能',
    create: async () => (await import('../experiments/specific-heat')).createSpecificHeatExperiment(),
  },
  {
    id: 'diffusion',
    title: '扩散现象',
    section: '13.2',
    chapter: '内能',
    create: async () => (await import('../experiments/diffusion')).createDiffusionExperiment(),
  },
  {
    id: 'lead-cohesion',
    title: '铅柱间的作用力',
    section: '13.2',
    chapter: '内能',
    create: async () => (await import('../experiments/lead-cohesion')).createLeadCohesionExperiment(),
  },
  {
    id: 'water-adhesion',
    title: '玻璃板与水面',
    section: '13.2',
    chapter: '内能',
    create: async () => (await import('../experiments/water-adhesion')).createWaterAdhesionExperiment(),
  },
  {
    id: 'four-stroke-engine',
    title: '四冲程汽油机',
    section: '14.2',
    chapter: '内能的利用',
    create: async () =>
      (await import('../experiments/four-stroke-engine')).createFourStrokeEngineExperiment(),
  },
  {
    id: 'engine-comparison',
    title: '汽油机与柴油机',
    section: '14.2',
    chapter: '内能的利用',
    create: async () => (await import('../experiments/engine-comparison')).createEngineComparisonExperiment(),
  },
  {
    id: 'static-electricity',
    title: '摩擦起电与电荷作用',
    section: '15.1',
    chapter: '电流和电路',
    create: async () =>
      (await import('../experiments/static-electricity')).createStaticElectricityExperiment(),
  },
  {
    id: 'electroscope',
    title: '验电器',
    section: '15.1',
    chapter: '电流和电路',
    create: async () => (await import('../experiments/electroscope')).createElectroscopeExperiment(),
  },
  {
    id: 'led-polarity',
    title: '发光二极管的单向导电性',
    section: '15.2',
    chapter: '电流和电路',
    create: async () => (await import('../experiments/led-polarity')).createLedPolarityExperiment(),
  },
  {
    ...circuitInfo('circuit-states'),
    create: async () => (await import('../experiments/circuit-states')).createExperiment(),
  },
  {
    ...circuitInfo('series-parallel-circuit'),
    create: async () => (await import('../experiments/series-parallel-circuit')).createExperiment(),
  },
  {
    ...circuitInfo('ammeter'),
    create: async () => (await import('../experiments/ammeter')).createExperiment(),
  },
  {
    ...circuitInfo('current-law'),
    create: async () => (await import('../experiments/current-law')).createExperiment(),
  },
  {
    ...circuitInfo('voltmeter'),
    create: async () => (await import('../experiments/voltmeter')).createExperiment(),
  },
  {
    ...circuitInfo('voltage-law'),
    create: async () => (await import('../experiments/voltage-law')).createExperiment(),
  },
  {
    ...circuitInfo('resistance-factors'),
    create: async () => (await import('../experiments/resistance-factors')).createExperiment(),
  },
  {
    ...circuitInfo('rheostat'),
    create: async () => (await import('../experiments/rheostat')).createExperiment(),
  },
  {
    id: 'potentiometer',
    title: '电位器',
    section: '16.4',
    chapter: '电压与电阻',
    create: async () => (await import('../experiments/potentiometer')).createPotentiometerExperiment(),
  },
  {
    id: 'resistance-box',
    title: '电阻箱',
    section: '16.4',
    chapter: '电压与电阻',
    create: async () => (await import('../experiments/resistance-box')).createResistanceBoxExperiment(),
  },
  {
    id: 'fuel-gauge',
    title: '油量表的原理',
    section: '16.4',
    chapter: '电压与电阻',
    create: async () => (await import('../experiments/fuel-gauge')).createFuelGaugeExperiment(),
  },
  {
    id: 'current-voltage',
    title: '电流与电压的关系',
    section: '17.1',
    chapter: '欧姆定律',
    create: async () => (await import('../experiments/current-voltage')).createCurrentVoltageExperiment(),
  },
  {
    id: 'current-resistance',
    title: '电流与电阻的关系',
    section: '17.1',
    chapter: '欧姆定律',
    create: async () =>
      (await import('../experiments/current-resistance')).createCurrentResistanceExperiment(),
  },
  {
    ...circuitInfo('resistance-measurement'),
    create: async () => (await import('../experiments/resistance-measurement')).createExperiment(),
  },
  {
    ...circuitInfo('lamp-power'),
    create: async () => (await import('../experiments/lamp-power')).createExperiment(),
  },
  {
    id: 'joule-resistance',
    title: '电热与电阻的关系',
    section: '18.4',
    chapter: '电功率',
    create: async () => (await import('../experiments/joule-resistance')).createJouleResistanceExperiment(),
  },
  {
    id: 'joule-current',
    title: '电热与电流的关系',
    section: '18.4',
    chapter: '电功率',
    create: async () => (await import('../experiments/joule-current')).createJouleCurrentExperiment(),
  },
  {
    id: 'oersted',
    title: '奥斯特实验',
    section: '20.2',
    chapter: '电与磁',
    create: async () => (await import('../experiments/oersted')).createOerstedExperiment(),
  },
  {
    id: 'solenoid-field',
    title: '通电螺线管外部磁场的方向',
    section: '20.2',
    chapter: '电与磁',
    create: async () => (await import('../experiments/solenoid-field')).createSolenoidFieldExperiment(),
  },
  {
    id: 'ampere-rule',
    title: '安培定则',
    section: '20.2',
    chapter: '电与磁',
    create: async () => (await import('../experiments/ampere-rule')).createAmpereRuleExperiment(),
  },
  {
    id: 'electromagnetic-relay',
    title: '电磁继电器',
    section: '20.3',
    chapter: '电与磁',
    create: async () =>
      (await import('../experiments/electromagnetic-relay')).createElectromagneticRelayExperiment(),
  },
  {
    id: 'electric-bell',
    title: '直流电铃',
    section: '20.3',
    chapter: '电与磁',
    create: async () => (await import('../experiments/electric-bell')).createElectricBellExperiment(),
  },
  {
    id: 'ampere-force',
    title: '通电导体棒在磁场中运动',
    section: '20.4',
    chapter: '电与磁',
    create: async () => (await import('../experiments/ampere-force')).createAmpereForceExperiment(),
  },
  {
    id: 'coil-in-magnetic-field',
    title: '通电线圈在磁场中转动',
    section: '20.4',
    chapter: '电与磁',
    create: async () =>
      (await import('../experiments/coil-in-magnetic-field')).createCoilInMagneticFieldExperiment(),
  },
  {
    id: 'dc-motor',
    title: '直流电动机与换向器',
    section: '20.4',
    chapter: '电与磁',
    create: async () => (await import('../experiments/dc-motor')).createDcMotorExperiment(),
  },
  {
    id: 'loudspeaker',
    title: '扬声器的发声原理',
    section: '20.4',
    chapter: '电与磁',
    create: async () => (await import('../experiments/loudspeaker')).createLoudspeakerExperiment(),
  },
  {
    id: 'electromagnetic-induction',
    title: '感应电流的产生条件',
    section: '20.6',
    chapter: '电与磁',
    create: async () =>
      (await import('../experiments/electromagnetic-induction')).createElectromagneticInductionExperiment(),
  },
  {
    id: 'ac-generator',
    title: '交流发电机的原理',
    section: '20.6',
    chapter: '电与磁',
    create: async () => (await import('../experiments/ac-generator')).createAcGeneratorExperiment(),
  },
  {
    id: 'dynamic-microphone',
    title: '动圈式麦克风的原理',
    section: '20.6',
    chapter: '电与磁',
    create: async () =>
      (await import('../experiments/dynamic-microphone')).createDynamicMicrophoneExperiment(),
  },
];

// The order of entries within a section follows the textbook, independently of the default URL.
export const EXPERIMENT_CATALOG: readonly PlannedExperimentEntry[] = EXPERIMENT_REGISTRY.map(
  ({ id, title, chapter, section }) => ({ id, title, chapter, section, status: 'ready' }),
);

const defaultExperiment = EXPERIMENT_REGISTRY.find(e => e.id === 'electric-bell')!;

export function resolveInitialExperimentId(): string {
  const params = new URLSearchParams(window.location.search);
  const queryExp = params.get('exp');
  if (queryExp && EXPERIMENT_REGISTRY.some((e) => e.id === queryExp)) {
    return queryExp;
  }

  const pathMatch = window.location.pathname.match(/\/exp\/([a-z0-9-]+)/i);
  if (pathMatch && EXPERIMENT_REGISTRY.some((e) => e.id === pathMatch[1])) {
    return pathMatch[1];
  }

  return defaultExperiment.id;
}

export function createExperimentById(id: string): Promise<ExperimentModule> {
  const entry = EXPERIMENT_REGISTRY.find((e) => e.id === id) ?? defaultExperiment;
  return entry.create();
}
