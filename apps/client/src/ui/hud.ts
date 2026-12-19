import {
  DEFAULT_MAP,
  findBestInteractPrompt,
  getActiveWeaponSlot,
  isInsideCompound,
  WEAPONS,
  type GameState,
  type InteractPrompt,
  type PlayerState,
  type Snapshot,
} from '@chokepoint/engine';

export interface HudCallbacks {
  onToggleReady: () => void;
  onToggleMute: () => boolean;
  onExitToLobby: () => void;
}

/**
 * Single-row top phase pill, 6-player squad status strip, bottom-left 4-slot loadout,
 * contextual world interact prompt, and Game Over overlay.
 */
export class HudView {
  readonly el: HTMLElement;
  private squadStrip: HTMLElement;
  private phasePill: HTMLElement;
  private readyBtn: HTMLButtonElement;
  private roomBadge: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private loadoutEl: HTMLElement;
  private promptEl: HTMLElement;
  private gameOverEl: HTMLElement;
  private gameOverStats: HTMLElement;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'hud-layer';
    this.el.setAttribute('data-testid', 'hud-layer');
    this.el.hidden = true;

    this.el.innerHTML = `
      <div class="hud-top">
        <div class="squad-strip" data-testid="squad-strip"></div>
        <div class="phase-group">
          <div class="phase-pill" data-testid="phase-pill">PREP 0:45</div>
          <button type="button" class="hud-btn ready-btn" data-testid="btn-ready">READY [G]</button>
        </div>
        <div class="hud-right-tools">
          <span class="room-badge" data-testid="hud-room-badge" hidden></span>
          <button type="button" class="hud-btn" data-testid="btn-mute">SFX ON</button>
          <button type="button" class="hud-btn" data-testid="btn-exit">EXIT</button>
        </div>
      </div>

      <div class="interact-prompt" data-testid="interact-prompt" hidden></div>
      <div class="loadout-bar" data-testid="loadout-bar"></div>

      <div class="gameover-overlay" data-testid="gameover-overlay" hidden>
        <div class="gameover-card">
          <h2>SQUAD ELIMINATED</h2>
          <p data-testid="gameover-stats">Reached Wave 1</p>
          <button type="button" class="btn btn-amber" data-testid="btn-gameover-lobby">RETURN TO LOBBY</button>
        </div>
      </div>
    `;

    root.appendChild(this.el);

    this.squadStrip = this.el.querySelector('[data-testid="squad-strip"]') as HTMLElement;
    this.phasePill = this.el.querySelector('[data-testid="phase-pill"]') as HTMLElement;
    this.readyBtn = this.el.querySelector('[data-testid="btn-ready"]') as HTMLButtonElement;
    this.roomBadge = this.el.querySelector('[data-testid="hud-room-badge"]') as HTMLElement;
    this.muteBtn = this.el.querySelector('[data-testid="btn-mute"]') as HTMLButtonElement;
    this.loadoutEl = this.el.querySelector('[data-testid="loadout-bar"]') as HTMLElement;
    this.promptEl = this.el.querySelector('[data-testid="interact-prompt"]') as HTMLElement;
    this.gameOverEl = this.el.querySelector('[data-testid="gameover-overlay"]') as HTMLElement;
    this.gameOverStats = this.el.querySelector('[data-testid="gameover-stats"]') as HTMLElement;

