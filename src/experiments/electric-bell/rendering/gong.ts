import * as T from 'three';

// The gong deforms by at most 0.7%. Reuse its expensive view-dependent brass
// shading on the live mesh, never its silhouette, position, or depth. Capture
// the gong alone so neither the screw nor a passing hammer can leave a mark.
export function gongSurface(renderer: T.WebGLRenderer, gong: T.Mesh, display = false) {
  const map = new T.WebGLRenderTarget(1, 1);
  if (display) {
    map.texture.colorSpace = T.SRGBColorSpace;
    map.texture.internalFormat = 'RGBA8';
    Object.assign(map, {isXRRenderTarget:true});
  }
  const reference = new T.Matrix4();
  const uv = new T.Vector4();
  const material = new T.ShaderMaterial({
    uniforms: { surface: { value: map.texture }, reference: { value: reference }, rect: { value: uv } },
    toneMapped: false,
    vertexShader: `
      uniform mat4 reference;
      varying vec4 projected;
      void main() {
        projected = reference * vec4(position,1.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      uniform vec4 rect;
      uniform sampler2D surface;
      varying vec4 projected;
      void main() {
        vec2 p = (projected.xy/projected.w) * rect.xy + rect.zw;
        vec4 c = texture2D(surface,p);
        // Bilinear footprints at grazing angles can touch transparent texels.
        if (c.a < .02) c = texture2D(surface,mix(p,vec2(.5),.025));
        gl_FragColor = vec4(c.rgb / max(c.a,.02),1.);
      }`,
  });
  let valid = false;
  return {
    material,
    capture(scene: T.Scene, camera: T.Camera, view: T.Matrix4, w: number, h: number) {
      valid = false;
      gong.updateWorldMatrix(true, false);
      reference.multiplyMatrices(view, gong.matrixWorld);
      if (!gong.geometry.boundingBox) gong.geometry.computeBoundingBox();
      const { min, max } = gong.geometry.boundingBox!.clone().applyMatrix4(reference);
      if (min.x < -1 || min.y < -1 || max.x > 1 || max.y > 1 || min.z <= -1) return;
      const x = Math.floor((min.x + 1) * w / 2) - 2, y = Math.floor((min.y + 1) * h / 2) - 2;
      const width = Math.ceil((max.x + 1) * w / 2) - x + 2, height = Math.ceil((max.y + 1) * h / 2) - y + 2;
      map.setSize(width, height);
      map.viewport.set(-x, -y, w, h);
      uv.set(w / 2 / width, h / 2 / height, (w / 2 - x) / width, (h / 2 - y) / height);
      const alpha = renderer.getClearAlpha();
      gong.visible = true;
      try {
        renderer.setRenderTarget(map);
        renderer.setClearAlpha(0);
        renderer.clear();
        renderer.render(scene, camera);
        valid = true;
      } finally {
        renderer.setClearAlpha(alpha);
        renderer.setRenderTarget(null);
        gong.visible = false;
      }
    },
    apply() {
      if (valid) gong.material = material;
    },
    dispose() { map.dispose(); material.dispose(); },
  };
}
