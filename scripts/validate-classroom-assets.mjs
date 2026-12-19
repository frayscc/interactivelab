// Read-only by default. Run "node scripts/validate-classroom-assets.mjs --write"
// to refresh the compact report after changing the shipped assets.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import validator from 'gltf-validator';
import { assembleSculta } from '../assets/pipeline/assemble-sculta.mjs';
import { ROOT, resolveExperimentContext } from '../assets/pipeline/cli-args.mjs';

process.chdir(ROOT);
const sha = b => createHash('sha256').update(b).digest('hex');
const sculta = (...args) => execFileSync(process.execPath,
  ['node_modules/sculta-3d/bin/sculta.mjs', ...args], { encoding: 'utf8' });

function checkCad(id, path) {
  const src = readFileSync(path, 'utf8');
  // No --out, --draw or --render. Keep the existing artist files untouched.
  const output = sculta('eval', '--strict', '--scene', path);
  const parts = Number(output.match(/^OK .*parts=(\d+) unit=mm/m)?.[1]);
  assert.ok(parts > 0, path);
  assert.equal(output.match(/WT=ok NM=0 B=0/g)?.length, parts, path);
  const declared = src.match(/^\s*clearance\(/gm)?.length;
  const queries = [...output.matchAll(/^query: clearance\((.*?)\): (\w+)/gm)];
  assert.ok(queries.length && queries.length === declared, path);
  // Electrical contacts intentionally touch at rest. Other checks must be clear.
  const contacts = [];
  for (const [, pair, result] of queries) {
    if (result === 'CONTACT') contacts.push(pair);
    else assert.equal(result, 'CLEAR', id + ' ' + pair);
  }
  const frontTabs = ['battery_pigtail_red, battery_series_contacts', 'battery_pigtail_black, battery_series_contacts'];
  const rotorContacts = [
    'switch_blade, switch_contacts', 'bearing_forks, bearing_stands',
    'collector_pins, coil_winding', 'track_e, brush_a', 'track_f, brush_b',
  ];
  const fieldContacts = [...frontTabs, 'battery_contact_buttons, battery_series_contacts'];
  const expected = {
    'oersted': fieldContacts,
    'led-polarity': fieldContacts,
    'potentiometer': [
      'cassette_jack, cassette_socket', 'audio_button, audio_button_ring', 'cassette_hinge_knuckles, cassette_case',
      'cassette_left_hub, cassette_left_pack', 'cassette_right_hub, cassette_right_pack',
      'cassette_right_pack, cassette_tape', 'cassette_guides, cassette_tape',
      'pot_contacts, pot_track', 'pot_contacts, pot_slip',
    ],
    'resistance-box': ['kilo', 'hundred', 'ten', 'unit'].map(key => key + '_brush, ' + key + '_pads'),
    'fuel-gauge': ['sender_brush, sender_track'],
    'solenoid-field': [...fieldContacts, 'winding, axis_body'],
    'ampere-rule': [...fieldContacts, 'winding, axis_body'],
    'joule-current': ['switch_blade, switch_contacts'],
    'joule-resistance': ['switch_blade, switch_contacts'],
    'loudspeaker': [
      'cassette_jack, cassette_socket', 'audio_button, audio_button_ring', 'cassette_hinge_knuckles, cassette_case',
      'cassette_left_hub, cassette_left_pack', 'cassette_right_hub, cassette_right_pack',
      'cassette_right_pack, cassette_tape', 'cassette_guides, cassette_tape',
      'cassette_plug, patch_line', 'patch_connector, patch_line',
    ],
    'dc-motor': [...rotorContacts, ...frontTabs],
    'ac-generator': [...rotorContacts, 'crank_coupler, coil_shaft', 'lamp_centre_contact, lamp_green_bulb'],
    'electromagnetic-induction': ['switch_blade, switch_contacts'],
    'ampere-force': ['conductor_rod_body, metal_rails', 'switch_blade, switch_contacts', ...frontTabs, 'battery_contact_buttons, battery_series_contacts'],
    'coil-in-magnetic-field': ['switch_blade, switch_contacts', ...frontTabs, 'bearing_forks, bearing_stands'],
    'electric-bell': ['contact_screw, contact_pad'],
    'electromagnetic-relay': ['moving_contact_silver, contact_a_silver'],
  };
  assert.deepEqual(contacts, expected[id] ?? [], id);
  return { sha256: sha(src), watertightParts: parts, clearanceChecks: queries.length, contacts };
}

// Walk the *shipped* hierarchy. The optimizer can coalesce many CAD parts
// into a single mesh. Checking only pre-join names would miss moving solder
// joints, the deforming surround, the crank, or the second collector track.
function checkReceivers(path, field) {
  const bytes = readFileSync(path);
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const excluded = new Set(field.excluded);
  const received = new Set(field.meshes.map(([name]) => name));
  function visit(index, moving = false) {
    const node = gltf.nodes[index];
    const dynamic = moving || /^(moving_|switch_lever|schem|magnet_assembly|conductor_rod|rheostat_wiper|battery_polarity_unit|reset_spring|lamp_\w+_bulb|bearing_forks|shared_glass)/.test(node.name);
    if (node.mesh != null) {
      assert.equal(excluded.has(node.name), dynamic, path + ' / ' + node.name);
      assert.equal(received.has(node.name.replaceAll('.', '')), !dynamic, path + ' / ' + node.name);
    }
    for (const child of node.children ?? []) visit(child, dynamic);
  }
  for (const root of gltf.scenes[gltf.scene ?? 0].nodes) visit(root);
}

async function checkGlb(path, expectedNames) {
  const bytes = readFileSync(path);
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.numErrors + issues.numWarnings, 0,
    JSON.stringify(issues.messages.filter(m => m.severity <= 1)));
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const nodes = new Set(gltf.nodes.map(n => n.name));
  for (const name of expectedNames) assert.ok(nodes.has(name), path + ' missing ' + name);
  assert.ok(gltf.extensionsUsed.includes('EXT_meshopt_compression'), path);
  if (path.endsWith('-hand.glb')) {
    assert(gltf.meshes[0].primitives.every(p => p.attributes.COLOR_0 != null && p.targets.length === 10));
  }
  assert.ok(gltf.images.length && gltf.images.every(i => i.mimeType === 'image/webp'), path);
  const counts = gltf.meshes.map(mesh => mesh.primitives.reduce((sum, primitive) => {
    assert.equal(primitive.mode ?? 4, 4, path);
    const accessor = gltf.accessors[primitive.indices ?? primitive.attributes.POSITION];
    return sum + accessor.count / 3;
  }, 0));
  // Mirror optimize-glb's unique mesh budget and count instanced copies separately.
  const triangles = counts.reduce((a, b) => a + b, 0);
  const instanced = gltf.nodes.reduce((sum, n) => sum + (n.mesh == null ? 0 : counts[n.mesh]), 0);
  assert.ok(bytes.length <= 3500000 && instanced <= 80000, path);
  return {
    path, sha256: sha(bytes), bytes: bytes.length, triangles, trianglesWithInstances: instanced,
    belowTargetRange: bytes.length < 1000000 || triangles < 30000,
    preservedNodes: expectedNames.length, webpImages: gltf.images?.length ?? 0,
    materials: gltf.materials.length, normalMapped: gltf.materials.filter(m => m.normalTexture).length,
    errors: issues.numErrors, warnings: issues.numWarnings,
  };
}

