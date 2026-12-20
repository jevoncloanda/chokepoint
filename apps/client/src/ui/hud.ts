import {
  findBestInteractPrompt,
  getActiveWeaponSlot,
  getMapById,
  isInsideCompound,
  MAX_PLAYERS,
  WEAPONS,
  type GameState,
  type InteractPrompt,
  type PlayerState,
  type Snapshot,
} from '@chokepoint/engine';

export interface HudCallbacks {
  onToggleReady: () => void;
  onToggleMute: () => boolean;
  onToggleShake: () => boolean;
  onToggleTension: () => boolean;
  onExitToLobby: () => void;
}

export interface NetTelemetry {
  mode: 'solo' | 'host' | 'peer';
  roomCode: string;
  peerCount: number;
  pingMs: number | null;
}

/**
 * Single-row top phase pill, 6-player squad status strip, Ping/Peers badge,
 * Early-Ready X/Y button, upper-band Boss HP bar, bottom-left 4-slot loadout,
 * contextual world interact prompt, and Victory / Game Over overlay.
 */
export class HudView {
  readonly el: HTMLElement;
  private squadStrip: HTMLElement;
  private phasePill: HTMLElement;
  private readyBtn: HTMLButtonElement;
  private netBadge: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private shakeBtn: HTMLButtonElement;
  private tensionBtn: HTMLButtonElement;
  private bossBarWrap: HTMLElement;
  private bossNameEl: HTMLElement;
  private bossFillEl: HTMLElement;
  private bossHpText: HTMLElement;
  private loadoutEl: HTMLElement;
  private promptEl: HTMLElement;
  private endOverlayEl: HTMLElement;
  private endTitleEl: HTMLElement;
  private endStatsEl: HTMLElement;
  private vignetteEl: HTMLElement;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'hud-layer';
    this.el.setAttribute('data-testid', 'hud-layer');
    this.el.hidden = true;

    this.el.innerHTML = `
      <div class="screen-vignette" data-testid="screen-vignette" aria-hidden="true"></div>
      <div class="hud-top">
        <div class="squad-strip" data-testid="squad-strip"></div>
        <div class="phase-group">
          <div class="phase-pill" data-testid="phase-pill">PREP 0:45</div>
          <button type="button" class="hud-btn ready-btn" data-testid="btn-ready">READY 0/1 [F]</button>
        </div>
        <div class="hud-right-tools">
          <span class="room-badge" data-testid="hud-net-badge">SOLO</span>
          <button type="button" class="hud-btn" data-testid="btn-mute">SFX ON</button>
          <button type="button" class="hud-btn" data-testid="btn-fx" aria-expanded="false">FX</button>
          <div class="fx-panel" data-testid="fx-panel" hidden>
            <button type="button" class="hud-btn" data-testid="btn-shake">SHAKE ON</button>
            <button type="button" class="hud-btn" data-testid="btn-tension">PULSE ON</button>
          </div>
          <button type="button" class="hud-btn" data-testid="btn-exit">EXIT</button>
        </div>
      </div>

      <div class="boss-bar-wrap" data-testid="boss-bar" hidden>
        <div class="boss-bar-header">
          <span class="boss-name" data-testid="boss-name">JUGGERNAUT</span>
          <span class="boss-hp-text" data-testid="boss-hp-text">100%</span>
        </div>
        <div class="boss-bar-track"><i class="boss-bar-fill" data-testid="boss-bar-fill"></i></div>
      </div>

      <div class="interact-prompt" data-testid="interact-prompt" hidden></div>
      <div class="loadout-bar" data-testid="loadout-bar"></div>

      <div class="gameover-overlay" data-testid="gameover-overlay" hidden>
        <div class="gameover-card">
          <h2 data-testid="end-title">SQUAD ELIMINATED</h2>
          <p data-testid="gameover-stats">Reached Wave 1</p>
          <button type="button" class="btn btn-amber" data-testid="btn-gameover-lobby">RETURN TO LOBBY</button>
        </div>
      </div>
    `;

    root.appendChild(this.el);

