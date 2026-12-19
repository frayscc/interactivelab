import type { ExperimentTelemetry } from '../../core/types';
import { MatterBench } from '../matter';
import { label, material } from '../thermal/bench';

class WaterAdhesion extends MatterBench {
  constructor() {
    super({
      id: 'water-adhesion',
      title: '玻璃板与水面',
      subtitle: '比较空气中与拉离水面时的测力计读数',
      overviewBounds: [0.08, 1.01],
      steps: ['测重与下降', '观察板底', '缓慢提拉', '比较读数'],
      faults: [
        { id: 'normal', label: '有水' },
        { id: 'dry', label: '对照 · 空盘' },
      ],
      cameraPresets: [
        { id: 'overview', label: '全景', pos: [0.084, 0.195, 0.462], target: [0.003, 0.102, 0] },
        { id: 'scale', label: '测力计', pos: [-0.021, 0.129, 0.19], target: [-0.021, 0.129, 0] },
        { id: 'plate', label: '接触面', pos: [-0.054, 0.078, 0.164], target: [-0.021, 0.048, -0.007] },
        { id: 'spring', label: '弹簧', pos: [0.017, 0.134, 0.109], target: [-0.014, 0.138, -0.007] },
      ],
      groups: {
        moving_plate: 'scale',
        moving_cover: 'scale',
        moving_mount: 'scale',
        moving_spring: 'spring',
        moving_film: 'plate',
        moving_glass: 'plate',
        shared_tray: 'plate',
      },
      labels: () => [
        label('弹簧测力计', 'scale', 30, 7, 148),
        label('玻璃板', 'plate', 27, 7, 73),
        label('浅盘', 'plate', 36, 7, 31),
      ],
    });
  }
  protected modelSync() {
    const p = this.p;
    const mount = this.offset('moving_mount'),
      cover = this.offset('moving_cover');
    const spring = this.offset('moving_spring'),
      rod = this.offset('moving_plate'),
      glass = this.offset('moving_glass');
    const coil = this.node('moving_spring'),
      film = this.node('moving_film'),
      pool = this.node('shared_glass');
    this.transparent('shared_glass', 1);
    this.transparent('moving_film', 2);
    this.transparent('moving_glass', 3);
    this.transparent('moving_cover', 4);
    const plate = material(this.node('moving_glass')),
      filmColor = material(film),
      water = material(pool);
    plate.name = 'clear_polycarbonate_plate';
    filmColor.color.setHex(0x108ddd);
    filmColor.emissive.setHex(0x104673);
    return (micro: boolean) => {
      this.labels[0].pos.y = (p.crosshead + 148) * 0.001;
      this.labels[1].pos.y = (p.plateTravel + 76) * 0.001;
      mount(0, 0, p.crosshead);
      cover(0, 0, p.crosshead);
      spring(0, 0, p.crosshead);
      coil.scale.y = 1 + p.extension / 33;
      rod(0, 0, p.plateTravel);
      glass(0, 0, p.plateTravel);
      plate.opacity = micro ? 0.12 : 0.4;
      water.opacity = micro ? 0.26 : 0.61;
      filmColor.opacity = micro ? 0.31 : 0.92;
      filmColor.emissiveIntensity = 0.54;
      pool.visible = p.wet;
      film.visible = p.film > 0.001;
      film.scale.y = Math.max(0.0001, p.film / 2.5);
    };
  }
  protected pills(): ExperimentTelemetry['pills'] {
    const p = this.p;
    return [
      { text: '重力 0.40 N', dotClass: '' },
      { text: '示数 ' + p.force.toFixed(2) + ' N', dotClass: p.force > 0.405 ? 'on-current' : '' },
      {
        text: !p.wet
          ? '空盘'
          : p.contact
            ? p.film
              ? '液桥拉伸'
              : '接触'
            : p.elapsed >= 7.25
              ? '水膜断开'
              : '悬空',
        dotClass: p.contact ? 'on-contact' : '',
      },
    ];
  }
}
export const createWaterAdhesionExperiment = () => new WaterAdhesion();
