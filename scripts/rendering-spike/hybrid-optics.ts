import * as T from "three";

export async function loadTransform(url: string) {
  const response = await fetch(url);
  const data = new Uint16Array(await response.arrayBuffer());
  if (data.length !== 65 ** 3 * 4) throw Error("Rebuild the Blender AgX chart");
  const map = new T.Data3DTexture(data, 65, 65, 65);
  map.type = T.HalfFloatType;
  map.format = T.RGBAFormat;
  map.minFilter = map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}
export function matchColor(m: T.Material, lut: T.Data3DTexture) {
  const prev = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => key + "-blender-agx";
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.uniforms.displayTransform = { value: lut };
    s.fragmentShader =
      "uniform highp sampler3D displayTransform;\n" +
      s.fragmentShader.replace(
        "#include <tonemapping_fragment>",
        `
      #ifdef TONE_MAPPING
        vec3 c=clamp(log2(1.+4096.*max(vec3(0.),gl_FragColor.rgb*toneMappingExposure))/20.,0.,1.);
        gl_FragColor.rgb=sRGBTransferEOTF(texture(displayTransform,(64.*c+.5)/65.)).rgb;
      #endif
    `,
      );
  };
  m.needsUpdate = true;
}
// Sample the two finite suns with a deterministic equal-area spiral on the
// spherical cap. This changes the lighting integral, never the material maps.
export function diskLights(
  shader: string,
  samples: 16 | 96 = 16,
  motion?: number,
) {
  const physical = T.ShaderChunk.lights_physical_pars_fragment;
  const start = physical.indexOf(
    "float dotNL =",
    physical.indexOf("void RE_Direct_Physical("),
  );
  const end = physical.indexOf("\n}", start);
  if (start < 0 || end <= start) throw Error("Check r170 direct lighting");
  const integral = (samples: number) => `
    vec3 front=directLight.direction;
    vec3 side=normalize(cross(front,abs(front.z)<.96?vec3(0.,0.,1.):vec3(0.,1.,0.)));
    vec3 top=cross(front,side);
    vec2 ray=vec2(1.,0.);
    const int count=${samples};
    float chord=1.-inversesqrt(1.+.19*.19);
    vec3 flux=directLight.color/(float(count)*(1.-.5*chord));
    for(int stepIndex=0;stepIndex<count;stepIndex++){
      float z=1.-chord*((float(stepIndex)+.5)/float(count));
      vec3 wi=front*z+sqrt(1.-z*z)*(side*ray.x+top*ray.y);
      ray=mat2(-.7373689,.6754903,-.6754903,-.7373689)*ray;
      vec3 power=flux*saturate(dot(geometryNormal,wi));
      #ifdef USE_CLEARCOAT
        clearcoatSpecularDirect+=flux*saturate(dot(geometryClearcoatNormal,wi))*BRDF_GGX_Clearcoat(wi,geometryViewDir,geometryClearcoatNormal,material);
      #endif
      reflectedLight.directSpecular+=power*BRDF_GGX(wi,geometryViewDir,geometryNormal,material);
      reflectedLight.directDiffuse+=power*BRDF_Lambert(material.diffuseColor);
    }`;
  const sun =
    physical.slice(0, start) +
    (motion == null
      ? integral(samples)
      : "if(bellSunSteps==16){" +
        integral(16) +
        "}else if(bellSunSteps==3){" +
        (motion === 1 ? physical.slice(start, end) : integral(3)) +
        "}else{" +
        (motion === 1 ? physical.slice(start, end) : integral(motion)) +
        "}") +
    physical.slice(end);
  return shader.replace("#include <lights_physical_pars_fragment>", sun);
}

// Two PMREM footprints approximate a sharp central lobe and the broader
// GGX tail without the rotating speckle of sparse point sampling.
export const glossyIntegral = `
  vec3 diffuseTail=textureCubeUV(envMap,ray,min(1.,roughness*1.73)).rgb;
  localColor=mix(localColor,diffuseTail,.4);
`;
export const nearField = `
 vec3 coilRay(vec3 point,vec3 ray){
   float t=(point.x-.024)/max(.0001,-ray.x);
   vec3 hit=point+t*ray;
   float footprint=max(abs(hit.y-.027)/.012,abs(hit.z-.0125)/.019);
   float w=(1.-smoothstep(.96,1.7,footprint))*smoothstep(.4,.7,-ray.x);
   return normalize(mix(ray,normalize(hit-vec3(.079,.0288,.0141)),w));
 }
`;
