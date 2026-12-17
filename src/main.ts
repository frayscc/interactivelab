import { BellPhysics } from './physics/BellPhysics';
import { BellAudio } from './physics/BellAudio';
import { BellSceneEngine } from './rendering/BellSceneEngine';
import { CameraDirector } from './interaction/CameraDirector';
import { LabelProjector } from './ui/LabelProjector';
import { SchematicPanel } from './ui/SchematicPanel';
import { AppController } from './ui/AppController';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('webgl-canvas') as HTMLCanvasElement;
  const labelsLayer = document.getElementById('labels-layer') as HTMLElement;
  const pipFrame = document.getElementById('pip-frame') as HTMLElement;
  const schematicCard = document.getElementById('schematic-card') as HTMLElement;
  const loaderOverlay = document.getElementById('loader-overlay') as HTMLElement;

  const hudPanels = [
    document.getElementById('top-bar')!,
    document.getElementById('bottom-dock')!,
    document.getElementById('secondary-tray')!,
    schematicCard,
    pipFrame,
  ];

  const audio = new BellAudio();
  const engine = new BellSceneEngine(canvas, pipFrame);
  let ui!: AppController;

  const physics = new BellPhysics({
    onStrike: velocityNorm => {
      audio.playStrike(velocityNorm, physics.simSpeed);
      engine.overlays.triggerSoundWave();
      engine.requestRender(20);
    },
    onContactBreak: withSpark => {
      if (withSpark) audio.playContactTick(true, physics.simSpeed);
    },
    onContactClose: () => {
      audio.playContactTick(false, physics.simSpeed);
    },
    onStagePause: () => {
      ui.syncPlayUI();
    },
    onStepBlocked: reason => {
      ui.showStepBlockedNotice(reason);
    },
  });

  const labels = new LabelProjector(labelsLayer, hudPanels);

  const schematic = new SchematicPanel(
    schematicCard,
    compId => ui.selectComponent(compId, true),
    compId => ui.hoverComponent(compId)
  );

  const director = new CameraDirector(engine, canvas, {
    onSwitchClick: () => ui.toggleSwitch(),
    onComponentSelect: compId => ui.selectComponent(compId, false),
    onComponentHover: compId => ui.hoverComponent(compId),
    onPresetChanged: preset => ui.setActiveCameraBtn(preset),
  });

  ui = new AppController(engine, physics, audio, director, labels, schematic);

  // Load V4 Meshopt + WebP optimized GLB asset produced by Sculta + Blender + glTF Transform
  await engine.loadBellModel('./models/electric-bell-v2.glb');
  loaderOverlay.classList.add('done');
  labels.invalidateLayoutCache();

  // Lightweight runtime telemetry & verification hook
  (window as unknown as Record<string, unknown>).__V2_LAB = {
    getDiagnostics: () => engine.getDiagnostics(),
    getPhysics: () => physics.getSnapshot(),
    setMorph: (m: number) => engine.setMorph(m),
    flyTo: (preset: 'overview' | 'battery' | 'rheostat' | 'contact' | 'magnet' | 'hammer' | 'schematic') => director.flyTo(preset),
    setFault: (f: Parameters<BellPhysics['setFaultMode']>[0]) => physics.setFaultMode(f),
    setRheostatNorm: (n: number) => physics.setRheostatNorm(n),
    setScrewOffsetMm: (mm: number) => physics.setScrewOffsetMm(mm),
    toggleSchematic: (v?: boolean) => ui.toggleSchematicCard(v),
    setPlaying: (p: boolean) => { physics.setPlaying(p); ui.syncPlayUI(); },
    step: () => ui.triggerSingleStep(),
  };

  window.addEventListener('resize', () => {
    engine.resize(window.innerWidth, window.innerHeight);
    labels.invalidateLayoutCache();
  });

  let pageHidden = document.hidden;
  document.addEventListener('visibilitychange', () => {
    pageHidden = document.hidden;
    if (!pageHidden) {
      lastNow = performance.now();
      engine.requestRender(4);
    }
  });

  let lastNow = performance.now();
  let lastRenderTime = lastNow;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    if (pageHidden) return;

    const dt = Math.min(0.05, Math.max(0.0001, (now - lastNow) / 1000));
    lastNow = now;

    const physMoved = physics.update(dt);
    const morphMoved = ui.updateMorphAnimation(dt);
    const camMoved = director.isAnimating();
    director.update(dt);

    if (physMoved || morphMoved || camMoved) {
      engine.requestRender(2);
    }

    const snap = physics.getSnapshot();
    const didRender = engine.syncAndRender(
      dt,
      snap,
      ui.showCurrent,
      ui.showMagnet,
      camMoved
    );

    if (didRender) {
      const renderDelta = now - lastRenderTime;
      lastRenderTime = now;
      engine.updateDynamicDpr(renderDelta);
      labels.update(engine.camera, ui.showLabels, ui.showMagnet && snap.magnetism > 0.14);
    }

    ui.syncTelemetry(now, snap);
  }

  requestAnimationFrame(frame);
}

bootstrap().catch(err => {
  console.error('Failed to initialize Electric Bell Lab V4:', err);
  const el = document.querySelector('.loader-text');
  if (el) el.textContent = '模型加载失败，请刷新重试。';
});
