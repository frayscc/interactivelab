import * as T from 'three';
import { createSleekChevronGeometry, updateChevronsAlongCurve } from '../../core/OverlayPrimitives';
import { s2t } from '../ampere-force/topology';
import { type Layout, type Terminal } from './layout';
import type { Circuit } from './physics';

const RAD = Math.PI / 180;
const floor = 14.6; // 13 mm board + 1.18 mm jacket + 0.42 clearance
const pitch = 2,
  cols = 135,
  rows = 85,
  count = cols * rows;
const index = (x: number, y: number) => Math.round(y / pitch + 42) * cols + Math.round(x / pitch + 67);
const xx = (id: number) => ((id % cols) - 67) * pitch;
const yy = (id: number) => (Math.floor(id / cols) - 42) * pitch;
const dirs = [1, 1 + cols, cols, cols - 1, -1, -1 - cols, -cols, 1 - cols];
interface Point {
  x: number;
  y: number;
  z: number;
}
function radius(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
interface Exit {
  yaw: number;
  tilt: number;
}
const from = (a: Terminal, { yaw, tilt }: Exit, d: number) => ({
  x: a.x + Math.cos(yaw) * Math.cos(tilt) * d,
  y: a.y + Math.sin(yaw) * Math.cos(tilt) * d,
  z: a.z + Math.sin(tilt) * d,
});
const axial = (p: Circuit, id: string) => !p.graphite && (id === 'C' || id === 'D');
const portAngle = (p: Circuit, id: string, t: Terminal) => (axial(p, id) ? 90 : id === 'SO' ? -137 : t.angle);

// At a junction, spread sleeves in target order. C/D sit on a horizontal
// shaft rather than vertical studs, so their tongues must lie in YZ.
function exits(p: Circuit, { posts }: Layout) {
  const angles = p.wires.map((w) =>
    w.map((name) => ({ yaw: portAngle(p, name, posts[name]) * RAD, tilt: 0 })),
  );
  for (const [id, t] of Object.entries(posts)) {
    const targets = p.wires
      .flatMap((w, i) => {
        const side = w.indexOf(id);
        if (side === -1) return [];
        const b = posts[w[1 - side]];
        const a = Math.atan2(b.y - t.y, b.x - t.x) - angles[i][side].yaw;
        return [{ i, side, offset: Math.atan2(Math.sin(a), Math.cos(a)) }];
      })
      .sort((a, b) => a.offset - b.offset);
    const sampleSupply =
      id === 'P' &&
      targets.length <= 2 &&
      targets.every(({ i, side }) => {
        const other = p.wires[i][1 - side];
        return other === 'SI' || other.startsWith('V');
      }) &&
      targets.filter(({ i, side }) => p.wires[i][1 - side].startsWith('V')).length === 1;
    targets.forEach(({ i, side }, j) => {
      const port = angles[i][side];
      const spread = (j - (targets.length - 1) / 2) * 45 * RAD;
      if (p.graphite && id === 'C') port.yaw += 1.45 * spread;
      else if (axial(p, id)) port.tilt = spread;
      else if (id === 'SI' || id === 'J1' || id === 'J2') port.yaw = j * 45 * RAD;
      else if (sampleSupply) port.yaw = p.wires[i][1 - side] === 'SI' ? 0 : -117 * RAD;
      else port.yaw += spread;
    });
  }
  return angles;
}

// A* over the free aisles of the assembled CAD. This work runs only after
// a topology/layout change. Cable crossings are allowed with a height cost.
class Board {
  private cost = new Float32Array(count).fill(1);
  private heights = new Float32Array(count).fill(floor);
  private distance = new Float32Array(count);
  private prev = new Int32Array(count);
  private score = new Float32Array(count);
  private closed = new Uint8Array(count);
  private heap = new Int32Array(count * 4);

  constructor(p: Circuit, l: Layout, angles: Exit[][]) {
    const box = (x: number, y: number, w: number, h: number, z: number, margin = 3.6) => {
      const left = Math.max(0, Math.floor((x - w / 2 - margin - 5) / pitch + 67)),
        right = Math.min(cols - 1, Math.ceil((x + w / 2 + margin + 5) / pitch + 67));
      const bottom = Math.max(0, Math.floor((y - h / 2 - margin - 5) / pitch + 42)),
        top = Math.min(rows - 1, Math.ceil((y + h / 2 + margin + 5) / pitch + 42));
      for (let row = bottom; row <= top; row++)
        for (let col = left; col <= right; col++) {
          const i = row * cols + col;
          const d = Math.max(Math.abs(xx(i) - x) - w / 2, Math.abs(yy(i) - y) - h / 2);
          if (d < 1.3) this.heights[i] = Math.max(this.heights[i], z + 1.55);
          if (d < margin + 5)
            this.cost[i] = Math.max(this.cost[i], d <= margin ? 150 : 1 + (margin + 5 - d) * 0.37);
        }
    };
    const meter = (x: number) => {
      box(x, 30, 80, 80, 20);
      box(x, 42, 76, 56, 67);
    };
    if (p.hasA) meter(l.ax);
    if (p.hasV) meter(l.vx);
    box(78, 38, 31, 43, 32);
    if (p.third) box(52, 34, 22, 58, 32);
    box(82, -22, 40, 24, 19);
    if (p.branches) {
      box(-83, 29, 40, 24, 19);
      box(18, 29, 40, 24, 19);
    }
    if (p.graphite) {
      box(18, -48, 68, 34, 19);
      box(18, -48, 44, 8, 32);
    } else if (p.regulator) box(18, -48, 55, 19, 44);
    if (p.load === 'lamp') box(l.x, l.y, 34, 22, 19);
    else box(l.x, l.y, 68, 34, 19);
    if (p.dual) box(l.x2, l.y2, 34, 22, 19);
    box(-83, -72, 64, 16, 15.1, 0);
    for (const t of Object.values(l.posts)) box(t.x, t.y, 8, 8, t.z + 7, 3);
    p.wires.forEach((w, i) =>
      w.forEach((id, j) => {
        const tip = from(l.posts[id], angles[i][j], 7);
        box(tip.x, tip.y, 4, 4, tip.z + 1.8, 2);
      }),
    );
  }
  private push(v: number, size: number) {
    let j = size;
    while (j) {
      const parent = (j - 1) >> 1;
      if (this.score[this.heap[parent]] <= this.score[v]) break;
      this.heap[j] = this.heap[parent];
      j = parent;
    }
    this.heap[j] = v;
  }
  private pop(size: number) {
    const result = this.heap[0],
      v = this.heap[size];
    let j = 0;
    while (j * 2 + 1 < size) {
      let child = j * 2 + 1;
      if (child + 1 < size && this.score[this.heap[child + 1]] < this.score[this.heap[child]]) child++;
      if (this.score[v] <= this.score[this.heap[child]]) break;
      this.heap[j] = this.heap[child];
      j = child;
    }
    this.heap[j] = v;
    return result;
  }
  private route(a: Point, b: Point) {
    const start = index(a.x, a.y),
      end = index(b.x, b.y);
    const { distance, prev, closed, score } = this;
    distance.fill(Infinity);
    closed.fill(0);
    prev[start] = -1;
    score[start] = distance[start] = 0;
    this.heap[0] = start;
    let n = 1;
    while (n) {
      const i = this.pop(--n);
      if (i === end) break;
      if (closed[i]) continue;
      closed[i] = 1;
      for (let k = 0; k < 8; k++) {
        const v = i + dirs[k];
        if (v < 0 || v >= count || closed[v] || Math.abs(xx(v) - xx(i)) > pitch) continue;
        const extra =
          (xx(v) - a.x) ** 2 + (yy(v) - a.y) ** 2 < 36 || (xx(v) - b.x) ** 2 + (yy(v) - b.y) ** 2 < 36;
        const penalty = extra ? 1 : this.cost[v];
        const d = distance[i] + penalty * (k % 2 ? Math.SQRT2 : 1) + (i - prev[i] !== dirs[k] ? 0.24 : 0);
        if (d >= distance[v]) continue;
        prev[v] = i;
        distance[v] = d;
        score[v] = d + Math.hypot(xx(v) - xx(end), yy(v) - yy(end)) / pitch;
        this.push(v, n++);
      }
    }
    const path: Point[] = [];
    for (let j = end; j !== start; j = prev[j]) path.push({ x: xx(j), y: yy(j), z: floor });
    return path.reverse().slice(1, -2);
  }
  cable(a: Terminal, b: Terminal, u: Exit, v: Exit) {
    const A = from(a, u, 17),
      B = from(b, v, 17);
    const pts = [
      from(a, u, 7.1),
      from(a, u, 10),
      from(a, u, 13),
      A,
      ...this.route(A, B),
      B,
      from(b, v, 13),
      from(b, v, 10),
      from(b, v, 7.1),
    ];
    const max = pts.length - 1;
    // Relax the polyline like a loose, flexible lead. Keep its first and
    // last tangents aligned with the rigid barrel and the middle on the desk.
    for (let iteration = 0; iteration < 26; iteration++) {
      for (let k = 2; k <= max - 2; k++) {
        const i = iteration % 2 ? k : max - k;
        const left = pts[i - 1],
          right = pts[i + 1],
          q = pts[i];
        const x = (left.x + right.x + q.x) / 3,
          y = (left.y + right.y + q.y) / 3;
        if (this.cost[index(x, y)] < 50 || i < 4 || i > max - 4) {
          q.x = x;
          q.y = y;
        }
      }
    }
    const z = pts.map((q, i) => (i < 3 || i > max - 3 ? q.z : this.heights[index(q.x, q.y)]));
    // End strain relief. Bridge an earlier lead, never a ray through it.
    for (const step of [1, -1]) {
      for (let k = 1; k <= max; k++) {
        const i = step > 0 ? k : max - k;
        z[i] = Math.max(z[i], z[i - step] - 0.65 * radius(pts[i], pts[i - step]));
      }
    }
    for (let iter = 0; iter < 16; iter++)
      for (let i = 2; i <= max - 2; i++) z[i] = Math.max(z[i], (z[i - 1] + z[i + 1]) / 2);
    pts.forEach((q, i) => {
      if (i > 1 && i < max - 1) q.z = z[i];
    });
    const reach = Math.min(9, Math.floor(max / 2));
    for (let j = 1; j < reach; j++) {
      for (const [i, post, angle] of [
        [j, a, u],
        [max - j, b, v],
      ] as const) {
        const q = pts[i],
          line = from(post, angle, 7.1 + j * 2.3);
        const t = (1 - j / reach) ** 2;
        q.x += t * (line.x - q.x);
        q.y += t * (line.y - q.y);
        q.z += t * (line.z - q.z);
      }
    }
    for (let k = 0; k < 6; k++)
      for (let j = 1; j < max; j++) {
        const i = k % 2 ? j : max - j;
        for (const dim of ['x', 'y', 'z'] as const)
          pts[i][dim] = (pts[i][dim] * 2 + pts[i - 1][dim] + pts[i + 1][dim]) / 4;
      }
    pts.forEach((q) => {
      const center = index(q.x, q.y);
      for (let x = -2; x <= 2; x++)
        for (let y = -2; y <= 2; y++) {
          const j = center + x + y * cols;
          if (j < 0 || j >= count || Math.hypot(xx(j) - q.x, yy(j) - q.y) > 4.7) continue;
          this.heights[j] = Math.max(this.heights[j], q.z + 4.15);
          this.cost[j] = Math.max(this.cost[j], 3.8);
        }
    });
    return new T.CatmullRomCurve3(
      pts.map((q) => s2t(q.x, q.y, q.z)),
      false,
      'centripetal',
    );
  }
}
export function routeCables(p: Circuit, l: Layout) {
  const angles = exits(p, l);
  const board = new Board(p, l, angles);
  return p.wires.map(([a, b], i) => {
    const [u, v] = angles[i];
    return { u, v, curve: board.cable(l.posts[a], l.posts[b], u, v) };
  });
}

// Stay on the same lead during the transition. Sketch height is planar, except
// for an insulated bridge over an earlier lead. A dot denotes a real stud only.
const diagramHeight = 27,
  ink = new T.Color(0x28394a);
const radialSegments = 9;
const colors = [0xc72c21, 0x24272f, 0x246797].map((c) => new T.Color(c));
class LeadCurve extends T.Curve<T.Vector3> {
  readonly physical: T.Vector3[];
  readonly sketch: T.Vector3[];
  private scratch = new T.Vector3();
  blend = 0;
  forward = true;
  constructor(curve: T.CatmullRomCurve3, a: Terminal, b: Terminal, previous: LeadCurve[]) {
    super();
    const length = curve.getLength(),
      n = Math.max(18, Math.ceil(length * 515));
    this.physical = curve.getSpacedPoints(n);
    const start = s2t(a.x, a.y, diagramHeight).sub(this.physical[0]);
    const end = s2t(b.x, b.y, diagramHeight).sub(this.physical[n]);
    const reach = Math.min(n * 0.5, (n * 0.015) / length);
    this.sketch = this.physical.map((q, i) => {
      const p = q.clone();
      if (i < reach) p.addScaledVector(start, (1 - i / reach) ** 2);
      if (n - i < reach) p.addScaledVector(end, (1 - (n - i) / reach) ** 2);
      let bridge = 0;
      if (i > 3 && i < n - 3)
        for (const line of previous) {
          for (let k = 4; k < line.sketch.length - 4; k++) {
            const other = line.sketch[k];
            const d2 = (p.x - other.x) ** 2 + (p.z - other.z) ** 2;
            if (d2 < 0.006 ** 2)
              bridge = Math.max(
                bridge,
                (other.y - diagramHeight * 0.001 + 0.0032) * (1 - d2 / 0.006 ** 2) ** 2,
              );
          }
        }
      p.y = diagramHeight * 0.001 + bridge;
      return p;
    });
  }
  getPoint(t: number, out = new T.Vector3()) {
    const n = this.physical.length - 1,
      x = n * (this.forward ? t : 1 - t),
      i = Math.min(n - 1, Math.floor(x));
    this.scratch.lerpVectors(this.sketch[i], this.sketch[i + 1], x - i);
    out.lerpVectors(this.physical[i], this.physical[i + 1], x - i).lerp(this.scratch, this.blend);
    out.y += 0.002;
    return out;
  }
  getPointAt(t: number, out?: T.Vector3) {
    return this.getPoint(t, out);
  }
  tube(curve: T.CatmullRomCurve3) {
    // Transport each cross-section onto the sketch without twisting the jacket.
    // Only one scalar influence then changes per frame, including ray picking.
    const n = this.physical.length - 1;
    const geometry = new T.TubeGeometry(curve, n, 0.00118, radialSegments, false);
    const positions = geometry.attributes.position.clone(),
      normals = geometry.attributes.normal.clone();
    const normal = new T.Vector3(),
      point = new T.Vector3(),
      tangent = new T.Vector3(),
      rotate = new T.Quaternion();
    for (let i = 0; i <= n; i++) {
      tangent.subVectors(this.sketch[Math.min(n, i + 1)], this.sketch[Math.max(0, i - 1)]).normalize();
      rotate.setFromUnitVectors(geometry.tangents[i], tangent);
      for (let j = 0; j <= radialSegments; j++) {
        const k = i * (radialSegments + 1) + j;
        normal.fromBufferAttribute(normals, k).applyQuaternion(rotate);
        point.copy(this.sketch[i]).addScaledVector(normal, 0.00093);
        positions.setXYZ(k, point.x, point.y, point.z);
        normals.setXYZ(k, normal.x, normal.y, normal.z);
      }
    }
    geometry.morphAttributes.position = [positions];
    geometry.morphAttributes.normal = [normals];
    // Preserve the pig-tail jacket grain scale even on a short jumper.
    const uv = geometry.attributes.uv,
      factor = curve.getLength() / 0.044;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * factor);
    return geometry;
  }
}

