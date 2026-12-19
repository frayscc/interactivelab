// Isolated electric-bell experiment. The reference camera harness drives
// quality explicitly. Only the interactive shell uses the pacing controller.
import * as T from "three";
import { delivery } from "./delivery";
import { nextDraw } from "./classroom-pacer";
const q = new URLSearchParams(location.search);
const id = q.get("classroom") ?? "";
export const group = delivery === "compact" && /^[A-E]$/.test(id) ? id : "";
export const adaptive = group === "D" || group === "E";
export const baked = ["C", "D", "E"].includes(group);
export const simple = group === "B";
export const cubeSize = group === "E" ? 128 : 192;
export const keySize = group === "E" ? 2048 : group === "D" ? 3072 : 4096;
export const fillSize = group === "E" ? 1024 : group === "D" ? 1536 : 2048;
export const directSteps = { value: 16 };
export const reflectionSteps = { value: 96 };
const eco = group === "E";
let manual = false,
  low = 0,
  due = 0,
  lastMotion = -Infinity,
  changedAt = 0,
  begin = 0,
  frames = 0,
  cap = eco;
const clock = { stamp: 0 };
export function markFrame(t: number) {
  clock.stamp = t;
}
function quality(moving: boolean) {
  const n = moving && adaptive;
  directSteps.value = n ? (low >= 2 ? 3 : eco ? 5 : 9) : 16;
  reflectionSteps.value = n ? (low >= 2 ? 8 : eco ? 16 : 32) : 96;
}
const properties = {
  group,
  phase: "rest",
  frames: 0,
  skips: 0,
  rebakes: 0,
  partialShadows: 0,
  stillShadows: 0,
  fullShadows: 0,
  area: 0,
  get state() {
    return {
      phase: this.phase,
      level: low,
      cap: cap ? 30 : 0,
      light: simple ? 1 : directSteps.value,
      reflection: simple ? 0 : reflectionSteps.value,
    };
  },
  setPhase(p: "motion" | "rest" | "auto") {
    manual = p !== "auto";
    if (manual) {
      this.phase = p;
      low = 0;
      quality(p === "motion");
    }
  },
};
if (group) Object.assign(window, { classroomAudit: properties });
export const counters = properties;
type Host = { renderer: T.WebGLRenderer };
// Never gate the physics, control damping or the UI clock. Decide right
// before a real draw. The last small displacement must always be displayed.
export function pace(host: Host, moving: boolean, dirty: boolean) {
  if (!group || manual || !clock.stamp) return dirty;
  const t = clock.stamp;
  if (moving) lastMotion = t;
  const phase = moving || t - lastMotion < 150 ? "motion" : "rest";
  const change = phase !== properties.phase;
  if (change) {
    properties.phase = phase;
    quality(phase === "motion");
    begin = t;
    frames = 0;
    due = 0;
    dirty = true;
  }
  if (adaptive) {
    if (phase === "rest") {
      if (host.renderer.getPixelRatio() !== 1) {
        host.renderer.setPixelRatio(1);
        dirty = true;
      }
    } else {
      // A single short stall (loading or recompilation) does not justify
      // reducing the resolution. Evaluate paced throughput in long windows.
      const upgraded = (window as any).deliveryAudit?.hdMs;
      if (!upgraded || t - upgraded < 600) {
        begin = t;
        frames = 0;
      }
      if (moving && t - begin > 1200) {
        const fps = (1000 * frames) / (t - begin);
        const prior = low;
        if (fps < 27.5) {
          cap = true;
          low = Math.min(4, low + 1);
        } else if (!cap && fps < 48) {
          cap = true;
          low = Math.max(1, low);
        } else if (fps > 29.5 && low > 0 && t - changedAt > 8000) low--;
        if (prior !== low) {
          changedAt = t;
          quality(true);
        }
        begin = t;
        frames = 0;
      }
      const ratio = low >= 3 ? (low >= 4 ? 0.72 : 0.85) : 1;
      if (host.renderer.getPixelRatio() !== ratio) {
        host.renderer.setPixelRatio(ratio);
        dirty = true;
      }
      if (cap && moving && dirty) {
        const next = nextDraw(t, due);
        if (next === due) {
          properties.skips++;
          return false;
        }
        due = next;
      }
      if (dirty) frames++;
    }
  }
  if (dirty) {
    properties.frames++;
    if (measured) beforeDraw(host);
  }
  return dirty;
}

// Optional active-window timers, independent of the reference frame harness.
// Record the timestamp of real draws, excluding callbacks skipped by pacing.
type Sample = {
  t: number;
  cpu: number;
  gpu?: number;
  phase: string;
  level: number;
  dpr: number;
};
const measured = !!group && q.has("timings");
const records: Sample[] = [];
let ext: { GPU_DISJOINT_EXT: number; TIME_ELAPSED_EXT: number } | null,
  gl: WebGL2RenderingContext;
const waiting: { query: WebGLQuery; row: Sample }[] = [];
let current: WebGLQuery | null = null,
  start = 0,
  disjoint = 0;
if (measured)
  Object.assign(properties, { records, getDisjoint: () => disjoint });
function beforeDraw(host: Host) {
  if (!gl) {
    gl = host.renderer.getContext() as WebGL2RenderingContext;
    ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  }
  if (ext) {
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      disjoint++;
      for (const p of waiting) gl.deleteQuery(p.query);
      waiting.length = 0;
    }
    while (
      waiting.length &&
      gl.getQueryParameter(waiting[0].query, gl.QUERY_RESULT_AVAILABLE)
    ) {
      const p = waiting.shift()!;
      p.row.gpu = gl.getQueryParameter(p.query, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(p.query);
    }
    current = gl.createQuery();
    if (current) gl.beginQuery(ext.TIME_ELAPSED_EXT, current);
  }
  start = performance.now();
}
export function finishFrame(host: Host, did: boolean) {
  if (!measured || !did) return;
  const row = {
    t: performance.timeOrigin + clock.stamp,
    cpu: performance.now() - start,
    phase: properties.phase,
    level: low,
    dpr: host.renderer.getPixelRatio(),
  };
  if (ext && current) {
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    waiting.push({ query: current, row });
    current = null;
  }
  if (records.length >= 24000) records.splice(0, 12000);
  records.push(row);
}
