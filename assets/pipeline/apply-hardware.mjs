// The E build ships a low-resolution GLB and its full-resolution WebP patch.
// Resolve the patch at build time for the other instruments. They never fetch
// the bell model, its lighting or its textures in the browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { copyToDocument } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const source = new URL('../../public/models/electric-bell/', import.meta.url);
const canonical = (name) => name.replace(/\.\d+$/, '');
const catalogOf = (doc) =>
  new Map(
    doc
      .getRoot()
      .listMaterials()
      .map((m) => [canonical(m.getName()), m]),
  );
const gltfIO = () =>
  new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

// Match only surfaces with the same UV convention and alloy or polymer.
// The bell's wood includes traces around specific mounting holes and its
// nameplate, so preserve each board's own bake, including its static AO.
const hardware = new Set([
  'battery_left_mat',
  'battery_right_mat',
  'stamped_nickel',
  'nickel_steel',
  'machined_brass',
  'knurled_brass',
  'phosphor_bronze',
  'silver_contact',
  'machined_steel',
  'polished_chrome',
  'soft_iron',
  'blued_spring_steel',
  'bakelite_black',
  'crimson_bakelite',
  'matte_rubber',
  'wire_insulation_red',
  'wire_insulation_black',
]);

async function readFinishes() {
  await MeshoptDecoder.ready;
  const io = gltfIO();
  const [preview, patch] = await Promise.all([
    readFile(new URL('preview.glb', source)),
    readFile(new URL('materials.bin', source)),
  ]);
  const raw = await io.binaryToJSON(preview);
  const doc = await io.readJSON(raw);
  const images = doc.getRoot().listTextures();
  let at = 4 + patch.readUInt32LE(0);
  const records = JSON.parse(patch.subarray(4, at));
  const applied = new Set();
  for (const [i, type, length] of records) {
    // The patch is indexed by glTF texture, glTF Transform by image.
    const slot = raw.json.textures[i];
    assert.equal(slot?.name, 'delivery-' + i);
    const index = slot.extensions.EXT_texture_webp.source;
    const image = images[index];
    assert.equal(image.getName(), raw.json.images[index].name);
    assert.ok(!applied.has(index) && Number.isSafeInteger(length) && length > 0);
    assert.equal(type, 'image/webp');
    const data = patch.subarray(at, at + length);
    assert.equal(data.toString('ascii', 8, 12), 'WEBP');
    image.setImage(data).setMimeType(type);
    applied.add(index);
    at += length;
  }
  assert.equal(at, patch.length);
  assert.equal(applied.size, images.length);
  return doc;
}

function selectFinish(catalog, material, part) {
  // These are the bell's compact binding posts, grouped with the power supply.
  if (part.startsWith('battery_posts_')) part = part.replace('battery_posts_', 'binding_posts_');
  // Respect the sleeve's CAD polarity even when the holder is mirrored.
  if (catalog.has(material + '.' + part)) return catalog.get(material + '.' + part);
  if (material === 'crimson_bakelite') return catalog.get('crimson_bakelite.binding_posts_caps_red');
  if (
    material === 'bakelite_black' &&
    /cap_black|caps_black|switch_post_caps|work_power_cap_neg|^terminal_black$|^meter_neg$/.test(part)
  )
    return catalog.get('bakelite_black.binding_posts_caps_black');
  if (material === 'machined_brass' && /binding_posts$|work_power_posts$|^(rod|meter)_terminals$/.test(part))
    return catalog.get('machined_brass.binding_posts_brass');
  if (material === 'stamped_nickel' && part !== 'battery_cells_metal_ends')
    return catalog.get('nickel_steel'); // No circular die pattern on crimp sleeves.
  return catalog.get(material);
}

export async function applyHardware(doc, ctx) {
  if (ctx.expId === 'electric-bell') return;
  const bell = await readFinishes();
  const catalog = catalogOf(bell);
  const assignments = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const part = canonical(node.getName());
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const material = canonical(prim.getMaterial()?.getName() ?? '');
      if (!hardware.has(material)) continue;
      const finish = selectFinish(catalog, material, part);
      assert.ok(finish, 'Missing hardware finish for ' + part + ' / ' + material);
      assert.ok(prim.getAttribute('TEXCOORD_0'), 'Missing hardware UVs on ' + part);
      assert.ok(
        !assignments.has(prim) || assignments.get(prim) === finish,
        'Instanced mesh needs different hardware finishes on ' + part,
      );
      assignments.set(prim, finish);
    }
  }
  // Copy each complete material once, including texture transforms, normal
  // scale and shared ORM references. Do this before dedup, join and prune.
  const finishes = [...new Set(assignments.values())];
  const copies = copyToDocument(doc, bell, finishes);
  for (const [prim, finish] of assignments) prim.setMaterial(copies.get(finish));
  console.log('[Hardware] ' + assignments.size + ' primitives, ' + finishes.length + ' shared finishes');
}

