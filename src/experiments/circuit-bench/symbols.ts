import * as T from 'three';
import type { Circuit } from './physics';
import type { Layout, XY } from './layout';
import { s2t } from '../ampere-force/topology';

type Stroke = { points: XY[]; color: number };
type Text = { pos: XY; text: string; color: number };
const ink = 0x28394a,
  red = 0xcc352a,
  blue = 0x176bbe,
  amber = 0xf3931c;
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

// A literal terminal diagram remains valid when a student connects a circuit
// other than the book's example. Dots occur only at actual binding posts.
export function symbols(p: Circuit, l: Layout) {
  const strokes: Stroke[] = [],
    texts: Text[] = [];
  const line = (...points: XY[]) => strokes.push({ points, color: ink });
  const color = (c: number, ...points: XY[]) => strokes.push({ points, color: c });
  const text = (x: number, y: number, t: string, c = ink) => texts.push({ pos: [x, y], text: t, color: c });
  const circle = (x: number, y: number, r: number, c = ink) =>
    color(
      c,
      ...Array.from(
        { length: 33 },
        (_, i): XY => [x + r * Math.cos((i * Math.PI) / 16), y + r * Math.sin((i * Math.PI) / 16)],
      ),
    );
  const term = (t: string): XY => [l.posts[t].x, l.posts[t].y];
  const sw = (a: string, b: string, n: string, closed: boolean) => {
    const [x, y] = term(a),
      [X, Y] = term(b);
    line([x, y], [x, y - 8.5]);
    line([x, y - 8.5], [X + (closed ? 0 : 4), Y + (closed ? 0 : 14)]);
    text((x + X) / 2, Y - 10, n);
  };
  sw('SI', 'SO', 'S', p.switchClosed && p.angle === 0);
  if (p.branches) {
    sw('J1', 'K1', 'S₁', p.sides[0] && p.sideAngles[0] === 0);
    sw('J2', 'K2', 'S₂', p.sides[1] && p.sideAngles[1] === 0);
  }
  line(term('P'), [101, 6], [101, 36], [90, 36]);
  line(term('N'), [55, 6], [55, 36], [66, 36]);
  const cells = p.third ? 3 : 2,
    step = 24 / cells;
  for (let i = 0; i < cells; i++) {
    const x = 66 + step * i;
    color(blue, [x, 31], [x, 41]);
    color(red, [x + step * 0.6, 26], [x + step * 0.6, 46]);
    line([x + step * 0.6, 36], [x + step, 36]);
  }
  if (l.posts.Tap) line(term('Tap'), [78, 36]);
  text(56, 46, '−', blue);
  text(100, 46, '+', red);
  text(78, 19, p.supply + ' V');
  function meter(m: 'A' | 'V', x: number, value: number) {
    const high = m === 'A' ? p.aRange === 3 : p.vRange === 15;
    const [xx, yy] = term(m + (high ? 'H' : 'L'));
    line(term(m + '0'), [x - 24, 38], [x - 13, 38]);
    line([xx, yy], [xx, 16], [x + 24, 16], [x + 24, 38], [x + 13, 38]);
    circle(x, 38, 13);
    text(x, 38, m, blue);
    text(x, 62, Math.abs(value) < 0.0001 ? '0 ' + m : value.toFixed(m === 'A' ? 3 : 2) + ' ' + m, blue);
    text(x - 24, 12, '−', blue);
    text(xx, 10, '+', red);
  }
  if (p.hasA) meter('A', l.ax, p.a);
  if (p.hasV) meter('V', l.vx, p.v);
  function load(i: number, x: number, y: number) {
    const name = i === 1 ? p.load : 'lamp';
    const lit = Math.abs(p.result.current[i === 1 ? 'load' : 'lamp2']) > 1e-4;
    const c = lit ? amber : ink;
    if (name === 'lamp') {
      circle(x, y, 10, c);
      color(c, [x - 7, y - 7], [x + 7, y + 7]);
      color(c, [x - 7, y + 7], [x + 7, y - 7]);
      text(x, y - 20, i === 1 ? 'L₁' : 'L₂');
    } else if (name === 'motor' || name === 'buzzer') {
      circle(x, y, 10, c);
      text(x, y, name === 'motor' ? 'M' : 'B', c);
    } else {
      line([x - 10, y - 4], [x - 10, y + 4], [x + 10, y + 4], [x + 10, y - 4], [x - 10, y - 4]);
      text(x, y - 15, name === 'sample' ? 'R' : 'Rₓ');
    }
    line(term('L' + i), [x - 10, y]);
    line(term('R' + i), [x + 10, y]);
  }
  load(1, l.x, l.y);
  if (p.dual) load(2, l.x2, l.y2);
  if (p.graphite) {
    const x = 4.5 + 27 * p.slide;
    line(term('A'), [2, -48], [2, -52], [34, -52], [34, -44], [2, -44], [2, -48]);
    color(amber, [2, -48], [x, -48]);
    color(blue, term('C'), [44, -36], [x, -36], [x, -44]);
    color(blue, [x - 2.5, -41], [x, -44], [x + 2.5, -41]);
    text(18, -65, '铅笔芯');
  } else if (p.regulator) {
    const x = 2 + 32 * p.slide;
    line(term('A'), [2, -58.4], [2, -62], [34, -62], [34, -54], [2, -54], [2, -58.4]);
    line([34, -58.4], term('B'));
    line(term('C'), term('D'));
    color(blue, [x, -48], [x, -54]);
    color(blue, [x - 2.5, -51], [x, -54], [x + 2.5, -51]);
    for (const t of 'ABCD') {
      const [xx, y] = term(t);
      text(xx, y + (y < -50 ? -10 : 9), t);
    }
  }
  return { strokes, texts, term };
}

