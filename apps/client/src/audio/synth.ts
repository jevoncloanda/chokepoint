import { MARKSMAN_LOCK_SEC, type SimEvent, type Snapshot, type WeaponId } from '@chokepoint/engine';

interface GunProfile {
  /** High-passed transient "crack" (Hz, gain, seconds). */
  crackHz: number;
  crackGain: number;
  crackDur: number;
  /** Band-passed powder body. */
  bodyHz: number;
  bodyQ: number;
  bodyGain: number;
  bodyDur: number;
  /** Low sine/triangle thump (start Hz). */
  thumpHz: number;
  thumpGain: number;
  thumpDur: number;
  /** Low-passed room tail. */
  tailHz: number;
  tailGain: number;
  tailDur: number;
  /** Random pitch jitter (fraction) so automatic fire doesn't machine-gun one sample. */
  jitter: number;
}

/** Caliber-distinct layered gunshot profiles. */
const GUNS: Record<WeaponId, GunProfile> = {
  // Crisp 9mm: bright snap, short body, little tail
  glock17: { crackHz: 3800, crackGain: 0.32, crackDur: 0.018, bodyHz: 1500, bodyQ: 1.1, bodyGain: 0.3, bodyDur: 0.07, thumpHz: 210, thumpGain: 0.22, thumpDur: 0.06, tailHz: 1800, tailGain: 0.07, tailDur: 0.16, jitter: 0.05 },
  // Heavy M870 boom: dark body, big low thump, long tail
  m870: { crackHz: 2600, crackGain: 0.3, crackDur: 0.025, bodyHz: 650, bodyQ: 0.7, bodyGain: 0.55, bodyDur: 0.2, thumpHz: 120, thumpGain: 0.62, thumpDur: 0.22, tailHz: 700, tailGain: 0.2, tailDur: 0.55, jitter: 0.03 },
  // Light SMG chatter
  mp5: { crackHz: 4200, crackGain: 0.22, crackDur: 0.014, bodyHz: 1900, bodyQ: 1.2, bodyGain: 0.24, bodyDur: 0.05, thumpHz: 240, thumpGain: 0.16, thumpDur: 0.045, tailHz: 2000, tailGain: 0.05, tailDur: 0.12, jitter: 0.07 },
  // Punchy AK-47
  ak47: { crackHz: 3000, crackGain: 0.34, crackDur: 0.02, bodyHz: 1050, bodyQ: 0.9, bodyGain: 0.44, bodyDur: 0.11, thumpHz: 150, thumpGain: 0.42, thumpDur: 0.1, tailHz: 1100, tailGain: 0.13, tailDur: 0.32, jitter: 0.05 },
  // Crisp M4A1 carbine
  m4a1: { crackHz: 3450, crackGain: 0.31, crackDur: 0.018, bodyHz: 1320, bodyQ: 1.0, bodyGain: 0.38, bodyDur: 0.095, thumpHz: 175, thumpGain: 0.34, thumpDur: 0.085, tailHz: 1350, tailGain: 0.11, tailDur: 0.28, jitter: 0.05 },
  // High-RPM Vector SMG
  vector: { crackHz: 4600, crackGain: 0.2, crackDur: 0.012, bodyHz: 2150, bodyQ: 1.3, bodyGain: 0.22, bodyDur: 0.042, thumpHz: 260, thumpGain: 0.14, thumpDur: 0.04, tailHz: 2200, tailGain: 0.045, tailDur: 0.1, jitter: 0.08 },
  // Heavy auto-shotgun AA-12
  aa12: { crackHz: 2400, crackGain: 0.28, crackDur: 0.022, bodyHz: 720, bodyQ: 0.75, bodyGain: 0.48, bodyDur: 0.16, thumpHz: 130, thumpGain: 0.54, thumpDur: 0.17, tailHz: 780, tailGain: 0.16, tailDur: 0.4, jitter: 0.04 },
  // Sharp M24 crack: strongest transient, rolling echo
  m24: { crackHz: 5200, crackGain: 0.5, crackDur: 0.022, bodyHz: 900, bodyQ: 0.8, bodyGain: 0.5, bodyDur: 0.14, thumpHz: 95, thumpGain: 0.5, thumpDur: 0.18, tailHz: 900, tailGain: 0.24, tailDur: 0.8, jitter: 0.02 },
  // Rapid M249 rattle: mid body, tight decay
  m249: { crackHz: 3300, crackGain: 0.26, crackDur: 0.016, bodyHz: 1150, bodyQ: 1.0, bodyGain: 0.36, bodyDur: 0.075, thumpHz: 160, thumpGain: 0.3, thumpDur: 0.07, tailHz: 1200, tailGain: 0.09, tailDur: 0.22, jitter: 0.08 },
  // Legendary .50 BMG M82A1 thunderclap
  m82a1: { crackHz: 5600, crackGain: 0.56, crackDur: 0.028, bodyHz: 740, bodyQ: 0.65, bodyGain: 0.62, bodyDur: 0.22, thumpHz: 76, thumpGain: 0.68, thumpDur: 0.28, tailHz: 780, tailGain: 0.32, tailDur: 1.05, jitter: 0.015 },
  // Legendary 7.62 Mk48 heavy LMG
  mk48: { crackHz: 3100, crackGain: 0.3, crackDur: 0.018, bodyHz: 980, bodyQ: 0.9, bodyGain: 0.42, bodyDur: 0.095, thumpHz: 138, thumpGain: 0.38, thumpDur: 0.09, tailHz: 1050, tailGain: 0.12, tailDur: 0.28, jitter: 0.07 },
};

