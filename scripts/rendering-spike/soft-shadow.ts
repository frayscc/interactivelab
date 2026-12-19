import * as THREE from "three";

// Only the broad, nearly horizontal receivers use the contact-hardening filter.
// Three r170 stores orthographic shadow depth in packed RGBA. Compute the depth
// gradient on the receiver to avoid self-shadowing from the wide sample footprint.
const filter = /* glsl */ `
  vec2 dx = dFdx(shadowCoord.xy), dy = dFdy(shadowCoord.xy);
  float det = dx.x * dy.y - dx.y * dy.x;
  vec2 grad = vec2(0.);
  if (abs(det) > 1.e-14) {
    grad = (vec2(dy.y, -dy.x) * dFdx(shadowCoord.z)
          + vec2(-dx.y, dx.x) * dFdy(shadowCoord.z)) / det;
  }
  // Same dimensions as the directional light's orthographic camera, in metres.
  const vec2 invSpan = vec2(1. / .34, 1. / .32);
  const float depthRange = .85;
  float angle = 6.283185 * fract(52.982 * fract(dot(floor(shadowCoord.xy * shadowMapSize),
                                                     vec2(.06711056, .00583715))));
  vec2 ray = vec2(cos(angle), sin(angle));
  const mat2 turn = mat2(-.7373689, .6754903, -.6754903, -.7373689);
  float blockerSum = 0.;
  float blockers = 0.;
  for (int i = 0; i < 16; i++) {
    vec2 offset = invSpan * .006 * sqrt(float(i) / 16.) * ray;
    float z = unpackRGBAToDepth(texture2D(shadowMap, shadowCoord.xy + offset));
    float dz = (shadowCoord.z + dot(grad, offset) - z) * depthRange;
    if (dz > .00005) { blockerSum += dz; blockers += 1.; }
    ray = turn * ray;
  }
  if (blockers > 0.) {
    float radius = clamp(.19 * blockerSum / blockers, .00032, .008);
    float lit = 0.;
    for (int j = 0; j < 48; j++) {
      vec2 offset = invSpan * radius * sqrt((float(j) + .5) / 48.) * ray;
      lit += texture2DCompare(shadowMap, shadowCoord.xy + offset,
                              shadowCoord.z + dot(grad, offset));
      ray = turn * ray;
    }
    shadow = lit / 48.;
  }
`;

export function softenReceiver(material: THREE.Material) {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const a = chunk.indexOf(
    "#if defined( SHADOWMAP_TYPE_PCF )",
    chunk.indexOf("float getShadow("),
  );
  const b = chunk.indexOf("#elif defined( SHADOWMAP_TYPE_PCF_SOFT )", a);
  if (a < 0 || b < 0) throw new Error("Unsupported directional shadow shader");
  const soft =
    chunk.slice(0, a) +
    "#if defined( SHADOWMAP_TYPE_PCF )\n" +
    filter +
    chunk.slice(b);
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <shadowmap_pars_fragment>",
      soft,
    );
  };
  material.customProgramCacheKey = () => "bell-orthographic-pcss-r170";
  material.needsUpdate = true;
}
