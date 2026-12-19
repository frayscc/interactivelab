import type { ExperimentMeta, ExperimentTelemetry, StageHostContext } from '../../core/types';
import { ThermalBench, label, material } from '../thermal/bench';
import { Heating, heat } from './physics';

class SpecificHeat extends ThermalBench {
  readonly meta: ExperimentMeta = {
    id: 'specific-heat',
    title: '比较不同物质的比热容',
    subtitle: '给等质量的水和食用油同时加热，记录温度变化',
    chapter: '内能',
    grade: '初中物理',
    modelUrl: './models/specific-heat.glb',
    defaultSpeed: 1,
    overviewBounds: [0.16, 0.92],
    stages: ['等质量、等初温', '等功率加热', '比较温升', '分析结果'].map((label, index) => ({
      label,
      index,
    })),
    switchLabels: ['接通加热', '切断加热'],
    extraActions: [{ id: 'clock', label: '计时 ×10', title: '在 10 倍计时与正常计时之间切换' }],
    cameraPresets: [
      { id: 'overview', label: '全景', pos: [0.046, 0.201, 0.416], target: [0, 0.078, 0] },
      { id: 'read', label: '平视读数', pos: [0, 0.088, 0.298], target: [0, 0.088, 0.011] },
      { id: 'water', label: '水', pos: [-0.076, 0.103, 0.182], target: [-0.076, 0.083, 0] },
      { id: 'oil', label: '食用油', pos: [0.076, 0.103, 0.182], target: [0.076, 0.083, 0] },
      { id: 'coil', label: '加热器', pos: [-0.154, 0.068, 0.106], target: [-0.076, 0.049, 0] },
    ],
    pipTargets: [
      {
        id: 'water',
        tabLabel: '水',
        title: '水的温度',
        zoom: '3.2×',
        pos: [-0.074, 0.079, 0.127],
        target: [-0.074, 0.079, 0.011],
      },
      {
        id: 'oil',
        tabLabel: '食用油',
        title: '食用油的温度',
        zoom: '3.2×',
        pos: [0.078, 0.093, 0.147],
        target: [0.078, 0.093, 0.011],
      },
    ],
  };
  private p = new Heating();
  private draw?: () => void;
  private last = -1;
  private active = false;
  protected component(name: string) {
    if (name.includes('water')) return 'water';
    if (name.includes('oil')) return 'oil';
    return null;
  }
  protected setup(ctx: StageHostContext) {
    // Preserve the reading through the beaker while revealing its polished rim.
    this.node('shared_glass').traverse((o) => {
      if (!('isMesh' in o)) return;
      const m = material(o);
      if (m.name !== 'clear_glass') return;
      const previous = m.onBeforeCompile;
      const key = m.customProgramCacheKey();
      m.customProgramCacheKey = () => key + '-beaker';
      m.onBeforeCompile = (shader, renderer) => {
        previous.call(m, shader, renderer);
        shader.vertexShader =
          'varying float wallHeight;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nwallHeight = (modelMatrix * vec4(transformed,1.)).y;',
          );
        shader.fragmentShader =
          'varying float wallHeight;\n' +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
          float edge = 1. - smoothstep(.04, .55, abs(dot(normal, normalize(vViewPosition))));
          float lip = max(smoothstep(.094, .096, wallHeight), 1. - smoothstep(.020, .023, wallHeight));
          float reflection = smoothstep(.08, .8, max(totalSpecular.r, totalSpecular.b));
          outgoingLight = .18 * totalDiffuse + 2.4 * totalSpecular;
          outgoingLight *= 1. - .78 * max(lip, edge);
          diffuseColor.a = mix(.085, .87, max(max(lip * .8, edge), reflection));
          #include <opaque_fragment>
        `,
          );
      };
    });
    const water = this.node('moving_water_column'),
      oil = this.node('moving_oil_column'),
      button = this.node('moving_button');
    const power = material(button);
    const p = this.p;
    button.traverse((o) => {
      if ('isMesh' in o) ctx.setSwitchHitbox(o as import('three').Mesh);
    });
    this.draw = () => {
      // The bulb ends at z=39 and the zero mark is at z=44.
      water.scale.y = (5 + p.water) / 25;
      oil.scale.y = (5 + p.oil) / 25;
      button.scale.y = p.enabled ? 0.65 : 1;
      power.emissive.setHex(0xff2500);
      power.emissiveIntensity = p.enabled ? 0.68 : 0;
    };
    return [
      label('水 · 100 g', 'water', -107, 0, 57),
      label('食用油 · 100 g', 'oil', 108, 0, 57),
      label('温度计', 'read', -76, -11, 151),
      label('电加热器', 'coil', -72, 7, 39),
      label('每路 60 W', 'overview', 0, -8, 35),
    ];
  }
  updatePhysics(dt: number) {
    return this.p.update(dt);
  }
  syncVisuals() {
    const key = this.p.elapsed + (this.p.enabled ? 300 : 0);
    this.active = this.last !== key;
    if (this.active) {
      this.last = key;
      this.draw?.();
      this.ctx?.invalidateShadows();
    }
    return this.active;
  }
  getHeatReading() {
    return this.p.read();
  }
  syncDiagram(svg: SVGSVGElement) {
    const p = this.p;
    const row = (name: string, color: string, t: number, y: number) => `<text x="20" y="${y}">${name}</text>
      <rect x="78" y="${y - 14}" width="184" height="18" rx="5" fill="#edf2f6"/>
      <rect x="78" y="${y - 14}" width="${((t - heat.initial) * 184) / 63}" height="18" rx="5" fill="${color}"/>
      <text x="274" y="${y}">+${(t - heat.initial).toFixed(1)} ℃</text>`;
    svg.innerHTML = `<g font-size="14" fill="#293643">
      <text x="18" y="25" font-weight="600">等质量 · 每杯吸热 ${p.energy.toFixed(0)} J</text>
      ${row('水', '#237cd4', p.water, 65)}${row('食用油', '#dd8917', p.oil, 101)}
      <text x="18" y="139">温升 ΔT = Q / (mc)</text>
      <text x="18" y="166">水 4 200　食用油约 2 000 J/(kg·℃)</text>
      <text x="18" y="201" font-size="12">按平均比热容估算，忽略容器吸热与散热。</text></g>`;
  }
  getTelemetry(): ExperimentTelemetry {
    const p = this.p;
    return {
      pills: [
        { text: `加热 ${p.elapsed.toFixed(1)} s`, dotClass: p.enabled ? 'on-current' : '' },
        { text: `水 ${p.water.toFixed(1)} ℃`, dotClass: 'on-current' },
        { text: `油 ${p.oil.toFixed(1)} ℃`, dotClass: 'on-contact' },
      ],
      activeStage: p.done ? 3 : p.elapsed >= 30 ? 2 : p.enabled || p.elapsed > 0 ? 1 : 0,
      caption: p.done
        ? '等质量、吸热相同时，水的温升较小，说明水的比热容较大。'
        : p.elapsed === 0
          ? '每杯 100 g，初温 20 ℃。接通加热或单步前进 30 s，用「数据与作图」记录。'
          : `每杯吸热 ${p.energy.toFixed(0)} J，水升温 ${(p.water - 20).toFixed(1)} ℃，食用油升温 ${(p.oil - 20).toFixed(1)} ℃。忽略热损失。`,
      playing: p.playing,
      switchClosed: p.enabled,
      simSpeed: p.speed,
      hasActiveVisuals: this.active,
      showPoleBadges: false,
      actionStates: { clock: { label: p.accelerated ? '计时 ×10' : '计时 ×1', active: p.accelerated } },
    };
  }
  setPlaying(run: boolean) {
    this.p.setPlaying(run);
  }
  toggleSwitch() {
    this.p.togglePower();
    this.audio.playContactTick(false, this.p.speed);
  }
  triggerAction(id: string) {
    if (id === 'clock') this.p.accelerated = !this.p.accelerated;
  }
  reset() {
    this.p.reset();
  }
  triggerSingleStep() {
    this.p.step();
  }
  setSpeed(speed: number) {
    this.p.speed = speed;
  }
  getDebugApi() {
    const p = this.p;
    return {
      physics: p,
      getState: () => ({
        ...p.read(),
        enabled: p.enabled,
        playing: p.playing,
        energy: p.energy,
        done: p.done,
      }),
    };
  }
  dispose() {
    this.draw = undefined;
    super.dispose();
  }
}

export const createSpecificHeatExperiment = () => new SpecificHeat();
