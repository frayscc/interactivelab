import * as T from 'three';
import type { Circuit } from './physics';
import { s2t } from '../ampere-force/topology';

// Reconfigure the N10 specimen stand in the module bay. The left face of
// its brass jaw is the pick-up point. The rail beneath returns to terminal C.
const stand = {
  dx: 101,
  dy: -5,
  jawHalf: 1.6,
  zero: 4.5,
  travel: 27,
  specimen: 38,
  railStart: 15.5,
  railEnd: 44.15,
  footHalf: 2.1,
};
const contactZero = stand.zero - stand.jawHalf;

export function activeSpan(p: Circuit): [number, number] {
  const left = p.wires.some((w) => w.includes('A'));
  const right = p.wires.some((w) => w.includes('B'));
  const moving = p.wires.some((w) => w.includes('C') || w.includes('D'));
  // A single loose wire cannot define an effective length. The slide rod
  // between C and D has negligible resistance and bypasses the winding.
  if (!moving && !(left && right)) return [0, 0];
  const fraction = p.effective / 50;
  return left ? [0, fraction] : [1 - fraction, 1];
}

function mesh(object: T.Object3D, name: string): T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> {
  const part = object.getObjectByName(name);
  if (!(part instanceof T.Mesh) || !(part.material instanceof T.MeshStandardMaterial))
    throw Error('Missing bench part: ' + name);
  return part;
}

// Keep the baked scratches and facets. The cyan inlay is a teaching overlay,
// independent of bulb brightness and still readable with the switch open.
function mark(mat: T.MeshStandardMaterial, span: T.Vector2, kind: 'coil' | 'ruler' | 'pencil') {
  mat.needsUpdate = true;
  mat.customProgramCacheKey = () => 'effective-length-' + kind;
  mat.onBeforeCompile = (s) => {
    s.uniforms.contactSpan = { value: span };
    s.vertexShader =
      'varying vec3 benchMm;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      benchMm=1000.*(modelMatrix*vec4(transformed,1.)).xyz;
    `,
      );
    // The printed ticks remain legible below a narrow blue track. The coil
    // is batched with its solder tabs; leave these out of the mask.
    const mask =
      kind === 'coil'
        ? 'step(abs(benchMm.z-48.),6.8)'
        : kind === 'ruler'
          ? 'step(benchMm.z,56.1)*step(19.32,benchMm.y)'
          : '0.5';
    const tint =
      kind === 'coil'
        ? 'vec3(.015,.69,.96)*(.105+1.35*dot(outgoingLight,vec3(.48,.39,.13)))+outgoingLight*.12'
        : 'vec3(.015,.54,.82)+outgoingLight*.28';
    s.fragmentShader =
      'varying vec3 benchMm;\nuniform vec2 contactSpan;\n' +
      s.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      float within=step(contactSpan.x,benchMm.x)*step(benchMm.x,contactSpan.y)*step(.001,contactSpan.y-contactSpan.x);
      outgoingLight=mix(outgoingLight,${tint},within*(${mask}));
      #include <opaque_fragment>
    `,
      );
  };
}

export class Graphite {
  private readonly holder = new T.Group();
  private readonly jaw: T.Object3D;
  private readonly active: T.Object3D;
  private readonly tail: T.Object3D;
  private readonly coil: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  private readonly ruler: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  private ready = false;
  private readonly span = new T.Vector2();
  constructor(kit: T.Object3D) {
    this.coil = mesh(kit, 'rheostat_end_tags');
    this.coil.material = this.coil.material.clone();

    this.holder.name = 'realistic_graphite_stand';
    this.holder.position.copy(s2t(stand.dx, stand.dy, 0));
    const copy = (id: string) => {
      const node = kit.getObjectByName(id)!.clone();
      node.visible = true;
      this.holder.add(node);
      return node;
    };
    copy('realistic_load_shoe');
    const body = copy('realistic_sample');
    this.jaw = copy('moving_sample');
    // Extend the original short-sample track to the full travel of the
    // slider. The right solder tab remains seated on the same binding post.
    const rail = mesh(body, 'sample_track');
    const anchor = (stand.railEnd - stand.dx) * 0.001;
    const factor = (stand.railEnd - stand.zero + stand.footHalf) / (stand.railEnd - stand.railStart);
    rail.position.x = anchor + (rail.position.x - anchor) * factor;
    rail.scale.x *= factor;
    const ruler = mesh(body, 'sample_ruler');
    ruler.scale.x *= stand.travel / stand.specimen;
    ruler.position.x -= stand.jawHalf * 0.001;
    ruler.material = ruler.material.clone();
    this.ruler = ruler;

    // Two visible portions of one stationary rod. The solid jaw covers
    // their intervening segment. Only the exposed contact length changes.
    this.active = copy('sample_wire');
    this.tail = copy('sample_wire');
    const sample = mesh(this.active, 'sample_specimen');
    const graphite = sample.material.clone();
    graphite.color.setHex(0x494b51);
    graphite.roughness = 0.64;
    graphite.metalness = 0.17;
    sample.material = mesh(this.tail, 'sample_specimen').material = graphite;
    // A short nickel ferrule carries the left fixed contact to the zero mark.
    const ferrule = copy('sample_wire');
    mesh(ferrule, 'sample_specimen').material = rail.material;
    this.segment(ferrule, 0, contactZero, 2.2);
    this.holder.traverse((n) => {
      if (n !== this.holder) n.name = 'graphite_' + n.name;
    });
    kit.add(this.holder);
  }
  private segment(node: T.Object3D, left: number, right: number, thickness = 1.85) {
    node.visible = right > left + 0.0001;
    node.position.x = (left - stand.dx) * 0.001;
    node.scale.set(Math.max(0.0001, right - left) / stand.specimen, thickness, thickness);
  }
  sync(p: Circuit) {
    // StageHost creates separate fade materials after Bench construction.
    // Bind once to the final copies, before the asynchronous studio patches.
    if (!this.ready) {
      mark(this.coil.material, this.span, 'coil');
      mark(this.ruler.material, this.span, 'ruler');
      mark(mesh(this.active, 'graphite_sample_specimen').material, this.span, 'pencil');
      this.ready = true;
    }
    this.holder.visible = p.graphite;
    const [lo, hi] = activeSpan(p);
    if (p.graphite) {
      const x = stand.zero + p.slide * stand.travel;
      this.jaw.position.x = (x - stand.dx) * 0.001;
      this.segment(this.active, contactZero, x - stand.jawHalf);
      this.segment(this.tail, x + stand.jawHalf, 37);
      this.span.set(contactZero + lo * stand.travel, contactZero + hi * stand.travel);
    } else {
      // The brush moves 27 mm. Include both terminal turns for a full
      // winding, and stop precisely at the brush on intermediate settings.
      const position = (t: number) => (t === 0 ? 2 : t === 1 ? 34 : stand.zero + t * stand.travel);
      this.span.set(position(lo), position(hi));
    }
  }
  dispose() {
    this.holder.removeFromParent();
    // Remaining materials, maps and geometries are shared with the N10
    // specimen stand and released by the main GLB owner.
    this.ruler.material.dispose();
    mesh(this.active, 'graphite_sample_specimen').material.dispose();
  }
}
