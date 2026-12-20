import { MAX_PLAYERS, MAX_SQUAD_BOTS, type GameMode, type MapId, type SurvivalMapId } from '@chokepoint/engine';
import { getSavedCheckpointSummary, normalizeRoomCode, type LobbyUpdate } from '../net/transport';
import { loadRunRecords } from '../storage/records';
import { formatMapName } from './menus';

export interface LobbyCallbacks {
  onPlaySolo: (name: string, mapId: MapId, gameMode: GameMode, resumeCheckpoint: boolean, botCount: number) => void;
  onHostGame: (
    name: string,
    password: string,
    mapId: MapId,
    gameMode: GameMode,
    resumeCheckpoint: boolean,
    botCount: number,
  ) => void;
  onJoinGame: (name: string, roomCode: string, password: string) => void;
  onRoomConfigChange: (mapId: MapId, gameMode: GameMode, botCount?: number) => void;
  onStartHostedMatch: () => void;
  onCancelLobby: () => void;
}

const BOT_SETTING = 'chokepoint_ai_squad';

function loadBotCount(): number {
  try {
    const count = Number(localStorage.getItem(BOT_SETTING));
    return Number.isInteger(count) && count >= 0 && count <= MAX_SQUAD_BOTS ? count : 0;
  } catch {
    return 0;
  }
}

function squadSelector(testId: string): string {
  return `<label class="ai-squad-select">AI SQUAD
    <select data-testid="${testId}">
      ${Array.from({ length: MAX_SQUAD_BOTS + 1 }, (_, count) => `<option value="${count}">${count}</option>`).join('')}
    </select>
  </label>`;
}

/**
 * Zero-scroll Darkwood survival-horror Lobby UI for 1280x720, 844x390, and 390x844.
 * Features Map (Safehouse/Precinct/Clinic with Best Wave badges) & Mode (Standard 10W / Marathon 15W)
 * selectors, one-click Copy Invite Link toast, peer count, and Wave Checkpoint restore badge.
 */
export class LobbyView {
  readonly el: HTMLElement;
  private botSelect: HTMLSelectElement;
  private hostBotSelect: HTMLSelectElement;
  private nameInput: HTMLInputElement;
  private roomInput: HTMLInputElement;
  private passwordInput: HTMLInputElement;
  private resumeBtn: HTMLButtonElement;
  private hostResumeBtn: HTMLButtonElement;
  private checkpointBanner: HTMLElement;
  private mainGrid: HTMLElement;
  private missionSelectors: HTMLElement;
  private noteOut: HTMLElement;
  private retryBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement;
  private waitingPanel: HTMLElement;
  private roomCodeOut: HTMLElement;
  private statusOut: HTMLElement;
  private waitingConfigBadges: HTMLElement;
  private waitingHostConfig: HTMLElement;
  private memberCountBadge: HTMLElement;
  private memberList: HTMLElement;
  private startMatchBtn: HTMLButtonElement;
  private copyLinkBtn: HTMLButtonElement;
  private toastEl: HTMLElement;

  private selectedMap: MapId = 'safehouse';
  private selectedMode: GameMode = 'standard';
  private currentRoomCode = '';
  private toastTimer: number | null = null;
  private callbacks: LobbyCallbacks;

