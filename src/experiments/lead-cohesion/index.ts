import * as T from 'three';
import type { ExperimentTelemetry } from '../../core/types';
import { MatterBench } from '../matter';
import { label, material } from '../thermal/bench';

// Preserve the original worn wall of the lead sample. Dark oxide gives way
// to clean metal only on the exposed face contacted by the translating lap.
function polishFace(node: T.Object3D, upper: boolean) {
  if (!(node instanceof T.Mesh)) throw new Error('Expected a separate lead slug');
  node.updateWorldMatrix(true, false);
  const g = node.geometry as T.BufferGeometry;
  const position = g.getAttribute('position');
  const color = new T.BufferAttribute(new Float32Array(position.count * 3).fill(1), 3);
  const local = new T.Vector3();
  const cap: number[] = [];
  for (let i = 0; i < position.count; i++) {
    local.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
    if (Math.abs(local.y - (upper ? 0.127 : 0.118)) < 0.00024) cap.push(i);
  }
  g.setAttribute('color', color);
  material(node).vertexColors = true;
  let previous = -1;
  return (polish: number) => {
    if (polish === previous) return;
    previous = polish;
    for (const i of cap) {
      const albedo = 0.37 + 0.15 * Math.sin(i * 11) ** 2 + 0.81 * polish;
      color.setXYZ(i, albedo * 0.94, albedo, albedo * 1.09);
    }
    color.needsUpdate = true;
  };
}

class LeadCohesion extends MatterBench {
  constructor() {
    super({
      id: 'lead-cohesion',
      title: '铅柱间的作用力',
      subtitle: '比较打磨前后两柱的结合效果',
      overviewBounds: [0.13, 1.02],
      steps: ['处理表面', '轴向压紧', '移开托叉', '检验结合'],
      faults: [
        { id: 'normal', label: '打磨并压紧' },
        { id: 'dirty', label: '对照 · 未打磨' },
      ],
      cameraPresets: [
        { id: 'overview', label: '全景', pos: [0.113, 0.176, 0.421], target: [0, 0.086, 0] },
        { id: 'lap', label: '打磨', pos: [-0.081, 0.149, 0.209], target: [-0.038, 0.121, 0] },
        { id: 'interface', label: '结合面', pos: [0.015, 0.129, 0.096], target: [0, 0.123, 0] },
        { id: 'hook', label: '悬重', pos: [0.036, 0.079, 0.213], target: [0.024, 0.06, 0] },
      ],
      groups: {
        moving_lap: 'lap',
        moving_arm: 'lap',
        moving_bottom: 'interface',
        shared_top: 'interface',
        moving_mass: 'hook',
        moving_tray: 'hook',
        moving_carriage: 'hook',
        moving_front: 'hook',
        moving_rear: 'hook',
        moving_fork: 'hook',
      },
      labels: () => [
        label('双面磨片', 'lap', -51, 0, 123),
        label('铅柱', 'interface', 24, 0, 140),
        label('支撑托叉', 'hook', 32, 17, 78),
        label('砝码', 'hook', 87, 0, 42),
      ],
    });
  }
  protected modelSync() {
    const p = this.p;
    const lap = this.offset('moving_lap'),
      arm = this.node('moving_arm');
    const bottom = this.offset('moving_bottom'),
      fork = this.offset('moving_fork');
    const mass = this.offset('moving_mass'),
      tray = this.offset('moving_tray');
    const base = this.offset('moving_carriage');
    const front = this.offset('moving_front'),
      rear = this.offset('moving_rear');
    const outer = this.node('moving_front'),
      inner = this.node('moving_rear');
    const slugs = ['upper_slug', 'lower_slug'].map((id) => material(this.node(id)));
    const polishUpper = polishFace(this.node('upper_slug'), true);
    const polishLower = polishFace(this.node('lower_slug'), false);
    return (micro: boolean) => {
      this.labels[0].pos.x = (p.lap - 47) * 0.001;
      this.labels[2].pos.y = (p.forkLift + 78) * 0.001;
      this.labels[3].pos.set((87 - p.massTravel) * 0.001, (42 - p.massDrop) * 0.001, 0);
      lap(p.lap);
      arm.scale.x = 1 + p.lap / 20;
      fork(0, 0, p.forkLift);
      bottom(0, 0, p.slugLift);
      base(-p.massTravel);
      tray(-p.massTravel, 0, -p.trayDrop);
      front(-p.massTravel, 0, -p.trayDrop / 2);
      rear(-p.massTravel, 0, -p.trayDrop / 2);
      outer.rotation.z = p.scissorRotation;
      inner.rotation.z = -p.scissorRotation;
      mass(-p.massTravel, 0, -p.massDrop);
      polishUpper(p.polish);
      polishLower(p.polish);
      for (const mat of slugs) {
        if (mat.transparent !== micro) {
          mat.transparent = micro;
          mat.depthWrite = !micro;
          mat.needsUpdate = true;
        }
        mat.opacity = micro ? 0.29 : 1;
      }
    };
  }
  protected pills(): ExperimentTelemetry['pills'] {
    const p = this.p;
    return [
      {
        text: p.polish === 1 ? '表面洁净' : p.polish ? '打磨中' : '未打磨',
        dotClass: p.polish === 1 ? 'on-current' : '',
      },
      {
        text: p.bonded ? '已结合' : p.slugLift === 9 ? '接触' : '分离',
        dotClass: p.bonded ? 'on-contact' : '',
      },
      { text: p.loaded ? '悬挂 250 g' : '未挂重', dotClass: p.loaded ? 'on-magnet' : '' },
    ];
  }
}
export const createLeadCohesionExperiment = () => new LeadCohesion();
