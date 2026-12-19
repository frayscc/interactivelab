// Read the real mesh positions and hierarchy. Run against the shipped GLB by
// default or with --cad to inspect the unquantized Sculta build before baking.
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as T from 'three';

const id = 'coil-in-magnetic-field';
const file = process.argv.includes('--cad')
  ? `assets/experiments/${id}/build/sculta/${id}-sculta.glb`
  : `public/models/${id}.glb`;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(file);
const nodes = doc.getRoot().listNodes();
function meshFromNode(name) {
  const node = nodes.find(n => n.getName() === name);
  assert.ok(node, 'Missing ' + name);
  const [primitive] = node.getMesh().listPrimitives();
  const attr = key => {
    const a = primitive.getAttribute(key);
    const array = [];
    for (let i = 0; i < a.getCount(); i++) array.push(...a.getElement(i, []));
    return new T.Float32BufferAttribute(array, 3);
  };
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', attr('POSITION'));
  geometry.setAttribute('normal', attr('NORMAL'));
  const mesh = new T.Mesh(geometry);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.fromArray(node.getWorldMatrix());
  mesh.updateMatrixWorld(true);
  return mesh;
}
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const load = module => vite.ssrLoadModule(`/src/experiments/${id}/${module}.ts`);
  const { buildFlexLeadCurve, LEAD_SEGMENTS, buildCurrentLoop } = await load('topology');
  const { FlexLead } = await load('flex-lead');
  const wires = ['a', 'd'].map(side => {
    const mesh = meshFromNode('coil_flex_' + side);
    const neutral = buildFlexLeadCurve(side, 0);
    const length = neutral.getLengths(600).at(-1);
    const original = mesh.geometry.getAttribute('position');
    const point = new T.Vector3();
    const centers = neutral.getPoints(LEAD_SEGMENTS);
    const ring = centers.map(() => []);
    // Every vertex belongs to one of the CAD sweep rings. Split UV seams or
    // hard end caps may duplicate a vertex, so don't assume a fixed stride.
    for (let i = 0; i < original.count; i++) {
      point.fromBufferAttribute(original, i).applyMatrix4(mesh.matrixWorld);
      const distances = centers.map(c => point.distanceTo(c));
      const nearest = Math.min(...distances);
      assert.ok(Math.abs(nearest - 0.00072) < 0.00001, 'wire jacket / CAD mismatch');
      ring[distances.indexOf(nearest)].push(i);
    }
    assert.ok(ring.every(vertices => vertices.length >= 12));
    const lead = new FlexLead(mesh, side);
    const rest = mesh.geometry.getAttribute('position').array.slice();
    return { mesh, side, length, lead, rest, ring, point };
  });

  // The optimizer can combine black static cables. Resolve their vertices by
  // material, then compare *all* static CAD sweep rings to the current curves.
  const vertices = match => nodes
    .filter(n => n.listParents().some(parent => parent.getName?.() === 'realistic_wiring'))
    .filter(n => match(n.getName(), n.getMesh()?.listPrimitives()[0]?.getMaterial()?.getName()))
    .flatMap(node => {
      const mesh = meshFromNode(node.getName());
      const pos = mesh.geometry.getAttribute('position');
      return Array.from({length: pos.count}, (_, i) =>
        new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
    });
  const red = vertices((_, mat) => mat?.startsWith('wire_insulation_red'));
  const black = vertices((_, mat) => mat?.startsWith('wire_insulation_black'));
  const crimps = vertices(name => name.endsWith('_crimps'));
  const distance = (p, points) => Math.sqrt(points.reduce((d, q) => Math.min(d, p.distanceToSquared(q)), Infinity));
  const cables = buildCurrentLoop('realistic', 0).curves.filter(c => c.isCubicBezierCurve3);
  assert.equal(cables.length, 10);
  let staticSamples = 0;
  for (const [parts, segments, jacket] of [
    [cables.slice(0, 3), [20, 20, 16], red],
    [cables.slice(5, 8), [18, 14, 20], black],
    [cables.slice(8), [22, 22], black],
  ]) {
    for (const p of [parts[0].v0, parts.at(-1).v3]) {
      assert.ok(distance(p, crimps) < 0.0018, 'missing crimp on cable end');
    }
    for (const [i, c] of parts.entries()) {
      for (const center of c.getPoints(segments[i])) {
        assert.ok(Math.abs(distance(center, jacket) - 0.00112) < 0.000035, 'off-wire current arrow path');
        staticSamples++;
      }
    }
  }
  let maxLengthChange = 0;
  let minDistance = Infinity;
  let maxRingError = 0;
  let minCapGap = Infinity;
  for (let degree = -22; degree <= 202; degree++) {
    const theta = degree * Math.PI / 180;
    const curves = wires.map(({ mesh, side, length, lead, ring, point }) => {
      const c = buildFlexLeadCurve(side, theta);
      const sign = side === 'a' ? -1 : 1;
      const socket = new T.Vector3(-0.042 + sign * 0.010, 0.0305, 0.0306);
      const tip = new T.Vector3(sign * 0.004, 0, 0.033).applyAxisAngle(new T.Vector3(0, 0, 1), -theta)
        .add(new T.Vector3(-0.042, 0.054, 0));
      assert.ok(socket.distanceTo(c.v0) < 1e-8 && tip.distanceTo(c.v3) < 1e-8);
      maxLengthChange = Math.max(maxLengthChange, Math.abs(c.getLengths(600).at(-1) - length));
      lead.update(theta);
      const pos = mesh.geometry.getAttribute('position');
      // Check the actual animated mesh at both plugs as well as along the span.
      for (const indices of ring) {
        for (const i of indices) {
          point.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
          assert.ok(Number.isFinite(point.length()));
          if (indices === ring[0] || indices === ring.at(-1)) {
            const center = indices === ring[0] ? socket : tip;
            maxRingError = Math.max(maxRingError, Math.abs(point.distanceTo(center) - 0.00072));
          }
          // Cylinder envelopes of the fluted nut and narrower brass stud.
          const radius = Math.hypot(point.x - socket.x, point.z - 0.037);
          const nut = Math.hypot(Math.max(0, radius - 0.00425), Math.max(0, point.y - 0.03265));
          const stud = Math.hypot(Math.max(0, radius - 0.0018), Math.max(0, point.y - 0.0332));
          minCapGap = Math.min(minCapGap, nut, stud);
        }
      }
      return c.getPoints(180);
    });
    for (const a of curves[0]) for (const d of curves[1]) {
      minDistance = Math.min(minDistance, a.distanceToSquared(d));
    }

    for (const mode of ['realistic', 'schematic']) {
      const path = buildCurrentLoop(mode, theta).curves;
      for (let i = 1; i < path.length; i++) {
        assert.ok(path[i - 1].getPoint(1).distanceTo(path[i].getPoint(0)) < 1e-8, 'break in ' + mode);
      }
    }
  }
  for (const { lead, rest, mesh } of wires) {
    lead.update(0);
    assert.deepEqual(mesh.geometry.getAttribute('position').array, rest, 'wire did not return to rest');
  }
  const mm = value => +(value * 1000).toFixed(5);
  const sampledGap = Math.sqrt(minDistance) - 2 * 0.00072;
  console.log({ file, staticSamples, degrees: [-22, 202], stepDeg: 1, leadLengthsMm: wires.map(w => mm(w.length)),
    maxLengthChangeMm: mm(maxLengthChange), minSampledJacketGapMm: mm(sampledGap),
    minVertexToNutEnvelopeMm: mm(minCapGap), maxEndpointRingErrorMm: mm(maxRingError) });
  assert.ok(maxLengthChange < 0.00001);
  assert.ok(sampledGap > 0.001);
  assert.ok(minCapGap > 0.0005);
  assert.ok(maxRingError < 0.00001);
} finally {
  await vite.close();
}
