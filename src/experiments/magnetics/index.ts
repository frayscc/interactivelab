import * as T from 'three';
import type {
  ExperimentModule,
  ExperimentTelemetry,
  LabelDef,
  StageHostContext,
  VisualSyncOptions,
} from '../../core/types';
import { AmpereForceAudio } from '../ampere-force/audio';
import { CHANGEOVER, s2t, withdrawal, turnAngle } from '../ampere-force/topology';
import { createHand } from '../ampere-rule/hand';
import { AXIS, MagneticPhysics, type FieldId } from './physics';
import { FieldOverlay } from './overlays';
import { fieldMeta } from './meta';
import { createDiagram } from './diagram';

export class FieldExperiment implements ExperimentModule {
  readonly meta;
  private readonly p: MagneticPhysics;
  private readonly overlay: FieldOverlay;
  private readonly sound = new AmpereForceAudio();
  private ctx?: StageHostContext;
  private model?: T.Group;
  private hand?: Awaited<ReturnType<typeof createHand>>;
  private readonly box = new T.Mesh(
    new T.BoxGeometry(0.048, 0.039, 0.026),
    new T.MeshBasicMaterial({ visible: false }),
  );
  private refresh?: () => boolean;
  private readonly groups = new Map<string, T.Mesh[]>();
  private readonly north = new T.Vector3();
  private readonly south = new T.Vector3();
  private diagram?: SVGSVGElement;
  private draw?: ReturnType<typeof createDiagram>;
  private selected: string | null = null;
  private hovered: string | null = null;
  private active = false;
  private animateCurrent = true;

