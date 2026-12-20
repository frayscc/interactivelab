import * as T from 'three';
import { s2t } from '../ampere-force/topology';
import type { CameraPose, LabelDef, StageHostContext } from '../../core/types';
import { createSleekChevronGeometry } from '../../core/OverlayPrimitives';
import { attachBounce, bounceLighting, loadBounce } from '../../core/InstrumentLight';
import { diskLights, loadAgx, matchColor, softenReceiver, tuneMaterials } from '../../core/ClassroomLighting';
import { caption, movementAngle, network, type MeterKind, type Reading } from './physics';
import { syncDiagram } from './diagram';

type Surface = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
const mixed = { value: 1 };

/** Apply our own static light atlas without replacing the live bench's studio.
 * Separate moving and stationary hardware before installing any static UVs.
 */
async function finish(model: T.Group, disposed: () => boolean) {
  const [lut, field] = await Promise.all([
    loadAgx().catch(() => undefined),
    loadBounce('meter-movement').catch(() => undefined),
  ]);
  if (disposed()) {
    field?.image.close();
    return;
  }
  tuneMaterials(model);
  const dynamic = new Set<Surface>();
  const materials = new Set<T.MeshStandardMaterial>();
  for (const part of model.children) {
    const moving = part.name.startsWith('moving_');
    part.traverse((node) => {
      if (!(node instanceof T.Mesh && node.material instanceof T.MeshStandardMaterial)) return;
      node.castShadow = node.receiveShadow = true;
      if (moving) {
        dynamic.add(node);
        node.material = node.material.clone();
      }
      materials.add(node.material);
    });
  }
  if (field) {
    try {
      attachBounce(model, dynamic, field);
    } catch (error) {
      field.image.close();
      console.warn('表头光照贴图与模型不匹配，使用实时光照', error);
    }
  }
  for (const mat of materials) {
    softenReceiver(mat);
    const previous = mat.onBeforeCompile;
    const key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + '-movement-disc' + (mat.lightMap ? '-static' : '');
    mat.onBeforeCompile = (shader, renderer) => {
      previous.call(mat, shader, renderer);
      shader.fragmentShader = diskLights(shader.fragmentShader);
      if (mat.lightMap) {
        shader.uniforms.instrumentMix = mixed;
        shader.fragmentShader = bounceLighting(shader.fragmentShader);
      }
    };
    if (lut) matchColor(mat, lut);
  }
}

/** Wind the CAD spring around its physical pivot, keeping the outer tag fixed.
 * Meshopt positions are normalized and quantized, with a nonzero mesh offset.
 * Decode in pivot space once so rotation never clips any short integer axes.
 */
function spring(mesh: Surface) {
  mesh.updateMatrix();
  const geometry = mesh.geometry;
  const pos = geometry.getAttribute('position'),
    normal = geometry.getAttribute('normal');
  const p = new T.Vector3(),
    n = new T.Vector3();
  const rotation = new T.Matrix3().getNormalMatrix(mesh.matrix);
  const rest = new Float32Array(pos.count * 3);
  const normals = new Float32Array(rest.length);
  const weights = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
      .applyMatrix4(mesh.matrix)
      .toArray(rest, i * 3);
    n.fromBufferAttribute(normal, i)
      .applyNormalMatrix(rotation)
      .toArray(normals, i * 3);
    const r = Math.hypot(p.x, p.z);
    weights[i] = 1 - T.MathUtils.smoothstep(r, 0.0035, 0.0145);
  }
  const coords = new T.BufferAttribute(rest.slice(), 3).setUsage(T.DynamicDrawUsage);
  const directions = new T.BufferAttribute(normals.slice(), 3).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position', coords);
  geometry.setAttribute('normal', directions);
  geometry.deleteAttribute('tangent');
  geometry.boundingSphere = new T.Sphere(new T.Vector3(), 0.016);
  geometry.boundingBox = null;
  mesh.position.set(0, 0, 0);
  mesh.scale.setScalar(1);
  mesh.quaternion.identity();
  return (sweep: number) => {
    for (let i = 0, k = 0; i < weights.length; ++i, k += 3) {
      const a = weights[i] * sweep,
        c = Math.cos(a),
        s = Math.sin(a);
      coords.setXYZ(i, rest[k] * c + rest[k + 2] * s, rest[k + 1], rest[k + 2] * c - rest[k] * s);
      directions.setXYZ(
        i,
        normals[k] * c + normals[k + 2] * s,
        normals[k + 1],
        normals[k + 2] * c - normals[k] * s,
      );
    }
    coords.needsUpdate = directions.needsUpdate = true;
  };
}

