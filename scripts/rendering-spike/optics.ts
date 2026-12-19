// D+ only. Near-field proxies are used for secondary rays. Primary geometry,
// PBR maps, normals and mechanical transforms come directly from wear-C.glb.
import * as T from "three";
import { simple, adaptive, reflectionSteps } from "./classroom";
import { termRig } from "./term-webgl";
const q = new URLSearchParams(location.search);
export const refined =
  !!termRig && q.get("hybrid") === "D" && q.get("optics") === "1";
export const splitCoils = refined && !q.has("oldProbes");
export const trace = refined && !simple && !q.has("oldRays");
const types = ["bell_dome", "bell_cap_nut", "hammer_ball", "hammer_rod"];
export const traced = (name: string) => trace && types.includes(name);
const samples = 96;
const lamp = (cfg: NonNullable<typeof termRig>["key"]) => {
  const v = new T.Vector3().fromArray(cfg.position).normalize();
  const c = new T.Color(cfg.color).multiplyScalar(cfg.intensity);
  return (
    "bounceLamp(R,n,vec3(" +
    v.toArray().join(",") +
    "),vec3(" +
    c.toArray().join(",") +
    "),a2)"
  );
};
// Units below are mm, as in model.sculta. All points and directions are
// current world-space values. No reflection image survives a pose change.
function helpers() {
  return /*glsl*/ `
uniform mat4 bellWorld;
uniform mat4 ballWorld;
uniform mat4 capWorld;
uniform sampler2D brassField;
uniform sampler2D chromeField;
vec3 centerBell(){return bellWorld[3].xyz*1000.;}
vec3 centerBall(){return ballWorld[3].xyz*1000.;}
vec3 centerCap(){return capWorld[3].xyz*1000.;}
vec3 scales(){
 return vec3(length(bellWorld[0].xyz),length(bellWorld[1].xyz),length(bellWorld[2].xyz))/.0292;
}
// The true 96-segment bell is sampled for the main view. For reflected
// rays approximate the turned shoulder by a spheroid and the lip by a cylinder.
float sphereHit(vec3 oc,vec3 dir,float radius){
 float a=dot(dir,dir),b=dot(oc,dir),d=b*b-a*(dot(oc,oc)-radius*radius);
 return d>0.?(-b-sqrt(d))/max(a,1.e-9):-1.;
}
// Shaft in ball-local coordinates. The armature rigidly drives both.
bool rodHit(vec3 p,vec3 l,out vec3 n){
 vec3 axis=normalize(mat3(ballWorld)*vec3(-56.2,0.,5.75));
 vec3 v=p-centerBall();
 vec3 ray=l-axis*dot(l,axis);
 vec3 start=v-axis*dot(v,axis);
 float t=sphereHit(start,ray,1.02);
 float axial=dot(v+t*l,axis);
 n=normalize(start+t*ray);
 return t>.008&&axial>0.&&axial<56.5;
}
// Estimate the key-light shadow seen on the board in the ball.
float planeShadow(vec3 p,vec3 l){
 if(l.y>-.05)return 1.;
 vec3 hit=p+(13.-p.y)*l/l.y;
 vec3 key=normalize(vec3(${termRig!.key.position.join(",")}));
 vec3 offset=centerBall()-hit;
 float along=dot(offset,key);
 float distanceToAxis=length(offset-key*along);
 float penumbra=.19*max(along,.1);
 float vis=smoothstep(4.25-penumbra,4.25+penumbra,distanceToAxis);
 return mix(.28,1.,vis);
}
bool gongHit(vec3 p,vec3 l,out vec3 n){
 vec3 radii=scales()*vec3(29.18,18.,29.18);
 vec3 rel=p-centerBell();
 vec3 o=rel+vec3(0.,3.8,0.);
 float t=sphereHit(o/radii,l/radii,1.);
 if(t>.015&&o.y+t*l.y>=0.){
  n=normalize((o+t*l)/(radii*radii));
  return true;
 }
 vec3 planar=vec3(1.,0.,1.)/radii;
 t=sphereHit(rel*planar,l*planar,1.);
 float h=rel.y+l.y*t;
 if(t>.015&&h>=-14.2&&h< -3.8){
   n=normalize((rel+t*l)*planar*planar);
   return true;
 }
 return false;
}
// Washer, nut and stud. Ignore the current surface at the ray origin.
bool fittingHit(vec3 pointMM,vec3 l,out vec3 n){
 vec3 o=pointMM-centerCap();
 float best=1.e4;
 n=vec3(0.,1.,0.);
 if(abs(l.y)>.0001){
   float t=(-1.6-o.y)/l.y;
   if(t>.055&&length(o.xz+t*l.xz)<5.64){best=t;n.y=-sign(l.y);}
   t=(1.-o.y)/l.y;
   if(t>.08&&t<best&&length(o.xz+t*l.xz)<3.68){best=t;n.y=-sign(l.y);}
 }
 if(length(o.xz)>3.8){
   vec2 a=vec2(.8660254,.5);
   for(int j=0;j<6;j++){
     float d=dot(l.xz,a);
     float t=(3.42-dot(o.xz,a))/min(d,-1.e-5);
     vec3 hit=o+t*l;
     if(d<0.&&t>.09&&t<best&&abs(dot(hit.xz,vec2(a.y,-a.x)))<1.975&&hit.y> -1.44&&hit.y<1.){
       n=vec3(a.x,0.,a.y);best=t;
     }
     a=mat2(.5,.8660254,-.8660254,.5)*a;
   }
 }
 vec3 radial=vec3(1.,0.,1.);
 float t=sphereHit(radial*o,radial*l,2.);
 if(t>.08&&t<best&&o.y+t*l.y>1.&&o.y+t*l.y<2.75){
    best=t;n=normalize(radial*(o+t*l));
 }
 return best<1.e4;
}
// Cylindrical copper winding envelope and finite wooden receiver. Fetch
// the radiance in the direction of the hit as seen from the capture origin.
vec3 localRay(vec3 p,vec3 l){
 vec3 o=p-vec3(16.,27.,12.5);
 vec3 axis=vec3(1.,1.,0.);
 float t=sphereHit(o*axis,l*axis,10.25);
 if(t>0.&&abs(o.z+t*l.z)<16.4)
   return normalize(p+t*l-vec3(79.,28.8,14.1));
 if(l.y<-.01){
    float d=(13.-p.y)/l.y;
    vec3 hit=p+d*l;
    float inside=1.-smoothstep(.93,1.15,max(abs(hit.x)/128.,abs(hit.z)/76.));
    if(d>0.)return normalize(mix(l,normalize(hit-vec3(79.,28.8,14.1)),inside*smoothstep(.02,.32,-l.y)));
 }
 return l;
}
// Broaden the second-bounce lobe by the angular extent of the source.
vec3 bounceLamp(vec3 R,vec3 n,vec3 lightDir,vec3 power,float a2){
 vec3 v=-reflect(R,n);
 vec3 H=normalize(v+lightDir);
 float nv=saturate(dot(n,v)),nl=saturate(dot(n,lightDir));
 float x=1.-pow2(saturate(dot(n,H)));
 float g=2.*nl/(nl*sqrt(a2+(1.-a2)*nv*nv)+nv*sqrt(a2+(1.-a2)*nl*nl)+1.e-5);
 return power*(g*a2/(4.*PI*pow2(x*(1.-a2)+a2)));
}
vec3 bounce(vec3 l,vec3 n,bool brass,float blur){
 vec3 R=reflect(l,n);
 float width=brass?.3:.195;
 float a2=pow4(width)+.0048;
 vec3 spec=${lamp(termRig!.key)}+${lamp(termRig!.fill)};
 float r=sqrt(width*width+blur*blur*.35);
 vec3 radiance=brass?textureCubeUV(brassField,R,r).rgb:textureCubeUV(chromeField,R,r).rgb;
 vec3 tint=brass?vec3(.83,.53,.19):vec3(.64,.68,.73);
 return (spec+radiance)*mix(tint,vec3(1.),pow(1.-saturate(dot(-l,n)),5.));
}
`;
}

