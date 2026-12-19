import * as T from 'three';
import { createSleekChevronGeometry } from '../../core/OverlayPrimitives';
import { s2t } from '../ampere-force/topology';
import type { Led } from './physics';
import type { Marks } from '../charge/signs';

type Point = [number, number, number];
const pts = (...points: Point[]) => points.map((p) => s2t(...p));
const arc = (a: Point, b: Point, c: Point, d: Point) =>
  new T.CubicBezierCurve3(s2t(...a), s2t(...b), s2t(...c), s2t(...d)).getPoints(32);
const ledPath = [
  ...pts([-8, 18, 27], [-8, 18, 82.5]),
  ...arc([-8, 18, 82.5], [-8, 18, 94], [4.5, 18, 94], [4.5, 18, 80.95]),
  ...pts([5, 18, 77], [8, 18, 75], [8, 18, 35]),
];
const real = [
  ...pts([-86.8, -73.3, 22.4], [-86.8, -83, 17.6]),
  ...arc([-93.8, -83, 17.6], [-130, -83, 17.6], [-136, 18, 24.5], [-110, 18, 24.5]),
  ...pts([-103, 18, 24.5], [-103, 18, 22.2], [-55, 18, 22.2], [-55, 18, 24.5]),
  ...arc([-55, 25, 24.5], [-55, 65, 24.5], [-27, 65, 27.5], [-27, 25, 27.5]),
  ...pts([-27, 18, 27.5], [-27, 18, 22], [-8, 18, 22]),
  ...ledPath,
  ...pts([8, 18, 22], [27, 18, 22], [27, 18, 27.5]),
  ...arc([34, 18, 27.5], [98, 18, 27.5], [108, 9, 14.25], [112, -19, 14.25]),
  ...arc([112, -19, 14.25], [116, -47.5, 14.25], [123, -55.5, 25.7], [95, -55.5, 25.7]),
  ...pts([88, -55.5, 25.7], [88, -64, 27], [68, -64, 27], [61.5, -64, 25.7]),
  ...arc([54.5, -64, 25.7], [34, -64, 25.7], [16, -79, 14.25], [-24, -79, 14.25]),
  ...arc([-24, -79, 14.25], [-47, -79, 14.25], [-50, -83, 17.6], [-66.2, -83, 17.6]),
  ...pts([-73.2, -83, 17.6], [-73.2, -73.3, 22.4]),
];
const schematic = [
  ...pts([-87.5, -51, 27], [-116, -51, 27], [-116, 18, 27]),
  ...ledPath,
  ...pts(
    [8, 18, 27],
    [110, 18, 27],
    [110, -64, 27],
    [46, -64, 27],
    [46, -68, 27],
    [-50, -68, 27],
    [-50, -51, 27],
    [-72.5, -51, 27],
  ),
];
function path(points: T.Vector3[]) {
  const c = new T.CurvePath<T.Vector3>();
  for (let i = 1; i < points.length; i++)
    if (!points[i].equals(points[i - 1])) c.add(new T.LineCurve3(points[i - 1], points[i]));
  return Array.from({ length: 900 }, (_, i) => c.getPoint(i / 899));
}