const report = { sculta: sculta('--version').trim(), validator: validator.version(), experiments: {} };
for (const id of readdirSync('assets/experiments').sort()) {
  const root = 'assets/experiments/' + id;
  if (!existsSync(root + '/model.sculta')) continue;
  const cad = checkCad(id, assembleSculta(resolveExperimentContext(['--exp', id])));
  const names = JSON.parse(readFileSync(root + '/preserve-nodes.json', 'utf8'));
  const paths = ['public/models/' + id + '.glb'];
  if (id === 'electric-bell') paths.push('public/models/electric-bell/preview.glb');
  const models = await Promise.all(paths.map(path => checkGlb(path, names)));
  if (id === 'ampere-rule') {
    models.push(await checkGlb('public/models/ampere-rule-hand.glb', ['moving_right_hand']));
    assert(models.reduce((n, m) => n + m.trianglesWithInstances, 0) <= 80000, id);
    assert(models.reduce((n, m) => n + m.bytes, 0) <= 3500000, id);
  }
  report.experiments[id] = { cad, models };
  const manifest = 'docs/instruments/' + id + '-light.json';
  if (id !== 'electric-bell') {
    const field = JSON.parse(readFileSync(manifest,'utf8'));
    const payload = readFileSync('public/models/' + id + '-light.bin');
    assert.equal(field.sha256, sha(payload), 'Light field payload ' + id);
    assert.equal(field.glb, models[0].sha256, 'Rebake light field ' + id);
    assert.deepEqual(field.meshes, JSON.parse(payload.subarray(4,4+payload.readUInt32LE(0))), id);
    checkReceivers(paths[0], field);
    if (names.includes('switch_lever')) {
      assert(field.excluded.includes('switch_blade') && field.excluded.includes('switch_handle'));
    }
    if (id === 'coil-in-magnetic-field') {
      for (const part of ['coil_winding', 'coil_insulators', 'bearing_forks']) {
        assert.ok(field.excluded.includes(part), 'Static shadow on ' + part);
      }
    }
    const meshNames = field.meshes.map(([name])=>name);
    assert(meshNames.includes('base_board') && !meshNames.some(n=>n.startsWith('schem')));
    for (const n of field.excluded) assert(!meshNames.includes(n.replaceAll('.','')), n);
    report.experiments[id].staticReceivers = meshNames.length;
  }
  console.log(id, cad.watertightParts, 'watertight parts,', cad.clearanceChecks, 'clearance checks');
  for (const model of models) {
    console.log(' ', model.path, model.bytes, 'bytes,', model.triangles, 'triangles, 0E / 0W',
      model.belowTargetRange ? '(below target range)' : '');
  }
}
assert.ok(Object.keys(report.experiments).length > 0);

