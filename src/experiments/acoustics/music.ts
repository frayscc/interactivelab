import { AudioSynthBase } from '../../core/AudioSynth';

export type SoundSource = 'music' | 220 | 440;

export interface Wave {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly duration: number;
  readonly velocityPeak: number;
  at(seconds: number): number;
  // dx/dt in units of the peak speed of a 220 Hz unit-amplitude sine.
  velocityAt(seconds: number): number;
}

const RATE = 24000;
const TAU = 2 * Math.PI;
const SPEED_UNIT = TAU * 220;
const wrap = (t: number, period: number) => t - Math.floor(t / period) * period;

function tone(hz: 220 | 440): Wave {
  const samples = new Float32Array(RATE);
  const phase = (t: number) => TAU * wrap(t, 1) * hz;
  const at = (t: number) => Math.sin(phase(t));
  for (let i = 0; i < samples.length; i++) samples[i] = at(i / RATE);
  return {
    samples,
    sampleRate: RATE,
    duration: 1,
    at,
    velocityPeak: hz / 220,
    velocityAt: (t) => Math.cos(phase(t)) * (hz / 220),
  };
}

// Original four-bar phrase. Each note has a smooth attack and release, with
// the brighter partials decaying first. The highest partial is under 3.3 kHz.
const voices = {
  bell: [
    [1, 1, 0.29],
    [2, 0.11, 0.105],
    [4.03, 0.085, 0.063],
  ],
  keys: [
    [1, 1, 0.18],
    [2, 0.27, 0.083],
    [3, 0.09, 0.046],
  ],
  bass: [
    [1, 1, 0.37],
    [2, 0.48, 0.2],
    [3, 0.17, 0.12],
  ],
} as const;

function phrase() {
  const eighth = RATE / 4; // 120 bpm
  const pcm = new Float32Array(32 * eighth);
  function note(voice: keyof typeof voices, pitch: number, beat: number, length: number, level: number) {
    const start = Math.round(beat * eighth);
    const n = Math.min(pcm.length - start, Math.round(length * eighth));
    const attack = voice === 'bass' ? 288 : 96;
    const release = Math.min(Math.floor(n / 3), 1680);
    const w = (TAU * 440 * 2 ** ((pitch - 69) / 12)) / RATE;
    for (const [ratio, gain, decay] of voices[voice]) {
      // A damped sinusoid recurrence avoids trigonometry in the inner loop.
      const r = Math.exp(-1 / (decay * RATE));
      const c = 2 * r * Math.cos(w * ratio);
      let prev = (-level * gain * Math.sin(w * ratio)) / r;
      let y = 0;
      for (let i = 0; i < n; i++) {
        const u = Math.min(1, Math.max(0, i - 1) / attack, (n - 1 - i) / release);
        pcm[start + i] += y * u * u * (3 - 2 * u);
        const next = c * y - r * r * prev;
        prev = y;
        y = next;
      }
    }
  }

  // Bars of Cmaj7, Am7, F6 and Gadd9. The off-beat answer changes register
  // while the lower voice marks the beat.
  const bars = [
    [48, 55, 59, 64, 67],
    [45, 52, 55, 60, 64],
    [41, 48, 57, 60, 62],
    [43, 50, 55, 59, 62],
  ];
  bars.forEach(([root, fifth, low, mid, high], i) => {
    const start = i * 8;
    note('bass', root, start, 3.8, 0.55);
    note('bass', fifth, start + 4, 2.8, 0.43);
    note('keys', low, start + 1, 1.9, 0.32);
    note('keys', mid, start + 3, 1.9, 0.33);
    note('keys', high, start + 5, 1.9, 0.28);
    note('keys', mid, start + 7, 1, 0.23);
  });
  // [start in eighths, MIDI note, duration in eighths]
  for (const [beat, pitch, length] of [
    [0, 64, 1.8],
    [2, 67, 1],
    [3, 72, 2.6],
    [6, 71, 1],
    [7, 67, 1],
    [8, 69, 2.8],
    [11, 72, 1],
    [12, 76, 2.6],
    [15, 72, 1],
    [16, 69, 1.8],
    [18, 72, 1],
    [19, 74, 2.3],
    [21.5, 72, 0.5],
    [22, 69, 2],
    [24, 67, 1.8],
    [26, 71, 1],
    [27, 74, 2.2],
    [29.5, 71, 0.5],
    [30, 67, 1],
    [31, 62, 1],
  ])
    note('bell', pitch, beat, length, beat % 2 === 0 ? 0.87 : 0.74);
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  for (let i = 0; i < pcm.length; i++) pcm[i] *= 0.99 / peak;
  return pcm;
}

