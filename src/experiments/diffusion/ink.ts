import * as T from 'three';
import type { MatterPhysics } from '../matter/physics';
import { clamp } from '../matter/physics';

// A comparative, accelerated Fick model, not a measurement of a specific dye.
// Both samples receive the same bolus. The model deliberately omits currents,
// jet momentum, density stratification and the subsequent cooling of the water.
const radial = 24,
  vertical = 50,
  landing = 1.25;
const rate = [10, 35]; // illustrative mm² per demonstration second
const steps = [0, 1] as const;
type Side = (typeof steps)[number];

/** Axisymmetric, no-flux cylindrical cells. The initial deposit is separable,
 * so a pair of 1-D sweeps suffices for the full 3-D profile. Each face trades
 * exactly the same amount between neighbours, weighted by annulus volume. */
export class InkProfile {
  private r = new Float64Array(radial);
  private z = new Float64Array(vertical);
  private scratch = new Float64Array(vertical);
  private ticks = -1;
  constructor(readonly side: Side) {
    this.seek(0);
  }
  private diffuse(row: Float64Array, cylinder: boolean) {
    const n = row.length;
    this.scratch.set(row);
    for (let i = 1; i < n; i++) {
      const flow = (row[i] - row[i - 1]) * (cylinder ? 2 * i : 1) * 0.2;
      this.scratch[i - 1] += flow / (cylinder ? 2 * i - 1 : 1);
      this.scratch[i] -= flow / (cylinder ? 2 * i + 1 : 1);
    }
    for (let i = 0; i < n; i++) row[i] = this.scratch[i];
  }
  seek(elapsed: number) {
    const target = Math.round((Math.max(0, elapsed - landing) * rate[this.side]) / 0.2);
    if (this.ticks < 0 || target < this.ticks) {
      this.ticks = 0;
      this.r.fill(0);
      this.z.fill(0);
      this.r[0] = this.r[1] = 0.25;
      this.z[0] = this.z[1] = this.z[2] = 1 / 3;
    }
    while (this.ticks < target) {
      this.diffuse(this.r, true);
      this.diffuse(this.z, false);
      this.ticks++;
    }
  }
  value(r: number, depth: number) {
    return this.r[r] * this.z[depth];
  }
  density(depth: number) {
    return this.z[depth];
  }
}

function water(node: T.Mesh, side: Side, profile: InkProfile) {
  const m = node.material as T.MeshStandardMaterial;
  const pixels = new Uint8Array(radial * vertical);
  const map = new T.DataTexture(pixels, radial, vertical, T.RedFormat, T.UnsignedByteType);
  map.minFilter = map.magFilter = T.LinearFilter;
  const strength = { value: 0 };
  m.transparent = true;
  m.depthWrite = false;
  m.opacity = 0.17;
  m.side = T.FrontSide;
  m.color.setHex(0x92c7e5);
  node.renderOrder = 2;
  const prev = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => key + '-ink';
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.uniforms.ink = { value: map };
    shader.uniforms.inkX = { value: side === 0 ? -58 : 58 };
    shader.uniforms.inkStrength = strength;
    shader.vertexShader =
      'varying vec3 inkPoint;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\ninkPoint = (modelMatrix * vec4(transformed,1.)).xyz;',
      );
    // Integrate optical depth through the cylindrical volume. No screen-space
    // sprite: the observed ink column also works from above and in close-ups.
    shader.fragmentShader =
      'varying vec3 inkPoint; uniform sampler2D ink; uniform float inkX; uniform float inkStrength;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      vec3 dir = normalize(inkPoint-cameraPosition);
      vec3 p = inkPoint*1000. - vec3(inkX,72.,0.);
      float inkOptical = 0.;
      if (inkStrength > 0.) {
        for (int j=0;j<26;++j) {
          vec3 q=p+dir*(float(j)+.5)*2.7;
          vec2 uv=vec2(length(q.xz)/24.85,-q.y/50.9);
          if (uv.x <= 1. && uv.y>=0. && uv.y<=1.) {
            float a=texture2D(ink,uv).r;
            inkOptical+=a*a;
          }
        }
      }
      float density = (1.-exp(-inkOptical*1.6))*inkStrength;
      outgoingLight = mix(outgoingLight, vec3(.009,.048,.42)+totalSpecular*.5,density);
      diffuseColor.a = mix(diffuseColor.a,.96,density);
      #include <opaque_fragment>`,
      );
  };
  m.needsUpdate = true;
  return {
    sync(elapsed: number, micro: boolean) {
      profile.seek(elapsed);
      for (let i = 0; i < vertical; i++)
        for (let j = 0; j < radial; j++)
          pixels[i * radial + j] = Math.round(255 * Math.min(1, Math.sqrt(profile.value(j, i) * 3500)));
      map.needsUpdate = true;
      strength.value = elapsed < landing ? 0 : micro ? 0.16 : 1;
    },
    dispose() {
      map.dispose();
    },
  };
}

const n = 144,
  hz = 24,
  frames = (16 - landing) * hz + 1;
/** A representative sample of dye trajectories with reflecting boundaries.
 * The variance in each dimension is 2D·dt, with identical random increments
 * on both sides so that the sole controlled variable is the diffusion rate. */
