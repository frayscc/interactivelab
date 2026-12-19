// Bell-only study. A deliberately uses the previous wear=D implementation unmodified.
import * as T from "three";
import { simple, adaptive, keySize, fillSize, directSteps } from "./classroom";
import { pendingResources, trackDelivery } from "./delivery";
import {
  refined,
  splitCoils,
  traced,
  opticalShader,
  windingRay,
  windingVisibility,
  flangeEnvironment,
  packFaces,
} from "./optics";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { termRig } from "./term-webgl";
import { liveReflections, type LiveSet, type Audit } from "./hybrid-live";
import {
  loadTransform,
  matchColor,
  diskLights,
  glossyIntegral,
  nearField,
} from "./hybrid-optics";
import { softenReceiver } from "./soft-shadow";

const q = new URLSearchParams(location.search);
const mode = termRig ? q.get("hybrid") : null;
export const hybridEnabled = mode === "B" || mode === "C" || mode === "D";
export const cyclesProbes = mode === "C" || mode === "D";
const live = mode === "D";
const root = "/assets/experiments/electric-bell/build/rendering-spike/hybrid/";
type Capture = {
  id: string;
  position: T.Vector3Tuple;
  file: string;
  receivers: string[];
  exclude: string[];
};
type Manifest = { probes: Capture[] };
type Mesh = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
const read = async (file: string) => {
  const r = await fetch(root + file);
  if (!r.ok) throw new Error("Missing hybrid asset " + file);
  return r.json();
};
const ready = await pendingResources;
const source: Record<string, number[] | Float32Array> =
  ready?.source ?? (hybridEnabled ? await read("uv.json") : {});
const indirect =
  ready?.fields.get("indirect") ??
  (hybridEnabled
    ? await new EXRLoader().loadAsync(root + "indirect.exr")
    : null);
const lut =
  ready?.lut ??
  (live && !q.has("noLut") ? await loadTransform(root + "agx.bin") : null);
const sky =
  ready?.fields.get("sky") ??
  (live && !q.has("noSky")
    ? await new EXRLoader().loadAsync(root + "sky.exr")
    : null);
const manifest: Manifest =
  ready?.layout.prior ??
  (cyclesProbes ? await read("probes.json") : { probes: [] });
const localRoot = root.replace("hybrid/", "optics/");
const extra: Manifest =
  ready?.layout.extra ??
  (splitCoils
    ? await fetch(localRoot + "probes.json").then((r) => r.json())
    : { probes: [] });
const allFields = [
  ...extra.probes,
  ...manifest.probes.filter((p) => !extra.probes.some((f) => f.id === p.id)),
];
const hdr = new Map<string, T.DataTexture>();
async function loadField(p: Capture) {
  const map =
    ready?.fields.get(p.file.slice(0, -4)) ??
    (await new EXRLoader().loadAsync(
      (extra.probes.includes(p) ? localRoot : root) + p.file,
    ));
  map.mapping = T.EquirectangularReflectionMapping;
  hdr.set(p.id, map);
}
if (refined) await Promise.all(allFields.map(loadField));
else for (const p of allFields) await loadField(p);
const dynamicNames = [
  "bell_dome",
  "contact_screw001",
  "armature_bar",
  "armature_rivets",
  "contact_leaf_strip",
  "contact_pad",
  "hammer_ball",
  "hammer_rod",
  "spring_strip",
  "switch_blade",
  "switch_handle",
];
const names = Object.keys(source);
const probeFor = (name: string) =>
  allFields.find((c) => c.receivers.includes(name))?.id;