export class Symbols {
  readonly group = new T.Group();
  private readonly materials = new Map<number, T.MeshStandardMaterial>();
  private readonly buffer = document.createElement('canvas');
  private readonly texture = new T.CanvasTexture(this.buffer);
  private readonly plane = new T.Mesh(
    new T.PlaneGeometry(0.29, 0.18),
    new T.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, toneMapped: false }),
  );
  private readonly paths = new T.Group();
  constructor() {
    this.buffer.width = 1536;
    this.buffer.height = 954;
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.plane.rotation.x = -Math.PI / 2;
    this.plane.position.y = 0.029;
    this.group.add(this.paths, this.plane);
  }
  private clear() {
    this.paths.traverse((o) => {
      if (o instanceof T.Mesh) o.geometry.dispose();
    });
    this.paths.clear();
  }
  draw(p: Circuit, l: Layout) {
    this.clear();
    const { strokes, texts } = symbols(p, l);
    const ctx = this.buffer.getContext('2d')!;
    ctx.clearRect(0, 0, 1536, 954);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 44px system-ui';
    for (const {
      pos: [x, y],
      text,
      color,
    } of texts) {
      ctx.fillStyle = hex(color);
      ctx.fillText(text, 768 + (x * 1536) / 290, 477 - (y * 954) / 180);
    }
    this.texture.needsUpdate = true;
    for (const { points, color } of strokes) {
      if (!this.materials.has(color))
        this.materials.set(color, new T.MeshStandardMaterial({ color, roughness: 0.48, metalness: 0.15 }));
      const path = new T.CurvePath<T.Vector3>();
      let last: T.Vector3 | undefined;
      for (const [x, y] of points) {
        const pt = s2t(x, y, 27);
        if (last && last.distanceTo(pt) > 0.000001) path.add(new T.LineCurve3(last, pt));
        last = pt;
      }
      if (path.curves.length)
        this.paths.add(
          new T.Mesh(
            new T.TubeGeometry(
              path,
              Math.max(points.length * 3, Math.floor(path.getLength() * 1000)),
              0.00093,
              7,
            ),
            this.materials.get(color),
          ),
        );
    }
  }
  setMorph(m: number) {
    const opacity = T.MathUtils.smoothstep(m, 0.24, 0.86);
    this.group.visible = opacity > 0.01;
    this.plane.material.opacity = opacity;
    this.materials.forEach((mat) => {
      mat.transparent = opacity < 0.99;
      mat.opacity = opacity;
      mat.depthWrite = opacity >= 0.99;
    });
  }
  dispose() {
    this.clear();
    this.materials.forEach((mat) => mat.dispose());
    this.texture.dispose();
    this.plane.geometry.dispose();
    this.plane.material.dispose();
    this.group.removeFromParent();
  }
}

export function diagram(p: Circuit, l: Layout) {
  const { strokes, texts, term } = symbols(p, l);
  const xy = ([x, y]: XY) => (180 + x * 1.21).toFixed(2) + ',' + (108 - y * 1.21).toFixed(2);
  const contacts = Object.keys(l.posts).map((t) => {
    const [x, y] = xy(term(t)).split(',');
    return '<circle cx="' + x + '" cy="' + y + '" r="2.7" fill="#34455b"/>';
  });
  const wires = p.wires.map(([a, b], i) => {
    const [ax, ay] = term(a),
      [bx, by] = term(b);
    const z = Math.min(ay, by) - 10 - (i % 3) * 6;
    const y = (ay > 0 && by < 0) || (by > 0 && ay < 0) ? -9 - (i % 3) * 6 : z;
    let via: XY[] = [
      [ax, y],
      [bx, y],
    ];
    if (a === 'P' && b === 'SI')
      via = [
        [115, ay],
        [115, by],
      ];
    if (a === 'Tap' || b === 'Tap')
      via = [
        [ax, 76],
        [39, 76],
        [39, -12],
        [bx, -12],
      ];
    const active = Math.abs(p.result.current['w' + i]) > 1e-5;
    return (
      '<polyline stroke="' +
      (active ? '#ce7204' : '#61768c') +
      '" points="' +
      [term(a), ...via, term(b)].map(xy).join(' ') +
      '"/>'
    );
  });
  const art = strokes.map(
    (s) => '<polyline stroke="' + hex(s.color) + '" points="' + s.points.map(xy).join(' ') + '"/>',
  );
  const labels = texts.map((t) => {
    const [x, y] = xy(t.pos).split(',');
    return '<text x="' + x + '" y="' + y + '" fill="' + hex(t.color) + '">' + t.text + '</text>';
  });
  return (
    '<g stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
    wires.join('') +
    art.join('') +
    contacts.join('') +
    '</g><g font-size="12" text-anchor="middle" dominant-baseline="central" font-weight="600" stroke="white" stroke-width="3" paint-order="stroke">' +
    labels.join('') +
    '</g><text x="180" y="219" text-anchor="middle" font-size="11" fill="#627080">实物接线对应图 · 实心点为接线柱</text>'
  );
}