const ground = JSON.parse(readFileSync('docs/classroom/ground-ao.json', 'utf8'));
assert.deepEqual(Object.keys(ground.experiments).sort(), Object.keys(report.experiments).filter(id => id !== 'electric-bell'));
assert.deepEqual(ground.occluders, ['base_board', 'base_feet']);
assert.deepEqual(ground.centerThree, [0, -0.0036, 0]);
assert.equal(ground.spanMeters, 0.38);
for (const [id, record] of Object.entries(ground.experiments)) {
  const png = readFileSync('public/models/' + id + '-ground.png');
  assert.equal(record.sourceSha256, report.experiments[id].cad.sha256, id + ' CAD changed, rebake AO');
  assert.equal(sha(png), record.sha256, id + ' ground image changed');
  const { data, info } = await sharp(png).extractChannel('red').raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [512, 512]);
  const at = (x, z) => data[Math.floor(512 * (0.5 + x / 380)) + 512 * Math.floor(512 * (0.5 + z / 380))];
  const [halfX, halfZ] = record.xyzBoundsBlenderMm.base_board[1];
  assert.ok(at(0, 0) < 15);
  for (const sign of [-1, 1]) {
    assert.ok(at(sign * (halfX - 8), 0) < 45 && at(sign * (halfX + 8), 0) > 160, id);
    assert.ok(at(0, sign * (halfZ - 8)) < 45 && at(0, sign * (halfZ + 8)) > 160, id);
  }
  console.log(id, 'table visibility matched the static board');
}
if (process.argv.includes('--write')) {
  const folder = process.env.LAB_OUTPUT || 'docs/classroom/';
  mkdirSync(folder, { recursive: true });
  writeFileSync(folder + 'asset-checks.json', JSON.stringify(report, null, 2) + '\n');
}
