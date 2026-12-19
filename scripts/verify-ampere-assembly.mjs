// Check seating in CAD at both polarities and the full travel of the rolling rod
// and sliding contact. This creates a temporary Sculta file, never a new GLB.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Matrix4, Vector3 } from 'three';
import { assembleSculta } from '../assets/pipeline/assemble-sculta.mjs';
import { resolveExperimentContext, ROOT } from '../assets/pipeline/cli-args.mjs';

const ctx = resolveExperimentContext(['--exp', 'ampere-force']);
const cad = readFileSync(assembleSculta(ctx), 'utf8');
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const temp = mkdtempSync(join(tmpdir(), 'ampere-fit-'));
try {
  const { AMPERE_DIMENSIONS: D, CHANGEOVER, withdrawal, turnAngle, buildRealisticCurrentLoop,
    buildSchematicCurrentLoop, s2t } = await vite.ssrLoadModule('/src/experiments/ampere-force/topology.ts');

  // A unit length tangent line at the endpoints can miss wildly different
  // curves. Compare every cubic control point directly, including interior ones.
  const leadNames = ['wire_bat_to_sw', 'wire_sw_to_rh', 'wire_rh_to_rail_a', 'wire_rail_b_to_bat'];
  const controls = leadNames.flatMap(id => {
    const body = cad.split(id + ' = tube(')[1].split('r=_r_wire')[0];
    return Array.from(body.matchAll(/bezier\(\[(.*?)\]/g), ([, coords]) =>
      Array.from(coords.matchAll(/\((.*?)\)/g), ([, xyz]) => s2t(...xyz.split(',').map(Number))));
  });
  assert.equal(controls.length, 10);
  for (const reversed of [false, true]) {
    for (const rod of [D.rodMinOffsetMm, 0, D.rodMaxOffsetMm]) {
      for (const wiper of [-D.wiperHalfTravelMm, 0, D.wiperHalfTravelMm]) {
        const xRod = D.xRod0 + rod;
        const xWiper = D.xRhC + wiper;
        const real = buildRealisticCurrentLoop(xRod, xWiper, reversed);
        const diagram = buildSchematicCurrentLoop(xRod, xWiper);
        const cubics = real.curves.filter(c => c.isCubicBezierCurve3);
        assert.deepEqual(cubics.map(c => [c.v0, c.v1, c.v2, c.v3]), controls);
        for (const path of [real, diagram]) {
          for (let i = 0; i < path.curves.length; i++) {
            const end = path.curves[i].getPoint(1);
            const next = path.curves[(i + 1) % path.curves.length].getPoint(0);
            assert(end.distanceTo(next) < 1e-9, 'Discontinuous current overlay');
          }
          assert(path.curves.some(c =>
            c.getPoint(0).equals(s2t(xRod, D.yRailA, D.zRod)) &&
            c.getPoint(1).equals(s2t(xRod, D.yRailB, D.zRod))));
        }
      }
    }
  }

  // Meshopt can combine three red leads into one primitive. Verify the
  // actual compressed vertices in world coordinates, independent of ordering.
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const glb = await io.read(ctx.publicModelGlb);
  const nodes = glb.getRoot().listNodes();
  const vertices = name => {
    const node = nodes.find(n => n.getName() === name);
    assert(node, name + ' is missing');
    const world = new Matrix4().fromArray(node.getWorldMatrix());
    return node.getMesh().listPrimitives().flatMap(primitive => {
      const attr = primitive.getAttribute('POSITION');
      return Array.from({ length: attr.getCount() }, (_, i) =>
        new Vector3().fromArray(attr.getElement(i, [])).applyMatrix4(world));
    });
  };
  const points = leadNames.map(id => nodes.some(n => n.getName() === id) ? vertices(id) : []);
  const red = points.slice(0, 3).flat();
  const black = points[3];
  const rings = [...cad.matchAll(/bezier\(\[.*?\], segs=(\d+)\)/g)].map(m => Number(m[1]));
  const curves = buildRealisticCurrentLoop(D.xRod0, D.xRhC).curves.filter(c => c.isCubicBezierCurve3);
  assert.equal(rings.length, curves.length);
  const nearest = (p, cloud) => Math.sqrt(cloud.reduce((d, q) => Math.min(d, p.distanceToSquared(q)), Infinity));
  let error = 0;
  for (const [i, c] of curves.entries()) {
    for (const p of c.getPoints(rings[i])) {
      error = Math.max(error, Math.abs(nearest(p, i >= 8 ? black : red) * 1000 - 1.12));
    }
  }
  assert(error < 0.04, 'GLB lead radius error in mm: ' + error);
  const springs = vertices('battery_outer_leaves');
  const strips = vertices('battery_output_straps');
  const dx = p => p.x * 1000 - D.xBatC;
  for (const side of [-1, 1]) {
    const inner = Math.min(...springs.filter(p => dx(p) * side > 0).map(p => dx(p) * side));
    for (const flip of [1, -1]) {
      const outer = Math.max(...strips.map(p => dx(p) * side * flip));
      assert(Math.abs(inner - outer) < 0.03, 'GLB has an open output spring');
    }
  }
  console.log('Ampere GLB: maximum lead radius error ' + error.toFixed(4) + ' mm, both spring contacts seated.');

  // During actual rotation the cartridge must stay above fixed terminals.
  // The magnet exits past the outermost rail feet and rotates above the base.
  for (let i = 0; i <= 1000; i++) {
    const t = i / 1000;
    if (turnAngle(t) > 0 && turnAngle(t) < Math.PI) {
      assert.equal(withdrawal(t), 1);
      assert(D.zBoard + 3.5 + CHANGEOVER.batteryLiftMm > D.zBoard + 6.5 + 14.2);
      assert(-24 - CHANGEOVER.magnetTravelMm < -81 - 4);
      assert(D.zMagMid + CHANGEOVER.magnetLiftMm - Math.hypot(25.1, 16.6) > D.zSub);
    } else {
      assert(31 + CHANGEOVER.magnetLiftMm * withdrawal(t) < D.zRod - D.rRod - 0.1);
    }
  }

  let fixture = cad + '\n';
  const expected = new Map();
  const query = (a, b, fit = 'CONTACT') => {
    const pair = a + ', ' + b;
    fixture += 'clearance(' + pair + ')\n';
    expected.set(pair, fit);
  };
  // Check the individual cuffs, not just the combined eight-piece mesh.
  // The compressed jacket ends intentionally seat inside the rolled barrels.
  const lugs = cad.split('wire_crimps = union([')[1].split('])')[0].trim().split(/,\s*\n\s*/);
  const seats = ['battery_outer_posts', 'switch_contacts', 'switch_contacts', 'rheostat_slide_rod',
    'rheostat_slide_rod', 'rail_binding_posts', 'rail_binding_posts', 'battery_outer_posts'];
  assert.equal(lugs.length, 8);
  lugs.forEach((expr, i) => {
    const name = 'probe_lug_' + i;
    fixture += name + ' = ' + expr + '\n';
    query(name, leadNames[Math.floor(i / 2)], 'SEATED');
    query(name, seats[i], 'SEATED');
  });
  const reverse = ' | move(-x_bat_c, -y_bat_c, 0) | rot(0, 0, 180) | move(x_bat_c, y_bat_c, 0)';
  for (const sign of ['neg', 'pos']) {
    const plate = 'schem_battery_' + sign;
    fixture += 'rev_' + plate + ' = ' + plate + reverse + '\n';
    query(plate, 'schem_wires', 'SEATED');
    query('rev_' + plate, 'schem_wires', 'SEATED');
  }
  for (const [suffix, dir] of [['left', -1], ['right', 1]]) {
    const strip = 'strip_' + suffix;
    const cut = ' | cut(box(60, 60, 60, at=(x_bat_c - 30 * ' + dir + ', y_bat_c, 30)))';
    fixture += strip + ' = battery_output_straps' + cut + '\n';
    fixture += 'rev_' + strip + ' = ' + strip + reverse + '\n';
    query(strip, 'battery_series_contacts');
    query(strip, 'battery_outer_leaves');
    query('rev_' + strip, 'battery_outer_leaves');

    const rodX = dir < 0 ? D.rodMinOffsetMm : D.rodMaxOffsetMm;
    fixture += 'rod_' + suffix + ' = conductor_rod_body | move(' + rodX + ', 0, 0)\n';
    fixture += 'shoe_' + suffix + ' = rheostat_wiper_shoe | move(' + dir * D.wiperHalfTravelMm + ', 0, 0)\n';
    query('rod_' + suffix, 'metal_rails');
    query('rod_' + suffix, 'rail_insulators_and_stops');
    query('shoe_' + suffix, 'rheostat_winding');
    query('shoe_' + suffix, 'rheostat_slide_rod');
    query('shoe_' + suffix, 'rheostat_posts', 'CLEAR');
  }
  query('strip_left', 'strip_right', 'CLEAR');
  const filename = join(temp, 'probes.sculta');
  writeFileSync(filename, fixture);
  const output = execFileSync(process.execPath, [
    join(ROOT, 'node_modules/sculta-3d/bin/sculta.mjs'), 'eval', '--strict', '--scene', filename,
  ], { encoding: 'utf8' });
  const actual = new Map(Array.from(output.matchAll(/^query: clearance\((.*?)\): (\w+)/gm),
    ([, pair, status]) => [pair, status]));
  for (const [pair, fit] of expected) {
    const measured = actual.get(pair);
    if (fit === 'SEATED') assert(['CONTACT', 'INTERSECTING'].includes(measured), pair + ' ' + measured);
    else assert.equal(measured, fit, pair);
  }
  console.log('Ampere: %d CAD fit checks, 10 matching cable curves, 18 current path poses passed.', expected.size);
} finally {
  rmSync(temp, { recursive: true, force: true });
  await vite.close();
}
