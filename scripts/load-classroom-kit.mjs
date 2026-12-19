// Decode actual meshopt positions, normals and local transforms for headless motion checks.
// Ignore textures and lights here. Browser tests exercise the rendered material.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as T from 'three';

export async function sceneFor(exp) {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read('public/models/' + exp.meta.id + '.glb');
  const model = new T.Group();
  function node(n) {
    const primitive = n.getMesh()?.listPrimitives()[0];
    const pos = primitive?.getAttribute('POSITION');
    const normal = primitive?.getAttribute('NORMAL');
    const o = pos ? new T.Mesh(new T.BufferGeometry(), new T.MeshStandardMaterial()) : new T.Group();
    if (pos) o.material.name = primitive.getMaterial()?.getName() ?? '';
    if (pos)
      o.geometry.setAttribute('position', new T.BufferAttribute(pos.getArray(), 3, pos.getNormalized()));
    if (normal)
      o.geometry.setAttribute('normal', new T.BufferAttribute(normal.getArray(), 3, normal.getNormalized()));
    o.name = n.getName();
    o.position.fromArray(n.getTranslation());
    o.quaternion.fromArray(n.getRotation());
    o.scale.fromArray(n.getScale());
    for (const child of n.listChildren()) o.add(node(child));
    return o;
  }
  for (const root of doc.getRoot().listScenes()[0].listChildren()) model.add(node(root));
  const scene = new T.Scene();
  const noop = () => {};
  let drag;
  await exp.mount({
    scene,
    camera: new T.PerspectiveCamera(34, 16 / 9, 0.005, 4),
    loadGltf: async () => model,
    disposeGltf: noop,
    requestRender: noop,
    invalidateShadows: noop,
    registerFadeBuckets: noop,
    useClassroomStudio: noop,
    setSwitchHitbox: noop,
    setLabels: noop,
    setPickableMeshes: noop,
    setDragHandle: (spec) => {
      drag = spec;
    },
  });
  exp.syncVisuals(0, { morphValue: 0, showCurrent: true, showMagnet: false });
  return { scene, obj: (name) => model.getObjectByName(name), drag };
}