  constructor(root: HTMLElement, callbacks: LobbyCallbacks) {
    this.callbacks = callbacks;
    const params = new URLSearchParams(window.location.search);
    const urlRoom = normalizeRoomCode(params.get('room') ?? undefined);
    const savedName = localStorage.getItem('chokepoint_callsign') || 'Operator';

    this.el = document.createElement('section');
    this.el.className = 'lobby-screen';
    this.el.setAttribute('data-testid', 'lobby-screen');
    this.el.innerHTML = `
      <div class="lobby-shell">
        <header class="lobby-header">
          <div class="brand">
            <span class="brand-badge">HOLD THE LINE · 1–6 CO-OP</span>
            <h1>CHOKEPOINT</h1>
          </div>
          <div class="mission-selectors" data-testid="mission-selectors">
            <div class="seg-group" role="group" aria-label="Compound Map">
              <button type="button" class="seg-btn is-active" data-testid="map-safehouse" data-map="safehouse">SAFEHOUSE<span class="map-best" data-best-map="safehouse" hidden></span></button>
              <button type="button" class="seg-btn" data-testid="map-precinct" data-map="precinct">PRECINCT<span class="map-best" data-best-map="precinct" hidden></span></button>
              <button type="button" class="seg-btn" data-testid="map-clinic" data-map="clinic">CLINIC<span class="map-best" data-best-map="clinic" hidden></span></button>
            </div>
            <div class="seg-group" role="group" aria-label="Wave Mode">
              <button type="button" class="seg-btn is-active" data-testid="mode-standard" data-mode="standard">STANDARD 10W</button>
              <button type="button" class="seg-btn" data-testid="mode-marathon" data-mode="marathon">MARATHON 15W</button>
            </div>
            ${squadSelector('ai-squad')}
          </div>
          <div class="callsign-wrap">
            <label for="cp-callsign">CALLSIGN</label>
            <input id="cp-callsign" data-testid="player-name" type="text" maxlength="16" value="${escapeHtml(savedName)}" placeholder="Operator" />
          </div>
        </header>

        <div class="checkpoint-banner" data-testid="checkpoint-banner" hidden></div>

        <div class="lobby-grid" data-testid="lobby-main">
          <div class="lobby-card primary-card">
            <div class="card-title">SOLO DEPLOYMENT</div>
            <p class="card-sub">Offline 20 Hz simulation. Scavenge outside, fortify doors, clear boss sieges.</p>
            <div class="btn-row">
              <button type="button" class="btn btn-amber" data-testid="btn-solo">PLAY SOLO</button>
              <button type="button" class="btn btn-ghost" data-testid="btn-tutorial" title="Solo Training Yard">TUTORIAL</button>
              <button type="button" class="btn btn-ghost" data-testid="btn-resume-solo" hidden>RESUME WAVE</button>
            </div>
            <div class="controls-hint">PC: WASD · Mouse Aim/Fire · E Use · F Ready · 3/4/5 + Q Util · R Reload · Space Dash · Mobile: Dual Sticks</div>
          </div>

          <div class="lobby-card">
            <div class="card-title">CO-OP SQUAD (HOST-AS-SERVER)</div>
            <div class="field-row">
              <input type="text" data-testid="room-code-input" maxlength="8" placeholder="ROOM CODE" value="${escapeHtml(urlRoom)}" />
              <input type="password" data-testid="room-pass-input" maxlength="24" placeholder="Password (optional)" />
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-steel" data-testid="btn-host">HOST GAME</button>
              <button type="button" class="btn btn-steel" data-testid="btn-join">JOIN GAME</button>
              <button type="button" class="btn btn-ghost" data-testid="btn-resume-host" hidden>HOST RESUME</button>
            </div>
            <div class="host-tip">Tip: Host on PC for best 6-player stability. Invite friends with ?room=XXXX.</div>
          </div>
        </div>

        <div class="lobby-waiting" data-testid="lobby-waiting" hidden>
          <div class="waiting-top">
            <div class="waiting-id">
              <div class="card-title">STAGING ROOM <span class="peer-count-badge" data-testid="peer-count-badge">1/${MAX_PLAYERS}</span></div>
              <div class="room-code-row">
                <span class="room-code-display" data-testid="room-code-display">----</span>
                <span class="waiting-config-badges" data-testid="waiting-config-badges"></span>
              </div>
            </div>
            <div class="waiting-actions">
              <button type="button" class="btn btn-ghost" data-testid="btn-copy-invite">COPY INVITE LINK</button>
              <button type="button" class="btn btn-amber" data-testid="btn-start-match">START MATCH</button>
              <button type="button" class="btn btn-amber" data-testid="btn-retry-join" hidden>RETRY</button>
              <button type="button" class="btn btn-danger" data-testid="btn-cancel-lobby">LEAVE</button>
            </div>
          </div>
          <div class="waiting-host-config" data-testid="waiting-host-config" hidden>
            <div class="seg-group">
              <button type="button" class="seg-btn is-active" data-host-map="safehouse">SAFEHOUSE</button>
              <button type="button" class="seg-btn" data-host-map="precinct">PRECINCT</button>
              <button type="button" class="seg-btn" data-host-map="clinic">CLINIC</button>
            </div>
            <div class="seg-group">
              <button type="button" class="seg-btn is-active" data-host-mode="standard">STANDARD 10W</button>
              <button type="button" class="seg-btn" data-host-mode="marathon">MARATHON 15W</button>
            </div>
            ${squadSelector('host-ai-squad')}
          </div>
          <div class="waiting-status" data-testid="waiting-status" aria-live="polite">Connecting...</div>
          <div class="waiting-note" data-testid="waiting-note" role="status" hidden></div>
          <div class="member-chips" data-testid="member-list"></div>
        </div>
      </div>
      <div class="copy-toast" data-testid="copy-toast" hidden>Invite link copied!</div>
    `;

    root.appendChild(this.el);

    this.nameInput = this.el.querySelector('[data-testid="player-name"]') as HTMLInputElement;
    this.roomInput = this.el.querySelector('[data-testid="room-code-input"]') as HTMLInputElement;
    this.passwordInput = this.el.querySelector('[data-testid="room-pass-input"]') as HTMLInputElement;
    this.resumeBtn = this.el.querySelector('[data-testid="btn-resume-solo"]') as HTMLButtonElement;
    this.hostResumeBtn = this.el.querySelector('[data-testid="btn-resume-host"]') as HTMLButtonElement;
    this.checkpointBanner = this.el.querySelector('[data-testid="checkpoint-banner"]') as HTMLElement;
    this.mainGrid = this.el.querySelector('[data-testid="lobby-main"]') as HTMLElement;
    this.missionSelectors = this.el.querySelector<HTMLElement>('[data-testid="mission-selectors"]')!;
    this.noteOut = this.el.querySelector<HTMLElement>('[data-testid="waiting-note"]')!;
    this.retryBtn = this.el.querySelector<HTMLButtonElement>('[data-testid="btn-retry-join"]')!;
    this.cancelBtn = this.el.querySelector<HTMLButtonElement>('[data-testid="btn-cancel-lobby"]')!;
    this.waitingPanel = this.el.querySelector('[data-testid="lobby-waiting"]') as HTMLElement;
    this.roomCodeOut = this.el.querySelector('[data-testid="room-code-display"]') as HTMLElement;
    this.waitingConfigBadges = this.el.querySelector('[data-testid="waiting-config-badges"]') as HTMLElement;
    this.waitingHostConfig = this.el.querySelector('[data-testid="waiting-host-config"]') as HTMLElement;
    this.memberCountBadge = this.el.querySelector('[data-testid="peer-count-badge"]') as HTMLElement;
    this.statusOut = this.el.querySelector('[data-testid="waiting-status"]') as HTMLElement;
    this.memberList = this.el.querySelector('[data-testid="member-list"]') as HTMLElement;
    this.startMatchBtn = this.el.querySelector('[data-testid="btn-start-match"]') as HTMLButtonElement;
    this.copyLinkBtn = this.el.querySelector('[data-testid="btn-copy-invite"]') as HTMLButtonElement;
    this.toastEl = this.el.querySelector('[data-testid="copy-toast"]') as HTMLElement;

    const getName = (): string => {
      const val = this.nameInput.value.trim() || 'Operator';
      try {
        localStorage.setItem('chokepoint_callsign', val);
      } catch {
        // ignore
      }
      return val;
    };

    this.botSelect = this.el.querySelector<HTMLSelectElement>('[data-testid="ai-squad"]')!;
    this.hostBotSelect = this.el.querySelector<HTMLSelectElement>('[data-testid="host-ai-squad"]')!;
    this.botSelect.value = this.hostBotSelect.value = String(loadBotCount());
    this.botSelect.addEventListener('change', () => this.saveBotCount(this.botSelect.value));
    this.hostBotSelect.addEventListener('change', () => {
      this.saveBotCount(this.hostBotSelect.value);
      this.callbacks.onRoomConfigChange(this.selectedMap, this.selectedMode, Number(this.hostBotSelect.value));
    });

    // Map & Mode segmented selectors (header + host staging room)
    this.el.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setSelection(btn.dataset.map as MapId, this.selectedMode);
      });
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setSelection(this.selectedMap, btn.dataset.mode as GameMode);
      });
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-host-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setSelection(btn.dataset.hostMap as MapId, this.selectedMode);
        this.callbacks.onRoomConfigChange(this.selectedMap, this.selectedMode);
      });
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-host-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setSelection(this.selectedMap, btn.dataset.hostMode as GameMode);
        this.callbacks.onRoomConfigChange(this.selectedMap, this.selectedMode);
      });
    });

    this.el.querySelector('[data-testid="btn-solo"]')?.addEventListener('click', () => {
      callbacks.onPlaySolo(getName(), this.selectedMap, this.selectedMode, false, Number(this.botSelect.value));
    });
    this.el.querySelector('[data-testid="btn-tutorial"]')?.addEventListener('click', () => {
      callbacks.onPlaySolo(getName(), 'tutorial', 'standard', false, 0);
    });
    this.resumeBtn.addEventListener('click', () => {
      callbacks.onPlaySolo(getName(), this.selectedMap, this.selectedMode, true, Number(this.botSelect.value));
    });
    this.el.querySelector('[data-testid="btn-host"]')?.addEventListener('click', () => {
      callbacks.onHostGame(getName(), this.passwordInput.value, this.selectedMap, this.selectedMode, false, Number(this.botSelect.value));
    });
    this.hostResumeBtn.addEventListener('click', () => {
      callbacks.onHostGame(getName(), this.passwordInput.value, this.selectedMap, this.selectedMode, true, Number(this.botSelect.value));
    });
    const join = (): void => {
      const code = normalizeRoomCode(this.roomInput.value);
      if (!code) {
        this.roomInput.focus();
        return;
      }
      this.roomInput.value = code;
      callbacks.onJoinGame(getName(), code, this.passwordInput.value);
    };
    this.el.querySelector('[data-testid="btn-join"]')?.addEventListener('click', join);
    this.retryBtn.addEventListener('click', join);
    this.startMatchBtn.addEventListener('click', () => callbacks.onStartHostedMatch());
    this.el.querySelector('[data-testid="btn-cancel-lobby"]')?.addEventListener('click', () => {
      callbacks.onCancelLobby();
    });
    this.copyLinkBtn.addEventListener('click', () => {
      if (!this.currentRoomCode) return;
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.currentRoomCode);
      void navigator.clipboard?.writeText(url.toString());
      this.showToast(`Invite link copied (?room=${this.currentRoomCode})`);
    });

    this.refreshCheckpointButtons();
    this.refreshBestBadges();
  }

  /**
   * Non-blocking sprite preload indicator: a thin progress bar under PLAY SOLO / HOST GAME.
   * Buttons stay clickable (the renderer falls back to procedural art until sprites land).
   */
  setAssetProgress(done: number, total: number, ready: boolean): void {
    const frac = total > 0 ? Math.min(1, done / total) : 1;
    this.el
      .querySelectorAll<HTMLButtonElement>('[data-testid="btn-solo"], [data-testid="btn-host"]')
      .forEach((btn) => {
        btn.classList.toggle('is-loading', !ready);
        btn.style.setProperty('--load', `${Math.round(frac * 100)}%`);
        if (ready) {
          btn.removeAttribute('aria-busy');
          btn.title = '';
        } else {
          btn.setAttribute('aria-busy', 'true');
          btn.title = `Loading sprites ${done}/${total}`;
        }
      });
  }

  private saveBotCount(value: string): void {
    this.botSelect.value = this.hostBotSelect.value = value;
    try { localStorage.setItem(BOT_SETTING, value); } catch { /* Storage is optional. */ }
  }

  private setSelection(mapId: MapId, gameMode: GameMode): void {
    this.selectedMap = mapId;
    this.selectedMode = gameMode;
    this.el.querySelectorAll<HTMLButtonElement>('[data-map]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.map === mapId);
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.mode === gameMode);
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-host-map]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.hostMap === mapId);
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-host-mode]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.hostMode === gameMode);
    });
    this.refreshBestBadges();
  }

  refreshBestBadges(): void {
    const records = loadRunRecords();
    this.el.querySelectorAll<HTMLElement>('[data-best-map]').forEach((badge) => {
      const mapId = badge.dataset.bestMap as SurvivalMapId;
      const best = records.bestWave[mapId]?.[this.selectedMode] ?? 0;
      if (best > 0) {
        badge.textContent = `W${best}`;
        badge.hidden = false;
      } else {
        badge.textContent = '';
        badge.hidden = true;
      }
    });
  }

  private showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
    }, 1800);
  }

  refreshCheckpointButtons(): void {
    const summary = getSavedCheckpointSummary();
    if (summary) {
      const mapLabel = formatMapName(summary.mapId);
      const modeLabel = summary.gameMode === 'marathon' ? 'Marathon 15W' : 'Standard 10W';
      this.checkpointBanner.hidden = false;
      this.checkpointBanner.textContent = `SAVED CHECKPOINT · Wave ${summary.wave} · ${mapLabel} (${modeLabel}) · ${summary.players} Op`;
      this.resumeBtn.hidden = false;
      this.resumeBtn.textContent = `RESUME W${summary.wave}`;
      this.hostResumeBtn.hidden = false;
      this.hostResumeBtn.textContent = `HOST W${summary.wave}`;
    } else {
      this.checkpointBanner.hidden = true;
      this.resumeBtn.hidden = true;
      this.hostResumeBtn.hidden = true;
    }
  }

  showMain(): void {
    this.el.hidden = false;
    this.mainGrid.hidden = false;
    this.missionSelectors.hidden = false;
    this.waitingPanel.hidden = true;
    this.refreshCheckpointButtons();
    this.refreshBestBadges();
  }

  showWaiting(update: LobbyUpdate): void {
    this.el.hidden = false;
    this.mainGrid.hidden = true;
    this.missionSelectors.hidden = true;
    this.checkpointBanner.hidden = true;
    this.waitingPanel.hidden = false;
    this.currentRoomCode = update.roomCode;
    this.roomCodeOut.textContent = update.roomCode;
    this.statusOut.textContent = update.error || update.statusText;
    this.startMatchBtn.hidden = update.mode !== 'host' || !!update.error;
    this.startMatchBtn.disabled = !!update.connecting;
    this.retryBtn.hidden = update.mode !== 'peer' || !update.error;
    this.cancelBtn.textContent = update.connecting || update.error ? 'CANCEL' : 'LEAVE';
    this.noteOut.hidden = !update.connectionNote;
    this.noteOut.textContent = update.connectionNote ?? '';
    this.copyLinkBtn.hidden = update.mode !== 'host';
    this.waitingHostConfig.hidden = update.mode !== 'host';

    const activeMap = update.mapId ?? this.selectedMap;
    const activeMode = update.gameMode ?? this.selectedMode;
    this.setSelection(activeMap, activeMode);

    const mapLabel = formatMapName(activeMap).toUpperCase();
    const modeLabel = activeMode === 'marathon' ? 'MARATHON 15W' : 'STANDARD 10W';
    this.waitingConfigBadges.innerHTML = `<span class="cfg-pill">${mapLabel}</span><span class="cfg-pill">${modeLabel}</span>`;
    if (update.mode === 'host' && update.botCount !== undefined) this.hostBotSelect.value = String(update.botCount);
    const bots = Math.min(update.botCount ?? 0, MAX_PLAYERS - update.members.length);
    this.memberCountBadge.textContent = `${update.members.length}/${MAX_PLAYERS} READY${bots ? ` · ${bots} AI` : ''}`;

    this.memberList.innerHTML = '';
    for (const m of update.members) {
      const chip = document.createElement('span');
      chip.className = `member-chip ${m.isHost ? 'is-host' : ''}`;
      chip.textContent = m.isHost ? `${m.name} (HOST)` : m.name;
      this.memberList.appendChild(chip);
    }
  }

  hide(): void {
    this.el.hidden = true;
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
