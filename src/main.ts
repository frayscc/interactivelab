import { StageHost } from './core/StageHost';
import { CameraRig } from './core/CameraRig';
import { LabelProjector } from './core/LabelProjector';
import { LabShell } from './shell/LabShell';
import { createExperimentById, resolveInitialExperimentId } from './core/ExperimentRegistry';
import type { ExperimentModule } from './core/types';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('webgl-canvas') as HTMLCanvasElement;
  const stage = canvas.parentElement!;
  const initialExperiment = resolveInitialExperimentId();
  const labelsLayer = document.getElementById('labels-layer') as HTMLElement;
  const pipFrame = document.getElementById('pip-frame') as HTMLElement;
  const loaderOverlay = document.getElementById('loader-overlay') as HTMLElement;

  const hudPanels = [
    document.getElementById('top-bar')!,
    document.getElementById('bottom-dock')!,
    document.getElementById('secondary-tray')!,
    document.getElementById('diagram-card')!,
    document.getElementById('notebook')!,
    pipFrame,
  ];

  const labels = new LabelProjector(labelsLayer, hudPanels);
  const host = new StageHost(canvas, pipFrame, defs => labels.setItems(defs), initialExperiment);

  let activeExp: ExperimentModule | null = null;
  let shell!: LabShell;

  const rig = new CameraRig(host, stage, {
    onSwitchClick: () => shell.toggleSwitch(),
    onComponentSelect: compId => {
      if (compId) activeExp?.onComponentClick?.(compId);
      shell.selectComponent(compId, false);
    },
    onComponentHover: compId => shell.hoverComponent(compId),
    onPresetChanged: presetId => shell.setActiveCameraBtn(presetId),
  });

  // Only one mount can own the shared scene at a time. Collapse rapid menu
  // selections to the latest pending experiment while the current GLB loads.
  let pendingId: string | null = null;
  let loading = false;
  async function loadExperiment(expId: string): Promise<void> {
    pendingId = expId;
    if (loading) return;
    loading = true;
    try {
      while (pendingId) {
        const id: string = pendingId;
        pendingId = null;
        await mountExperiment(id);
      }
    } finally {
      loading = false;
    }
  }

  async function mountExperiment(expId: string): Promise<void> {
    loaderOverlay.classList.remove('done');
    if (activeExp) {
      rig.cancelDrag();
      activeExp.dispose();
      host.clearExperimentBindings();
      labels.clear();
      activeExp = null;
    }

    const exp = await createExperimentById(expId);
    shell.prepareAudio(exp);
    await exp.mount(host.createContext(exp.meta.id));
    activeExp = exp;
    shell.bindExperiment(exp);

    const url = new URL(window.location.href);
    url.searchParams.set('exp', exp.meta.id);
    window.history.replaceState(null, '', url.toString());

    loaderOverlay.classList.add('done');
    labels.invalidateLayoutCache();
    host.requestRender(8);

    // Lightweight telemetry & debugging hook
    (window as unknown as Record<string, unknown>).__INTERACTIVE_LAB = {
      experimentId: exp.meta.id,
      getDiagnostics: () => host.getDiagnostics(),
      project(x: number, y: number, z: number) {
        const pos = host.camera.position.clone().set(x, y, z).project(host.camera);
        return { x: (pos.x + 1) * stage.clientWidth / 2, y: (1 - pos.y) * stage.clientHeight / 2 };
      },
      setMorph: (m: number) => host.setMorph(m),
      flyTo: (presetId: string) => rig.flyToPreset(presetId),
      ...exp.getDebugApi(),
    };
  }

  shell = new LabShell(host, rig, labels, expId => {
    void loadExperiment(expId);
  });

  await loadExperiment(initialExperiment);

  window.addEventListener('resize', () => {
    host.resize(window.innerWidth, window.innerHeight);
    labels.invalidateLayoutCache();
  });

  let pageHidden = document.hidden;
  document.addEventListener('visibilitychange', () => {
    pageHidden = document.hidden;
    if (!pageHidden) {
      lastNow = performance.now();
      host.resetPacing();
    }
  });

  let lastNow = performance.now();

  function frame(now: number): void {
    requestAnimationFrame(frame);
    if (pageHidden || !activeExp) return;

    const dt = Math.min(0.05, Math.max(0.0001, (now - lastNow) / 1000));
    lastNow = now;

    const physMoved = activeExp.updatePhysics(dt);
    const morphMoved = shell.updateMorphAnimation(dt);
    const camMoved = rig.isAnimating();
    rig.update(dt);

    const visualActive = activeExp.syncVisuals(dt, {
      morphValue: host.getMorph(),
      showCurrent: shell.showCurrent,
      showMagnet: shell.showMagnet,
    });

    if (physMoved || morphMoved || camMoved) {
      host.requestRender(2);
    }

    const didRender = host.renderIfNeeded(visualActive || physMoved, camMoved || morphMoved, now);
    const tel = activeExp.getTelemetry();

    if (didRender) {
      labels.update(host.camera, shell.showLabels, shell.showMagnet && tel.showPoleBadges);
    }

    shell.syncTelemetry(now, tel, didRender);
  }

  requestAnimationFrame(frame);
}

bootstrap().catch(err => {
  console.error('Failed to initialize InteractiveLab:', err);
  const el = document.querySelector('.loader-text');
  if (el) el.textContent = '三维实验加载失败，请刷新重试。';
});