const MASTER_GAIN = 0.42;

/**
 * Zero-file procedural Web Audio synthesizer routed through a DynamicsCompressorNode limiter.
 * Event-driven one-shots (`playEvents`) plus a per-frame `tick` for stateful cues
 * (Marksman lock whine, Bomber proximity beeps, optional low tension pulse during waves).
 */
export class TacticalAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private acoustics: BiquadFilterNode | null = null;
  private indoors: boolean | null = null;
  private ambience: { source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; profile: string } | null = null;
  private lullCreakTimer = 0.9;
  private heartbeatTimer = 0;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private tensionEnabled = true;

  private lockingMarksmen = new Set<string>();
  private bomberBeepTimer = 0;
  private generatorHumTimer = 0;
  private tensionTimer = 0;
  private prepWarningPlayed = false;
  private unlockListenersInstalled = false;
  private lastDryFireMs = -1000;

  installUnlockListeners(): void {
    if (this.unlockListenersInstalled) return;
    this.unlockListenersInstalled = true;
    const onGesture = () => this.unlock();
    window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    window.addEventListener('touchend', onGesture, { capture: true, passive: true });
    window.addEventListener('click', onGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onGesture, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !this.ctx) return;
      const state = this.ctx.state as AudioContextState | 'interrupted';
      if (state === 'suspended' || state === 'interrupted') {
        this.configureAudioSession();
        void this.ctx.resume().catch(() => {});
      }
    });
  }

  private configureAudioSession(): void {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Ignore unsupported or restricted audioSession environments.
    }
  }

  private primeSilentBuffer(ctx: AudioContext): void {
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore if context is not yet ready.
    }
  }

  unlock(): void {
    this.configureAudioSession();
    if (this.ctx) {
      const state = this.ctx.state as AudioContextState | 'interrupted';
      if (state === 'suspended' || state === 'interrupted') {
        void this.ctx.resume().catch(() => {});
        this.primeSilentBuffer(this.ctx);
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
    gain.gain.value = this.muted ? 0 : MASTER_GAIN;

    const acoustics = ctx.createBiquadFilter();
    acoustics.type = 'lowpass';
    acoustics.frequency.value = 12000;
    acoustics.connect(gain);
    this.acoustics = acoustics;
    gain.connect(compressor);
    compressor.connect(ctx.destination);

    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 1.0);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.ctx = ctx;
    this.masterGain = gain;
    this.noiseBuffer = buffer;
    const state = ctx.state as AudioContextState | 'interrupted';
    if (state === 'suspended' || state === 'interrupted') {
      void ctx.resume().catch(() => {});
    }
    this.primeSilentBuffer(ctx);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.02);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setTensionEnabled(on: boolean): void {
    this.tensionEnabled = on;
  }

  isTensionEnabled(): boolean {
    return this.tensionEnabled;
  }

  private get live(): boolean {
    return !this.muted && !!this.ctx && !!this.masterGain && this.ctx.state === 'running';
  }

  resetSession(): void {
    if (this.ambience) {
      this.ambience.source.stop();
      this.ambience.source.disconnect();
      this.ambience.filter.disconnect();
      this.ambience.gain.disconnect();
      this.ambience = null;
    }
    this.indoors = null;
    this.lullCreakTimer = 0.9;
    this.heartbeatTimer = 0;
    this.lockingMarksmen.clear();
    this.prepWarningPlayed = false;
    this.bomberBeepTimer = 0;
  }

  private updateEnvironment(snap: Snapshot, indoors: boolean, dtSec: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || !this.acoustics || !this.noiseBuffer) return;
    if (indoors !== this.indoors) {
      this.indoors = indoors;
      this.acoustics.frequency.setTargetAtTime(indoors ? 4300 : 12000, ctx.currentTime, 0.13);
    }

    const lull = snap.phase === 'wave' && snap.nightStatus === 'quiet';
    if (!lull) {
      this.lullCreakTimer = 0.9;
    } else if (this.live) {
      this.lullCreakTimer -= dtSec;
      if (this.lullCreakTimer <= 0) {
        this.lullCreakTimer = 5 + Math.random() * 3;
        const pitch = 340 + Math.random() * 70;
        this.playToneSweep(pitch, pitch * 0.72, 0.38, 'triangle', 0.014, 0, 0.09);
        this.playNoiseBurst(0.18, 740, 0.012, 'bandpass', 0.1);
      }
    }

    // Night ambience recedes as dawn breaks. Storms retain their rain bed through lulls.
    const dawn = snap.phase === 'wave' && snap.dawnTimer > 0;
    const type = snap.phase !== 'wave' || dawn ? 'quiet'
      : snap.nightTwist === 'storm_rain' ? 'rain' : lull ? 'lull' : 'wind';
    if (!this.ambience && type !== 'quiet' && this.live) {
      const source = ctx.createBufferSource();
      source.buffer = this.noiseBuffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      source.start();
      this.ambience = { source, filter, gain, profile: '' };
    }
    const bed = this.ambience;
    const profile = `${type}:${indoors}`;
    if (bed && profile !== bed.profile) {
      bed.profile = profile;
      const cutoff = type === 'rain' ? (indoors ? 650 : 2700)
        : type === 'lull' ? (indoors ? 360 : 760) : (indoors ? 90 : 270);
      bed.filter.frequency.setTargetAtTime(cutoff, ctx.currentTime, 0.18);
      const volume = type === 'quiet' ? 0 : type === 'rain' ? 0.105 : type === 'lull' ? 0.038 : 0.17;
      bed.gain.gain.setTargetAtTime(volume * (indoors ? 0.58 : 1), ctx.currentTime, dawn ? 0.65 : 0.28);
    }
  }

  playTacticalPing(): void {
    if (!this.live) return;
    this.playToneSweep(760, 980, 0.062, 'triangle', 0.11);
    this.playToneSweep(1060, 860, 0.08, 'sine', 0.09, 0.066);
  }

  /** Soft, fatigue-free UI interaction cues routed through the master limiter & mute toggle. */
  playUiClick(variant: 'tap' | 'confirm' | 'toggle' | 'switch' = 'tap'): void {
    this.unlock();
    if (!this.live || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const uiTone = (f0: number, f1: number, dur: number, type: OscillatorType, gain: number, delay = 0) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + delay;
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(Math.max(0.0001, gain), t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + dur + 0.01);
    };
    if (variant === 'confirm') {
      uiTone(520, 680, 0.042, 'triangle', 0.065);
      uiTone(760, 860, 0.055, 'sine', 0.05, 0.036);
    } else if (variant === 'toggle') {
      uiTone(400, 250, 0.036, 'triangle', 0.055);
    } else if (variant === 'switch') {
      uiTone(880, 560, 0.028, 'triangle', 0.055);
      uiTone(2100, 1500, 0.016, 'sine', 0.028, 0.008);
    } else {
      uiTone(560, 340, 0.024, 'triangle', 0.05);
    }
  }

  /** Crisp dry-fire metallic striker click when pulling the trigger on an empty magazine. */
  playDryFire(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastDryFireMs < 210) return;
    this.lastDryFireMs = nowMs;
    if (!this.live || !this.ctx) return;
    this.noiseVoice(this.ctx.currentTime, Math.random() * 0.4, 'bandpass', 3200, 4.2, 0.14, 0.018);
    this.playToneSweep(860, 420, 0.028, 'square', 0.09);
  }

  /** Faint metallic follower tick on the final 2-3 rounds of a magazine. */
  private playLowAmmoTick(remainingMag: number): void {
    if (!this.ctx) return;
    const urgency = remainingMag <= 1 ? 1.0 : remainingMag === 2 ? 0.8 : 0.6;
    const t = this.ctx.currentTime + 0.024;
    this.noiseVoice(t, Math.random() * 0.4, 'bandpass', 3600, 5, 0.08 * urgency, 0.02);
    this.playToneSweep(2350 + (3 - remainingMag) * 180, 1650, 0.032, 'triangle', 0.075 * urgency, 0.024);
  }

  playEvents(
    events: readonly SimEvent[],
    localPlayerId: string,
    listener?: { x: number; y: number },
    localMagAfterShot?: number,
  ): void {
    if (!this.live) return;

    let shotsPlayed = 0;
    let hitsPlayed = 0;
    let lastShooter = '';
    let lowAmmoTicked = false;

    for (const ev of events) {
      switch (ev.type) {
        case 'shot':
          // Shotgun pellets arrive as several shot events from one trigger pull.
          if ((ev.weaponId === 'm870' || ev.weaponId === 'aa12') && lastShooter === ev.playerId) break;
          lastShooter = ev.playerId;
          if (shotsPlayed < 3) {
            this.playGunshot(ev.weaponId, ev.playerId === localPlayerId ? 1.0 : 0.5);
            shotsPlayed += 1;
          }
          if (
            !lowAmmoTicked &&
            ev.playerId === localPlayerId &&
            localMagAfterShot !== undefined &&
            localMagAfterShot <= 3
          ) {
            lowAmmoTicked = true;
            this.playLowAmmoTick(localMagAfterShot);
          }
          break;
        case 'enemy_shot':
          if (shotsPlayed < 3) {
            this.playGunshot(ev.kind === 'marksman' ? 'm24' : 'm249', ev.kind === 'marksman' ? 0.75 : 0.45);
            shotsPlayed += 1;
          }
          if (ev.kind === 'marksman') this.lockingMarksmen.delete(ev.enemyId);
          break;
        case 'shield_block':
          if (hitsPlayed < 2) {
            this.playToneSweep(1650, 920, 0.08, 'triangle', 0.24);
            this.playToneSweep(2400, 2100, 0.05, 'sine', 0.12);
            hitsPlayed += 1;
          }
          break;
        case 'enemy_hit':
          if (hitsPlayed < 2) {
            this.playNoiseBurst(0.04, 900, 0.14, 'bandpass');
            this.playTick(1180, 0.03, 0.12);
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
          if (ev.playerId === localPlayerId) this.playReloadStart(ev.weaponId);
          break;
        case 'reload_done':
          if (ev.playerId === localPlayerId) this.playReloadDone(ev.weaponId);
          break;
        case 'barricade_built':
          if (ev.tier > 1) this.playClack(ev.tier === 3 ? 890 : 630, 0.35);
          else this.playHammering(3);
          break;
        case 'barricade_damaged':
        case 'barricade_broken':
        case 'door_damaged':
        case 'door_broken':
        case 'window_damaged':
        case 'window_broken': {
          if (hitsPlayed >= 3) break;
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 440;
          const broken =
            ev.type === 'barricade_broken' || ev.type === 'door_broken' || ev.type === 'window_broken';
          const gain = (broken ? 0.68 : 0.44) * Math.max(0, 1 - distance / 1250) ** 2;
          if (gain < 0.015) break;
          if ('tier' in ev && ev.tier > 1) {
            this.playToneSweep(ev.tier === 3 ? 670 : 940, 220, 0.19, 'triangle', gain);
            this.playNoiseBurst(0.10, 3400, gain * 0.72, 'highpass');
          } else {
            this.playToneSweep(102, 46, 0.2, 'sine', gain);
            this.playNoiseBurst(0.16, 460, gain * 0.78);
            this.playNoiseBurst(0.065, 1720, gain * 0.32, 'bandpass', 0.025);
          }
          hitsPlayed += 1;
          break;
        }
        case 'door_toggled': {
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 160;
          const gain = 0.28 * Math.max(0, 1 - distance / 950);
          if (gain > 0.02) {
            if (ev.material === 'steel') {
              this.playClack(ev.open ? 640 : 480, gain);
              this.playToneSweep(ev.open ? 220 : 170, ev.open ? 310 : 110, 0.09, 'triangle', gain * 0.55, 0.02);
            } else {
              this.playToneSweep(ev.open ? 190 : 145, ev.open ? 120 : 75, 0.085, 'triangle', gain);
              this.playNoiseBurst(0.045, 1250, gain * 0.55, 'bandpass', 0.015);
            }
          }
          break;
        }
        case 'window_shattered': {
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 260;
          const gain = 0.42 * Math.max(0, 1 - distance / 1200);
          if (gain > 0.015) {
            this.playNoiseBurst(0.13, 3600, gain * 0.9, 'highpass');
            this.playToneSweep(4200, 2900, 0.07, 'sine', gain * 0.35, 0.01);
            this.playToneSweep(5100, 3600, 0.06, 'sine', gain * 0.26, 0.045);
            this.playToneSweep(3400, 2500, 0.08, 'sine', gain * 0.2, 0.09);
          }
          break;
        }
        case 'window_barricaded':
          if (ev.tier === 2) this.playClack(740, 0.32);
          else this.playHammering(2);
          break;
        case 'acid_splat': {
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 340;
          const gain = 0.22 * Math.max(0, 1 - distance / 1000);
          if (gain > 0.015) {
            this.playNoiseBurst(0.14, 2100, gain, 'bandpass');
            this.playToneSweep(620, 240, 0.09, 'sine', gain * 0.4);
          }
          break;
        }
        case 'door_kicked': {
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 200;
          const gain = 0.28 * Math.max(0, 1 - distance / 900);
          if (gain > 0.02) {
            this.playToneSweep(140, 68, 0.1, 'triangle', gain);
            this.playNoiseBurst(0.06, 920, gain * 0.6, 'bandpass');
          }
          break;
        }
        case 'worklamp_placed':
          this.playClack(620, 0.24);
          this.playToneSweep(340, 560, 0.12, 'sine', 0.16, 0.04);
          break;
        case 'worklamp_damaged':
        case 'worklamp_broken': {
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 320;
          const gain = (ev.type === 'worklamp_broken' ? 0.42 : 0.24) * Math.max(0, 1 - distance / 1100);
          if (gain > 0.015) {
            this.playToneSweep(1200, 420, 0.12, 'triangle', gain);
            this.playNoiseBurst(0.09, 2400, gain * 0.7, 'highpass');
          }
          break;
        }
        case 'generator_damaged': {
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 400;
          const gain = 0.3 * Math.max(0, 1 - distance / 1200);
          if (gain > 0.02 && hitsPlayed < 3) {
            this.playClack(240, gain);
            this.playToneSweep(130, 90, 0.1, 'square', gain * 0.35);
            hitsPlayed++;
          }
          break;
        }
        case 'generator_warning':
          this.playClack(ev.threshold === 40 ? 310 : 420, 0.55);
          this.playToneSweep(920, 390, 0.26, 'triangle', 0.23, 0.025);
          this.playNoiseBurst(0.12, 2900, 0.22, 'highpass');
          break;
        case 'generator_down':
          // Spark crackle, then the motor winds down and the lights die.
          this.playNoiseBurst(0.18, 3800, 0.3, 'highpass');
          this.playClack(150, 0.4, 0.05);
          this.playToneSweep(110, 32, 0.9, 'sawtooth', 0.16, 0.08);
          break;
        case 'generator_repaired':
          this.playHammering(2);
          this.playToneSweep(40, 112, 0.55, 'sawtooth', 0.13, 0.12);
          break;
        case 'generator_bonus':
          this.playToneSweep(587, 880, 0.16, 'sine', 0.13, 0.42);
          break;
        case 'ambush':
          if (ev.playerId === localPlayerId) {
            // Brush rustle and a distant shriek from the treeline.
            this.playNoiseBurst(0.3, 900, 0.16, 'bandpass');
            this.playToneSweep(1400, 760, 0.32, 'sawtooth', 0.07, 0.12);
          }
          break;
        case 'ambush_warning':
          if (ev.playerId === localPlayerId) {
            // Fair tell: a sharp twig snap, then a low snarl building in the dark.
            this.playNoiseBurst(0.025, 3400, 0.26, 'highpass');
            this.playNoiseBurst(0.018, 2600, 0.16, 'highpass', 0.06);
            this.playToneSweep(92, 138, 0.5, 'sawtooth', 0.1, 0.14);
            this.playNoiseBurst(0.4, 420, 0.07, 'bandpass', 0.16);
          }
          break;
        case 'night_stir': {
          // A distant groan and a twig snap out past the flashlights.
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 1400;
          const gain = 0.16 * Math.max(0.35, 1 - distance / 3200);
          this.playToneSweep(118, 72, 0.85, 'sawtooth', gain * 0.5);
          this.playToneSweep(96, 64, 0.7, 'triangle', gain * 0.6, 0.2);
          this.playNoiseBurst(0.022, 3000, gain, 'highpass', 0.62);
          break;
        }
        case 'dawn_breaking':
          // Two soft voices swell into a rising fifth before the far-off birds.
          this.playToneSweep(294, 330, 2.3, 'sine', 0.052, 0, 0.8);
          this.playToneSweep(440, 495, 2.5, 'sine', 0.034, 0.38, 0.95);
          this.playToneSweep(2900, 3500, 0.07, 'sine', 0.035, 1.8);
          this.playToneSweep(3100, 3700, 0.06, 'sine', 0.03, 2.05);
          break;
        case 'workbench_upgraded':
          this.playHammering(2);
          this.playToneSweep(380, 760, 0.22, 'triangle', 0.24, 0.14);
          break;
        case 'container_opened':
          this.playClack(420, 0.22);
          this.playToneSweep(340, 680, 0.14, 'triangle', 0.22, 0.05);
          break;
        case 'pickup':
          if (ev.playerId === localPlayerId) {
            this.playToneSweep(520, 820, 0.08, 'sine', 0.2);
          }
          break;
        case 'trap_placed':
          this.playHammering(2);
          break;
        case 'trap_sprung':
        case 'sandbag_hit': {
          const distance = listener ? Math.hypot(ev.x - listener.x, ev.y - listener.y) : 400;
          const gain = Math.max(0, 1 - distance / 1100) ** 2;
          if (gain < 0.02 || hitsPlayed >= 3) break;
          if (ev.type === 'trap_sprung') {
            this.playToneSweep(1450, 440, 0.12, 'triangle', gain * 0.53);
            this.playNoiseBurst(0.07, 3600, gain * 0.58, 'highpass');
          } else {
            this.playNoiseBurst(ev.broken ? 0.20 : 0.09, 280, gain * 0.42);
          }
          hitsPlayed++;
          break;
        }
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
          if (ev.bossKind) this.playBossHorn();
          else this.playToneSweep(180, 260, 0.5, 'sawtooth', 0.26);
          this.playToneSweep(94, 43, 0.75, 'triangle', 0.095, 0.42);
          this.playNoiseBurst(0.35, 260, 0.13, 'bandpass', 0.59);
          this.playNoiseBurst(0.11, 430, 0.10, 'bandpass', 0.96);
          if (ev.nightTwist === 'power_outage') {
            this.playClack(160, 0.42);
            this.playToneSweep(59, 39, 0.36, 'triangle', 0.28, 0.065);
          }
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

  /**
   * Per-frame stateful cues. Cheap: one pass over enemies, at most a few oscillators per second.
   */
  tick(snap: Snapshot | null, localPlayerId: string, dtSec: number, indoors: boolean): void {
    if (!snap) return;
    const live = this.live;
    const local = snap.players.find((p) => p.id === localPlayerId);
    this.updateEnvironment(snap, indoors, dtSec);
    if (local && local.status !== 'dead' && this.tensionEnabled && (local.status === 'downed' || local.hp < local.maxHp * 0.35)) {
      this.heartbeatTimer -= dtSec;
      if (this.heartbeatTimer <= 0) {
        this.heartbeatTimer = local.status === 'downed' ? 0.66 : 0.88;
        if (live) {
          this.playToneSweep(69, 37, 0.14, 'sine', 0.23);
          this.playToneSweep(57, 29, 0.11, 'sine', 0.15, 0.15);
        }
      }
    } else {
      this.heartbeatTimer = 0;
    }

    if (snap.phase !== 'prep' || snap.phaseTimer > 10) {
      this.prepWarningPlayed = false;
    } else if (!this.prepWarningPlayed) {
      this.prepWarningPlayed = true;
      if (live) {
        this.playToneSweep(240, 490, 0.45, 'triangle', 0.19);
        this.playToneSweep(490, 260, 0.55, 'triangle', 0.17, 0.46);
      }
    }

    // Marksman lock-on whine: rising tone timed to the remaining lock window.
    const lockingNow = new Set<string>();
    let nearestBomber = Infinity;
    for (const e of snap.enemies) {
      if (e.kind === 'marksman' && (e.aimTimer ?? 0) > 0) {
        lockingNow.add(e.id);
        if (!this.lockingMarksmen.has(e.id) && live && this.lockingMarksmen.size < 2) {
          const remaining = Math.max(0.15, MARKSMAN_LOCK_SEC - (e.aimTimer ?? 0));
          this.playLockWhine(remaining);
        }
      } else if (e.kind === 'bomber' && local) {
        const d = Math.hypot(e.x - local.x, e.y - local.y);
        if (d < nearestBomber) nearestBomber = d;
      }
    }
    this.lockingMarksmen = lockingNow;

    // Bomber proximity beep: faster as it closes in (within 320 units).
    if (nearestBomber < 320) {
      this.bomberBeepTimer -= dtSec;
      if (this.bomberBeepTimer <= 0) {
        const t = nearestBomber / 320;
        this.bomberBeepTimer = 0.09 + t * 0.5;
        if (live) this.playToneSweep(1760, 1700, 0.045, 'square', 0.08 + (1 - t) * 0.1);
      }
    } else {
      this.bomberBeepTimer = 0;
    }

    // Compound Generator hum: a soft low two-voice pulse while the local player is near it.
    const gen = snap.generator;
    const genDist = gen && gen.online && local && local.status !== 'dead'
      ? Math.hypot(gen.x + gen.w / 2 - local.x, gen.y + gen.h / 2 - local.y) : Infinity;
    if (genDist < 340) {
      this.generatorHumTimer -= dtSec;
      if (this.generatorHumTimer <= 0) {
        this.generatorHumTimer = 0.46;
        const g = 0.035 * (1 - genDist / 340);
        if (live && g > 0.004) {
          this.playToneSweep(58, 55, 0.5, 'sine', g);
          this.playToneSweep(117, 110, 0.44, 'triangle', g * 0.4);
        }
      }
    } else {
      this.generatorHumTimer = 0;
    }

    // Subtle low tension pulse during waves (toggleable).
    if (this.tensionEnabled && snap.phase === 'wave' && !snap.dawnTimer && this.heartbeatTimer === 0) {
      this.tensionTimer -= dtSec;
      if (this.tensionTimer <= 0) {
        const pressure = Math.min(1, snap.enemiesRemaining / 40);
        this.tensionTimer = 1.05 - pressure * 0.35;
        if (live) {
          this.playToneSweep(62, 44, 0.22, 'sine', 0.1 + pressure * 0.05);
          this.playToneSweep(58, 40, 0.18, 'sine', 0.06 + pressure * 0.03, 0.24);
        }
      }
    } else {
      this.tensionTimer = 0.4;
    }
  }

  // ---------------------------------------------------------------- Voices

  private playGunshot(weaponId: WeaponId, volScale: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const p = GUNS[weaponId];
    const j = 1 + (Math.random() * 2 - 1) * p.jitter;
    const now = this.ctx.currentTime;
    const offset = Math.random() * 0.4;

    // 1. Transient crack (high-pass noise)
    this.noiseVoice(now, offset, 'highpass', p.crackHz * j, 0.7, p.crackGain * volScale, p.crackDur);
    // 2. Powder body (band-pass noise)
    this.noiseVoice(now, offset + 0.1, 'bandpass', p.bodyHz * j, p.bodyQ, p.bodyGain * volScale, p.bodyDur);
    // 3. Low thump
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(p.thumpHz * j, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + p.thumpDur);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(p.thumpGain * volScale, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + p.thumpDur);
    osc.connect(og);
    og.connect(this.acoustics ?? this.masterGain);
    osc.start(now);
    osc.stop(now + p.thumpDur + 0.02);
    // 4. Room tail (low-pass noise, soft attack)
    this.noiseVoice(now + 0.008, offset + 0.2, 'lowpass', p.tailHz, 0.5, p.tailGain * volScale, p.tailDur);
  }

  private noiseVoice(
    start: number,
    offset: number,
    type: BiquadFilterType,
    freq: number,
    q: number,
    gain: number,
    dur: number
  ): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, start);
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0001, gain), start);
    g.gain.exponentialRampToValueAtTime(0.0008, start + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.acoustics ?? this.masterGain);
    src.start(start, offset);
    src.stop(start + dur + 0.02);
  }

  /** Short metallic mechanical clack (mag catch, bolt, latch). */
  private playClack(freq: number, gain: number, delay = 0): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    this.noiseVoice(t, Math.random() * 0.5, 'bandpass', freq * 4.5, 3, gain * 0.9, 0.03);
    this.playToneSweep(freq, freq * 0.6, 0.04, 'square', gain * 0.5, delay);
  }

  private playReloadStart(weaponId: WeaponId): void {
    if (weaponId === 'm870') {
      // Shell pushed into tube
      this.playClack(520, 0.2);
      this.playClack(460, 0.18, 0.22);
      return;
    }
    // Mag release + mag drop
    this.playClack(640, 0.22);
    this.playNoiseBurst(0.05, 700, 0.12, 'lowpass', 0.09);
  }

  private playReloadDone(weaponId: WeaponId): void {
    if (weaponId === 'm870') {
      // Pump: back + forward
      this.playClack(300, 0.28);
      this.playNoiseBurst(0.07, 1400, 0.12, 'bandpass', 0.02);
      this.playClack(380, 0.3, 0.12);
      return;
    }
    // Mag seat + bolt/slide release
    this.playClack(420, 0.26);
    this.playClack(820, 0.24, 0.09);
    this.playClack(560, 0.2, 0.15);
  }

  private playHammering(strikes: number): void {
    for (let i = 0; i < strikes; i++) {
      const d = i * 0.13;
      this.playToneSweep(230 - i * 12, 90, 0.07, 'square', 0.22, d);
      this.playNoiseBurst(0.05, 1100, 0.2, 'bandpass', d);
    }
  }


  private playExplosion(): void {
    this.playNoiseBurst(0.6, 320, 0.85);
    this.playNoiseBurst(0.12, 2600, 0.3, 'highpass');
    this.playToneSweep(110, 26, 0.55, 'sine', 0.75);
  }

  /** Two detuned low horns through a low-pass: boss arrival. */
  private playBossHorn(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(380, now);
    filter.frequency.linearRampToValueAtTime(900, now + 0.4);
    filter.frequency.linearRampToValueAtTime(300, now + 1.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.32, now + 0.18);
    g.gain.setValueAtTime(0.32, now + 1.0);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.7);
    filter.connect(g);
    g.connect(this.acoustics ?? this.masterGain);
    for (const f of [73.4, 74.2, 110]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 0.94, now);
      osc.frequency.linearRampToValueAtTime(f, now + 0.25);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + 1.75);
    }
  }

  /** Rising whine over the Marksman's remaining lock time. */
  private playLockWhine(dur: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(900, now);
    osc.frequency.exponentialRampToValueAtTime(2600, now + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.07, now + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.12, now + dur);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.05);
    osc.connect(g);
    g.connect(this.acoustics ?? this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.08);
  }

  private playTick(freq: number, dur: number, gain: number, delay = 0): void {
    this.playToneSweep(freq, freq * 0.85, dur, 'square', gain, delay);
  }

  private playNoiseBurst(
    dur: number,
    freq: number,
    gain: number,
    type: BiquadFilterType = 'lowpass',
    delay = 0
  ): void {
    if (!this.ctx) return;
    this.noiseVoice(this.ctx.currentTime + delay, Math.random() * 0.4, type, freq, 1, gain, dur);
  }

  private playToneSweep(
    f0: number,
    f1: number,
    dur: number,
    type: OscillatorType,
    gain: number,
    delay = 0,
    attack = 0
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(attack > 0 ? 0 : gain, now);
    if (attack > 0) g.gain.linearRampToValueAtTime(gain, now + attack);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.acoustics ?? this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
}
