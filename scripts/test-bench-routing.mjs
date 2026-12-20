// Use delivered Meshopt triangles and actual CAD pivots in mm, not screen-space
// bounding boxes. Sample the exposed jacket every 0.5 mm, plus the outer
// sleeve. The flat tongue inside a terminal's clamping washers is intentional.
// Enumerate every preset, not the exponential space of user-created circuits.
import { createServer } from 'vite';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as T from 'three';
import assert from 'node:assert/strict';

// --extended adds reverse connection order, partial circuits, every isolated
// jumper and each additional lead permitted on each lesson's default circuit.
const extended = process.argv.includes('--extended');
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const model = await io.read('public/models/circuit-bench.glb');
await model.transform(dequantize());
const groups = new Map();
const verts = new T.Vector3(),
  nearest = new T.Vector3();
function tree(triangles, depth = 0) {
  const bounds = new T.Box3();
  for (const t of triangles) bounds.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c);
  if (triangles.length < 16) return { bounds, triangles };
  const key = ['x', 'y', 'z'][depth % 3];
  triangles.sort((a, b) => a.a[key] - b.a[key]);
  const split = triangles.length >> 1;
  return {
    bounds,
    left: tree(triangles.slice(0, split), depth + 1),
    right: tree(triangles.slice(split), depth + 1),
  };
}
function distance(node, point, min) {
  if (node.bounds.distanceToPoint(point) >= min) return min;
  if (node.triangles) {
    for (const t of node.triangles)
      min = Math.min(min, t.closestPointToPoint(point, nearest).distanceTo(point));
    return min;
  }
  return distance(node.left, point, distance(node.right, point, min));
}
function appendMesh(shape, m, out) {
  for (const prim of shape.listPrimitives()) {
    const pos = prim.getAttribute('POSITION').getArray();
    const idx = prim.getIndices().getArray();
    const pt = (i) => {
      verts.fromArray(pos, 3 * idx[i]).applyMatrix4(m);
      return new T.Vector3(verts.x, -verts.z, verts.y).multiplyScalar(1000);
    };
    for (let j = 0; j < idx.length; j += 3) out.push(new T.Triangle(pt(j), pt(j + 1), pt(j + 2)));
  }
}

for (const node of model.getRoot().listNodes()) {
  if (!node.getMesh() || node.getName() === 'battery_crimps') continue;
  const m = new T.Matrix4().fromArray(node.getWorldMatrix());
  const group = node.getParentNode().getName();
  if (!groups.has(group)) groups.set(group, []);
  appendMesh(node.getMesh(), m, groups.get(group));
}
for (const [name, list] of groups) groups.set(name, tree(list));