export function installHybrid(
  renderer: T.WebGLRenderer,
  model: T.Group,
  lights: T.Group,
  table: T.MeshStandardMaterial,
  environment: T.Texture,
) {
  if (!indirect || !mode) return;
  if (names.length !== 34 || dynamicNames.some((n) => n in source))
    throw Error("Static light atlas contains a moving part or is incomplete");
  const atlas = indirect.clone();
  atlas.channel = 1;
  atlas.magFilter = T.LinearFilter;
  atlas.minFilter = T.LinearFilter;
  atlas.generateMipmaps = false; // Do not bleed through the UV gutter at oblique angles.
  atlas.needsUpdate = true;
  const bakeGain = Number(q.get("gain") ?? "1");
  const probes = new Map<string, T.WebGLRenderTarget>();
  if (cyclesProbes) {
    const generator = new T.PMREMGenerator(renderer);
    try {
      for (const p of allFields) {
        if (dynamicNames.some((n) => !p.exclude.includes(n)))
          throw Error("Moving part in " + p.id);
        const t = hdr.get(p.id)!;
        const target = generator.fromEquirectangular(t);
        probes.set(p.id, target);
        t.dispose();
      }
    } finally {
      generator.dispose();
    }
  }
  if (splitCoils) packFaces(renderer, probes);
  const audit: Audit = {
    mode,
    staticNames: names,
    dynamicNames,
    updates: 0,
    probeUpdates: {},
    forceRefresh() {},
    atlas: atlas.image.width,
    probes: manifest.probes.map((p) => p.id),
    ...(refined ? { optics: extra.probes.map((p) => p.id) } : {}),
  };
  Object.assign(window, { hybridAudit: audit });
  const byName = new Map<string, Mesh>();
  const fade = { value: 1 };
  let overlays: LiveSet | undefined;
  for (const name of [...names, ...dynamicNames]) {
    const mesh = model.getObjectByName(name) as Mesh;
    if (!mesh?.isMesh) throw new Error("Missing mesh " + name);
    byName.set(name, mesh);
    // Register distinct materials BEFORE StageHost creates its fade buckets.
    const mat = (mesh.material = mesh.material.clone());
    if (source[name]) {
      const original = mesh.geometry;
      if (source[name].length !== original.index!.count * 2)
        throw Error("UV count " + name);
      const unrolled = original.toNonIndexed();
      unrolled.setAttribute(
        "uv1",
        new T.Float32BufferAttribute(source[name], 2),
      );
      const count = unrolled.getAttribute("position").count;
      unrolled.setIndex(
        new T.BufferAttribute(
          Uint32Array.from({ length: count }, (_, i) => i),
          1,
        ),
      );
      mesh.geometry = unrolled;
      original.dispose();
      mat.lightMap = atlas;
      mat.lightMapIntensity = Math.PI * bakeGain;
    }
    const id = probeFor(name);
    if (id) {
      mat.envMap = probes.get(id)!.texture;
      mat.envMapIntensity = 1;
    }
    // Previous shader hooks are installed on first draw, after material cloning.
    const before = mesh.onBeforeRender;
    mesh.onBeforeRender = function (...args) {
      mesh.onBeforeRender = before;
      before.apply(mesh, args);
      const final = mesh.material;
      if (live && name !== "base_board" && name !== "bell_dome")
        softenReceiver(final);
      if (live && name === "bell_dome") final.aoMapIntensity = 1;
      patch(final, name, id, environment, probes, fade, overlays, model);
    };
  }
  if (live) {
    const key = lights.children[0] as T.DirectionalLight;
    key.shadow.mapSize.set(keySize, keySize);
    key.shadow.normalBias = 0.00011;
    key.shadow.bias = -0.00009;
    const fill = lights.children[1] as T.DirectionalLight;
    fill.castShadow = !simple && !q.has("noFillShadow");
    fill.shadow = key.shadow.clone();
    fill.shadow.mapSize.set(fillSize, fillSize);
    if (lut) matchColor(table, lut);
    overlays = liveReflections(
      model,
      lights,
      byName,
      manifest.probes,
      audit,
      fade,
    );
  } else {
    model.addEventListener("added", () => {
      const scene = model.parent as T.Scene;
      const before = scene.onBeforeRender;
      const transparent = new WeakMap<T.Material, boolean>();
      scene.onBeforeRender = function (...args) {
        before.apply(scene, args);
        args[0].shadowMap.needsUpdate = true;
        for (const mesh of byName.values()) {
          const mat = mesh.material;
          if (transparent.get(mat) !== mat.transparent) {
            mat.needsUpdate = true;
            transparent.set(mat, mat.transparent);
          }
        }
        fade.value = blend(model);
      };
      model.addEventListener("removed", () => {
        scene.onBeforeRender = before;
      });
    });
  }
  if (ready && sky)
    trackDelivery(
      renderer,
      model,
      table,
      probes,
      atlas,
      sky,
      audit.forceRefresh,
      packFaces,
    );
  table.addEventListener("dispose", () => {
    overlays?.dispose();
    probes.forEach((p) => p.dispose());
    atlas.dispose();
    lut?.dispose();
    sky?.dispose();
  });
}

function blend(model: T.Group) {
  return 1 - T.MathUtils.smoothstep(model.userData.bellMorph ?? 0, 0.001, 0.35);
}

