import { getSavedCheckpointSummary, type LobbyUpdate } from '../net/transport';

export interface LobbyCallbacks {
  onPlaySolo: (name: string, resumeCheckpoint: boolean) => void;
  onHostGame: (name: string, password: string, resumeCheckpoint: boolean) => void;
  onJoinGame: (name: string, roomCode: string, password: string) => void;
  onStartHostedMatch: () => void;
  onCancelLobby: () => void;
}

/**
 * Zero-scroll gunmetal + amber tactical Lobby UI for both 1280x720 and 844x390.
 */
export class LobbyView {
  readonly el: HTMLElement;
  private nameInput: HTMLInputElement;
  private roomInput: HTMLInputElement;
  private passwordInput: HTMLInputElement;
  private resumeBtn: HTMLButtonElement;
  private hostResumeBtn: HTMLButtonElement;
  private mainGrid: HTMLElement;
  private waitingPanel: HTMLElement;
  private roomCodeOut: HTMLElement;
  private statusOut: HTMLElement;
  private memberList: HTMLElement;
  private startMatchBtn: HTMLButtonElement;
  private copyLinkBtn: HTMLButtonElement;
  private currentRoomCode = '';

  constructor(root: HTMLElement, callbacks: LobbyCallbacks) {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = (params.get('room') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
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
          <div class="callsign-wrap">
            <label for="cp-callsign">CALLSIGN</label>
            <input id="cp-callsign" data-testid="player-name" type="text" maxlength="16" value="${escapeHtml(savedName)}" placeholder="Operator" />
          </div>
        </header>

        <div class="lobby-grid" data-testid="lobby-main">
          <div class="lobby-card primary-card">
            <div class="card-title">SOLO DEPLOYMENT</div>
            <p class="card-sub">Offline 20 Hz simulation. Scavenge outside, fortify doors, survive waves.</p>
            <div class="btn-row">
              <button type="button" class="btn btn-amber" data-testid="btn-solo">PLAY SOLO</button>
              <button type="button" class="btn btn-ghost" data-testid="btn-resume-solo" hidden>RESUME WAVE</button>
            </div>
            <div class="controls-hint">PC: WASD · Mouse Aim/Fire · E Interact · R Reload · Space Dash · Mobile: Dual Sticks</div>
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
            <div class="host-tip">Tip: Host on PC for best 6-player WebRTC stability. Invite via ?room=XXXX.</div>
          </div>
        </div>

        <div class="lobby-waiting" data-testid="lobby-waiting" hidden>
          <div class="waiting-top">
            <div>
              <div class="card-title">STAGING ROOM</div>
              <div class="room-code-display" data-testid="room-code-display">----</div>
            </div>
            <div class="waiting-actions">
              <button type="button" class="btn btn-ghost" data-testid="btn-copy-invite">COPY INVITE LINK</button>
              <button type="button" class="btn btn-amber" data-testid="btn-start-match">START MATCH</button>
              <button type="button" class="btn btn-danger" data-testid="btn-cancel-lobby">LEAVE</button>
            </div>
          </div>
          <div class="waiting-status" data-testid="waiting-status">Connecting...</div>
          <div class="member-chips" data-testid="member-list"></div>
        </div>
      </div>
    `;

    root.appendChild(this.el);

    this.nameInput = this.el.querySelector('[data-testid="player-name"]') as HTMLInputElement;
    this.roomInput = this.el.querySelector('[data-testid="room-code-input"]') as HTMLInputElement;
    this.passwordInput = this.el.querySelector('[data-testid="room-pass-input"]') as HTMLInputElement;
    this.resumeBtn = this.el.querySelector('[data-testid="btn-resume-solo"]') as HTMLButtonElement;
    this.hostResumeBtn = this.el.querySelector('[data-testid="btn-resume-host"]') as HTMLButtonElement;
    this.mainGrid = this.el.querySelector('[data-testid="lobby-main"]') as HTMLElement;
    this.waitingPanel = this.el.querySelector('[data-testid="lobby-waiting"]') as HTMLElement;
    this.roomCodeOut = this.el.querySelector('[data-testid="room-code-display"]') as HTMLElement;
    this.statusOut = this.el.querySelector('[data-testid="waiting-status"]') as HTMLElement;
    this.memberList = this.el.querySelector('[data-testid="member-list"]') as HTMLElement;
    this.startMatchBtn = this.el.querySelector('[data-testid="btn-start-match"]') as HTMLButtonElement;
    this.copyLinkBtn = this.el.querySelector('[data-testid="btn-copy-invite"]') as HTMLButtonElement;

    const getName = (): string => {
      const val = this.nameInput.value.trim() || 'Operator';
      try {
        localStorage.setItem('chokepoint_callsign', val);
      } catch {
        // ignore
      }
      return val;
    };

    this.el.querySelector('[data-testid="btn-solo"]')?.addEventListener('click', () => {
      callbacks.onPlaySolo(getName(), false);
    });
    this.resumeBtn.addEventListener('click', () => {
      callbacks.onPlaySolo(getName(), true);
    });
    this.el.querySelector('[data-testid="btn-host"]')?.addEventListener('click', () => {
      callbacks.onHostGame(getName(), this.passwordInput.value, false);
    });
    this.hostResumeBtn.addEventListener('click', () => {
      callbacks.onHostGame(getName(), this.passwordInput.value, true);
    });
    this.el.querySelector('[data-testid="btn-join"]')?.addEventListener('click', () => {
      const code = this.roomInput.value.trim().toUpperCase();
      if (!code) {
        this.roomInput.focus();
        return;
      }
      callbacks.onJoinGame(getName(), code, this.passwordInput.value);
    });
    this.startMatchBtn.addEventListener('click', () => callbacks.onStartHostedMatch());
    this.el.querySelector('[data-testid="btn-cancel-lobby"]')?.addEventListener('click', () => {
      callbacks.onCancelLobby();
    });
    this.copyLinkBtn.addEventListener('click', () => {
      if (!this.currentRoomCode) return;
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.currentRoomCode);
      void navigator.clipboard?.writeText(url.toString());
      this.copyLinkBtn.textContent = 'COPIED!';
      window.setTimeout(() => {
        this.copyLinkBtn.textContent = 'COPY INVITE LINK';
      }, 1400);
    });

    this.refreshCheckpointButtons();
  }

  refreshCheckpointButtons(): void {
    const summary = getSavedCheckpointSummary();
    if (summary) {
      this.resumeBtn.hidden = false;
      this.resumeBtn.textContent = `RESUME W${summary.wave}`;
      this.hostResumeBtn.hidden = false;
      this.hostResumeBtn.textContent = `HOST W${summary.wave}`;
    } else {
      this.resumeBtn.hidden = true;
      this.hostResumeBtn.hidden = true;
    }
  }

  showMain(): void {
    this.el.hidden = false;
    this.mainGrid.hidden = false;
    this.waitingPanel.hidden = true;
    this.refreshCheckpointButtons();
  }

  showWaiting(update: LobbyUpdate): void {
    this.el.hidden = false;
    this.mainGrid.hidden = true;
    this.waitingPanel.hidden = false;
    this.currentRoomCode = update.roomCode;
    this.roomCodeOut.textContent = update.roomCode;
    this.statusOut.textContent = update.error || update.statusText;
    this.startMatchBtn.hidden = update.mode !== 'host';
    this.copyLinkBtn.hidden = update.mode !== 'host';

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