/** N on left and S on right. At positive current the left active side
 * carries current out of the dial, the right side into the dial. Hence the
 * upper crossbar carries it left-to-right, giving clockwise deflection.
 */
function indicators(rotor: T.Object3D) {
  const arrows = new T.InstancedMesh(
    createSleekChevronGeometry(0.005, 0.0019, 0.00048),
    new T.MeshBasicMaterial({ color: 0xffca32, toneMapped: false, depthTest: false }),
    6,
  );
  arrows.frustumCulled = false;
  arrows.renderOrder = 9;
  arrows.visible = false;
  rotor.add(arrows);
  const matrix = new T.Matrix4();
  const plane = new T.Matrix4().makeRotationX(Math.PI / 2);
  const locations = [-0.017, -0.009, 0.009, 0.017];
  let direction = 0;
  return (sign: number) => {
    if (sign === direction) return;
    direction = sign;
    arrows.visible = sign !== 0;
    if (!sign) return;
    // Face the card, so the current stays legible from the reading view.
    matrix.makeRotationZ((-sign * Math.PI) / 2).premultiply(plane);
    for (let i = 0; i < locations.length; i++) {
      matrix.setPosition(locations[i], 0.017, 0);
      arrows.setMatrixAt(i, matrix);
    }
    arrows.setMatrixAt(4, matrix.makeRotationZ(sign < 0 ? Math.PI : 0).setPosition(-0.022, 0.009, 0));
    arrows.setMatrixAt(5, matrix.makeRotationZ(sign > 0 ? Math.PI : 0).setPosition(0.022, 0.009, 0));
    arrows.instanceMatrix.needsUpdate = true;
  };
}

function bindModel(model: T.Group, kind: MeterKind) {
  const node = (name: string) => {
    const object = model.getObjectByName(name);
    if (!object) throw new Error('表头缺少组件 ' + name);
    return object;
  };
  const surface = (name: string) => node(name) as Surface;
  const rotor = node('moving_rotor');
  node('moving_multiplier').visible = kind === 'V';
  node('moving_shunt').visible = kind === 'A';
  for (const part of ['dial', 'terminal_card']) {
    const tex = surface(part).material.map!;
    tex.offset.y = kind === 'A' ? 0 : 0.5;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }
  const top = surface('top_spring'),
    bottom = surface('bottom_spring');
  // Meshopt deduplicates these mirrored springs. Each must deform in its
  // own pivot coordinates without overwriting the other's rest geometry.
  if (top.geometry === bottom.geometry) top.geometry = top.geometry.clone();
  const lower = spring(bottom),
    upper = spring(top);
  const flow = indicators(rotor);
  const lo = surface('terminal_lo').material,
    hi = surface('terminal_hi').material;
  const winding = surface('turns').material;
  lo.emissive.setHex(0xff5914);
  hi.emissive.setHex(0xff5914);
  winding.emissive.setHex(0xff8124);
  let last = NaN;
  return (r: Reading, fraction: number, show: boolean) => {
    const moving = last !== fraction;
    if (moving) {
      last = fraction;
      const angle = movementAngle(fraction);
      rotor.rotation.y = angle;
      upper(angle);
      lower(angle);
    }
    lo.emissiveIntensity = r.high ? 0 : 0.3;
    hi.emissiveIntensity = r.high ? 0.3 : 0;
    winding.emissiveIntensity = show ? Math.min(0.28, Math.abs(r.fraction) * 0.4) : 0;
    flow(show && Math.abs(r.fraction) > 1e-5 ? Math.sign(r.coil) : 0);
    return moving;
  };
}

