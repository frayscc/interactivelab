import * as T from 'three';

// A full-screen gl_FragDepth copy forces the integrated GPU to rewrite every
// sample of the MSAA depth buffer. Instead consult the fixed depth only at
// fragments covered by moving meshes, shadows, or classroom annotations.
// Hardware depth still resolves intersections between live meshes.
export function cachedOcclusion() {
  const depth: T.IUniform<T.DepthTexture | null> = { value: null };
  const active = { value: false };
  const offset = { value: new T.Vector4() };
  const patched = new WeakSet<T.Material>();

  function attach(material: T.Material) {
    if (patched.has(material)) return;
    patched.add(material);
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + '-bell-occlusion';
    material.onBeforeCompile = function (s, renderer) {
      compile.call(this, s, renderer);
      s.uniforms.bellDepth = depth;
      s.uniforms.bellCached = active;
      s.uniforms.bellOffset = offset;
      s.fragmentShader = `
        uniform highp sampler2D bellDepth;
        uniform bool bellCached;
        uniform vec4 bellOffset;
      ` + s.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, `
        void main() {
          if (bellCached) {
            ivec2 pixel = ivec2((gl_FragCoord.xy - bellOffset.xy) * bellOffset.zw);
            if (gl_FragCoord.z > texelFetch(bellDepth, pixel, 0).r) discard;
          }
      `);
    };
    material.needsUpdate = true;
  }

  return {
    attach,
    begin(target: T.WebGLRenderTarget, viewport: T.Vector4) {
      depth.value = target.depthTexture;
      offset.value.set(viewport.x, viewport.y, target.width / viewport.z, target.height / viewport.w);
      active.value = true;
    },
    end() {
      active.value = false;
      depth.value = null;
    },
  };
}