// Exercise the real adapter on the delivered GLB, including its scaled
// rail, ferrule, exposed lengths of graphite and moving contact.
function addGraphitePoses(Circuit, Graphite, activeSpan, pairs) {
  function load(node) {
    const shape = node.getMesh();
    const o = shape ? new T.Mesh(new T.BufferGeometry(), new T.MeshStandardMaterial()) : new T.Group();
    o.name = node.getName();
    new T.Matrix4().fromArray(node.getMatrix()).decompose(o.position, o.quaternion, o.scale);
    for (const child of node.listChildren()) o.add(load(child));
    return o;
  }
  const kit = load(
    model
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === 'moving_kit'),
  );
  const p = new Circuit('rheostat');
  const display = new Graphite(kit);
  // Reproduce StageHost.registerFadeBuckets. Binding onBeforeCompile to
  // the source materials instead would silently lose the highlight.
  const copies = new Map();
  kit.traverse((o) => {
    if (!o.isMesh) return;
    if (!copies.has(o.material)) copies.set(o.material, o.material.clone());
    o.material = copies.get(o.material);
  });
  display.sync(p);
  function mask(name) {
    const shader = { ...T.ShaderLib.standard, uniforms: {} };
    kit.getObjectByName(name).material.onBeforeCompile(shader);
    assert(shader.fragmentShader.includes('float within=') && shader.vertexShader.includes('benchMm='));
    return shader.uniforms.contactSpan.value;
  }
  const coil = mask('rheostat_end_tags');
  const rod = mask('graphite_sample_specimen');
  const ticks = mask('graphite_sample_ruler');
  for (const [i, pair] of pairs.entries()) {
    p.pair = i;
    p.preset();
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      p.setSlide(t);
      const [lo, hi] = activeSpan(p);
      assert.equal(lo, pair[0] === 'B' ? t : pair === 'CD' ? 1 : 0, pair);
      assert.equal(hi, pair[0] === 'A' && pair !== 'AB' ? t : 1, pair);
      assert.equal(50 * (hi - lo), p.effective);
      display.sync(p);
      assert.equal(coil.x === coil.y, p.effective === 0);
      if (p.effective === 50) assert.deepEqual(coil.toArray(), [2, 34]);
    }
  }
  p.action('graphite');
  assert(p.graphite);
  const triangles = [];
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    p.setSlide(t);
    assert.deepEqual(activeSpan(p), [0, t]);
    display.sync(p);
    assert(Math.abs(rod.y - rod.x - 27 * t) < 1e-5);
    assert(rod.equals(ticks));
    kit.updateMatrixWorld(true);
    const holder = kit.getObjectByName('realistic_graphite_stand');
    const grip = holder.getObjectByName('graphite_moving_sample');
    assert(Math.abs(grip.matrixWorld.elements[12] * 1000 - (4.5 + 27 * t)) < 0.001);
    holder.traverseVisible((o) => {
      if (!o.isMesh) return;
      if (t > 0 && !['graphite_sample_specimen', 'graphite_sample_slider'].includes(o.name)) return;
      const shape = model
        .getRoot()
        .listNodes()
        .find((n) => n.getName() === o.name.slice('graphite_'.length))
        .getMesh();
      appendMesh(shape, o.matrixWorld, triangles);
    });
  }
  groups.set('graphite', tree(triangles));
  p.action('graphite');
  display.sync(p);
  assert(!kit.getObjectByName('realistic_graphite_stand').visible);
  display.dispose();
}

function devices(p, l) {
  const active = [];
  const add = (names, x = 0, y = 0) => {
    for (const name of names.split(' ')) {
      assert(groups.has(name), name);
      const moving = name === 'switch_lever' || name === 'moving_motor';
      const n = name === 'switch_lever' ? 5 : name === 'moving_motor' ? 12 : 1;
      for (let step = 0; step < n; step++) {
        const angle = name === 'switch_lever' ? 0.24 * step : (step * Math.PI) / 6;
        active.push({ name, x, y, tree: groups.get(name), moving, c: Math.cos(angle), s: Math.sin(angle) });
      }
    }
  };
  add('realistic_baseboard realistic_battery realistic_cells realistic_switch switch_lever');
  add(p.third ? 'realistic_third_cell' : 'realistic_two_cell_link');
  if (p.hasA) add('realistic_current moving_current', l.ax + 6);
  if (p.hasV) add('realistic_voltage moving_voltage', l.vx + 90);
  if (p.graphite) add('graphite');
  else if (p.regulator) {
    add('realistic_rheostat');
    for (const dx of [-13.5, -6.75, 0, 6.75, 13.5]) add('rheostat_wiper', dx);
  }
  if (p.branches) for (const dx of [-165, -64]) add('realistic_switch switch_lever', dx, 51);
  const lamp = 'realistic_lamp1 lamp1_glass lamp1_filament';
  const load =
    p.load === 'lamp'
      ? lamp
      : p.load === 'resistor'
        ? 'realistic_load_shoe realistic_load'
        : p.load === 'sample'
          ? 'realistic_load_shoe realistic_sample sample_wire moving_sample'
          : p.load === 'motor'
            ? 'realistic_device_shoe realistic_motor moving_motor'
            : 'realistic_device_shoe realistic_buzzer';
  add(load, l.x + 83, l.y + 43);
  if (p.dual) add(lamp, l.x2 + 83, l.y2 + 43);
  // The half-length sample has its sliding jaw 19mm farther left.
  if (p.load === 'sample') add('moving_sample', l.x + 83 - 19, l.y + 43);
  return active;
}