function music(): Wave {
  const samples = phrase();
  const n = samples.length;
  const duration = n / RATE;
  const scale = RATE / SPEED_UNIT;
  // Periodic cubic interpolation gives position and its derivative from the
  // very same samples as the loudspeaker. No allocations during scope draws.
  function sample(i: number, u: number, derivative: boolean, peak = false) {
    const x = samples[i],
      y = samples[(i + 1) % n];
    const c = 0.5 * (y - samples[(i + n - 1) % n]);
    const d = 0.5 * (samples[(i + 2) % n] - x);
    const a = 2 * (x - y) + c + d;
    const b = y - x - c - a;
    if (peak) {
      // The derivative is quadratic; check both ends and its vertex.
      const vertex = -b / (3 * a);
      const mid = vertex > 0 && vertex < 1 ? b * vertex + c : 0;
      return Math.max(Math.abs(c), Math.abs(d), Math.abs(mid)) * scale;
    }
    if (derivative) return ((3 * a * u + 2 * b) * u + c) * scale;
    return ((a * u + b) * u + c) * u + x;
  }
  function read(t: number, derivative: boolean) {
    const p = wrap(t, duration) * RATE;
    return sample(Math.floor(p) % n, p - Math.floor(p), derivative);
  }
  let velocityPeak = 0;
  for (let i = 0; i < n; i++) {
    velocityPeak = Math.max(velocityPeak, sample(i, 0, false, true));
  }
  return {
    samples,
    sampleRate: RATE,
    duration,
    velocityPeak,
    at: (t) => read(t, false),
    velocityAt: (t) => read(t, true),
  };
}

const waves = new Map<SoundSource, Wave>();

export function getWave(source: SoundSource): Wave {
  let wave = waves.get(source);
  if (!wave) {
    wave = source === 'music' ? music() : tone(source);
    waves.set(source, wave);
  }
  return wave;
}

// Estimate which sample is reaching the listener. The common AudioSynthBase
// bus contains a DynamicsCompressorNode with 6 ms lookahead (Web Audio §1.19).
function outputTime(ctx: AudioContext) {
  const stamp = ctx.getOutputTimestamp?.();
  if (stamp?.contextTime && stamp.performanceTime) {
    const delta = (performance.now() - stamp.performanceTime) / 1000;
    if (Math.abs(delta) < 0.25) return Math.min(ctx.currentTime, stamp.contextTime + delta) - 0.006;
  }
  return ctx.currentTime - (ctx.outputLatency || 0) - (ctx.baseLatency || 0) - 0.006;
}

interface Playing {
  sound: SoundSource;
  node: AudioBufferSourceNode;
  gain: GainNode;
  level: number;
  rate: number;
  start: number;
  offset: number;
  elapsed: number;
}

export class SoundPlayer extends AudioSynthBase {
  private readonly buffers = new Map<SoundSource, AudioBuffer>();
  private voice?: Playing;

  // Return source seconds, not frame count. The caller uses simulated time
  // when output is disabled, interrupted, hidden or awaiting a user gesture.
  sync(
    sound: SoundSource, seconds: number, rate: number, level: number, seek = false, keepSourceAtZero = false,
  ): number | undefined {
    const ctx = this.ctx;
    const bus = this.masterGain;
    if (
      !ctx ||
      !bus ||
      ctx.state !== 'running' ||
      !this.enabled ||
      // A volume divider can mute the output while music still reaches its input.
      !(level > 0 || (keepSourceAtZero && level === 0)) ||
      !(rate > 0) ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      this.stop();
      return undefined;
    }
    let v = this.voice;
    if (!v || v.sound !== sound || v.rate !== rate || seek) {
      this.stop();
      let buffer = this.buffers.get(sound);
      if (!buffer) {
        const wave = getWave(sound);
        buffer = ctx.createBuffer(1, wave.samples.length, wave.sampleRate);
        buffer.getChannelData(0).set(wave.samples);
        this.buffers.set(sound, buffer);
      }
      const node = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      node.buffer = buffer;
      node.loop = true;
      node.playbackRate.value = rate;
      node.connect(gain).connect(bus);
      const start = ctx.currentTime + 0.006;
      const offset = wrap(seconds, buffer.duration);
      node.start(start, offset);
      this.voice = v = { sound, node, gain, level: 0, rate, start, offset, elapsed: 0 };
    }
    if (v.level !== level) {
      v.level = level;
      const target = level * (sound === 'music' ? 0.37 : 0.14);
      v.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.004);
    }
    v.elapsed = Math.max(v.elapsed, outputTime(ctx) - v.start);
    return wrap(v.offset + v.elapsed * v.rate, v.node.buffer!.duration);
  }

  private stop() {
    const v = this.voice;
    if (!v) return;
    this.voice = undefined;
    const ctx = this.ctx;
    if (ctx?.state === 'running') {
      const now = ctx.currentTime;
      v.gain.gain.setTargetAtTime(0, now, 0.002);
      v.node.onended = () => {
        v.node.disconnect();
        v.gain.disconnect();
      };
      v.node.stop(now + 0.016);
    } else {
      v.node.stop();
      v.node.disconnect();
      v.gain.disconnect();
    }
  }

  override dispose() {
    this.stop();
    this.buffers.clear();
    super.dispose();
  }
}
