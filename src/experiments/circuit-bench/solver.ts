export type Wire = [string, string];
export interface Branch {
  name: string;
  a: string;
  b: string;
  ohms: number;
  lamp?: { volts: number; amps: number };
}
export interface Solution {
  potential: Record<string, number>;
  current: Record<string, number>;
  drop: Record<string, number>;
  short: boolean;
}
// Modified nodal boundary conditions. Wires have a small finite resistance so
// their signed currents (even through junctions) come from the same solve.
export function solve(branches: Branch[], supply: number): Solution {
  const fixed: Record<string, number> = { P: supply, N: 0, Tap: 1.5 };
  // Omit floating islands from the matrix. No artificial shunt should
  // generate a reading when one of the high-impedance probe leads is loose.
  const connected = new Set(Object.keys(fixed));
  let before;
  do {
    before = connected.size;
    for (const { a, b } of branches)
      if (connected.has(a) || connected.has(b)) {
        connected.add(a);
        connected.add(b);
      }
  } while (before !== connected.size);
  for (const { a, b } of branches)
    if (!connected.has(a)) {
      fixed[a] = 0;
      fixed[b] = 0;
    }
  const nodes = [...new Set(branches.flatMap((e) => [e.a, e.b]))].filter((n) => !(n in fixed));
  const n = nodes.length;
  const potential: Record<string, number> = { ...fixed };
  const current: Record<string, number> = {},
    drop: Record<string, number> = {};
  const wires = branches.map((e) => ({ ...e, r: Math.max(0.0001, e.ohms) }));
  const matrix = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (let it = 0; it < 42; it++) {
    matrix.forEach((r) => r.fill(0));
    for (const e of wires) {
      const g = 1 / e.r,
        i = nodes.indexOf(e.a),
        j = nodes.indexOf(e.b);
      if (i >= 0) {
        matrix[i][i] += g;
        if (j >= 0) matrix[i][j] -= g;
        else matrix[i][n] += fixed[e.b] * g;
      }
      if (j >= 0) {
        matrix[j][j] += g;
        if (i >= 0) matrix[j][i] -= g;
        else matrix[j][n] += fixed[e.a] * g;
      }
    }
    // Positive definite nodal conductance matrix.
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const f = matrix[j][i] / matrix[i][i];
        if (!f) continue;
        for (let k = i + 1; k <= n; k++) matrix[j][k] -= matrix[i][k] * f;
      }
    for (let i = n - 1; i >= 0; i--) {
      let v = matrix[i][n];
      for (let j = i + 1; j < n; j++) v -= matrix[i][j] * potential[nodes[j]];
      potential[nodes[i]] = v / matrix[i][i];
    }
    let delta = 0;
    for (const e of wires) {
      const v = (drop[e.name] = potential[e.a] - potential[e.b]);
      current[e.name] = v / e.r;
      if (e.lamp) {
        // Smooth empirical steady-state incandescent I(V) curve. Rcold/Rrated
        // is 0.1 and the operating point at the rated voltage is exact.
        const { volts, amps } = e.lamp;
        const r = (volts / amps) * (0.1 + 0.9 * (Math.abs(v) / volts) ** 0.48);
        delta = Math.max(delta, Math.abs(r - e.r));
        e.r = r;
      }
    }
    if (delta < 1e-7) break;
  }
  // A virtual fuse disconnects the pack on direct shorts (including one cell).
  const short = wires.some((e) => Math.abs(current[e.name]) > 4);
  if (short) {
    for (const k in current) current[k] = drop[k] = 0;
    for (const k in potential) potential[k] = 0;
  }
  return { potential, current, drop, short };
}
