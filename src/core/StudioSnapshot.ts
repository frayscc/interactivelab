import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export const fullHD = 1920 * 1080;
const MiB = 1024 * 1024;

function surface(samples: number) {
  // Same display transform as the main framebuffer, with sampleable depth.
  return Object.assign(new T.WebGLRenderTarget(1, 1, {
    samples,
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    colorSpace: T.SRGBColorSpace, internalFormat: 'RGBA8',
    minFilter: T.NearestFilter, magFilter: T.NearestFilter,
  }), { isXRRenderTarget: true });
}

// Build a full-resolution color/depth pair. Above 1080p the MSAA storage
// covers one band at a time. No camera re-projection, texture filtering,
// CPU readback, or assembly pass on subsequent hits.
export function studioSnapshot(renderer: T.WebGLRenderer, adaptive: boolean) {
  const samples = Math.min(4, renderer.capabilities.maxSamples);
  const image = surface(samples);
  const gl = renderer.getContext();
  const maxSide = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  let band: ReturnType<typeof surface> | undefined;
  let pack: T.ShaderMaterial | undefined;
  let quad: FullScreenQuad | undefined;
  let failed = false;

  function supported(w: number, h: number) {
    // Budget 80 MiB for the stored RGBA8 + depth and at most 48 MiB
    // for the reusable 4x MSAA work surface (including its resolve).
    return w <= maxSide && h <= maxSide && w * h * 8 <= 80 * MiB;
  }

  function releaseBand() {
    band?.dispose();
    pack?.dispose();
    quad?.dispose();
    band = pack = quad = undefined;
  }

  function allocateBand() {
    band = surface(samples);
    pack = new T.ShaderMaterial({
      uniforms: { rgb: {value: band.texture}, z: {value: band.depthTexture}, row: {value: 0} },
      depthTest: true, depthFunc: T.AlwaysDepth, depthWrite: true,
      toneMapped: false, blending: T.NoBlending,
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `
        uniform sampler2D rgb;
        uniform highp sampler2D z;
        uniform int row;
        void main(){
          ivec2 p = ivec2(gl_FragCoord.xy) - ivec2(0,row);
          gl_FragColor = texelFetch(rgb,p,0);
          gl_FragDepth = texelFetch(z,p,0).r;
        }`,
    });
    quad = new FullScreenQuad(pack);
  }

  function capture(scene: T.Scene, camera: T.Camera, w: number, h: number) {
    const resized = image.width !== w || image.height !== h;
    if (resized) failed = false;
    if (failed) return false;
    const split = adaptive && w * h > fullHD;
    if (!split && band) releaseBand();
    image.setSize(w, h);
    image.samples = split ? 0 : samples;
    renderer.setRenderTarget(image);
    if (adaptive && resized && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      failed = true;
      return false;
    }
    renderer.clear();
    if (!split) {
      renderer.render(scene, camera);
      return true;
    }

    if (!band) allocateBand();
    const strip = band!;
    // Even offsets preserve the shader's 2x2 derivative groups for mip selection.
    const rows = 2 * Math.floor(48 * MiB / (2 * w * 8 * (samples + 1)));
    const count = Math.ceil(h / rows);
    const height = 2 * Math.ceil(h / (2 * count));
    strip.setSize(w, height);
    for (let y = 0; y < h; y += height) {
      strip.viewport.set(0, -y, w, h);
      renderer.setRenderTarget(strip);
      if (!y && resized && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        failed = true;
        return false;
      }
      renderer.clear();
      renderer.render(scene, camera);
      image.viewport.set(0, y, w, Math.min(height, h - y));
      renderer.setRenderTarget(image);
      pack!.uniforms.row.value = y;
      quad!.render(renderer);
    }
    image.viewport.set(0, 0, w, h);
    return true;
  }

  return { image, capture, supported, dispose() { releaseBand(); image.dispose(); } };
}
