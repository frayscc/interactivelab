import * as T from 'three';
import type { LabelDef, StageHostContext, VisualSyncOptions } from '../../core/types';
import { opaqueShadow } from '../../core/OpaqueShadow';
import { s2t } from '../ampere-force/topology';
import { layout, type Layout } from './layout';
import { Graphite } from './graphite';
import { Leads } from './leads';
import { Symbols } from './symbols';
import type { Circuit } from './physics';
import { lessons } from './lessons';
const axis = new T.Vector3(0, Math.cos((27 * Math.PI) / 180), Math.sin((27 * Math.PI) / 180));
const fullScale = (-92 * Math.PI) / 180;

function engraving(title: string) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 ' + Math.min(112, Math.floor(984 / title.length)) + 'px "PingFang SC",sans-serif';
  g.fillStyle = '#ffe5a3';
  g.fillText(title, 513, 99);
  g.fillStyle = '#483620';
  g.fillText(title, 512, 96);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  const sign = new T.Mesh(
    new T.PlaneGeometry(0.0535, 0.01003),
    new T.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6, metalness: 0.4 }),
  );
  sign.position.copy(s2t(-83, -72, 14.25));
  sign.rotation.x = -Math.PI / 2;
  // Blend lettering onto its solid plaque before resolving multisample
  // depth. Testing a second pass against the resolved depth clips strokes.
  sign.userData.classroomDecal = true;
  sign.renderOrder = 2;
  return sign;
}
function matList(root: T.Object3D) {
  const materials = new Set<T.MeshStandardMaterial>();
  root.traverse((o) => {
    if (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial) materials.add(o.material);
  });
  return [...materials];
}
// Warm scatter around the filament. The shell itself remains transparent.
function filamentGlow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d')!;
  const glow = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [t, a] of [
    [0, 1],
    [0.18, 0.64],
    [0.47, 0.22],
    [0.8, 0.04],
    [1, 0],
  ])
    glow.addColorStop(t, 'rgba(255,255,255,' + a + ')');
  g.fillStyle = glow;
  g.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(canvas);
}
export class Bench {
  private graphite?: Graphite;
  private leads: Leads;
  private symbols = new Symbols();
  private wiper = new T.Mesh(
    new T.BoxGeometry(0.019, 0.022, 0.02),
    new T.MeshBasicMaterial({ visible: false }),
  );
  private readonly nodes = new Map<string, T.Object3D>();
  private parts = new Map<T.Object3D, string>();
  private meshes: T.Mesh[] = [];
  private leadPick: T.Mesh[] = [];
  private sparks: T.MeshStandardMaterial[][] = [];
  private bulbs: T.MeshStandardMaterial[][] = [];
  private light = [new T.PointLight(0xffaa46, 0, 0.09), new T.PointLight(0xffaa46, 0, 0.09)];
  private luminosity = [0, 0];
  private glowMap = filamentGlow();
  private halo = [0, 1].map(
    () =>
      new T.Sprite(
        new T.SpriteMaterial({
          map: this.glowMap,
          color: 0xff9a36,
          transparent: true,
          depthWrite: false,
          blending: T.AdditiveBlending,
          toneMapped: false,
        }),
      ),
  );
  private board: T.Object3D;
  private kit: T.Object3D;
  private previous = -1;
  private lastMorph = -1;
  private lastSymbol = -1;
  private lastLabel = '';
  private oldPosition = new Map<string, T.Vector3>();
  private hidden = false;
  private key = '';
  l: Layout;
  private node = (id: string) => {
    const o = this.nodes.get(id);
    if (!o) throw Error('Missing kit part ' + id);
    return o;
  };
  constructor(
    private ctx: StageHostContext,
    private model: T.Group,
    private p: Circuit,
  ) {
    this.l = layout(p);
    this.board = model.getObjectByName('realistic_baseboard')!;
    this.kit = model.getObjectByName('moving_kit')!;
    const crimps = model.getObjectByName('battery_crimps');
    if (crimps) crimps.visible = false;
    for (const o of this.kit.children) this.nodes.set(o.name, o);
    const duplicate = (name: string, to: string, x: number, y: number) => {
      const copy = this.node(name).clone();
      copy.name = to;
      copy.position.add(s2t(x, y, 0));
      copy.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.name = to + '_' + o.name;
          o.material = o.material.clone();
        }
      });
      this.kit.add(copy);
      this.nodes.set(to, copy);
    };
    for (const name of ['realistic_lamp1', 'lamp1_glass', 'lamp1_filament'])
      duplicate(name, name.replace('1', '2'), 101, 0);
    if (p.branches)
      for (const name of ['realistic_switch', 'switch_lever']) {
        duplicate(name, name + '1', -165, 51);
        duplicate(name, name + '2', -64, 51);
      }
    for (const [key, o] of this.nodes) {
      this.oldPosition.set(key, o.position.clone());
      const part =
        key.endsWith('switch1') || key.endsWith('lever1')
          ? 'side1'
          : key.endsWith('switch2') || key.endsWith('lever2')
            ? 'side2'
            : key === 'switch_lever' || key === 'realistic_switch'
              ? 'switch'
              : key.includes('current') || key.includes('voltage')
                ? 'meter'
                : key.includes('sample')
                  ? 'sample'
                  : null;
      o.traverse((m) => {
        if (!(m instanceof T.Mesh)) return;
        m.castShadow = !m.name.includes('pane') && !key.includes('glass');
        m.receiveShadow = true;
        if (part) {
          this.parts.set(m, part);
          this.meshes.push(m);
        }
      });
    }
    const template = this.node('moving_crimp');
    template.visible = false;
    if (p.id === 'rheostat') this.graphite = new Graphite(this.kit);
    this.leads = new Leads(template);
    // Object3D.clone does not copy the loader's onBeforeShadow callback.
    this.kit.traverse((m) => {
      if (m instanceof T.Mesh) m.onBeforeShadow = opaqueShadow;
    });
    this.board.add(engraving(lessons[p.id][1]));
    ctx.scene.add(model, this.wiper, this.symbols.group, this.leads.group);
    ctx.registerFadeBuckets([this.board, this.kit], [], 0);
    for (const n of [1, 2]) {
      this.sparks.push(matList(this.node('lamp' + n + '_filament')));
      const glass = matList(this.node('lamp' + n + '_glass'));
      for (const m of glass) {
        m.transparent = true;
        m.depthWrite = false;
        m.side = T.FrontSide;
        // Thin blown glass remains legible against the pale bench at grazing angles.
        m.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
          float edge=pow(1.0-abs(dot(normal,normalize(vViewPosition))),2.2);
          outgoingLight=0.48*totalDiffuse+3.2*totalSpecular+totalEmissiveRadiance+vec3(.18,.23,.29)*edge;
          diffuseColor.a=clamp(diffuseColor.a+edge*.66+length(totalSpecular)*.68,0.,1.);
          #include <opaque_fragment>`,
          );
        };
        m.customProgramCacheKey = () => 'classroom-incandescent';
      }
      this.bulbs.push(glass);
    }
    if (p.id !== 'resistance-factors')
      this.kit.add(...this.light.slice(0, p.dual ? 2 : 1), ...this.halo.slice(0, p.dual ? 2 : 1));
    // During a lesson only the instruments' moving parts, lamp filaments
    // and active resistor spans animate. The rest can share the classroom
    // snapshot until a new wiring layout moves or hides them.
    const live = ctx.studioPilot ? this.kit.children.filter(part =>
      !part.name.startsWith('realistic_') || part.name === 'realistic_rheostat') : [this.kit];
    ctx.useClassroomStudio(model, live, [], 'circuit-bench');
    this.wiper.position.copy(s2t(18, -48, 38));
    if (p.regulator)
      ctx.setDragHandle({
        hitbox: this.wiper,
        componentId: 'slide',
        axisOrigin: s2t(18, -48, 38),
        axisDir: new T.Vector3(1, 0, 0),
        minCoord: -0.0135,
        maxCoord: 0.0135,
        onChange: (t) => p.setSlide(t),
      });
    this.rebuild();
  }
  private position(id: string, visible: boolean, dx = 0, dy = 0) {
    const node = this.node(id);
    node.visible = visible;
    node.position.copy(this.oldPosition.get(id)!).add(s2t(dx, dy, 0));
  }
  private rebuild() {
    const p = this.p,
      l = (this.l = layout(p));
    const key = p.load + String(p.graphite) + String(p.third) + JSON.stringify(p.wires);
    const layoutChanged = this.key !== key;
    if (layoutChanged) {
      this.key = key;
      this.leads.rebuild(p, l);
      this.leads.group.traverse((m) => {
        if (m instanceof T.Mesh) m.onBeforeShadow = opaqueShadow;
      });
      this.leadPick = this.leads.group.children.filter(
        (m): m is T.Mesh => m instanceof T.Mesh && m.name.startsWith('lead-'),
      );
      this.ctx.setPickableMeshes([...this.leadPick, ...this.meshes], (o) =>
        o.name.startsWith('lead-') ? o.name : (this.parts.get(o) ?? null),
      );
    }
    this.position('realistic_third_cell', p.third);
    this.position('realistic_two_cell_link', !p.third);
    for (const prefix of ['realistic_', 'moving_']) {
      this.position(prefix + 'current', p.hasA, l.ax + 6);
      this.position(prefix + 'voltage', p.hasV, l.vx + 90);
    }
    this.position('realistic_rheostat', p.regulator && !p.graphite);
    this.position('rheostat_wiper', p.regulator && !p.graphite);
    const load = (name: string, show: boolean) => this.position(name, show, l.x + 83, l.y + 43);
    load('realistic_load_shoe', p.resistor || p.load === 'sample');
    load('realistic_load', p.resistor);
    load('realistic_sample', p.load === 'sample');
    load('sample_wire', p.load === 'sample');
    load('moving_sample', p.load === 'sample');
    load('realistic_device_shoe', p.load === 'motor' || p.load === 'buzzer');
    load('realistic_motor', p.load === 'motor');
    load('moving_motor', p.load === 'motor');
    load('realistic_buzzer', p.load === 'buzzer');
    if (p.load === 'sample') {
      const wire = this.node('sample_wire'),
        sample = p.sample;
      wire.scale.set(sample.length, Math.sqrt(sample.area), Math.sqrt(sample.area));
      this.node('moving_sample').position.x -= (1 - sample.length) * 0.038;
      for (const m of matList(wire)) {
        m.color.setHex(
          [0xb9bbc0, 0xb9bbc0, 0xb9bbc0, 0xbb8258, 0x6a605c, 0x99432a, 0x9ed4de, 0xd5905b][p.variant],
        );
        m.emissive.setHex(0xff4700);
        m.emissiveIntensity = [5, 7].includes(p.variant) ? 1.6 : 0;
      }
    }
    for (const name of ['realistic_lamp1', 'lamp1_glass', 'lamp1_filament']) {
      load(name, p.load === 'lamp');
      this.position(name.replace('1', '2'), p.dual, l.x2 - 18, l.y2 + 43);
    }
    for (const i of [0, 1]) {
      const name = i ? 'lamp2' : 'load',
        amps = i ? (p.variant === 1 ? 0.15 : 0.25) : p.lamp.amps,
        volts = i ? 3 : p.lamp.volts;
      const light = Math.min(
        1.55,
        Math.abs(p.result.drop[name] * p.result.current[name] || 0) / (volts * amps),
      );
      this.light[i].position.copy(s2t(i ? l.x2 : l.x, i ? l.y2 : l.y, 41));
      this.luminosity[i] = (i ? p.dual : p.load === 'lamp') ? 0.0028 * light ** 1.7 : 0;
      this.halo[i].position.copy(this.light[i].position);
      this.halo[i].scale.setScalar(0.025 + 0.013 * light);
      this.halo[i].visible = this.luminosity[i] > 0.00001;
      for (const m of this.sparks[i]) {
        m.emissive.setHex(light > 0.6 ? 0xffc360 : 0xff7915);
        m.emissiveIntensity = 14 * light ** 1.55;
      }
      for (const m of this.bulbs[i]) {
        m.emissive.setHex(0xffaa32);
        m.emissiveIntensity = 0.46 * light ** 1.65;
        m.opacity = 0.26 + 0.11 * Math.min(1, light ** 1.5);
      }
    }
    const labels: LabelDef[] = [];
    const tag = (id: string, text: string, x: number, y: number, z: number) =>
      labels.push({ id, text, pos: s2t(x, y, z), type: 'part' });
    tag('s', '开关 S', 91, -48, 24);
    tag('source', p.supply + ' V', 78, 66, 35);
    if (p.hasA) tag('ammeter', '电流表 · ' + p.aRange + ' A', l.ax, 65, 66);
    if (p.hasV) tag('voltmeter', '电压表 · ' + p.vRange + ' V', l.vx, 65, 66);
    if (p.branches) {
      tag('s1', 'S₁', -83, 44, 31);
      tag('s2', 'S₂', 18, 44, 31);
    }
    const description =
      p.load === 'lamp'
        ? p.dual
          ? 'L₁ · 额定 0.25 A'
          : p.lamp.volts + ' V 灯泡'
        : p.load === 'sample'
          ? p.sample.material + ' · ' + p.sample.length + ' L / ' + p.sample.area + ' S'
          : p.resistor
            ? '待测电阻 Rₓ'
            : p.load === 'motor'
              ? '小电动机'
              : '蜂鸣器';
    tag('l1', description, l.x, l.y + 10, p.load === 'lamp' ? 55 : 49);
    if (p.dual) tag('l2', 'L₂ · 额定 ' + (p.variant === 1 ? '0.15' : '0.25') + ' A', l.x2, l.y2 + 10, 55);
    if (p.regulator) {
      tag('rh', p.graphite ? '铅笔芯' : '滑动变阻器', 18, -73, 20);
      if (p.id === 'rheostat')
        for (const name of p.graphite ? 'AC' : 'ABCD') {
          const t = l.posts[name];
          tag('post-' + name, name, t.x, t.y + (t.y < -55 ? -11 : 10), t.z + 2);
        }
    }
    this.graphite?.sync(p);
    const code = JSON.stringify(labels);
    if (!this.hidden && this.lastLabel !== code) {
      this.ctx.setLabels(labels);
      this.lastLabel = code;
    }
    if (layoutChanged || !this.ctx.studioPilot) this.ctx.invalidateShadows(layoutChanged);
  }
  setVisible(show: boolean) {
    this.hidden = !show;
    this.model.visible = show;
    this.leads.group.visible = show;
    if (!show) this.symbols.group.visible = false;
    this.lastLabel = '';
    this.previous = -1;
    this.ctx.invalidateShadows();
    this.ctx.requestRender(3);
  }
  sync(opts: VisualSyncOptions) {
    if (this.hidden) return false;
    const p = this.p,
      m = opts.morphValue;
    const changed = p.revision !== this.previous;
    if (changed) {
      this.previous = p.revision;
      this.rebuild();
    }
    if (m > 0.24 && this.lastSymbol !== p.revision) {
      this.symbols.draw(p, this.l);
      this.lastSymbol = p.revision;
    }
    if (this.lastMorph !== m || changed) {
      this.lastMorph = m;
      this.symbols.setMorph(m);
      this.light.forEach((o, i) => {
        o.intensity = this.luminosity[i] * (1 - m);
        this.halo[i].material.opacity = Math.min(0.86, 0.69 * Math.sqrt(o.intensity / 0.0028));
      });
      for (const group of this.bulbs)
        for (const mat of group) {
          mat.depthWrite = false;
          if (m > 0.2) mat.opacity = Math.min(mat.opacity, 1 - m);
        }
    }
    const lever = this.node('switch_lever');
    const moving = lever.rotation.z !== p.angle || !p.steady;
    lever.rotation.z = p.angle;
    if (p.branches) for (const i of [1, 2]) this.node('switch_lever' + i).rotation.z = p.sideAngles[i - 1];
    if (p.regulator) {
      this.wiper.position.y = p.graphite ? 0.028 : 0.038;
      this.wiper.position.x = 0.018 + 0.027 * (p.slide - 0.5);
      if (!p.graphite) this.node('rheostat_wiper').position.x = this.wiper.position.x;
    }
    if (p.hasA)
      this.node('moving_current').quaternion.setFromAxisAngle(axis, fullScale * p.ammeter.deflection);
    if (p.hasV)
      this.node('moving_voltage').quaternion.setFromAxisAngle(axis, fullScale * p.voltmeter.deflection);
    this.node('moving_motor').rotation.y = p.motorRotation;
    const rotary = p.playing && p.load === 'motor' && p.energised;
    if (!this.ctx.studioPilot && (moving || rotary)) this.ctx.invalidateShadows();
    return this.leads.flow(p, opts.showCurrent, m) || moving || rotary || changed;
  }
  dispose() {
    this.graphite?.dispose();
    this.glowMap.dispose();
    this.halo.forEach((s) => s.material.dispose());
    this.leads.group.removeFromParent();
    this.leads.dispose();
    this.symbols.dispose();
    this.wiper.removeFromParent();
    this.wiper.material.dispose();
    this.wiper.geometry.dispose();
    this.model.removeFromParent();
    this.ctx.disposeGltf(this.model);
  }
}
