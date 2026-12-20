import type { Circuit } from './physics';
import { s2t } from '../ampere-force/topology';

export type XY = [number, number];
export interface Terminal {
  x: number;
  y: number;
  z: number;
  angle: number;
  name: string;
}
export function layout(p: Circuit) {
  const singleMeter = !p.regulator && (p.hasA || p.hasV);
  const ax = singleMeter ? -48 : -6,
    vx = singleMeter ? -48 : -90;
  const x = p.regulator || p.branches ? -83 : p.dual ? -81 : -42;
  const y = p.id === 'circuit-states' ? (p.dual ? 23 : 0) : -43;
  const x2 = p.id === 'circuit-states' ? -7 : 18,
    y2 = p.id === 'circuit-states' ? -32 : -43;
  const posts: Record<string, Terminal> = {};
  function post(id: string, x: number, y: number, z: number, angle: number, name: string) {
    posts[id] = { x, y, z, angle, name };
  }
  post('P', 84.8, 6, 17.6, 0, '电源 +');
  post('N', 71.2, 6, 17.6, 180, '电源 −');
  if (p.id === 'voltage-law') post('Tap', 78, 57.2, 30.5, 90, '串联片');
  post('SI', 92, -13.5, 25.7, 0, '开关右');
  post('SO', 65.5, -22, 25.7, 180, '开关左');
  if (p.branches)
    for (const [n, dx] of [
      [1, -165],
      [2, -64],
    ]) {
      post('J' + n, 92 + dx, 37.5, 25.7, 0, 'S' + n + ' 右');
      post('K' + n, 65.5 + dx, 29, 25.7, 180, 'S' + n + ' 左');
    }
  if (p.hasA) meter('A', ax, '0.6', '3');
  if (p.hasV) meter('V', vx, '3', '15');
  function meter(m: string, x: number, lo: string, hi: string) {
    post(m + '0', x - 24, 4, 26.5, -100, m + ' −');
    post(m + 'L', x, 4, 26.5, -90, lo + ' ' + m);
    post(m + 'H', x + 24, 4, 26.5, -80, hi + ' ' + m);
  }
  if (p.graphite) {
    post('A', -8, -48, 25.5, 180, 'A');
    post('C', 44, -48, 25.5, 0, 'C');
  } else if (p.regulator) {
    post('A', -1.8, -58.4, 26.5, -90, 'A');
    post('B', 37.8, -58.4, 26.5, -90, 'B');
    post('C', -11.15, -48, 38, 180, 'C');
    post('D', 47.15, -48, 38, 0, 'D');
  }
  const dx = p.load === 'lamp' ? 13.5 : p.load === 'buzzer' || p.load === 'motor' ? 24 : 26;
  const name = p.load === 'lamp' ? 'L₁' : p.resistor ? 'Rₓ' : '负载';
  post('L1', x - dx, y, p.load === 'lamp' ? 23 : 25.5, 180, name + ' 左');
  post('R1', x + dx, y, p.load === 'lamp' ? 23 : 25.5, 0, name + ' 右');
  if (p.dual) {
    post('L2', x2 - 13.5, y2, 23, 180, 'L₂ 左');
    post('R2', x2 + 13.5, y2, 23, 0, 'L₂ 右');
  }
  return { posts, x, y, x2, y2, ax, vx };
}
export type Layout = ReturnType<typeof layout>;
export const coords = (t: Terminal) => s2t(t.x, t.y, t.z);