export class MeterMovement {
  readonly pose: CameraPose = { pos: [0.012, 0.438, 0.148], target: [0, 0.035, 0.014] };
  readonly labels: LabelDef[];
  visible = false;
  private disposed = false;
  private loading?: Promise<void>;
  private model?: T.Group;
  private apply?: ReturnType<typeof bindModel>;
  private reading: Reading;
  private drawn?: Reading;
  private deflection = 0;
  private show = true;

  constructor(
    private ctx: StageHostContext,
    private kind: MeterKind,
  ) {
    this.reading = network(kind, 0, kind === 'A' ? 3 : 15);
    this.labels = [
      {
        id: 'movement-network',
        text: kind === 'A' ? '分流电阻' : '分压电阻',
        pos: s2t(-97, -11, 30),
        type: 'part',
      },
      { id: 'movement-rotor', text: '动圈', pos: s2t(-27, -17, 60), type: 'part' },
      { id: 'movement-spring', text: '游丝', pos: s2t(15, -49, 58), type: 'part' },
      { id: 'movement-pole', text: '永磁体', pos: s2t(48, -24, 55), type: 'part' },
      { id: 'movement-needle', text: '指针', pos: s2t(0, 13, 68), type: 'part' },
      { id: 'movement-taps', text: '量程接线柱', pos: s2t(96, -26, 34), type: 'part' },
    ];
  }

  private async load() {
    const model = await this.ctx.loadGltf('./models/meter-movement.glb');
    try {
      if (this.disposed) return;
      await finish(model, () => this.disposed);
      if (this.disposed) return;
      this.apply = bindModel(model, this.kind);
      this.model = model;
      model.visible = this.visible;
      this.ctx.scene.add(model);
    } finally {
      if (this.model !== model) this.ctx.disposeGltf(model);
    }
  }

  async setVisible(active: boolean): Promise<void> {
    if (this.disposed) return;
    this.visible = active;
    if (active && !this.model) {
      this.loading ??= this.load().finally(() => {
        this.loading = undefined;
      });
      await this.loading;
    }
    if (this.disposed || this.visible !== active) return;
    if (this.model) this.model.visible = active;
    if (active) this.apply?.(this.reading, this.deflection, this.show);
    this.ctx.invalidateShadows();
    this.ctx.requestRender(3);
  }

  sync(value: number, range: number, deflection: number, showCurrent: boolean) {
    if (this.reading.value !== value || this.reading.range !== range)
      this.reading = network(this.kind, value, range);
    this.deflection = deflection;
    this.show = showCurrent;
    if (!this.visible) return false;
    const angle = movementAngle(deflection);
    this.labels[4].pos.set(-0.044 * Math.sin(angle), 0.068, 0.032 - 0.044 * Math.cos(angle));
    this.labels[1].pos.set(-0.03 * Math.cos(angle), 0.051, 0.032 + 0.03 * Math.sin(angle));
    const moved = this.apply?.(this.reading, deflection, showCurrent) ?? false;
    if (moved) this.ctx.invalidateShadows();
    return moved;
  }

  get caption() {
    return caption(this.reading, this.deflection);
  }

  syncDiagram(svg: SVGSVGElement) {
    if (this.drawn === this.reading && svg.firstElementChild?.hasAttribute('data-movement')) return;
    syncDiagram(svg, this.reading);
    this.drawn = this.reading;
  }

  dispose() {
    this.disposed = true;
    this.visible = false;
    const model = this.model;
    if (model) {
      model.removeFromParent();
      model.traverse((o) => {
        if (o instanceof T.InstancedMesh) o.dispose();
      });
      this.ctx.disposeGltf(model);
      this.model = this.apply = undefined;
    }
  }
}