// Run after packaging with node assets/pipeline/apply-hardware.mjs --verify.
// Material.equals compares the image bytes as well as scalar PBR factors,
// normal strength, texture coordinate transforms and sampler settings.
async function verifyHardware() {
  const bell = await readFinishes();
  const catalog = catalogOf(bell);
  const io = gltfIO();
  const benches = ['oersted', 'solenoid-field', 'ampere-rule', 'joule-resistance', 'joule-current',
                   'current-voltage', 'current-resistance'];
  for (const id of [...benches, 'electromagnetic-relay', 'ampere-force', 'coil-in-magnetic-field', 'dc-motor',
                    'ac-generator', 'electromagnetic-induction', 'loudspeaker', 'dynamic-microphone']) {
    const model = await io.readBinary(await readFile(new URL('../' + id + '.glb', source)));
    const seen = new Set();
    const images = new Set();
    const positiveRight = ['ampere-force', 'current-voltage', 'current-resistance'].includes(id);
    const hasBattery = [...benches, 'electromagnetic-relay', 'ampere-force', 'coil-in-magnetic-field', 'dc-motor'].includes(id);
    const hasKnife = !['loudspeaker', 'dynamic-microphone'].includes(id);
    const required = new Map(hasBattery ? [
      ['battery_cell_left_body', positiveRight ? 'battery_right_mat' : 'battery_left_mat'],
      ['battery_cell_right_body', positiveRight ? 'battery_left_mat' : 'battery_right_mat'],
      ['battery_cells_metal_ends', 'stamped_nickel'],
      // Static crimps and springs share a material and parent on the coil.
      // verify-coil-leads checks both helices in this joined mesh.
      [['coil-in-magnetic-field', 'dc-motor', 'joule-current', 'joule-resistance'].includes(id) ? 'battery_crimps' : 'battery_neg_springs', 'nickel_steel'],
      ['battery_holder', 'bakelite_black.battery_holder'],
    ] : []);
    if (hasKnife) {
      required.set('switch_base', 'bakelite_black');
      required.set('switch_blade', 'machined_brass.switch_blade');
      required.set('switch_contacts', 'machined_brass.switch_contacts');
      required.set('switch_handle', 'crimson_bakelite.switch_handle');
    }
    if (hasBattery && id !== 'electromagnetic-relay') {
      required.set('battery_posts_brass', 'machined_brass.binding_posts_brass');
      required.set('battery_posts_caps_red', 'crimson_bakelite.binding_posts_caps_red');
      required.set('battery_posts_caps_black', 'bakelite_black.binding_posts_caps_black');
      required.set('battery_pigtail_red', 'wire_insulation_red');
      required.set('battery_pigtail_black', 'wire_insulation_black');
    }
    for (const node of model.getRoot().listNodes()) {
      const part = canonical(node.getName());
      for (const prim of node.getMesh()?.listPrimitives() ?? []) {
        const mat = prim.getMaterial();
        const name = canonical(mat.getName());
        if (required.has(part)) {
          assert.equal(name, required.get(part), id + ' / ' + part);
          required.delete(part);
        }
        // Before dedup the relay core is silicon_steel. Its independent
        // Blender finish can be renamed soft_iron by the glTF optimizer.
        if (part === 'electromagnet_core' || !hardware.has(name.split('.')[0])) continue;
        const ref = catalog.get(name);
        assert.ok(ref && ref.equals(mat), 'Hardware drift: ' + id + ' / ' + part + ' / ' + name);
        assert.ok(prim.getAttribute('TEXCOORD_0'), 'Missing hardware UVs on ' + part);
        seen.add(name);
        for (const t of [
          mat.getBaseColorTexture(),
          mat.getNormalTexture(),
          mat.getMetallicRoughnessTexture(),
          mat.getOcclusionTexture(),
        ])
          if (t) images.add(t);
      }
    }
    assert.deepEqual([...required.keys()], [], id + ': missing common hardware');
    for (const name of [
      'wire_insulation_red',
      'wire_insulation_black',
      'machined_brass.binding_posts_brass',
      'bakelite_black.binding_posts_caps_black',
      'crimson_bakelite.binding_posts_caps_red',
    ])
      assert.ok(seen.has(name), id + ': missing ' + name);
    console.log(
      '[Hardware] ' +
        id +
        ': ' +
        seen.size +
        ' identical finishes, ' +
        images.size +
        ' identical WebP maps',
    );
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url &&
  process.argv.includes('--verify')
) {
  await verifyHardware();
}