export function opticalShader(
  name: string,
  uniforms: Record<string, T.IUniform>,
  fields: Map<string, T.WebGLRenderTarget>,
  model: T.Group,
) {
  const dome = name === "bell_dome",
    cap = name === "bell_cap_nut",
    ball = name === "hammer_ball";
  uniforms.bellWorld = {
    value: model.getObjectByName("bell_dome")!.matrixWorld,
  };
  uniforms.ballWorld = {
    value: model.getObjectByName("hammer_ball")!.matrixWorld,
  };
  uniforms.capWorld = {
    value: model.getObjectByName("bell_cap_nut")!.matrixWorld,
  };
  uniforms.brassField = { value: fields.get("dome")!.texture };
  uniforms.chromeField = {
    value: fields.get(cap && fields.has("cap") ? "cap" : "hammer")!.texture,
  };
  // Sample visible GGX microfacets using a uniform spherical cap in
  // stretched space. A per-sample solid-angle footprint prefilters the HDR
  // source. Spatial samples only, without any stochastic frame history.
  const count = dome ? samples : ball || cap ? 64 : 24;
  let code = /*glsl*/ `
 vec3 P=point*1000.;
 vec3 V=inverseTransformDirection(viewDir,viewMatrix);
 vec3 N=inverseTransformDirection(normal,viewMatrix);
 float nv=max(.001,dot(N,V));
 float a=roughness*roughness;
 float a2=a*a;
 vec3 stretch=normalize(a*V+(1.-a)*nv*N);
 float nz=max(0.,dot(N,stretch));
 // Continuous orthonormal basis away from the bottom pole.
 float hTerm=1./max(.00001,1.+N.y);
 vec3 X=vec3(1.-N.x*N.x*hTerm,-N.x,-N.x*N.z*hTerm);
 vec3 Y=vec3(-N.x*N.z*hTerm,-N.z,1.-N.z*N.z*hTerm);
 vec3 integral=vec3(0.);
 float weightSum=0.;
 vec2 phi=vec2(1.,0.);
 for(int j=0;j<${count};j++){
   float u=(float(j)+.5)/${count}.;
   float z=1.-u*(1.+nz);
   vec3 v=stretch+N*z+sqrt(max(0.,1.-z*z))*(X*phi.x+Y*phi.y);
   phi=mat2(-.7373689,.6754903,-.6754903,-.7373689)*phi;
   vec3 H=normalize(v*a+N*(1.-a)*dot(v,N));
   vec3 L=reflect(-V,H);
   float nl=dot(L,N);
   if(nl<=0.)continue;
   float G=2.*nl/(nl+sqrt(a2+(1.-a2)*nl*nl));
   float d=1.-(1.-a2)*pow2(saturate(dot(H,N)));
   float omega=(2.*PI*(nv+sqrt(a2+(1.-a2)*nv*nv))*d*d)/(${count}.*a2);
   float width=clamp(${ball ? ".36" : cap ? ".53" : ".64"}*sqrt(sqrt(omega)),.0525,.68);
   vec3 lookup=${dome ? "localRay(P,L)" : "L"};
   vec3 value=textureCubeUV(envMap,lookup,width).rgb;
   vec3 other;
 `;
  if (!q.has("noHits")) {
    if (dome || cap)
      code += `
    float hit=sphereHit(P-centerBall(),L,4.25);
    if(hit>.015)value=bounce(L,normalize(P+hit*L-centerBall()),false,width);
    else if(fittingHit(P,L,other))value=bounce(L,other,false,width)*.58;
    ${cap ? "else if(gongHit(P,L,other))value=bounce(L,other,true,width);" : ""}
 `;
    else
      code += `
   ${ball ? "if(rodHit(P,L,other))value=bounce(L,other,false,width)*.75; else" : ""}
   if(gongHit(P,L,other)){
      value=bounce(L,other,true,width);
      ${
        ball && !q.has("noDynamic")
          ? `vec4 shell=textureLod(movingMap,L,clamp(log2(max(1.,90.*width*width)),0.,6.));
      value=mix(value,value*(1.-shell.a)+shell.rgb,.24);`
          : ""
      }
   }
   else if(fittingHit(P,L,other))value=bounce(L,other,false,width);
   ${
     ball
       ? "else value*=planeShadow(P,L);"
       : `else {
      float t=sphereHit(P-centerBall(),L,4.25);
      if(t>.015)value=bounce(L,normalize(P+t*L-centerBall()),false,width);
   }`
   }
 `;
  }
  code += `
   integral+=value*G;
   weightSum+=G;
 }
 ${
   ball && !q.has("noDynamic")
     ? `
    vec4 hull=textureLod(movingMap,reflectVec,clamp(log2(max(1.,145.*roughness*roughness)),0.,7.));
    localColor=localColor*(1.-hull.a)+hull.rgb;
 `
     : ""
 }
 localColor=mix(localColor,integral/max(.0001,weightSum),${ball ? ".55" : cap ? ".8" : "1."});
 `;
  if (adaptive) {
    uniforms.bellRaySteps = reflectionSteps;
    code =
      "int rayCount=min(bellRaySteps," +
      count +
      ");\n" +
      code
        .replace("j<" + count + ";", "j<rayCount;")
        .replaceAll(count + ".", "float(rayCount)");
    return { helpers: "uniform int bellRaySteps;\n" + helpers(), code };
  }
  return { helpers: helpers(), code };
}

