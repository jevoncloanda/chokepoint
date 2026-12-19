import type { SimEvent, WeaponId } from '@chokepoint/engine';

/**
 * Zero-file procedural Web Audio synthesizer routed through a DynamicsCompressorNode limiter.
 */
export class TacticalAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.12;

    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.42;

    gain.connect(compressor);
    compressor.connect(ctx.destination);

    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 0.5);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.ctx = ctx;
    this.masterGain = gain;
    this.noiseBuffer = buffer;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.02);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  playEvents(events: readonly SimEvent[], localPlayerId: string): void {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;

    let shotsPlayed = 0;
    let hitsPlayed = 0;

    for (const ev of events) {
      switch (ev.type) {
        case 'shot':
          if (shotsPlayed < 3) {
            this.playGunshot(ev.weaponId, ev.playerId === localPlayerId ? 1.0 : 0.55);
            shotsPlayed += 1;
          }
          break;
        case 'enemy_shot':
          if (shotsPlayed < 3) {
            if (ev.kind === 'marksman') {
              this.playGunshot('m24', 0.8);
            } else {
              this.playGunshot('m249', 0.5);
            }
            shotsPlayed += 1;
          }
          break;
        case 'shield_block':
          if (hitsPlayed < 2) {
            this.playToneSweep(1650, 920, 0.08, 'triangle', 0.24);
            hitsPlayed += 1;
          }
          break;
        case 'enemy_hit':
          if (hitsPlayed < 2) {
            this.playTick(1180, 0.035, 0.16);
            hitsPlayed += 1;
          }
          break;
        case 'stim_used':
          if (ev.playerId === localPlayerId) {
            this.playNoiseBurst(0.11, 2400, 0.22);
            this.playToneSweep(480, 1120, 0.2, 'sine', 0.26);
          }
          break;
        case 'reload_start':
          if (ev.playerId === localPlayerId) this.playTick(540, 0.06, 0.2);
          break;
        case 'reload_done':
          if (ev.playerId === localPlayerId) {
            this.playTick(760, 0.05, 0.24);
            this.playTick(980, 0.06, 0.22, 0.055);
          }
          break;
        case 'barricade_built':
          this.playHammer();
          break;
        case 'barricade_damaged':
          this.playWoodCrack(0.32);
          break;
        case 'barricade_broken':
          this.playWoodCrack(0.75);
          break;
        case 'container_opened':
          this.playToneSweep(340, 680, 0.14, 'triangle', 0.28);
          break;
        case 'pickup':
          if (ev.playerId === localPlayerId) {
            this.playToneSweep(520, 820, 0.08, 'sine', 0.2);
          }
          break;
        case 'trap_placed':
          this.playHammer();
          break;
        case 'explosion':
          this.playExplosion();
          break;
        case 'player_downed':
          this.playToneSweep(420, 140, 0.35, 'sawtooth', 0.32);
          break;
        case 'player_revived':
          this.playToneSweep(320, 740, 0.24, 'triangle', 0.3);
          break;
        case 'wave_start':
          this.playToneSweep(ev.bossKind ? 120 : 180, ev.bossKind ? 70 : 260, 0.5, 'sawtooth', 0.32);
          break;
        case 'wave_clear':
          this.playToneSweep(440, 660, 0.18, 'triangle', 0.25);
          this.playToneSweep(660, 880, 0.22, 'triangle', 0.25, 0.16);
          break;
        case 'victory':
          this.playToneSweep(440, 660, 0.18, 'triangle', 0.28);
          this.playToneSweep(554, 880, 0.24, 'triangle', 0.28, 0.18);
          this.playToneSweep(660, 1046, 0.36, 'triangle', 0.3, 0.36);
          break;
        case 'dash':
          if (ev.playerId === localPlayerId) {
            this.playNoiseBurst(0.08, 1200, 0.18);
          }
          break;
      }
    }
  }

  private playGunshot(weaponId: WeaponId, volScale: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const profile: Record<WeaponId, { freq: number; dur: number; bodyHz: number; gain: number }> = {
      glock17: { freq: 1450, dur: 0.075, bodyHz: 190, gain: 0.34 },
      m870: { freq: 780, dur: 0.19, bodyHz: 95, gain: 0.56 },
      mp5: { freq: 1850, dur: 0.055, bodyHz: 230, gain: 0.28 },
      ak47: { freq: 1120, dur: 0.115, bodyHz: 135, gain: 0.44 },
      m24: { freq: 920, dur: 0.24, bodyHz: 86, gain: 0.62 },
      m249: { freq: 1050, dur: 0.09, bodyHz: 148, gain: 0.4 },
    };
    const p = profile[weaponId];

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(p.freq, now);
    filter.Q.value = 0.8;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(p.gain * volScale, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + p.dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + p.dur + 0.02);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(p.bodyHz, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + p.dur * 0.8);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(p.gain * 0.65 * volScale, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + p.dur * 0.85);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + p.dur);
  }

  private playHammer(): void {
    this.playToneSweep(210, 85, 0.08, 'square', 0.25);
    this.playNoiseBurst(0.06, 900, 0.22);
  }

  private playWoodCrack(gain: number): void {
    this.playNoiseBurst(0.11, 650, gain);
    this.playToneSweep(160, 62, 0.12, 'sawtooth', gain * 0.45);
  }

  private playExplosion(): void {
    this.playNoiseBurst(0.42, 340, 0.85);
    this.playToneSweep(110, 28, 0.44, 'sine', 0.7);
  }

  private playTick(freq: number, dur: number, gain: number, delay = 0): void {
    this.playToneSweep(freq, freq * 0.85, dur, 'square', gain, delay);
  }

  private playNoiseBurst(dur: number, freq: number, gain: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  private playToneSweep(
    f0: number,
    f1: number,
    dur: number,
    type: OscillatorType,
    gain: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
}