export class Leads {
  readonly group = new T.Group();
  private readonly jackets: T.MeshStandardMaterial[];
  private readonly arrow = createSleekChevronGeometry(0.0052, 0.0022, 0.00058);
  private readonly gold = new T.MeshBasicMaterial({
    color: 0xffbe31,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly dots = new T.InstancedMesh(
    new T.SphereGeometry(0.0021, 12, 8),
    new T.MeshStandardMaterial({ color: ink, roughness: 0.48 }),
    24,
  );
  private paths: { curve: LeadCurve; lead: T.Mesh; mesh: T.InstancedMesh; count: number }[] = [];
  private key = '';
  private lastBlend = -1;
  constructor(private tip: T.Object3D) {
    // Share the baked normal and roughness textures. Lead colour is editable
    // independently of the battery so it can turn into dark diagram ink.
    this.jackets = colors.map((color, i) => {
      const other = tip.parent?.getObjectByName(i === 1 ? 'battery_pigtail_black' : 'battery_pigtail_red');
      const source =
        other instanceof T.Mesh && other.material instanceof T.MeshStandardMaterial
          ? other.material
          : undefined;
      const material = new T.MeshStandardMaterial({
        color,
        roughness: source?.roughness ?? 0.46,
        metalness: 0.07,
        roughnessMap: source?.roughnessMap ?? null,
        normalMap: source?.normalMap ?? null,
      });
      if (source) material.normalScale.copy(source.normalScale);
      return material;
    });
    this.dots.frustumCulled = false;
  }
  clear() {
    this.key = '';
    this.lastBlend = -1;
    this.group.clear();
    this.paths.forEach((p) => {
      p.mesh.dispose();
      p.lead.geometry.dispose();
    });
    this.paths = [];
  }
  rebuild(p: Circuit, l: Layout) {
    const key = JSON.stringify([p.wires, p.third, p.load, l.posts]);
    if (this.key === key) return;
    this.clear();
    this.key = key;
    const cables = routeCables(p, l);
    const studs = Object.values(l.posts);
    this.dots.count = studs.length;
    const matrix = new T.Matrix4();
    studs.forEach((t, i) => this.dots.setMatrixAt(i, matrix.makeTranslation(s2t(t.x, t.y, diagramHeight))));
    this.dots.instanceMatrix.needsUpdate = true;
    this.dots.visible = false;
    this.group.add(this.dots);
    const previous: LeadCurve[] = [];
    p.wires.forEach(([a, b], i) => {
      const { u, v, curve } = cables[i];
      const start = l.posts[a],
        end = l.posts[b];
      const path = new LeadCurve(curve, start, end, previous);
      previous.push(path);
      const negative = [a, b].some((t) => ['N', 'A0', 'V0'].includes(t));
      const branch = [a, b].some((t) => ['VL', 'VH'].includes(t));
      const lead = new T.Mesh(path.tube(curve), this.jackets[negative ? 1 : branch ? 2 : 0]);
      lead.name = 'lead-' + i;
      lead.castShadow = lead.receiveShadow = true;
      this.group.add(lead);
      for (const [post, angle, id] of [
        [start, u, a],
        [end, v, b],
      ] as const) {
        const tip = this.tip.clone();
        tip.visible = true;
        tip.position.copy(s2t(post.x, post.y, post.z));
        tip.rotation.set(axial(p, id) ? Math.PI / 2 : 0, angle.yaw, angle.tilt, 'YZX');
        this.group.add(tip);
      }
      const count = Math.max(1, Math.floor(curve.getLength() / 0.023));
      const mesh = new T.InstancedMesh(this.arrow, this.gold, count);
      mesh.frustumCulled = false;
      mesh.renderOrder = 9;
      this.group.add(mesh);
      this.paths.push({ curve: path, lead, mesh, count });
    });
  }
  flow(p: Circuit, show: boolean, morph: number) {
    const blend = T.MathUtils.smoothstep(morph, 0.14, 0.76);
    if (blend !== this.lastBlend) {
      this.lastBlend = blend;
      this.dots.visible = blend > 0.01;
      this.dots.material.transparent = blend < 0.99;
      this.dots.material.opacity = blend;
      this.dots.material.depthWrite = blend >= 0.99;
      this.jackets.forEach((m, i) => m.color.lerpColors(colors[i], ink, blend));
      for (const { curve, lead } of this.paths) {
        curve.blend = blend;
        lead.morphTargetInfluences![0] = blend;
        lead.castShadow = blend < 0.5;
      }
    }
    let active = false;
    for (let i = 0; i < this.paths.length; i++) {
      const { curve, mesh, count } = this.paths[i];
      const current = p.result.current['w' + i] ?? 0;
      mesh.visible = show && Math.abs(current) > 0.00001;
      if (!mesh.visible) continue;
      active = true;
      curve.forward = current > 0;
      // Keep the tip on this open curve; the shared helper wraps its look-ahead.
      const offset = Math.min(1 / count - 0.006, ((p.phase * 3) % 1) / count);
      updateChevronsAlongCurve(mesh, curve, count, offset, 1);
    }
    return active && p.playing;
  }
  dispose() {
    this.clear();
    this.gold.dispose();
    this.arrow.dispose();
    this.dots.dispose();
    this.dots.geometry.dispose();
    this.dots.material.dispose();
    this.jackets.forEach((m) => m.dispose());
  }
}
