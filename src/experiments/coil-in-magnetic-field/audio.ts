import { AudioSynthBase } from '../../core/AudioSynth';

/**
 * Procedural Web Audio synthesizer for `coil-in-magnetic-field`:
 *  - Crisp single-edge knife switch closure/opening click
 *  - Subtle soft mechanical stop/preset click (never continuous buzzing!)
 */
export class CoilAudio extends AudioSynthBase {
  public playSwitchClick(closed: boolean, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const p = this.getPitchMultiplier(speed);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = closed ? 1050 : 780;
    osc.frequency.setValueAtTime(baseFreq * p, now);
    osc.frequency.exponentialRampToValueAtTime(220 * p, now + 0.045);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playPresetSettle(speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const p = this.getPitchMultiplier(speed);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520 * p, now);
    osc.frequency.exponentialRampToValueAtTime(260 * p, now + 0.06);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.06, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  public playSoftLimitStop(velocityNorm: number, speed: number): void {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const p = this.getPitchMultiplier(speed);
    const amp = Math.min(0.12, 0.03 + velocityNorm * 0.09);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640 * p, now);
    osc.frequency.exponentialRampToValueAtTime(180 * p, now + 0.04);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }
}