    this.vignetteEl = this.el.querySelector('[data-testid="screen-vignette"]') as HTMLElement;
    this.squadStrip = this.el.querySelector('[data-testid="squad-strip"]') as HTMLElement;
    this.phasePill = this.el.querySelector('[data-testid="phase-pill"]') as HTMLElement;
    this.readyBtn = this.el.querySelector('[data-testid="btn-ready"]') as HTMLButtonElement;
    this.netBadge = this.el.querySelector('[data-testid="hud-net-badge"]') as HTMLElement;
    this.muteBtn = this.el.querySelector('[data-testid="btn-mute"]') as HTMLButtonElement;
    this.bossBarWrap = this.el.querySelector('[data-testid="boss-bar"]') as HTMLElement;
    this.bossNameEl = this.el.querySelector('[data-testid="boss-name"]') as HTMLElement;
    this.bossFillEl = this.el.querySelector('[data-testid="boss-bar-fill"]') as HTMLElement;
    this.bossHpText = this.el.querySelector('[data-testid="boss-hp-text"]') as HTMLElement;
    this.loadoutEl = this.el.querySelector('[data-testid="loadout-bar"]') as HTMLElement;
    this.promptEl = this.el.querySelector('[data-testid="interact-prompt"]') as HTMLElement;
    this.endOverlayEl = this.el.querySelector('[data-testid="gameover-overlay"]') as HTMLElement;
    this.endTitleEl = this.el.querySelector('[data-testid="end-title"]') as HTMLElement;
    this.endStatsEl = this.el.querySelector('[data-testid="gameover-stats"]') as HTMLElement;