  constructor(id: FieldId) {
    this.p = new MagneticPhysics(id);
    this.meta = fieldMeta(id);
    this.overlay = new FieldOverlay(id);
  }
  async mount(ctx: StageHostContext) {
    this.ctx = ctx;
    const p = this.p;
    const model = (this.model = await ctx.loadGltf(this.meta.modelUrl));
    const part = (name: string) => {
      const obj = model.getObjectByName(name);
      if (!obj) throw Error(this.meta.id + ' missing ' + name);
      return obj;
    };
    const cell = part('battery_polarity_unit'),
      symbol = part('schem_bat_polarity');
    const y0 = cell.position.y,
      lever = part('switch_lever');
    const turns = p.id === 'oersted' ? null : part('moving_winding');
    const needles = p.needles.map((_, i) => part('moving_needle_' + i));
    const real = model.children.filter((n) => n.name.startsWith('realistic_'));
    const byMesh = new Map<T.Object3D, string>();
    for (const root of model.children) {
      const component = /^(realistic_battery|battery_polarity|schem_bat)/.test(root.name)
        ? 'battery'
        : /^(realistic_switch|switch_lever)/.test(root.name)
          ? 'switch_s'
          : /^(moving_needle|realistic_dial)/.test(root.name)
            ? 'needle'
            : /^(moving_winding|realistic_frame|shared_conductor)/.test(root.name)
              ? 'coil'
              : '';
      const mats = new Map<T.Material, T.Material>();
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return;
        o.castShadow = o.receiveShadow = true;
        if (!component) return;
        const clone = (m: T.Material) => {
          if (!mats.has(m)) mats.set(m, m.clone());
          return mats.get(m)!;
        };
        o.material = Array.isArray(o.material) ? o.material.map(clone) : clone(o.material);
        byMesh.set(o, component);
        if (!this.groups.has(component)) this.groups.set(component, []);
        this.groups.get(component)!.push(o);
      });
    }
    this.box.position.copy(s2t(80, -64, 32));
    ctx.scene.add(model, this.box, this.overlay.root);
    ctx.setPickableMeshes([...this.groups.values()].flat(), (o) => byMesh.get(o) ?? null);
    ctx.setSwitchHitbox(this.box);
    ctx.registerFadeBuckets([...real, cell], [part('schematic_only'), symbol], 0);
    if (p.id === 'ampere-rule') this.hand = await createHand(ctx.scene, ctx);
    ctx.useClassroomStudio(model, [cell, lever, turns, ...needles], []);
    const labels: LabelDef[] = [
      { id: 'switch', componentId: 'switch_s', text: '开关 S', type: 'part', pos: s2t(80, -64, 43) },
      { id: 'cells', componentId: 'battery', text: '直流电源', type: 'part', pos: s2t(-80, -51, 39) },
    ];
    if (p.id === 'oersted') {
      labels.push(
        { id: 'wire', componentId: 'coil', text: '直导线', pos: s2t(0, 46, 61), type: 'part' },
        { id: 'needle', componentId: 'needle', text: '小磁针', pos: s2t(34, 9, 44), type: 'part' },
      );
    } else {
      const [y, z] = AXIS[p.id];
      labels.push(
        { id: 'coil', componentId: 'coil', text: '螺线管', pos: s2t(-61, y, z + 34), type: 'part' },
        { id: 'n', pos: this.north, text: 'N', type: 'pole-n' },
        { id: 's', pos: this.south, text: 'S', type: 'pole-s' },
      );
      if (p.id === 'solenoid-field')
        labels.push({
          id: 'needle',
          componentId: 'needle',
          text: '小磁针',
          pos: s2t(-94, 56, 65),
          type: 'part',
        });
    }
    const withoutCoilTag = labels.filter((item) => item.id !== 'coil');
    let handVisible = false,
      displayedPolarity = 0;
    let prevCell = NaN,
      prevLever = NaN,
      prevWind = NaN,
      prevNorth = NaN;
    this.refresh = () => {
      let changed = false;
      if (p.cell !== prevCell) {
        prevCell = p.cell;
        cell.position.y = y0 + withdrawal(p.cell) * CHANGEOVER.batteryLiftMm * 0.001;
        cell.rotation.z = -turnAngle(p.cell);
        symbol.rotation.y = -cell.rotation.z;
        changed = true;
      }
      if (p.lever !== prevLever) {
        prevLever = lever.rotation.z = p.lever;
        changed = true;
      }
      if (turns && prevWind !== p.winding) {
        // Reflect only the copper helix in the XZ plane. Both endpoints are invariant.
        prevWind = turns.scale.z = p.winding;
        changed = true;
      }
      if (p.id !== 'oersted' && p.north !== prevNorth) {
        prevNorth = p.north;
        const [y, z] = AXIS[p.id];
        this.north.copy(s2t(104 * p.north, y, z + 24));
        this.south.copy(s2t(-104 * p.north, y, z + 24));
      }
      for (let i = 0; i < needles.length; i++) {
        if (needles[i].rotation.y !== p.needles[i].angle) {
          needles[i].rotation.y = p.needles[i].angle;
          changed = true;
        }
      }
      const marks = p.exchanging ? 0 : p.polarity;
      if (handVisible !== !!p.visibleGrip || displayedPolarity !== marks) {
        handVisible = !!p.visibleGrip;
        displayedPolarity = marks;
        // The leads remain physically attached, their colours do not
        // change when the two cells exchange positions.
        labels[1].text = marks === 0 ? '换向中' : marks > 0 ? '电源  ＋  −' : '电源  −  ＋';
        ctx.setLabels(handVisible ? withoutCoilTag : labels);
      }
      this.hand?.update(p.visibleGrip, p.north);
      if (changed) ctx.invalidateShadows();
      return changed;
    };
    this.refresh();
  }

  updatePhysics(dt: number) {
    return this.p.advance(dt, this.animateCurrent);
  }
  syncVisuals(_dt: number, opts: VisualSyncOptions) {
    this.animateCurrent = opts.showCurrent;
    this.active = this.refresh?.() ?? false;
    if (this.ctx) this.overlay.sync(this.p, this.ctx.camera, opts);
    return this.active;
  }
  syncDiagram(svg: SVGSVGElement) {
    if (svg !== this.diagram || !svg.firstChild) {
      this.diagram = svg;
      this.draw = createDiagram(svg);
    }
    this.draw!(this.p);
  }
  private caption() {
    const p = this.p;
    if (p.exchanging) return '交换电池时回路暂时断开。比较换向前后，哪些方向发生了改变？';
    if (p.fault === 'broken') return '导线断路，即使合闸也没有电流。';
    if (p.fault === 'stuck') return '磁针卡住了，不能根据它是否偏转判断电流是否产生磁场。';
    if (!p.current)
      return p.id === 'ampere-rule'
        ? '合闸后，看清靠近自己的一侧电流，再用右手握住螺线管。可换绕法或反接电源。'
        : p.id === 'oersted'
          ? '断电后，磁针红端指北。合闸观察偏转，再反接电源作比较。'
          : '断电后，磁针红端指北。合闸后，沿各磁针的红端追踪外部磁场。';
    if (p.id === 'oersted')
      return (
        '直导线中电流由' +
        (p.current > 0 ? '南向北' : '北向南') +
        '，下方磁针的红端向' +
        (p.current > 0 ? '西' : '东') +
        '偏转。断电后观察它如何回到南北方向。'
      );
    const side = p.north > 0 ? '右' : '左';
    if (p.id === 'solenoid-field')
      return '磁针红端沿合磁场定向。螺线管外部磁感线从' + side + '端 N 极出发，回到另一端 S 极。';
    if (p.revealPoles)
      return (
        '从正面看，右手拇指指向' +
        side +
        '端，这一端是 N 极。' +
        (p.north < 0 ? '切换「反面握持」观察弯曲的四指。' : '试着只改变绕法或电流方向。')
      );
    const current = p.north > 0 ? '下' : '上';
    return p.grip < 0.5
      ? '从正面看，靠近你的线圈电流向' + current + '。让右手四指沿着这个方向弯曲。'
      : '右手四指顺着电流环绕，大拇指沿管轴伸直。猜一猜哪一端是 N 极？';
  }
  getTelemetry(): ExperimentTelemetry {
    const p = this.p;
    const direction = p.north > 0 ? '左 S · 右 N' : '左 N · 右 S';
    return {
      pills: [
        {
          text: p.exchanging
            ? '换向中'
            : !p.current
              ? '无电流'
              : p.id === 'oersted'
                ? p.current > 0
                  ? '电流向北'
                  : '电流向南'
                : p.current > 0
                  ? '左端流入'
                  : '右端流入',
          dotClass: p.current ? 'on-current' : '',
        },
        { text: p.id === 'oersted' ? '导线在上' : p.winding > 0 ? '绕法一' : '绕法二', dotClass: '' },
        {
          text:
            p.id === 'oersted'
              ? p.fault === 'stuck'
                ? '磁针卡住'
                : Math.abs(p.needles[0].angle) < 0.009
                  ? '红端朝北'
                  : (p.needles[0].angle > 0 ? '西偏 ' : '东偏 ') +
                    Math.round((Math.abs(p.needles[0].angle) * 180) / Math.PI) +
                    '°'
              : p.revealPoles
                ? direction
                : p.current
                  ? '判断 N 极'
                  : '未通电',
          dotClass: p.current ? 'on-magnet' : '',
        },
      ],
      caption: this.caption(),
      activeStage: p.stage,
      playing: p.playing,
      switchClosed: p.switchClosed,
      simSpeed: p.simSpeed,
      hasActiveVisuals: this.active,
      faultId: p.fault,
      showPoleBadges: p.revealPoles,
      actionStates: {
        reverse: { label: p.polarity > 0 ? '反接电源' : '恢复电源', active: p.polarity < 0 },
        wind: { label: p.winding > 0 ? '改为绕法二' : '改为绕法一', active: p.winding < 0 },
        replay: { label: '重演握持', active: false },
        hand: { label: p.hideHand ? '显示手' : '隐藏手', active: p.hideHand },
      },
    };
  }
  triggerAction(id: string) {
    this.p.act(id);
    if (id === 'reverse' || id === 'wind') this.sound.playFlipThud(this.p.simSpeed);
    this.ctx?.requestRender(6);
  }
  setFault(id: string) {
    this.p.setFault(id);
  }
  setPlaying(value: boolean) {
    this.p.setPlaying(value);
  }
  togglePlay() {
    this.setPlaying(!this.p.playing);
  }
  toggleSwitch() {
    this.p.toggleSwitch();
    this.sound.playContactTick(false, this.p.simSpeed);
  }
  triggerSingleStep() {
    this.p.singleStep();
  }
  setSpeed(value: number) {
    this.p.simSpeed = value;
  }
  reset() {
    this.p.reset();
  }
  setAudioEnabled(value: boolean) {
    this.sound.enabled = value;
  }
  unlockAudio() {
    this.sound.unlock();
  }
  getAudioPitchMultiplier(speed: number) {
    return this.sound.getPitchMultiplier(speed);
  }
  getComponentFocusPose(id: string) {
    return this.meta.cameraPresets.find((c) => c.id === id) ?? null;
  }
  setHighlightedComponent(id: string | null, selected: boolean) {
    if (selected) this.selected = id;
    else this.hovered = id;
    const active = this.selected ?? this.hovered;
    for (const [key, meshes] of this.groups)
      for (const mesh of meshes) {
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (m instanceof T.MeshStandardMaterial) {
            m.emissive.setHex(0x0071e3);
            m.emissiveIntensity = active === key ? 0.19 : 0;
          }
        }
      }
  }
  getDebugApi() {
    const p = this.p;
    return {
      physics: p,
      getState: () => ({
        switchClosed: p.switchClosed,
        playing: p.playing,
        current: p.current,
        stage: p.stage,
        hand: p.visibleGrip,
        polarity: p.polarity,
        winding: p.winding,
        north: p.revealPoles ? p.north : 0,
        angles: p.needles.map((n) => (n.angle * 180) / Math.PI),
        fault: p.fault,
      }),
    };
  }
  dispose() {
    this.sound.dispose();
    this.hand?.dispose();
    this.overlay.dispose();
    this.box.removeFromParent();
    this.box.geometry.dispose();
    this.box.material.dispose();
    if (this.model) {
      this.model.removeFromParent();
      this.ctx?.disposeGltf(this.model);
    }
    this.ctx?.setLabels([]);
    this.ctx?.setPickableMeshes([], () => null);
    this.ctx?.setSwitchHitbox(null);
    this.groups.clear();
    this.ctx = this.refresh = this.hand = this.model = this.diagram = this.draw = undefined;
  }
}
