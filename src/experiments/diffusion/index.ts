import * as T from 'three';
import { MatterBench } from '../matter';
import type { ExperimentTelemetry } from '../../core/types';
import { label, material } from '../thermal/bench';

type Fluid = 'liquid' | 'gas';
const height = 128;

/** The two volumes in each experiment share one vertical concentration
 * profile. Bind it in physical coordinates even on quantized meshopt models.
 * Transparent top/bottom faces on the internal plane would suggest a barrier,
 * so discard those faces visually using the otherwise unused u coordinate.
 */
function profile(half: T.Object3D, medium: Fluid, top: boolean, texture: T.DataTexture) {
  half.updateWorldMatrix(true, true);
  half.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    const positions = o.geometry.attributes.position;
    const uv = new T.BufferAttribute(new Float32Array(2 * positions.count), 2);
    const tmp = new T.Vector3();
    const centre = medium === 'gas' ? (top ? 74.5 : 72.5) : 72;
    const halfHeight = medium === 'gas' ? 41.8 : 41;
    const m = o.material as T.MeshStandardMaterial;
    for (let i = 0; i < positions.count; i++) {
      tmp.fromBufferAttribute(positions, i).applyMatrix4(o.matrixWorld);
      const dz = tmp.y * 1000 - centre;
      tmp.fromBufferAttribute(o.geometry.attributes.normal, i).transformDirection(o.matrixWorld);
      uv.setXY(i, Math.abs(dz) < 0.01 && Math.abs(tmp.y) > 0.99 ? 0.75 : 0.25, (dz / halfHeight + 1) / 2);
    }
    o.geometry.setAttribute('uv', uv);
    m.map = texture;
    m.color.set(0xffffff);
    m.opacity = 1;
    m.roughness = medium === 'gas' ? 0.98 : 0.13;
    m.needsUpdate = true;
  });
}
function gradient() {
  const bytes = new Uint8Array(height * 8);
  const texture = new T.DataTexture(bytes, 2, height, T.RGBAFormat);
  texture.minFilter = texture.magFilter = T.LinearFilter;
  return { bytes, texture };
}

class Diffusion extends MatterBench {
  constructor() {
    super({
      id: 'diffusion',
      title: '扩散现象',
      subtitle: '三个界面，三种时间尺度',
      overviewBounds: [0.2, 0.94],
      steps: ['分层与接触', '气体混合', '液体扩散', '固体互渗'],
      cameraPresets: [
        { id: 'overview', label: '全景', pos: [0.039, 0.162, 0.38], target: [0, 0.058, 0] },
        { id: 'solid', label: '固体', pos: [-0.091, 0.073, 0.14], target: [-0.087, 0.063, 0] },
        { id: 'liquid', label: '液体', pos: [0.013, 0.094, 0.212], target: [0, 0.071, 0] },
        { id: 'gas', label: '气体', pos: [0.104, 0.094, 0.212], target: [0.087, 0.071, 0] },
      ],
      groups: {
        moving_lead: 'solid',
        moving_gold: 'solid',
        shared_press: 'solid',
        moving_air: 'gas',
        moving_red: 'gas',
        moving_upper: 'gas',
        moving_separator: 'gas',
        moving_water: 'liquid',
        moving_solution: 'liquid',
      },
      labels: () => [
        label('金片与铅片', 'solid', -87, 0, 96),
        label('硫酸铜溶液与清水', 'liquid', 0, 0, 120),
        label('空气与二氧化氮', 'gas', 87, 0, 117),
      ],
    });
  }
  protected modelSync() {
    const p = this.p;
    const gas = gradient(),
      liquid = gradient();
    const air = this.offset('moving_air'),
      jar = this.offset('moving_upper'),
      separator = this.offset('moving_separator');
    for (const id of ['shared_glass', 'moving_upper']) {
      this.transparent(id, 4);
      material(this.node(id)).name = 'clear_polycarbonate_vessel';
    }
    for (const id of ['moving_water', 'moving_solution', 'moving_air', 'moving_red']) {
      this.transparent(id, 2);
      const gasPhase = id === 'moving_air' || id === 'moving_red';
      profile(
        this.node(id),
        gasPhase ? 'gas' : 'liquid',
        id === 'moving_water' || id === 'moving_air',
        gasPhase ? gas.texture : liquid.texture,
      );
    }
    const metals = ['moving_gold', 'moving_lead'].map((name) => material(this.node(name)));
    return (micro: boolean) => {
      air(0, 0, -p.upperJarDrop);
      jar(0, 0, -p.upperJarDrop);
      separator(0, 54 * p.separator);
      for (const m of metals) {
        if (m.transparent !== micro) {
          m.transparent = micro;
          m.depthWrite = !micro;
          m.needsUpdate = true;
        }
        m.opacity = micro ? 0.19 : 1;
      }
      for (let i = 0; i < height; i++) {
        const z = (2 * (i + 0.5)) / height - 1;
        const a = p.concentration(z, 'gas'),
          b = p.concentration(z, 'liquid');
        const j = i * 8;
        gas.bytes[j] = 122;
        gas.bytes[j + 1] = 19;
        gas.bytes[j + 2] = 4;
        gas.bytes[j + 3] = (5 + 211 * a) * (micro ? 0.26 : 1);
        liquid.bytes[j] = Math.round(125 * (1 - b) ** 4);
        liquid.bytes[j + 1] = Math.round(30 + 154 * (1 - b) ** 3);
        liquid.bytes[j + 2] = 210;
        liquid.bytes[j + 3] = (39 + 192 * b) * (micro ? 0.29 : 1);
      }
      gas.texture.needsUpdate = liquid.texture.needsUpdate = true;
    };
  }
  protected pills(): ExperimentTelemetry['pills'] {
    return [
      { text: '固体 · 数年', dotClass: this.p.solidMix === 1 ? 'on-contact' : '' },
      { text: '液体 · 数天', dotClass: this.p.liquidMix === 1 ? 'on-current' : '' },
      { text: '气体 · 数分钟', dotClass: this.p.gasMix === 1 ? 'on-magnet' : '' },
    ];
  }
}
export const createDiffusionExperiment = () => new Diffusion();
