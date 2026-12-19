// Verify both the signal that drives the 3D coil and playback control.
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
});
const { getWave, SoundPlayer } = await server
  .ssrLoadModule('/src/experiments/acoustics/music.ts')
  .finally(() => server.close());

function close(a, b, tolerance = 1e-8) {
  assert.ok(Math.abs(a - b) < tolerance, `${a} differs from ${b}`);
}
for (const src of ['music', 220, 440]) {
  const w = getWave(src);
  assert.equal(w, getWave(src));
  assert.equal(w.duration * w.sampleRate, w.samples.length);
  let maxVelocity = 0;
  let energy = 0;
  for (let i = 0; i < w.samples.length; i++) {
    const t = i / w.sampleRate;
    close(w.at(t), w.samples[i], 1e-7);
    energy += w.samples[i] ** 2;
    // Check velocity between PCM samples, including the loop wrap.
    const mid = t + 0.37 / w.sampleRate;
    const h = 1e-8;
    const slope = (w.at(mid + h) - w.at(mid - h)) / (2 * h);
    close(w.velocityAt(mid), slope / (2 * Math.PI * 220), 2e-6);
    for (let k = 0; k < 4; k++) {
      maxVelocity = Math.max(maxVelocity, Math.abs(w.velocityAt(t + (k * 0.25) / w.sampleRate)));
    }
    assert.ok(Math.abs(w.at(mid)) <= 1);
  }
  assert.ok(
    maxVelocity <= w.velocityPeak + 1e-8 && maxVelocity > 0.99 * w.velocityPeak,
    'Continuous peak ' + w.velocityPeak + ', sampled ' + maxVelocity,
  );
  for (const t of [-1.347, -0.005, 0, 0.35, 1.328]) {
    close(w.at(t), w.at(t + w.duration));
    close(w.velocityAt(t), w.velocityAt(t + w.duration));
  }
  if (src === 'music') {
    assert.equal(w.duration, 8);
    const rms = Math.sqrt(energy / w.samples.length);
    assert.ok(rms > 0.17 && rms < 0.32);
    close(w.at(0), 0);
    close(w.velocityAt(0), 0, 1e-4);
    // Each bar has a distinct bass line, not one sine on a loop.
    const bars = new Set([0, 2, 4, 6].map((t) => w.at(t + 0.026).toFixed(3)));
    assert.equal(bars.size, 4);
  } else {
    close(w.at(0.25 / src), 1);
    close(w.velocityAt(0), src / 220);
    close(w.velocityAt(0.25 / src), 0);
    assert.equal((w.duration * src) % 1, 0);
  }
}

// Control both the audio render time and the time reported by the output
// device. Test without requiring a browser, sound card or microphone access.
const clips = [];
const node = () => ({
  connect(next) {
    return next;
  },
  disconnect() {
    this.disconnected = true;
  },
});
const ctx = {
  currentTime: 1,
  state: 'running',
  baseLatency: 0.005,
  outputLatency: 0.01,
  createBuffer(_, size, rate) {
    const data = new Float32Array(size);
    return { getChannelData: () => data, duration: size / rate };
  },
  createBufferSource() {
    const clip = {
      ...node(),
      playbackRate: {},
      start(start, offset) {
        this.startTime = start;
        this.offset = offset;
      },
      stop() {
        this.stopped = true;
        this.onended?.();
      },
    };
    clips.push(clip);
    return clip;
  },
  createGain() {
    return {
      ...node(),
      gain: {
        setTargetAtTime(target) {
          this.value = target;
        },
      },
    };
  },
};
const player = new SoundPlayer();
assert.equal(player.sync('music', 0, 1, 1), undefined);
player.ctx = ctx;
player.masterGain = ctx.createGain();
close(player.sync('music', 7.5, 1, 1), 7.5);
assert.equal(clips.length, 1);
assert.equal(clips[0].loop, true);
assert.deepEqual(clips[0].buffer.getChannelData(0), getWave('music').samples);
ctx.currentTime = clips[0].startTime + 0.005 + 0.01 + 0.006 + 0.75;
close(player.sync('music', 7.5, 1, 0.48), 0.25); // wrap without restarting on volume change
assert.equal(clips.length, 1);
ctx.currentTime += 0.2;
ctx.getOutputTimestamp = () => ({
  contextTime: clips[0].startTime + 0.006 + 0.82,
  performanceTime: performance.now(),
});
close(player.sync('music', 0.25, 1, 0.48), 0.32, 0.005);
delete ctx.getOutputTimestamp;
close(player.sync('music', 0.37, 0.2, 0.48), 0.37);
assert.equal(clips[0].disconnected, true);
assert.equal(clips[1].playbackRate.value, 0.2);
ctx.currentTime += 0.027 + 0.5;
close(player.sync('music', 0.37, 0.2, 0.48), 0.47);
close(player.sync('music', 0, 0.2, 1, true), 0);
assert.equal(clips[1].stopped, true);
close(player.sync(220, 0, 1, 1), 0);
assert.equal(clips[2].stopped, true);
assert.equal(player.sync(220, 0, 1, 0), undefined);
assert.equal(clips[3].stopped, true);
close(player.sync(440, 0.12, 1, 1), 0.12);
ctx.state = 'suspended';
assert.equal(player.sync(440, 0.12, 1, 1), undefined);
assert.equal(clips[4].disconnected, true);
ctx.state = 'running';
player.enabled = false;
assert.equal(player.sync(440, 0.12, 1, 1), undefined);
player.enabled = true;
close(player.sync(440, 0.23, 1, 1), 0.23);
// The potentiometer is downstream of the cassette transport. A muted
// wiper leaves the player running and turning it back up never seeks.
const source = clips.at(-1);
const mutedAt = player.sync(440, 0.23, 1, 0, false, true);
assert.equal(source.stopped, undefined);
ctx.currentTime += 0.5;
assert(player.sync(440, mutedAt, 1, 1, false, true) > mutedAt);
assert.equal(clips.at(-1), source);
player.dispose();
assert.ok(clips.every((c) => c.stopped && c.disconnected));
console.log(
  'Music and tones passed: PCM, derivative, loop, output clock, speed, seek, mute, suspension and disposal.',
);