    this.readyBtn.addEventListener('click', () => callbacks.onToggleReady());
    this.muteBtn.addEventListener('click', () => {
      const muted = callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? 'SFX OFF' : 'SFX ON';
    });
    this.el.querySelector('[data-testid="btn-exit"]')?.addEventListener('click', () => {
      callbacks.onExitToLobby();
    });
    this.el.querySelector('[data-testid="btn-gameover-lobby"]')?.addEventListener('click', () => {
      callbacks.onExitToLobby();
    });
  }

  show(roomCode: string): void {
    this.el.hidden = false;
    this.gameOverEl.hidden = true;
    if (roomCode && roomCode !== 'SOLO') {
      this.roomBadge.hidden = false;
      this.roomBadge.textContent = `ROOM ${roomCode}`;
    } else {
      this.roomBadge.hidden = true;
    }
  }

  hide(): void {
    this.el.hidden = true;
  }

  update(snap: Snapshot, localPlayerId: string): InteractPrompt | null {
    // 1. Top phase pill
    if (snap.phase === 'prep') {
      const secs = Math.max(0, Math.ceil(snap.phaseTimer));
      const mm = Math.floor(secs / 60);
      const ss = String(secs % 60).padStart(2, '0');
      this.phasePill.textContent = `PREP W${snap.wave} · ${mm}:${ss}`;
      this.phasePill.className = 'phase-pill is-prep';
    } else if (snap.phase === 'wave') {
      this.phasePill.textContent = `WAVE ${snap.wave} · ${snap.enemiesRemaining} LEFT`;
      this.phasePill.className = 'phase-pill is-wave';
    } else {
      this.phasePill.textContent = `WAVE ${snap.wave} · OVER`;
      this.phasePill.className = 'phase-pill is-wave';
    }

    // 2. Squad status strip
    this.squadStrip.innerHTML = '';
    let localPlayer: PlayerState | undefined;
    for (const p of snap.players) {
      if (p.id === localPlayerId) localPlayer = p;
      const item = document.createElement('div');
      item.className = `squad-pill ${p.status === 'downed' ? 'is-downed' : ''} ${p.status === 'dead' ? 'is-dead' : ''} ${p.id === localPlayerId ? 'is-local' : ''}`;
      const hpPct = Math.round((p.hp / p.maxHp) * 100);
      item.innerHTML = `
        <span class="sq-name">${p.name}${p.ready && snap.phase === 'prep' ? ' ✓' : ''}</span>
        <span class="sq-bar"><i style="width:${hpPct}%"></i></span>
      `;
      this.squadStrip.appendChild(item);
    }

    // 3. Ready button during Prep
    if (snap.phase === 'prep' && localPlayer && localPlayer.status === 'alive') {
      this.readyBtn.hidden = false;
      const inCompound = isInsideCompound(localPlayer.x, localPlayer.y, DEFAULT_MAP);
      this.readyBtn.textContent = localPlayer.ready
        ? inCompound
          ? 'READY ✓'
          : 'ENTER SAFEHOUSE'
        : 'READY [G]';
      this.readyBtn.classList.toggle('is-active', localPlayer.ready);
    } else {
      this.readyBtn.hidden = true;
    }

    // 4. Bottom-left 4-slot loadout + resources
    if (localPlayer) {
      const activeSlot = getActiveWeaponSlot(localPlayer);
      const activeDef = WEAPONS[activeSlot.weaponId];
      const primaryName = localPlayer.primary ? WEAPONS[localPlayer.primary.weaponId].name : 'EMPTY';
      const primaryMag = localPlayer.primary
        ? `${localPlayer.primary.mag}/${WEAPONS[localPlayer.primary.weaponId].magSize}`
        : '--';
      const sidearmMag = `${localPlayer.sidearm.mag}/${WEAPONS.glock17.magSize}`;
      const utilLabel = localPlayer.utility
        ? `${localPlayer.utility === 'medkit' ? 'MEDKIT' : 'FRAG'} ×${localPlayer.utilityCount}`
        : 'NONE';

      this.loadoutEl.innerHTML = `
        <div class="slot-chip ${localPlayer.activeSlot === 'primary' && localPlayer.primary ? 'active' : ''}">
          <span class="slot-key">1 · PRI</span>
          <span class="slot-val">${primaryName} <small>${primaryMag}</small></span>
        </div>
        <div class="slot-chip ${localPlayer.activeSlot === 'sidearm' || !localPlayer.primary ? 'active' : ''}">
          <span class="slot-key">2 · SIDE</span>
          <span class="slot-val">G17 <small>${sidearmMag} ∞</small></span>
        </div>
        <div class="slot-chip">
          <span class="slot-key">F · UTIL</span>
          <span class="slot-val">${utilLabel}</span>
        </div>
        <div class="slot-chip resource-chip">
          <span class="slot-key">RES</span>
          <span class="slot-val">AMMO ${localPlayer.ammo} · SALV ${localPlayer.salvage}</span>
        </div>
        ${
          localPlayer.reloadTimer > 0
            ? `<div class="slot-chip reload-chip">RELOADING ${activeDef.name}...</div>`
            : ''
        }
      `;
    }

    // 5. Contextual interact prompt
    let prompt: InteractPrompt | null = null;
    if (localPlayer) {
      const pseudoState = snapshotToPseudoState(snap);
      prompt = findBestInteractPrompt(pseudoState, localPlayer, DEFAULT_MAP);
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

    // 6. Game Over screen
    if (snap.phase === 'gameover') {
      this.gameOverEl.hidden = false;
      this.gameOverStats.textContent = `Reached Wave ${snap.wave} · Squad Kills: ${snap.totalKills}`;
    } else {
      this.gameOverEl.hidden = true;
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
