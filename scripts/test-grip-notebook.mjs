import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
try {
  const { graph, validateEntry } = await vite.ssrLoadModule('/src/experiments/ohm/notebook.ts');
  for (const inverse of [false, true]) {
    const rows = [];
    for (let n = 1; n <= 5; n++) {
      const resistance = inverse ? n * 5 : 10;
      const voltage = inverse ? 1.5 : n * 0.5;
      const r = { voltage, resistance, current: voltage / resistance, issue: '' };
      rows.push(r);
      assert.equal(graph(rows, inverse).coefficient, 0, 'fitting is opt-in');
      const { coefficient, svg, points } = graph(rows, inverse, true);
      assert(!/Infinity|NaN/.test(svg));
      assert.equal(points.length, n);
      assert.equal((svg.match(/<circle/g) ?? []).length, n);
      if (n < 3) assert.equal(coefficient, 0);
      else assert(Math.abs(coefficient - (inverse ? 1.5 : 0.1)) < 0.001);
    }
    const c = graph(rows, inverse, true).coefficient;
    rows[0].current *= 0.8;
    assert.notEqual(graph(rows, inverse, true).coefficient, c, 'fit must use measurements');
    rows.splice(1, 3);
    assert(!graph(rows, inverse).svg.includes('class="fit"'));
  }
  const fields = [{name:'U / V',max:3},{name:'I / A',max:.6}];
  const read = (...row) => validateEntry('current-voltage', fields, row);
  assert.match(read('', '0.10'), /请填写/);
  assert.match(read('1e6', '0.10'), /非负数/);
  assert.match(read('1.50', '0.61'), /量程/);
  assert.deepEqual(read('１．５０', '0.160'), [1.5, .16]);
  assert.deepEqual(read('1.5', '0.160'), [1.5, .16]);
  assert.match(validateEntry('resistance-measurement', [...fields,{name:'R / Ω'}], ['1.5','0','']), /不能计算/);
  console.log('Manual entry, range, repeat measurements, plot points and opt-in fits passed.');

  const { createHand } = await vite.ssrLoadModule('/src/experiments/ampere-rule/hand.ts');
  const parent = new Group();
  const controller = await createHand(parent, {
    async loadGltf(url) {
      const b = await readFile('public' + url);
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      // Geometry-only check. Image decoding needs a DOM, and is exercised
      // separately by the Chrome WebGL test on the complete file.
      loader.register((parser) => ({
        name: 'test_geometry',
        beforeRoot() {
          for (const m of parser.json.materials) delete m.pbrMetallicRoughness.baseColorTexture;
        },
      }));
      return (await loader.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '')).scene;
    },
    invalidateShadows() {},
    disposeGltf() {},
  });
  const hand = parent.children[0];
  const meshes = [];
  hand.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  assert.equal(meshes.length, 2);
  assert(!hand.visible);
  let coilGap = Infinity,
    contactGap = Infinity,
    postGap = Infinity,
    baseGap = Infinity;
  const p = new Vector3(),
    middle = new Vector3();
  // Sample the final Meshopt-decoded motion, including interpolated frames.
  // The two opposed grips must be a proper rotation about the vertical axis.
  const reference = [];
  for (const north of [1, -1]) {
    for (let frame = 1; frame <= 60; frame++) {
      controller.update(frame / 60, north);
      parent.updateMatrixWorld(true);
      assert(hand.visible && hand.matrixWorld.determinant() > 0);
      let tip = 0,
        fingers = 0,
        index = 0;
      const sample = (reference[frame] ??= []);
      for (const mesh of meshes) {
        const count = mesh.geometry.attributes.position.count;
        assert.equal(mesh.morphTargetInfluences.length, 10);
        for (let i = 0; i < count; i++) {
          mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).multiplyScalar(1000);
          const x = p.x * north,
            y = -p.z * north,
            z = p.y - 130;
          baseGap = Math.min(baseGap, p.y - 13);
          if (i % 50 === 0) {
            middle.set(x, y, z);
            if (north === 1) sample.push(middle.clone());
            else assert(sample[index++].distanceTo(middle) < 1e-5);
          }
          if (Math.abs(x) < 78) coilGap = Math.min(coilGap, Math.hypot(y, z) - 22);
          const nearPin = Math.hypot(76 - Math.abs(x), y, z - Math.max(-27, Math.min(-20.5, z))) - 1.95;
          const nearTail = Math.hypot(Math.max(0, 76 - Math.abs(x)), y, z + 28.4) - 1.18;
          contactGap = Math.min(contactGap, nearPin, nearTail);
          postGap = Math.min(postGap, Math.hypot(92 - Math.abs(x), y) - 5.1);
          if (x > 65 && z < 0) tip++;
          if (y < -17 && z < 30 && x < 25) fingers++;
        }
      }
      if (frame === 60)
        assert(tip > 60 && fingers > 300, 'thumb must extend while fingers curl around the cylinder');
    }
  }
  console.log('120 grip samples, minimum vertex gaps (mm)', { coilGap, contactGap, postGap, baseGap });
  assert(Math.min(coilGap, contactGap, postGap, baseGap) > 0);
  controller.update(0, -1);
  assert(!hand.visible);
  controller.dispose();
  assert.equal(parent.children.length, 0);
} finally {
  await vite.close();
}