    this.readyBtn.addEventListener('click', () => callbacks.onToggleReady());
    this.muteBtn.addEventListener('click', () => {
      const muted = callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? 'SFX OFF' : 'SFX ON';
    });
    const fxBtn = this.el.querySelector('[data-testid="btn-fx"]') as HTMLButtonElement;
    const fxPanel = this.el.querySelector('[data-testid="fx-panel"]') as HTMLElement;
    this.shakeBtn = this.el.querySelector('[data-testid="btn-shake"]') as HTMLButtonElement;
    this.tensionBtn = this.el.querySelector('[data-testid="btn-tension"]') as HTMLButtonElement;
    fxBtn.addEventListener('click', () => {
      fxPanel.hidden = !fxPanel.hidden;
      fxBtn.setAttribute('aria-expanded', String(!fxPanel.hidden));
    });
    this.shakeBtn.addEventListener('click', () => {
      this.setFxState(callbacks.onToggleShake(), null);
    });
    this.tensionBtn.addEventListener('click', () => {
      this.setFxState(null, callbacks.onToggleTension());
    });
    this.el.querySelector('[data-testid="btn-exit"]')?.addEventListener('click', () => {
      callbacks.onExitToLobby();
    });
    this.el.querySelector('[data-testid="btn-gameover-lobby"]')?.addEventListener('click', () => {
      callbacks.onExitToLobby();
    });
  }

  /** Reflect screen-shake / tension-pulse settings (null leaves that toggle unchanged). */
  setFxState(shake: boolean | null, tension: boolean | null): void {
    if (shake !== null) this.shakeBtn.textContent = shake ? 'SHAKE ON' : 'SHAKE OFF';
    if (tension !== null) this.tensionBtn.textContent = tension ? 'PULSE ON' : 'PULSE OFF';
  }

  show(telemetry: NetTelemetry): void {
    this.el.hidden = false;
    this.endOverlayEl.hidden = true;
    this.updateTelemetry(telemetry);
  }

  updateTelemetry(telemetry: NetTelemetry): void {
    if (telemetry.mode === 'solo') {
      this.netBadge.textContent = 'SOLO';
    } else if (telemetry.mode === 'host') {
      this.netBadge.textContent = `${telemetry.roomCode} · ${telemetry.peerCount}/${MAX_PLAYERS}`;
    } else {
      const pingStr = telemetry.pingMs !== null ? `${telemetry.pingMs}ms` : '--ms';
      this.netBadge.textContent = `${pingStr} · ${telemetry.peerCount}/${MAX_PLAYERS}`;
    }
  }

  hide(): void {
    this.el.hidden = true;
  }

  update(snap: Snapshot, localPlayerId: string): InteractPrompt | null {
    const map = getMapById(snap.mapId);

    // 1. Top phase pill
    if (snap.phase === 'prep') {
      const secs = Math.max(0, Math.ceil(snap.phaseTimer));
      const mm = Math.floor(secs / 60);
      const ss = String(secs % 60).padStart(2, '0');
      this.phasePill.textContent = `PREP W${snap.wave}/${snap.targetWaves} · ${mm}:${ss}`;
      this.phasePill.className = 'phase-pill is-prep';
    } else if (snap.phase === 'wave') {
      this.phasePill.textContent = `WAVE ${snap.wave}/${snap.targetWaves} · ${snap.enemiesRemaining} LEFT`;
      this.phasePill.className = 'phase-pill is-wave';
    } else if (snap.phase === 'victory') {
      this.phasePill.textContent = `VICTORY · ${snap.targetWaves}W CLEARED`;
      this.phasePill.className = 'phase-pill is-prep';
    } else {
      this.phasePill.textContent = `WAVE ${snap.wave} · OVER`;
      this.phasePill.className = 'phase-pill is-wave';
    }

    // 2. Squad status strip & Ready count
    this.squadStrip.innerHTML = '';
    let localPlayer: PlayerState | undefined;
    let livingCount = 0;
    let readyInsideCount = 0;

    for (const p of snap.players) {
      if (p.id === localPlayerId) localPlayer = p;
      if (p.status === 'alive') {
        livingCount += 1;
        if (p.ready && isInsideCompound(p.x, p.y, map)) {
          readyInsideCount += 1;
        }
      }
      const item = document.createElement('div');
      item.className = `squad-pill ${p.status === 'downed' ? 'is-downed' : ''} ${p.status === 'dead' ? 'is-dead' : ''} ${p.id === localPlayerId ? 'is-local' : ''}`;
      const hpPct = Math.round((p.hp / p.maxHp) * 100);
      item.innerHTML = `
        <span class="sq-name">${p.name}${p.ready && snap.phase === 'prep' ? ' ✓' : ''}</span>
        <span class="sq-bar"><i style="width:${hpPct}%"></i></span>
      `;
      this.squadStrip.appendChild(item);
    }

    // 3. Early-Ready button during Prep (shows Ready X/Y [F])
    if (snap.phase === 'prep' && localPlayer && localPlayer.status === 'alive') {
      this.readyBtn.hidden = false;
      const inCompound = isInsideCompound(localPlayer.x, localPlayer.y, map);
      const compact = window.innerHeight <= 460;
      const keyTag = compact ? '' : ' [F]';
      if (localPlayer.ready && !inCompound) {
        this.readyBtn.textContent = `ENTER BASE (${readyInsideCount}/${livingCount})`;
      } else {
        this.readyBtn.textContent = `READY ${readyInsideCount}/${livingCount}${keyTag}`;
      }
      this.readyBtn.classList.toggle('is-active', localPlayer.ready);
    } else {
      this.readyBtn.hidden = true;
    }

    // 4. Upper-band Boss HP Bar during Boss waves
    const boss = snap.enemies.find((e) => e.isBoss);
    if (boss && snap.phase === 'wave') {
      const pct = Math.max(0, Math.min(100, Math.round((boss.hp / boss.maxHp) * 100)));
      this.bossBarWrap.hidden = false;
      this.bossNameEl.textContent =
        boss.kind === 'breacher' ? 'BREACHER BOSS' : 'JUGGERNAUT BOSS';
      this.bossHpText.textContent = `${pct}%`;
      this.bossFillEl.style.width = `${pct}%`;
    } else {
      this.bossBarWrap.hidden = true;
    }

    // 4b. Atmospheric low-HP / downed crimson vignette pulse
    const lowHp = Boolean(
      localPlayer &&
        (localPlayer.status === 'downed' ||
          (localPlayer.status === 'alive' && localPlayer.hp / localPlayer.maxHp < 0.35))
    );
    this.vignetteEl.classList.toggle('is-low-hp', lowHp);

    // 5. Bottom-left 4-slot loadout + resources
    if (localPlayer) {
      const activeSlot = getActiveWeaponSlot(localPlayer);
      const activeDef = WEAPONS[activeSlot.weaponId];
      const primaryName = localPlayer.primary ? WEAPONS[localPlayer.primary.weaponId].name : 'EMPTY';
      const primaryMag = localPlayer.primary
        ? `${localPlayer.primary.mag}/${WEAPONS[localPlayer.primary.weaponId].magSize}`
        : '--';
      const sidearmMag = `${localPlayer.sidearm.mag}/${WEAPONS.glock17.magSize}`;
      const utilName =
        localPlayer.utility === 'medkit'
          ? 'MEDKIT'
          : localPlayer.utility === 'stim'
            ? 'STIM'
            : localPlayer.utility === 'frag'
              ? 'FRAG'
              : 'NONE';
      const utilLabel = localPlayer.utility ? `${utilName} ×${localPlayer.utilityCount}` : 'NONE';

      this.loadoutEl.innerHTML = `
        <div class="slot-chip ${localPlayer.activeSlot === 'primary' && localPlayer.primary ? 'active' : ''}">
          <span class="slot-key">1 · PRI</span>
          <span class="slot-val">${primaryName} <small>${primaryMag}</small></span>
        </div>
        <div class="slot-chip ${localPlayer.activeSlot === 'sidearm' || !localPlayer.primary ? 'active' : ''}">
          <span class="slot-key">2 · SIDE</span>
          <span class="slot-val">G17 <small>${sidearmMag} ∞</small></span>
        </div>
        <div class="slot-chip ${localPlayer.stimTimer > 0 ? 'stim-active' : ''}">
          <span class="slot-key">RMB · UTIL</span>
          <span class="slot-val">${utilLabel}</span>
        </div>
        <div class="slot-chip resource-chip">
          <span class="slot-key">RES</span>
          <span class="slot-val">AMMO ${localPlayer.ammo} · SALV ${localPlayer.salvage}</span>
        </div>
        ${
          localPlayer.reloadTimer > 0
            ? `<div class="slot-chip reload-chip">RELOADING ${activeDef.name}...</div>`
            : localPlayer.stimTimer > 0
              ? `<div class="slot-chip stim-chip">STIM ${localPlayer.stimTimer.toFixed(1)}s</div>`
              : ''
        }
      `;
    }

    // 6. Contextual interact prompt
    let prompt: InteractPrompt | null = null;
    if (localPlayer) {
      const pseudoState = snapshotToPseudoState(snap);
      prompt = findBestInteractPrompt(pseudoState, localPlayer, map);
    }

    if (prompt) {
      this.promptEl.hidden = false;
      const dimClass = prompt.affordable === false ? 'cant-afford' : '';
      const pct = prompt.progress ? Math.round(prompt.progress * 100) : 0;
      this.promptEl.className = `interact-prompt ${dimClass}`;
      this.promptEl.innerHTML = `
        <span class="prompt-key">E</span>
        <span class="prompt-text">${prompt.label}</span>
        ${pct > 0 ? `<span class="prompt-prog"><i style="width:${pct}%"></i></span>` : ''}
      `;
    } else {
      this.promptEl.hidden = true;
    }

    // 7. Victory / Game Over screen
    if (snap.phase === 'gameover' || snap.phase === 'victory') {
      this.endOverlayEl.hidden = false;
      const isVictory = snap.phase === 'victory';
      this.endOverlayEl.classList.toggle('is-victory', isVictory);
      this.endTitleEl.textContent = isVictory ? 'SECTOR SECURED' : 'SQUAD ELIMINATED';
      const modeName = snap.mode === 'marathon' ? 'Marathon 15W' : 'Standard 10W';
      const mapName = snap.mapId === 'precinct' ? 'Precinct' : 'Safehouse';
      this.endStatsEl.textContent = isVictory
        ? `${mapName} · ${modeName} Cleared! Squad Kills: ${snap.totalKills}`
        : `${mapName} · Reached Wave ${snap.wave}/${snap.targetWaves} · Squad Kills: ${snap.totalKills}`;
    } else {
      this.endOverlayEl.hidden = true;
    }

    return prompt;
  }
}

function snapshotToPseudoState(snap: Snapshot): GameState {
  const players: Record<string, PlayerState> = {};
  const playerOrder: string[] = [];
  for (const p of snap.players) {
    players[p.id] = p;
    playerOrder.push(p.id);
  }
  return {
    seed: 0,
    rngState: 0,
    mapId: snap.mapId,
    mode: snap.mode,
    targetWaves: snap.targetWaves,
    tick: snap.tick,
    phase: snap.phase,
    wave: snap.wave,
    phaseTimer: snap.phaseTimer,
    enemiesRemainingToSpawn: 0,
    spawnTimer: 0,
    nextEntitySeq: 0,
    friendlyFire: false,
    players,
    playerOrder,
    enemies: snap.enemies,
    projectiles: snap.projectiles,
    barricades: snap.barricades,
    traps: snap.traps,
    containers: snap.containers,
    drops: snap.drops,
    totalKills: snap.totalKills,
  };
}
