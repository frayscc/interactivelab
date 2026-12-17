/**
 * Web Audio Brass Electric Bell Modal Synthesizer with Slow-Motion Pitch Scaling.
 *
 * Synthesizes authentic inharmonic brass bell dome partials + metallic striker
 * impact transient. Pitch and resonant decay smoothly track playback slow-motion
 * speed, including real-time pitch bend on already-ringing voices.
 */

interface ActiveVoice {
  partials: Array<{ osc: OscillatorNode; baseFreq: number }>;
  endTime: number;
}

export class BellAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeVoices: ActiveVoice[] = [];
  public enabled = true;
  public unlocked = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.42;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.unlocked = true;
  }

  public getPitchMultiplier(speed: number): number {
    return Math.pow(Math.max(0.05, speed), 0.66);
  }

  public updateActivePitch(speed: number): void {
    if (!this.ctx || this.activeVoices.length === 0) return;
    const now = this.ctx.currentTime;
    const mult = this.getPitchMultiplier(speed);
    this.activeVoices = this.activeVoices.filter(v => v.endTime > now);
    for (const v of this.activeVoices) {
      for (const p of v.partials) {
        p.osc.frequency.setTargetAtTime(p.baseFreq * mult, now, 0.035);
      }
    }
  }

  public playStrike(velocityNorm: number, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pitchMult = this.getPitchMultiplier(speed);
    const timeStretch = Math.min(4.6, 1 / Math.pow(Math.max(0.05, speed), 0.52));
    const vel = Math.min(1.0, Math.max(0.25, velocityNorm));

    const baseF0 = 1440;
    const modalSpec = [
      { ratio: 1.0, amp: 0.42, decay: 0.96 },
      { ratio: 1.565, amp: 0.24, decay: 0.66 },
      { ratio: 2.008, amp: 0.30, decay: 0.72 },
      { ratio: 2.756, amp: 0.18, decay: 0.48 },
      { ratio: 3.412, amp: 0.13, decay: 0.34 },
      { ratio: 4.195, amp: 0.09, decay: 0.24 },
      { ratio: 5.26, amp: 0.06, decay: 0.16 },
    ];

    const partials: Array<{ osc: OscillatorNode; baseFreq: number }> = [];
    let maxEnd = now + 0.1;

    for (const m of modalSpec) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const baseFreq = baseF0 * m.ratio;
      const freq = baseFreq * pitchMult;
      osc.frequency.setValueAtTime(freq * 1.015, now);
      osc.frequency.exponentialRampToValueAtTime(freq, now + 0.014 * timeStretch);

      const dur = m.decay * timeStretch;
      const peak = m.amp * vel * 0.4;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.0025 * Math.min(2.5, timeStretch));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + dur + 0.03);

      partials.push({ osc, baseFreq });
      if (now + dur > maxEnd) maxEnd = now + dur;
    }

    // Metallic striker impact transient scaled by slow-motion factor
    const clickSamples = Math.max(64, Math.floor(this.ctx.sampleRate * Math.min(0.14, 0.024 * timeStretch)));
    const buf = this.ctx.createBuffer(1, clickSamples, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < clickSamples; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (clickSamples * 0.18));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(4200 * pitchMult, now);
    filter.Q.value = 3.2;
    const clickGain = this.ctx.createGain();
    clickGain.gain.setValueAtTime(0.3 * vel, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035 * timeStretch);
    noise.connect(filter);
    filter.connect(clickGain);
    clickGain.connect(this.masterGain);
    noise.start(now);

    this.activeVoices.push({ partials, endTime: maxEnd });
  }

  public playContactTick(isSpark: boolean, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pitchMult = this.getPitchMultiplier(speed);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isSpark ? 'sawtooth' : 'triangle';
    const base = isSpark ? 2600 : 1150;
    osc.frequency.setValueAtTime(base * pitchMult, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.35 * pitchMult, now + 0.025);
    gain.gain.setValueAtTime(isSpark ? 0.042 : 0.052, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (isSpark ? 0.022 : 0.03));
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.04);
  }
}
