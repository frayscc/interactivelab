import { AudioSynthBase } from '../../core/AudioSynth';

/**
 * Synthesized Mechanical Relay Audio (Web Audio API):
 *  - Single crisp, dry metallic contact clack ("咔哒") on pull-in (C) and spring release (A)
 *  - High-frequency transient only (never drops into muddy low-frequency "噗噗" bass thumps in slow-mo)
 */
export class RelayAudio extends AudioSynthBase {
  private lastClackMs = 0;

  public playArmatureClack(contact: 'A' | 'C', velocityNorm: number, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;

    // Hard 80 ms debounce guarantees zero double-triggering or continuous noise
    const nowMs = performance.now();
    if (nowMs - this.lastClackMs < 80) return;
    this.lastClackMs = nowMs;

    const now = this.ctx.currentTime;
    // Keep pitch multiplier >= 0.72 so slow-motion stays a crisp metallic click (never a 50Hz bass thump)
    const pitchMult = Math.max(0.72, this.getPitchMultiplier(speed));
    const amp = 0.06 + Math.min(1, velocityNorm) * 0.08;

    // Crisp metallic click transient (high-frequency short ping)
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    const baseFreq = contact === 'C' ? 2100 : 2650;
    osc.frequency.setValueAtTime(baseFreq * pitchMult, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.55 * pitchMult, now + 0.014);

    filter.type = 'highpass';
    filter.frequency.setValueAtTime(900, now);

    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.022);
  }
}
