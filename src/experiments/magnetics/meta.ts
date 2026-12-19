import type { CameraPresetSpec, ExperimentMeta } from '../../core/types';
import type { FieldId } from './physics';

function cameras(id: FieldId): CameraPresetSpec[] {
  if (id === 'oersted')
    return [
      { id: 'overview', label: '全景', pos: [0.061, 0.313, 0.238], target: [0, 0.025, -0.004] },
      { id: 'needle', label: '小磁针', pos: [0.015, 0.207, 0.042], target: [0, 0.037, -0.012] },
      { id: 'side', label: '导线侧视', pos: [0.134, 0.148, 0.054], target: [0, 0.039, -0.012] },
      { id: 'battery', label: '电源', pos: [-0.123, 0.124, 0.123], target: [-0.08, 0.023, 0.058] },
    ];
  if (id === 'solenoid-field')
    return [
      { id: 'overview', label: '全景', pos: [0.034, 0.344, 0.193], target: [0, 0.034, 0] },
      { id: 'needle', label: '俯视磁场', pos: [0, 0.378, 0.001], target: [0, 0.055, -0.007] },
      { id: 'axis', label: '左端磁针', pos: [-0.186, 0.176, 0.045], target: [-0.077, 0.052, -0.018] },
      { id: 'coil', label: '绕线', pos: [0.068, 0.13, 0.178], target: [0, 0.055, -0.015] },
    ];
  return [
    { id: 'overview', label: '全景', pos: [0.074, 0.221, 0.439], target: [0, 0.097, 0] },
    { id: 'coil', label: '正面握持', pos: [0.008, 0.145, 0.328], target: [0, 0.108, 0] },
    { id: 'rear', label: '反面握持', pos: [-0.008, 0.145, -0.328], target: [0, 0.108, 0] },
    { id: 'axis', label: '沿轴看', pos: [0.315, 0.181, 0.085], target: [0.033, 0.123, 0] },
  ];
}

export function fieldMeta(id: FieldId): ExperimentMeta {
  const straight = id === 'oersted',
    hand = id === 'ampere-rule';
  const cameraPresets = cameras(id);
  return {
    id,
    title: straight ? '奥斯特实验' : hand ? '安培定则' : '通电螺线管外部磁场的方向',
    subtitle: straight
      ? '观察通断电和改变电流方向时小磁针的偏转'
      : hand
        ? '四指沿着绕线中的电流方向，拇指指向 N 极'
        : '用十枚小磁针追踪外部磁感线',
    grade: '初中物理',
    chapter: '电与磁',
    modelUrl: './models/' + id + '.glb',
    defaultSpeed: 1,
    overviewBounds: hand ? [-0.035, 1.03] : straight ? [0.195, 1.075] : [0.105, 1.05],
    cameraPresets,
    pipTargets: cameraPresets.slice(1).map((c) => ({ ...c, tabLabel: c.label, title: c.label, zoom: '2×' })),
    switchLabelPrefix: '开关 S',
    stages: (straight
      ? ['地磁定向', '通电偏转', '合磁场方向']
      : hand
        ? ['看绕法', '找电流', '四指环绕', '拇指指向 N 极']
        : ['地磁定向', '磁针偏转', '判断两极']
    ).map((label, index) => ({ index, label })),
    faults: [
      { id: 'normal', label: '正常' },
      { id: 'broken', label: '导线断路' },
      ...(!hand ? [{ id: 'stuck', label: '磁针卡住' }] : []),
    ],
    extraActions: [
      { id: 'reverse', label: '反接电源', title: '交换两节电池的位置，反转电流方向' },
      ...(!straight ? [{ id: 'wind', label: '换绕法', title: '调换线圈绕向，保持端子位置不变' }] : []),
      ...(hand
        ? [
            { id: 'replay', label: '重演握持', title: '从张开右手开始演示，可暂停或单步' },
            { id: 'hand', label: '隐藏手', title: '移开右手观察被手指挡住的电流箭头' },
          ]
        : []),
    ],
  };
}