// A magnified, unfolded cross-section sits above the transparent package.
// Only its shaded labels change on bias reversal. All carriers are batched.
export class Junction {
  private routes = [path(real), path(schematic)];
  private canvas = document.createElement('canvas');
  private map = new T.CanvasTexture(this.canvas);
  readonly panel = new T.Sprite(
    new T.SpriteMaterial({
      map: this.map,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  private chevrons = new T.InstancedMesh(
    createSleekChevronGeometry(),
    new T.MeshBasicMaterial({
      color: 0xf49210,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
    36,
  );
  readonly root = new T.Group();
  private m = new T.Matrix4();
  private unit = new T.Vector3(0, 1, 0);
  private v = new T.Vector3();
  private s = new T.Vector3(1.45, 1.45, 1.45);
  private q = new T.Quaternion();
  private last = 0;
  private halo: T.Sprite;
  private flash: T.Sprite;
  constructor() {
    this.canvas.width = 900;
    this.canvas.height = 342;
    this.map.colorSpace = T.SRGBColorSpace;
    this.panel.scale.set(0.15, 0.057, 1);
    this.panel.position.set(0, 0.141, -0.018);
    this.panel.renderOrder = 30;
    this.chevrons.renderOrder = 20;
    this.chevrons.frustumCulled = false;
    this.chevrons.instanceMatrix.setUsage(T.DynamicDrawUsage);
    // A small emissive core and falloff, kept on the actual die when orbiting.
    const disk = document.createElement('canvas');
    disk.width = disk.height = 192;
    const g = disk.getContext('2d')!;
    const bloom = g.createRadialGradient(96, 96, 0, 96, 96, 96);
    bloom.addColorStop(0, 'rgba(255,237,179,1)');
    bloom.addColorStop(0.15, 'rgba(255,114,37,0.95)');
    bloom.addColorStop(0.47, 'rgba(254,21,15,0.67)');
    bloom.addColorStop(1, 'rgba(255,0,0,0)');
    g.fillStyle = bloom;
    g.fillRect(0, 0, 192, 192);
    const glow = new T.CanvasTexture(disk);
    glow.colorSpace = T.SRGBColorSpace;
    this.halo = new T.Sprite(
      new T.SpriteMaterial({ map: glow, depthWrite: false, depthTest: false, toneMapped: false }),
    );
    this.halo.scale.setScalar(0.054);
    this.halo.position.set(0.0045, 0.082, -0.018);
    this.halo.renderOrder = 18;
    this.flash = new T.Sprite(
      new T.SpriteMaterial({ map: glow, depthWrite: false, depthTest: false, toneMapped: false }),
    );
    this.flash.renderOrder = 32;
    this.flash.scale.setScalar(0.018);
    this.root.add(this.panel, this.chevrons, this.halo, this.flash);
  }
  private background(p: Led) {
    if (p.depletion === this.last) return;
    this.last = p.depletion;
    const c = this.canvas.getContext('2d')!;
    c.clearRect(0, 0, 900, 342);
    c.fillStyle = '#fff';
    c.strokeStyle = '#acc4de';
    c.lineWidth = 5;
    c.beginPath();
    c.roundRect(3, 3, 894, 336, 32);
    c.fill();
    c.stroke();
    const d = 360 * p.depletion;
    c.fillStyle = '#ffe6dd';
    c.fillRect(18, 84, 432 - d, 188);
    c.fillStyle = '#deeeff';
    c.fillRect(450 + d, 84, 432 - d, 188);
    c.fillStyle = '#d5dbe5';
    c.fillRect(450 - d, 84, 2 * d, 188);
    c.font = '600 44px sans-serif';
    c.textAlign = 'center';
    c.fillStyle = '#c13023';
    c.fillText('P 区 · 空穴', 193, 61);
    c.fillStyle = '#0963c9';
    c.fillText('N 区 · 电子', 707, 61);
    c.font = '600 36px sans-serif';
    c.fillStyle = '#325071';
    c.fillText(
      !p.biased ? '耗尽层' : p.current ? '耗尽层变窄 · 载流子复合发光' : '耗尽层变宽 · 反向电流极小',
      450,
      319,
    );
    this.map.needsUpdate = true;
  }
  draw(p: Led, arrows: boolean, micro: boolean, scheme: boolean, cam: T.Camera, marks: Marks) {
    this.chevrons.visible = !!(arrows && p.current);
    if (this.chevrons.visible) {
      const a = this.routes[Number(scheme)];
      for (let i = 0; i < 36; i++) {
        const index = Math.floor(((i / 36 + p.phase * 0.067) % 1) * 898);
        this.q.setFromUnitVectors(this.unit, this.v.subVectors(a[index + 1], a[index]).normalize());
        this.chevrons.setMatrixAt(i, this.m.compose(a[index], this.q, this.s));
      }
      this.chevrons.instanceMatrix.needsUpdate = true;
    }
    this.panel.visible = micro;
    this.halo.visible = !!p.current;
    this.halo.material.opacity = scheme ? 0.45 : 0.86;
    this.flash.visible = micro && !!p.current;
    if (!micro) return;
    this.flash.material.opacity = 0;
    this.background(p);
    const edge = 60 * p.depletion;
    for (let i = 0; i < 9; i++) {
      const row = Math.floor(i / 3);
      const t = (((i % 3) + row * 0.21 + p.phase * 1.25) % 3) / 3;
      const x = p.current ? 61 * (1 - t) : edge + 6 + (61 - edge - 6) * t;
      const size = p.current ? Math.min(7.4, 2 * x) : 7.4;
      const y = 9.5 - row * 10;
      if (t > 0.82) {
        this.v.set(0, y, 0).multiplyScalar(0.001).applyQuaternion(cam.quaternion).add(this.panel.position);
        this.flash.position.copy(this.v);
        this.flash.material.opacity = Math.min(1, (t - 0.82) * 6);
      }
      for (let sign = -1; sign <= 1; sign += 2) {
        this.v
          .set(-sign * x, y, 0)
          .multiplyScalar(0.001)
          .applyQuaternion(cam.quaternion)
          .add(this.panel.position);
        marks.sign(sign, this.v.x * 1000, -this.v.z * 1000, this.v.y * 1000, size);
      }
    }
  }
  dispose() {
    this.halo.material.map?.dispose();
    this.halo.material.dispose();
    this.flash.material.dispose();
    this.map.dispose();
    this.panel.material.dispose();
    this.chevrons.geometry.dispose();
    this.chevrons.material.dispose();
    this.chevrons.dispose();
    this.root.removeFromParent();
  }
}
