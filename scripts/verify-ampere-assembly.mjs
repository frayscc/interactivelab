// Check seating in CAD at both polarities and the full travel of the rolling rod
// and sliding contact. Use --sculta to test the unbaked asset during CAD work.
// By default verify the deployed GLB including the two-sided cell sleeves.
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
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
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
  assert.equal(controls.length, 9);
  const { AmpereForcePhysics } = await vite.ssrLoadModule('/src/experiments/ampere-force/physics.ts');
  for (const reversed of [false, true]) {
    const state = new AmpereForcePhysics();
    if (reversed) state.toggleCurrentPolarity();
    for (let i = 0; i < 30; i++) state.update(1 / 60);
    assert.equal(state.batteryFlipT, Number(reversed));
    const forward = state.currentAmp > 0;
    assert.equal(forward, !reversed);
    for (const rod of [D.rodMinOffsetMm, 0, D.rodMaxOffsetMm]) {
      for (const wiper of [-D.wiperHalfTravelMm, 0, D.wiperHalfTravelMm]) {
        const xRod = D.xRod0 + rod;
        const xWiper = D.xRhC + wiper;
        const real = buildRealisticCurrentLoop(xRod, xWiper);
        const diagram = buildSchematicCurrentLoop(xRod, xWiper);
        const cubics = real.curves.filter(c => c.isCubicBezierCurve3);
        assert.equal(cubics.length, controls.length + 2);
        assert.deepEqual(cubics.slice(0, controls.length).map(c => [c.v0, c.v1, c.v2, c.v3]), controls);
        const tab = x => s2t(x, D.yBatC - 22.3, D.zBoard + 9.4);
        const points = real.curves.map(c => c.getPoint(0));
        if (!forward) points.reverse();
        // Follow conventional current from the actual positive tab, through
        // the rod, back to the other tab and the rear bridge, in that order.
        const source = tab(forward ? D.xBatPostR : D.xBatPostL);
        const start = points.findIndex(p => p.equals(source));
        assert(start >= 0);
        const ordered = [...points.slice(start), ...points.slice(0, start)];
        let index = 0;
        for (const point of [
          s2t(xRod, forward ? D.yRailA : D.yRailB, D.zRod),
          s2t(xRod, forward ? D.yRailB : D.yRailA, D.zRod),
          tab(forward ? D.xBatPostL : D.xBatPostR),
          s2t(D.xBatPostL, D.yBatC + 19.2, D.zBatCenter),
        ]) {
          const next = ordered.findIndex(p => p.equals(point));
          assert(next > index, 'Incorrect signed current path at ' + point.toArray());
          index = next;
        }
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
  const raw = process.argv.includes('--sculta');
  const glb = await io.read(raw ? ctx.scultaGlb : ctx.publicModelGlb);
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
  assert.equal(rings.length + 2, curves.length);
  const nearest = (p, cloud) => Math.sqrt(cloud.reduce((d, q) => Math.min(d, p.distanceToSquared(q)), Infinity));
  let error = 0;
  const checkJacket = (curve, count, cloud, radius) => {
    for (const p of curve.getPoints(count)) {
      error = Math.max(error, Math.abs(nearest(p, cloud) * 1000 - radius));
    }
  };
  for (const [i, n] of rings.entries()) {
    checkJacket(curves[i], n, i >= rings.length - 2 ? black : red, 1.12);
  }
  checkJacket(curves.at(-2), 16, vertices('battery_pigtail_black'), 1.05);
  checkJacket(curves.at(-1), 16, vertices('battery_pigtail_red'), 1.05);
  assert(error < 0.04, 'GLB lead radius error in mm: ' + error);

  // Verify that the GLB still has its physical CAD pivot. The entire swept
  // radial envelope of the lifted pair must clear the top of the end plates.
  const cells = nodes.find(n => n.getName() === 'battery_polarity_unit');
  const pivot = new Vector3().fromArray(cells.getWorldTranslation());
  assert(pivot.distanceTo(s2t(D.xBatC, D.yBatC, D.zBatCenter)) < 0.00001);
  const moving = ['battery_cell_left_body', 'battery_cell_right_body', 'battery_cells_metal_ends',
    'battery_neg_springs', 'battery_contact_buttons'];
  for (const name of moving) assert.equal(nodes.find(n => n.getName() === name)?.getParentNode(), cells, name);
  for (const name of ['battery_holder', 'battery_pigtail_red', 'battery_pigtail_black', 'battery_crimps']) {
    assert.equal(nodes.find(n => n.getName() === name)?.getParentNode()?.getName(), 'realistic_battery', name);
  }
  // Check the visible crown of each jacket at both rotational stops. The
  // print center (u=0.5) must face up in each pose, on the correct side.
  if (!raw) {
    for (const [name, x] of [[moving[0], D.xBatPostL], [moving[1], D.xBatPostR]]) {
      const shell = nodes.find(n => n.getName() === name).getMesh().listPrimitives()[0];
      const uv = shell.getAttribute('TEXCOORD_0');
      const points = vertices(name);
      for (const sign of [1, -1]) {
        const crown = D.zBatCenter + sign * 5.75;
        const endpoints = new Set();
        points.forEach((p, i) => {
          if (Math.abs(p.y * 1000 - crown) > 0.015 || Math.abs(p.x * 1000 - x) > 0.015) return;
          const [u, v] = uv.getElement(i, []);
          if (Math.abs(u - 0.5) < 0.005) endpoints.add(Math.round(v));
        });
        assert.deepEqual(endpoints, new Set([0, 1]), name + ' missing print on side ' + sign);
      }
    }
  }
  const radius = Math.max(...moving.flatMap(vertices).map(p => Math.hypot(p.x - pivot.x, p.y - pivot.y)));
  const clearance = (pivot.y - radius) * 1000 + CHANGEOVER.batteryLiftMm - (D.zBatCenter + 4.3);
  assert(clearance > 1.5, 'Cell assembly swept clearance ' + clearance + ' mm');
  console.log('Ampere GLB: maximum lead radius error ' + error.toFixed(4) + ' mm, lifted pair clearance ' +
    clearance.toFixed(3) + ' mm.');

  // The magnet exits past the outermost rail feet and rotates above the base.
  for (let i = 0; i <= 1000; i++) {
    const t = i / 1000;
    if (turnAngle(t) > 0 && turnAngle(t) < Math.PI) {
      assert.equal(withdrawal(t), 1);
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
  const cuffs = name => cad.split(name + ' = union([')[1].split('])')[0].trim().split(/,\s*\n\s*/);
  const [left, right] = cuffs('battery_crimps');
  const lugs = [right, ...cuffs('wire_crimps'), left];
  const seats = ['battery_posts_brass', 'switch_contacts', 'switch_contacts', 'rheostat_slide_rod',
    'rheostat_slide_rod', 'rail_binding_posts', 'rail_binding_posts', 'battery_posts_brass'];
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
  // The front pads are independent. Check every individual spring and
  // positive-end contact against the appropriate brass plate in both poses.
  const roll = ' | move(-x_bat_c, 0, -_bat_pz) | rot(0, 180, 0) | move(x_bat_c, 0, _bat_pz)';
  fixture += 'pad_red = union([_bat_red_plate, _bat_red_lug])\n';
  fixture += 'pad_black = union([_bat_black_plate, _bat_black_lug])\n';
  fixture += 'bridge = _bat_bridge\n';
  fixture += 'rear_spring = _spring_series_l\nfront_spring = _spring_out_r\n';
  for (const color of ['red', 'black']) {
    query('battery_pigtail_' + color, 'pad_' + color);
    query('battery_pigtail_' + color, 'battery_posts_brass', 'SEATED');
    query('pad_' + color, 'bridge', 'CLEAR');
  }
  query('pad_black', 'pad_red', 'CLEAR');
  for (const [end, sign] of [['front', 1], ['rear', -1]]) {
    fixture += end + '_button = battery_contact_buttons | cut(box(60, 60, 60, at=(x_bat_c, y_bat_c + ' +
      sign * 30 + ', 30)))\n';
    for (const part of ['spring', 'button']) {
      const name = end + '_' + part;
      const initial = part === 'spring' ? 'pad_black' : 'pad_red';
      const reversed = part === 'spring' ? 'pad_red' : 'pad_black';
      fixture += 'rev_' + name + ' = ' + name + roll + '\n';
      query(name, 'battery_cells_metal_ends');
      query(name, end === 'front' ? initial : 'bridge');
      query('rev_' + name, end === 'front' ? reversed : 'bridge');
      query('rev_' + name, 'battery_holder', 'CLEAR');
    }
  }
  fixture += 'rev_cell_ends = battery_cells_metal_ends' + roll + '\n';
  query('rev_cell_ends', 'battery_holder', 'CLEAR');
  for (const [suffix, dir] of [['left', -1], ['right', 1]]) {
    const rodX = dir < 0 ? D.rodMinOffsetMm : D.rodMaxOffsetMm;
    fixture += 'rod_' + suffix + ' = conductor_rod_body | move(' + rodX + ', 0, 0)\n';
    fixture += 'shoe_' + suffix + ' = rheostat_wiper_shoe | move(' + dir * D.wiperHalfTravelMm + ', 0, 0)\n';
    query('rod_' + suffix, 'metal_rails');
    query('rod_' + suffix, 'rail_insulators_and_stops');
    query('shoe_' + suffix, 'rheostat_winding');
    query('shoe_' + suffix, 'rheostat_slide_rod');
    query('shoe_' + suffix, 'rheostat_posts', 'CLEAR');
  }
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
  console.log('Ampere: %d CAD fit checks, 11 matching cable curves, 18 current path poses passed.', expected.size);
} finally {
  rmSync(temp, { recursive: true, force: true });
  await vite.close();
}