function patch(
  m: T.MeshStandardMaterial,
  name: string,
  id: string | undefined,
  environment: T.Texture,
  targets: Map<string, T.WebGLRenderTarget>,
  fade: { value: number },
  overlays: LiveSet | undefined,
  model: T.Group,
) {
  const prev = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  const right = id === "coilL" || id === "flangeL";
  const dynamic = q.has("noDynamic") ? undefined : overlays?.forMesh.get(name);
  const dome = name === "bell_dome";
  const skyWeight = Number(q.get("sky") ?? ".9");
  const local = Number(q.get("local") ?? "1");
  const version = [mode, key, name, skyWeight, local].join("/");
  m.customProgramCacheKey = () => version;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    let declarations = "uniform float roomMix;\n";
    s.uniforms.roomMix = fade;
    let code = s.fragmentShader;
    if (m.lightMap) {
      // Diffuse/Indirect (no albedo) is outgoing diffuse per unit reflectance.
      // Scale by PI for Three's irradiance convention. Keep the environment's
      // direct diffuse term separate and attenuate its occluded contribution.
      if (sky) {
        declarations += "uniform sampler2D skyIrradiance;\n";
        s.uniforms.skyIrradiance = { value: sky };
      }
      const maps = T.ShaderChunk.lights_fragment_maps
        .replace(
          "irradiance += lightMapIrradiance;",
          "irradiance += roomMix * lightMapIrradiance;",
        )
        .replace(
          "iblIrradiance += getIBLIrradiance( geometryNormal );",
          sky
            ? "iblIrradiance += mix(getIBLIrradiance(geometryNormal),PI*texture2D(skyIrradiance,vLightMapUv).rgb,roomMix);"
            : "iblIrradiance += mix(1., " +
                skyWeight.toFixed(4) +
                ", roomMix)*getIBLIrradiance( geometryNormal );",
        );
      code = code.replace("#include <lights_fragment_maps>", maps);
    }
    if (id) {
      // Keep the D studio's diffuse sky unchanged. Only replace incoming
      // specular radiance. Both PMREMs have the same cubeUV packing.
      declarations += "uniform sampler2D outsideSky;\n";
      s.uniforms.outsideSky = { value: environment };
      if (right) {
        declarations += "uniform sampler2D rightEnv;\n";
        s.uniforms.rightEnv = {
          value: targets.get(id === "flangeL" ? "flangeR" : "coilR")!.texture,
        };
      }
      let body = `
        vec3 point=cameraPosition-vViewPosition*mat3(viewMatrix);
        vec3 ray=reflectVec;
      `;
      if (live && dome && !q.has("flat")) {
        // Finite coil surface rather than a distant wall at the side of the gong.
        declarations += nearField;
        body += "ray=coilRay(point,reflectVec);\n";
        body +=
          "float blur=roughness*mix(1.,.66,smoothstep(.018,.12,length(ray-reflectVec)));\n";
      }
      if (splitCoils && id === "coilL" && !q.has("noParallaxCoil"))
        body += windingRay;
      body += `
        vec3 base=textureCubeUV(outsideSky,reflectVec,roughness).rgb * ${termRig!.env.toFixed(5)};
        vec3 localColor=textureCubeUV(envMap,ray,${live && dome && !q.has("flat") ? "blur" : "roughness"}).rgb;
      `;
      if (live && dome && !q.has("flat") && !q.has("single"))
        body += glossyIntegral;
      if (live && name === "bell_cap_nut")
        body += "localColor=mix(localColor,base,.8);\n";
      if (right)
        body +=
          "if(point.x > -.004) localColor=textureCubeUV(rightEnv,ray,roughness).rgb;\n";
      if (
        splitCoils &&
        id === "coilL" &&
        !q.has("noParallaxCoil") &&
        !q.has("noVisibility")
      )
        body += windingVisibility;
      if (
        id === "flangeL" &&
        targets.has("flangeLF") &&
        !q.has("singleFlange")
      ) {
        const faces = flangeEnvironment(targets, s.uniforms);
        code = code.replace(
          "#include <envmap_physical_pars_fragment>",
          faces.helpers + "\n#include <envmap_physical_pars_fragment>",
        );
        declarations += faces.uniforms;
        body += faces.code;
      }
      if (traced(name)) {
        const optics = opticalShader(name, s.uniforms, targets, model);
        code = code.replace(
          "#include <envmap_physical_pars_fragment>",
          optics.helpers + "\n#include <envmap_physical_pars_fragment>",
        );
        body += optics.code;
      }
      if (dynamic) {
        const result = dynamic(s.uniforms);
        declarations += result.uniforms;
        if (!traced(name) || dome || name === "bell_cap_nut")
          body += result.code;
      }
      body += "return mix(base,localColor,roomMix*" + local.toFixed(4) + ");";
      const env = T.ShaderChunk.envmap_physical_pars_fragment
        .replace(
          "textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 )",
          "textureCubeUV( outsideSky, worldNormal, 1.0 )",
        )
        .replace(
          "PI * envMapColor.rgb * envMapIntensity",
          "PI * envMapColor.rgb * " + termRig!.env.toFixed(5),
        )
        .replace(
          /vec4 envMapColor = textureCubeUV\( envMap, envMapRotation \* reflectVec, roughness \);\s*return envMapColor.rgb \* envMapIntensity;/,
          body,
        );
      if (!env.includes("vec3 localColor"))
        throw Error("Check r170 reflection shader");
      const localScatter =
        live && dome
          ? env.replace(
              "PI * envMapColor.rgb * " + termRig!.env.toFixed(5),
              "PI * mix(envMapColor.rgb*" +
                termRig!.env.toFixed(5) +
                ", textureCubeUV(envMap,worldNormal,1.).rgb,roomMix)",
            )
          : env;
      code = code.replace(
        "#include <envmap_physical_pars_fragment>",
        localScatter,
      );
    }
    // The coil's clearcoat and substrate explicitly share the same ORM map.
    // Reuse its sampler so this stays within WebGL 2's 16 fragment units.
    if (
      live &&
      m instanceof T.MeshPhysicalMaterial &&
      m.clearcoatRoughnessMap &&
      m.clearcoatRoughnessMap === m.roughnessMap
    ) {
      code = code.replace(
        "#include <lights_physical_fragment>",
        T.ShaderChunk.lights_physical_fragment.replace(
          "texture2D( clearcoatRoughnessMap,",
          "texture2D( roughnessMap,",
        ),
      );
    }
    if (sky && m.lightMap && !q.has("oldAO")) {
      code = code.replace(
        "#include <aomap_fragment>",
        T.ShaderChunk.aomap_fragment.replace(
          "reflectedLight.indirectDiffuse *= ambientOcclusion;",
          "reflectedLight.indirectDiffuse *= mix(ambientOcclusion,1.,roomMix);",
        ),
      );
    }
    if (refined && m.metalnessMap && m.metalnessMap === m.roughnessMap) {
      code = code.replace(
        "#include <metalnessmap_fragment>",
        T.ShaderChunk.metalnessmap_fragment.replace(
          "texture2D( metalnessMap,",
          "texture2D( roughnessMap,",
        ),
      );
    }
    if (
      refined &&
      !q.has("oldAO") &&
      ["bell_dome", "coil_bobbin_left"].includes(name)
    ) {
      code = code
        .replace("#include <aomap_fragment>", T.ShaderChunk.aomap_fragment)
        .replace(
          "reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );",
          "reflectedLight.indirectSpecular *= mix(computeSpecularOcclusion(dotNV,ambientOcclusion,material.roughness),1.,roomMix);",
        );
    }
    if (refined && dome && !q.has("oldBasis")) {
      // The r170 TBN is geometric. Reproject the lathe axis onto the normal
      // AFTER normal mapping, so a scratch also bends the direct GGX lobe.
      const line =
        "material.anisotropyB = tbn[ 1 ] * anisotropyV.x - tbn[ 0 ] * anisotropyV.y;";
      if (!code.includes(line))
        throw Error("Unexpected Three.js anisotropy basis");
      code = code.replace(
        line,
        `
        material.anisotropyT=normalize(material.anisotropyT-normal*dot(normal,material.anisotropyT));
        material.anisotropyB=normalize(cross(normal,material.anisotropyT));`,
      );
    }
    if (live && !simple && !q.has("point")) {
      // Keep the same spiral samples, but compile each direct-light loop
      // with a constant bound. uniformLoops reproduces the earlier trial.
      const fixed = adaptive && !q.has("uniformLoops");
      const specular = traced(name) || id === "coilL" || id === "coilR";
      const steps =
        q.has("studioOnly") && !specular ? 1 : keySize === 2048 ? 5 : 9;
      code = diskLights(
        code,
        refined && !q.has("oldSun") ? 96 : 16,
        fixed ? steps : undefined,
      );
      if (adaptive) {
        declarations += "uniform int bellSunSteps;\n";
        s.uniforms.bellSunSteps = directSteps;
        if (!fixed)
          code = code.replace("const int count=16;", "int count=bellSunSteps;");
      }
    }
    s.fragmentShader = declarations + code;
  };
  if (lut) matchColor(m, lut);
  m.needsUpdate = true;
}