const server = await createServer({
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
try {
  const { Circuit, pairs } = await server.ssrLoadModule('/src/experiments/circuit-bench/physics.ts');
  const { Graphite, activeSpan } = await server.ssrLoadModule('/src/experiments/circuit-bench/graphite.ts');
  addGraphitePoses(Circuit, Graphite, activeSpan, pairs);
  const { lessons } = await server.ssrLoadModule('/src/experiments/circuit-bench/lessons.ts');
  const { routeCables, Leads } = await server.ssrLoadModule('/src/experiments/circuit-bench/leads.ts');
  const { layout } = await server.ssrLoadModule('/src/experiments/circuit-bench/layout.ts');
  const seen = new Set(),
    faults = new Map();
  let lines = 0,
    ms = 0,
    minGap = Infinity;
  const leads = new Leads(new T.Group());
  const checkSketch = (p, l) => {
    leads.rebuild(p, l);
    for (const morph of [0, 0.5, 1, 0]) {
      leads.flow(p, true, morph);
      for (const [i, wire] of p.wires.entries()) {
        const lead = leads.group.getObjectByName('lead-' + i);
        assert.equal(lead.material.opacity, 1);
        const influence = lead.morphTargetInfluences[0];
        assert(morph === 0.5 ? influence > 0 && influence < 1 : influence === morph);
        if (morph !== 1) continue;
        const { geometry: g } = lead;
        const vertices = g.morphAttributes.position[0];
        const n = g.parameters.radialSegments;
        // The first and last ring must meet their corresponding dot,
        // regardless of which way current is flowing at the moment.
        for (const [side, id] of wire.entries()) {
          const post = l.posts[id];
          const center = new T.Vector3();
          for (let j = 0; j < n; j++)
            center.add(verts.fromBufferAttribute(vertices, (side ? vertices.count - n - 1 : 0) + j));
          center.multiplyScalar(1000 / n);
          assert(center.distanceTo(new T.Vector3(post.x, 27, -post.y)) < 0.001, id);
        }
      }
    }
  };

  function check(p) {
    const l = layout(p);
    const key = JSON.stringify([p.load, l.posts, p.wires, p.third]);
    if (seen.has(key)) return;
    seen.add(key);
    const hardware = devices(p, l);
    const start = performance.now();
    const cables = routeCables(p, l);
    ms += performance.now() - start;
    checkSketch(p, l);
    const grid = new Map();
    const note = (i, message, dist, pt) => {
      const k = p.id + ' ' + p.wires[i].join('-') + ' vs ' + message;
      if (!faults.has(k) || faults.get(k).dist > dist)
        faults.set(k, {
          dist,
          x: pt.x,
          y: pt.y,
          z: pt.z,
          case: [p.variant, p.parallel, p.point, p.pair, p.high, p.reverse, p.fault],
        });
    };
    for (const [i, { curve, u, v }] of cables.entries()) {
      lines++;
      const n = Math.ceil(curve.getLength() * 2000);
      const points = curve
        .getSpacedPoints(n)
        .map((q) => [new T.Vector3(q.x, -q.z, q.y).multiplyScalar(1000), 1.18]);
      for (const [id, angle] of [
        [p.wires[i][0], u],
        [p.wires[i][1], v],
      ]) {
        const t = l.posts[id];
        for (let d = 6.4; d <= 7.5; d += 0.35)
          points.push([
            new T.Vector3(
              t.x + Math.cos(angle.yaw) * Math.cos(angle.tilt) * d,
              t.y + Math.sin(angle.yaw) * Math.cos(angle.tilt) * d,
              t.z + Math.sin(angle.tilt) * d,
            ),
            1.72,
          ]);
      }
      for (const [pt, r] of points) {
        assert(Number.isFinite(pt.x + pt.y + pt.z));
        for (const device of hardware) {
          verts.copy(pt);
          verts.x -= device.x;
          verts.y -= device.y;
          // Inverse the same pivot motion as Bench.sync, then query the
          // unmodified mesh BVH. Rotate the switch in the XZ plane only.
          if (device.moving) {
            const { x, y, z } = verts,
              { c, s } = device;
            if (device.name === 'switch_lever')
              verts.set(72 + c * (x - 72) + s * (z - 27), y, 27 - s * (x - 72) + c * (z - 27));
            else verts.set(-83 + c * (x + 83) + s * (y + 43), -43 - s * (x + 83) + c * (y + 43), z);
          }
          const d = distance(device.tree, verts, r + 0.4) - r;
          minGap = Math.min(minGap, d);
          if (d < 0.04) note(i, device.name, d, pt);
        }
        const slot = Math.floor(pt.x / 4) + 1000 * Math.floor(pt.y / 4);
        for (let a = -1; a <= 1; a++)
          for (let b = -1; b <= 1; b++) {
            const list = grid.get(slot + a + b * 1000);
            if (list)
              for (const [j, other, r2] of list) {
                if (i === j) continue;
                const d = pt.distanceTo(other) - r - r2;
                minGap = Math.min(minGap, d);
                if (d < 0.04) note(i, p.wires[j].join('-'), d, pt);
              }
          }
        if (!grid.has(slot)) grid.set(slot, []);
        grid.get(slot).push([i, pt, r]);
      }
    }
  }
  for (const id of Object.keys(lessons)) {
    const p = new Circuit(id);
    for (
      let variant = 0;
      variant < (id === 'circuit-states' || id === 'rheostat' ? 3 : p.regulator ? 2 : 1);
      variant++
    )
      for (let parallel = 0; parallel < (p.law || p.branches ? 2 : 1); parallel++)
        for (let point = 0; point < (p.law || id === 'voltmeter' ? p.targetCount : 1); point++)
          for (let pair = 0; pair < (id === 'rheostat' && variant !== 2 ? pairs.length : 1); pair++)
            for (const high of p.meterLesson ? [true, false] : [p.high])
              for (const reverse of p.meterLesson ? [true, false] : [false])
                for (const fault of id === 'circuit-states'
                  ? ['normal', 'open', 'bypass', 'short']
                  : ['normal', 'open']) {
                  Object.assign(p, { variant, parallel: !!parallel, point, pair, high, reverse, fault });
                  p.graphite = id === 'rheostat' && variant === 2;
                  if (p.graphite) {
                    p.variant = 1;
                    p.pair = 1;
                  }
                  p.preset();
                  check(p);
                  if (extended) {
                    const old = p.wires;
                    for (let n = 1; n <= old.length; n++) {
                      p.wires = old.slice(0, n);
                      check(p);
                      p.wires = old.slice(0, n).map(([a, b]) => [b, a]);
                      check(p);
                    }
                    if (!parallel && !point && !pair && !reverse && fault === 'normal') {
                      const posts = Object.keys(layout(p).posts);
                      for (const a of posts)
                        for (const b of posts) {
                          if (a === b) continue;
                          p.wires = [[a, b]];
                          check(p);
                          if (b < a || old.some((w) => w.includes(a) && w.includes(b))) continue;
                          if (
                            [a, b].some(
                              (t) =>
                                ['AH', 'AL', 'VH', 'VL'].includes(t) &&
                                old.some((w) => w.includes(t[0] + (t[1] === 'H' ? 'L' : 'H'))),
                            )
                          )
                            continue;
                          if ([a, b].some((t) => old.filter((w) => w.includes(t)).length >= 3)) continue;
                          p.wires = [...old, [a, b]];
                          check(p);
                        }
                    }
                    p.wires = old;
                  }
                }
  }
  leads.dispose();
  for (const [k, s] of faults)
    console.log(k, s.dist.toFixed(2), [s.x, s.y, s.z].map((n) => n.toFixed(1)).join(','), s.case.join('/'));
  console.log(
    seen.size,
    extended ? 'layouts (presets + wiring edits),' : 'preset layouts,',
    lines,
    'leads, mean',
    (ms / seen.size).toFixed(1),
    'ms to route,',
    faults.size,
    'collision types, minimum sampled gap',
    minGap.toFixed(3),
    'mm',
  );
  assert.equal(faults.size, 0);
} finally {
  await server.close();
}
