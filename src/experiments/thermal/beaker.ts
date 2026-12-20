import type { MeshStandardMaterial } from 'three';

/** Glass finish for the shared beaker CAD. Rim and foot heights are in metres. */
export function polishBeaker(m: MeshStandardMaterial) {
  if (m.userData.polishedBeaker) return;
  m.userData.polishedBeaker = true;
  const previous = m.onBeforeCompile;
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => key + '-beaker';
  m.onBeforeCompile = (shader, renderer) => {
    previous.call(m, shader, renderer);
    shader.vertexShader =
      'varying float wallHeight;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nwallHeight = (modelMatrix * vec4(transformed,1.)).y;',
      );
    shader.fragmentShader =
      'varying float wallHeight;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
          float edge = 1. - smoothstep(.04, .55, abs(dot(normal, normalize(vViewPosition))));
          float lip = max(smoothstep(.094, .096, wallHeight), 1. - smoothstep(.020, .023, wallHeight));
          float reflection = smoothstep(.08, .8, max(totalSpecular.r, totalSpecular.b));
          outgoingLight = .18 * totalDiffuse + 2.4 * totalSpecular;
          outgoingLight *= 1. - .78 * max(lip, edge);
          diffuseColor.a = mix(.085, .87, max(max(lip * .8, edge), reflection));
          #include <opaque_fragment>
        `,
      );
  };
}