function trajectories() {
  const data = new Float32Array(2 * n * frames * 3);
  for (const side of steps) {
    let seed = 538;
    const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const distance = Math.sqrt((6 * rate[side]) / hz);
    for (let j = 0; j < n; j++) {
      let x = rand() * 2 - 1,
        y = rand() * 2 - 1,
        z = 69 + rand() * 2;
      for (let k = 0; k < frames; k++) {
        const i = ((side * n + j) * frames + k) * 3;
        data[i] = x + (side ? 58 : -58);
        data[i + 1] = z;
        data[i + 2] = y;
        x += distance * (rand() * 2 - 1);
        y += distance * (rand() * 2 - 1);
        z += distance * (rand() * 2 - 1);
        const r = Math.hypot(x, y);
        if (r > 23) {
          x *= (46 - r) / r;
          y *= (46 - r) / r;
        }
        if (z > 71) z = 142 - z;
        if (z < 23) z = 46 - z;
      }
    }
  }
  return data;
}

export function inkKit(model: T.Group) {
  const get = (key: string) => model.getObjectByName(key)!;
  const profiles = steps.map((side) => new InkProfile(side));
  const cups = steps.map((side) =>
    water(get(side ? 'hot_liquid' : 'cold_liquid') as T.Mesh, side, profiles[side]),
  );
  const drops = get('moving_ink_drops'),
    initialY = drops.position.y;
  const groups = model.children.filter((o) => o.name !== 'realistic_baseboard');
  let active: boolean | undefined;
  let walks: Float32Array | undefined;
  let chart: Element | null = null;
  let layers: NodeListOf<SVGRectElement>;
  let lastFrame = -1;
  const matrix = new T.Matrix4(),
    color = new T.Color(0x0a42c8);
  return {
    sync(p: MatterPhysics, on: boolean, micro: boolean, particles: T.InstancedMesh) {
      if (active !== on) {
        active = on;
        for (const root of groups) root.visible = root.name.startsWith('moving_ink_') === on;
      }
      if (!on) return;
      const fraction = clamp((p.elapsed - 0.7) / (landing - 0.7));
      drops.position.y = initialY - 0.0194 * fraction ** 2;
      drops.visible = p.elapsed < landing;
      for (const cup of cups) cup.sync(p.elapsed, micro);
      particles.visible = micro && p.elapsed >= landing;
      if (!particles.visible) return;
      walks ??= trajectories();
      const f = (p.elapsed - landing) * hz;
      const k = Math.min(frames - 2, Math.floor(f)),
        w = f - k;
      for (let j = 0; j < 2 * n; j++) {
        const i = (j * frames + k) * 3;
        matrix
          .makeScale(0.00104, 0.00104, 0.00104)
          .setPosition(
            0.001 * (walks[i] * (1 - w) + walks[i + 3] * w),
            0.001 * (walks[i + 1] * (1 - w) + walks[i + 4] * w),
            0.001 * (walks[i + 2] * (1 - w) + walks[i + 5] * w),
          );
        particles.setMatrixAt(j, matrix);
        particles.setColorAt(j, color);
      }
      particles.count = n * 2;
      particles.instanceMatrix.needsUpdate = true;
      particles.instanceColor!.needsUpdate = true;
    },
    diagram(svg: SVGSVGElement, p: MatterPhysics) {
      if (!chart || chart !== svg.firstElementChild) {
        const cup = (side: Side) => `<g transform="translate(${side ? 260 : 100},48)">
          <text y="-18" font-weight="600" fill="${side ? '#a44518' : '#1661b0'}">${side ? '热水 60' : '冷水 20'} ℃</text>
          <path d="M-47 0V116H47V0" stroke="#67809a" fill="none" stroke-width="2"/>
          <rect x="-46" y="16" width="92" height="100" fill="#e2f4fd"/>
          ${Array.from({ length: vertical }, (_, i) => `<rect data-layer x="-46" y="${16 + i * 2}" width="92" height="2" fill="#1555c3"/>`).join('')}
          </g>`;
        svg.innerHTML = `<g fill="#293643" text-anchor="middle" font-size="14">${cup(0)}${cup(1)}
        <text x="180" y="187">同量墨水 · 颜色深浅表示各层的平均浓度</text>
        <text x="180" y="211" font-size="12">时间已加快，仅模拟扩散，忽略水流与散热。</text></g>`;
        chart = svg.firstElementChild;
        layers = svg.querySelectorAll<SVGRectElement>('[data-layer]');
        lastFrame = -1;
      }
      const frame = Math.floor(p.elapsed * hz);
      if (frame === lastFrame) return;
      lastFrame = frame;
      for (const side of steps) {
        const profile = profiles[side];
        profile.seek(p.elapsed);
        for (let i = 0; i < vertical; ++i) {
          const opacity = p.open ? 1 - Math.exp(-profile.density(i) * 34) : 0;
          layers[side * vertical + i].setAttribute('opacity', opacity.toFixed(3));
        }
      }
    },
    dispose() {
      for (const cup of cups) cup.dispose();
    },
  };
}