// Reproject only rays that intersect the other winding. For a merged GLB
// primitive, side selection is per fragment in the physical unit system.
export const windingRay = `
  float signX=point.x>-.004?1.:-1.;
  vec3 from=vec3(-.004+signX*.020,.027,.0125);
  vec3 to=vec3(-.004-signX*.020,.027,.0125);
  vec2 deltaC=point.xy-to.xy;
  float aa=max(.00001,dot(ray.xy,ray.xy));
  float bb=dot(deltaC,ray.xy);
  float detC=bb*bb-aa*(dot(deltaC,deltaC)-.01025*.01025);
  if(detC>0.&&bb<0.){
    float t=(-bb-sqrt(detC))/aa;
    vec3 hit=point+t*ray;
    float w=(1.-smoothstep(.0145,.0164,abs(hit.z-to.z)))*smoothstep(0.,.000015,detC);
    ray=normalize(mix(ray,normalize(hit-from),w));
  }
`;
// Four exterior face captures use one sampler. Tile the already filtered
// linear-half PMREMs without resampling or applying an output transform.
export function packFaces(
  r: T.WebGLRenderer,
  fields: Map<string, T.WebGLRenderTarget>,
) {
  const first = fields.get("flangeLF");
  if (!first) return;
  const { width: w, height: h } = first;
  const target = new T.WebGLRenderTarget(w * 2, h * 2, {
    type: T.HalfFloatType,
    depthBuffer: false,
  });
  const previous = r.getRenderTarget();
  const material = new T.ShaderMaterial({
    uniforms: { source: { value: first.texture } },
    depthWrite: false,
    depthTest: false,
    blending: T.NoBlending,
    vertexShader:
      "varying vec2 p;void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader:
      "varying vec2 p;uniform sampler2D source;void main(){gl_FragColor=texture2D(source,p);}",
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const auto = r.autoClear;
  try {
    r.autoClear = false;
    for (const [i, id] of [
      "flangeLF",
      "flangeRF",
      "flangeLB",
      "flangeRB",
    ].entries()) {
      material.uniforms.source.value = fields.get(id)!.texture;
      material.uniformsNeedUpdate = true;
      target.viewport.set((i % 2) * w, Math.floor(i / 2) * h, w, h);
      r.setRenderTarget(target);
      r.render(quad, camera);
    }
    fields.set("faces", target);
  } finally {
    r.setRenderTarget(previous);
    r.autoClear = auto;
    quad.geometry.dispose();
    material.dispose();
  }
}
export function flangeEnvironment(
  fields: Map<string, T.WebGLRenderTarget>,
  u: Record<string, T.IUniform>,
) {
  const chunk = T.ShaderChunk.cube_uv_reflection_fragment;
  const core = chunk
    .slice(
      chunk.indexOf("vec3 bilinearCubeUV"),
      chunk.indexOf("#define cubeUV_r0"),
    )
    .replace(
      "bilinearCubeUV( sampler2D envMap,",
      "tileFetch(vec2 tile, sampler2D envMap,",
    )
    .replace(
      "uv.y *= CUBEUV_TEXEL_HEIGHT;",
      "uv.y *= CUBEUV_TEXEL_HEIGHT; uv=(uv+tile)*.5;",
    );
  const filter = chunk
    .slice(chunk.indexOf("vec4 textureCubeUV"), chunk.lastIndexOf("#endif"))
    .replace(
      "textureCubeUV( sampler2D envMap,",
      "tileSample(vec2 tile,sampler2D envMap,",
    )
    .replaceAll("bilinearCubeUV( envMap,", "tileFetch(tile,envMap,");
  u.faces = { value: fields.get("faces")!.texture };
  const code = `
   vec3 faceN=inverseTransformDirection(normal,viewMatrix);
   float axis=point.z>.0125?1.:-1.;
   float facing=faceN.z*axis;
   vec2 tile=vec2(point.x<-.004?0.:1.,axis>0.?0.:1.);
   vec3 facet=tileSample(tile,faces,ray,roughness).rgb;
   // The pole through the capture point was excluded from the exterior
   // maps. Restore the near axial shaft's solid angle around each hole.
   vec2 delta=point.xy-vec2(point.x<-.004?-.024:.016,.027);
   float limit=axis>0.?.013:.004;
   float t=clamp(-dot(delta,ray.xy)/max(.00001,dot(ray.xy,ray.xy)),0.,limit/max(.01,axis*ray.z));
   float sep=length(delta+t*ray.xy);
   float w=.00065+roughness*roughness*t;
   float solid=(1.-smoothstep(.00555-w,.00555+w,sep))*smoothstep(.0,.15,axis*ray.z);
   facet*=mix(1.,.12,solid);
   localColor=mix(localColor,facet,smoothstep(.04,.85,facing));`;
  return {
    uniforms: "uniform sampler2D faces;\n",
    helpers: core + filter,
    code,
  };
}

// The PMREM origin is inside the winding. A specular ray from a raised
// wire can see the studio above a flange hidden from the centre of the coil.
// Project to the two actual flange planes, smooth by the reflected lobe size.
export const windingVisibility = `
  float stopZ=ray.z>0.?.0285:-.0035;
  float travel=(stopZ-point.z)/(abs(ray.z)>.001?ray.z:.001);
  float span=abs(travel)*roughness*roughness*1.55+.00025;
  float r=length(point.xy+travel*ray.xy-from.xy);
  float hit=(1.-smoothstep(.0133-span,.0133+span,r))*step(0.,travel);
  float openSky=smoothstep(.06,.41,reflectVec.y)*(1.-hit);
  float sideLine=max(0.,-dot(point.xy-to.xy,reflectVec.xy)/max(.001,dot(reflectVec.xy,reflectVec.xy)));
  float separation=length(point.xy+reflectVec.xy*sideLine-to.xy);
  float blocked=(1.-smoothstep(.009,.014,separation))*(1.-smoothstep(.015,.019,abs(point.z+sideLine*reflectVec.z-to.z)));
  localColor=mix(localColor,base,openSky*(1.-blocked));
`;
