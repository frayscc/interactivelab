import { defineConfig } from "vite";
import path from "node:path";
import { classroomIdle } from "./classroom-idle.mjs";

// This server alone can opt the bell into the study profile. Keep the application's
// imports, production build, other experiments and baseline function body intact.
const bellStudio = path.resolve("src/experiments/electric-bell/studio.ts");
const preview = {
  name: "electric-bell-fidelity-preview",
  enforce: "pre",
  transform(source, id) {
    if (id === path.resolve("src/main.ts")) {
      return (
        'import { markFrame, finishFrame, adaptive as paceBell } from "/scripts/rendering-spike/classroom.ts";\n' +
        source
          .replace(
            "const didRender = host.renderIfNeeded",
            "markFrame(now); const didRender = host.renderIfNeeded",
          )
          .replace(
            "const tel = activeExp.getTelemetry();",
            "finishFrame(host,didRender);const tel = activeExp.getTelemetry();",
          )
          .replace(
            "host.updateDynamicDpr(renderDelta);",
            "if (!paceBell) host.updateDynamicDpr(renderDelta);",
          )
      );
    }
    if (id === path.resolve("src/core/StageHost.ts")) {
      // A 60 Hz morph can stall between LabShell's .002 target tolerance
      // and the stage's .0005 per-frame cutoff. Preserve fractional steps
      // exclusively while the bell preview owns the stage.
      const cutoff = "Math.abs(m - this.morphValue) < 0.0005";
      if (!source.includes(cutoff)) this.error("Stage morph filter changed");
      return (
        'import {pace} from "/scripts/rendering-spike/classroom.ts";\n' +
        'import {delivery,pendingModel,deliveryModel} from "/scripts/rendering-spike/delivery.ts";\n' +
        source
          .replace(
            "if (!needsFrame) {",
            "if (!pace(this,experimentActive || cameraAnimating || controlsMoved || this.cameraMoving,needsFrame)) { if(needsFrame){this.isIdle=false;return false;}",
          )
          .replace(
            "loadStudioHdriEnvironment(this.renderer,",
            "if (!delivery) loadStudioHdriEnvironment(this.renderer,",
          )
          .replace(
            "const gltf = await loader.loadAsync(url);",
            `const gltf = pendingModel && url === deliveryModel ? await loader.parseAsync(await pendingModel, "/") : await loader.loadAsync(url);
        if (delivery && url === deliveryModel) gltf.scene.addEventListener("deliverychange",()=>{
          this.requestRender(4);
          if(window.spike?.host===this)this.renderIfNeeded(false,false);
        });`,
          )
          .replace(
            cutoff,
            "Math.abs(m - this.morphValue) < (this.studioProfile?.tableMaterial.userData.bellPreview ? 1e-7 : 0.0005)",
          )
      );
    }
    if (id === path.resolve("src/experiments/electric-bell/index.ts")) {
      const url = "this.meta.modelUrl";
      const marker = "ctx.loadGltf(" + url + ")";
      if (!source.includes(marker)) this.error("Bell GLB loader changed");
      return (
        'import { termAsset } from "/scripts/rendering-spike/term-webgl.ts";\n' +
        classroomIdle(source)
          .replace(marker, "ctx.loadGltf(termAsset ?? " + url + ")")
          .replace(
            "const localReflectionsEnabled = opts.morphValue < 0.5;",
            "if (termAsset && this.modelRoot) this.modelRoot.userData.bellMorph = opts.morphValue;\n$&",
          )
      );
    }
    if (id !== bellStudio) return;
    const hook = "export function createBellStudio(";
    if (!source.includes(hook)) this.error("Bell studio entry point changed");
    return (
      source
        .replace(hook, "function baselineStudio(")
        .replace(
          "capture.environmentIntensity = 1.05;",
          "capture.environmentIntensity = capture.userData.termEnv ?? 1.05;",
        ) +
      `
      import { createPreviewStudio, previewEnabled, diagnosticStudio } from "/scripts/rendering-spike/fidelity.ts";
      export function createBellStudio(renderer, model) {
        if (!previewEnabled) {
          const studio = baselineStudio(renderer, model);
          diagnosticStudio(model);
          return studio;
        }
        return createPreviewStudio(renderer, model, {
          createDiffuserTexture, captureEnvironment, captureLocalReflections, disposeStudioCapture
        });
      }
    `
    );
  },
};
export default defineConfig({
  plugins: [preview],
  resolve: { dedupe: ["three"] },
  server: { port: 5176, strictPort: true },
  cacheDir: path.resolve("node_modules/.vite-spike"),
  optimizeDeps: {
    entries: [
      "scripts/rendering-spike/index.html",
      "scripts/rendering-spike/path.html",
    ],
    include: [
      "three",
      "three/addons/loaders/RGBELoader.js",
      "three/addons/loaders/EXRLoader.js",
      "three/addons/postprocessing/EffectComposer.js",
      "three/addons/postprocessing/RenderPass.js",
      "three/addons/postprocessing/GTAOPass.js",
      "three/addons/postprocessing/OutputPass.js",
    ],
  },
});
