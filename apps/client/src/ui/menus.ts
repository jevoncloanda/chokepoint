import type { GameMode, MapId, Snapshot } from '@chokepoint/engine';

export interface PostRunSummaryCallbacks {
  onPlayAgain: () => void;
  onDeploySafehouse: () => void;
  onExitToLobby: () => void;
}

export function formatMapName(mapId: MapId): string {
  if (mapId === 'precinct') return 'Precinct';
  if (mapId === 'clinic') return 'Clinic';
  if (mapId === 'tutorial') return 'Training Yard';
  return 'Safehouse';
}

export function formatModeName(mode: GameMode): string {
  return mode === 'marathon' ? 'Marathon 15W' : 'Standard 10W';
}

/**
 * Zero-scroll Survival-Horror Post-Run Summary Card rendered on Victory or Defeat.
 * Displays Wave reached, Squad Kills, Barricades Built, Revives, New Best Wave badge,
 * and Play Again / Return to Lobby actions cleanly across desktop and mobile viewports.
 */
export class PostRunMenuView {
  readonly el: HTMLElement;
  private titleEl: HTMLElement;
  private subtitleEl: HTMLElement;
  private bestBadgeEl: HTMLElement;
  private waveValEl: HTMLElement;
  private killsValEl: HTMLElement;
  private barricadesValEl: HTMLElement;
  private revivesValEl: HTMLElement;
  private trapsValEl: HTMLElement;
  private generatorValEl: HTMLElement;
  private playAgainBtn: HTMLButtonElement;
  private deployBtn: HTMLButtonElement;
  private lobbyBtn: HTMLButtonElement;
  private statsGrid: HTMLElement;

  constructor(root: HTMLElement, callbacks: PostRunSummaryCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'gameover-overlay';
    this.el.setAttribute('data-testid', 'gameover-overlay');
    this.el.hidden = true;

    this.el.innerHTML = `
      <div class="gameover-card postrun-card" data-testid="postrun-card">
        <p class="postrun-kicker">RUN BREAKDOWN</p>
        <div class="postrun-head">
          <h2 data-testid="end-title">SQUAD ELIMINATED</h2>
          <span class="new-best-badge" data-testid="new-best-badge" hidden>NEW BEST WAVE</span>
        </div>
        <p class="postrun-sub" data-testid="gameover-stats">Reached Wave 1</p>
        <div class="postrun-grid">
          <div class="postrun-stat">
            <span class="stat-k">WAVE REACHED</span>
            <span class="stat-v" data-testid="stat-wave">W1/10</span>
          </div>
          <div class="postrun-stat">
            <span class="stat-k">SQUAD KILLS</span>
            <span class="stat-v" data-testid="stat-kills">0</span>
          </div>
          <div class="postrun-stat">
            <span class="stat-k">BARRICADES BUILT</span>
            <span class="stat-v" data-testid="stat-barricades">0</span>
          </div>
          <div class="postrun-stat">
            <span class="stat-k">REVIVES</span>
            <span class="stat-v" data-testid="stat-revives">0</span>
          </div>
          <div class="postrun-stat">
            <span class="stat-k">TRAPS TRIGGERED</span>
            <span class="stat-v" data-testid="stat-traps">0</span>
          </div>
          <div class="postrun-stat">
            <span class="stat-k">GENERATOR WAVES HELD</span>
            <span class="stat-v" data-testid="stat-generator-held">0</span>
          </div>
        </div>
        <div class="postrun-actions">
          <button type="button" class="btn btn-amber" data-testid="btn-play-again">PLAY AGAIN</button>
          <button type="button" class="btn btn-amber" data-testid="btn-deploy-safehouse" hidden>DEPLOY TO SAFEHOUSE</button>
          <button type="button" class="btn btn-steel" data-testid="btn-gameover-lobby">BACK TO LOBBY</button>
        </div>
      </div>
    `;

    root.appendChild(this.el);

    this.titleEl = this.el.querySelector('[data-testid="end-title"]') as HTMLElement;
    this.subtitleEl = this.el.querySelector('[data-testid="gameover-stats"]') as HTMLElement;
    this.bestBadgeEl = this.el.querySelector('[data-testid="new-best-badge"]') as HTMLElement;
    this.waveValEl = this.el.querySelector('[data-testid="stat-wave"]') as HTMLElement;
    this.killsValEl = this.el.querySelector('[data-testid="stat-kills"]') as HTMLElement;
    this.barricadesValEl = this.el.querySelector('[data-testid="stat-barricades"]') as HTMLElement;
    this.revivesValEl = this.el.querySelector('[data-testid="stat-revives"]') as HTMLElement;
    this.trapsValEl = this.el.querySelector<HTMLElement>('[data-testid="stat-traps"]')!;
    this.generatorValEl = this.el.querySelector<HTMLElement>('[data-testid="stat-generator-held"]')!;
    this.playAgainBtn = this.el.querySelector('[data-testid="btn-play-again"]') as HTMLButtonElement;
    this.deployBtn = this.el.querySelector<HTMLButtonElement>('[data-testid="btn-deploy-safehouse"]')!;
    this.lobbyBtn = this.el.querySelector<HTMLButtonElement>('[data-testid="btn-gameover-lobby"]')!;
    this.statsGrid = this.el.querySelector<HTMLElement>('.postrun-grid')!;

    this.playAgainBtn.addEventListener('click', () => callbacks.onPlayAgain());
    this.deployBtn.addEventListener('click', () => callbacks.onDeploySafehouse());
    this.lobbyBtn.addEventListener('click', () => callbacks.onExitToLobby());
  }

  show(snap: Snapshot, isNewBest: boolean, canPlayAgain: boolean): void {
    const isVictory = snap.phase === 'victory';
    this.el.hidden = false;
    this.el.classList.toggle('is-victory', isVictory);
    this.titleEl.textContent = isVictory ? 'SECTOR SECURED' : 'SQUAD ELIMINATED';
    this.bestBadgeEl.hidden = !isNewBest;

    const mapName = formatMapName(snap.mapId);
    const modeName = formatModeName(snap.mode);
    this.subtitleEl.textContent = isVictory
      ? `${mapName} · ${modeName} Cleared`
      : `${mapName} · ${modeName} · Reached Wave ${snap.wave}/${snap.targetWaves}`;

    this.waveValEl.textContent = isVictory
      ? `CLEARED ${snap.targetWaves}W`
      : `W${snap.runStats.waveReached}/${snap.targetWaves}`;
    this.killsValEl.textContent = String(snap.runStats.kills);
    this.barricadesValEl.textContent = String(snap.runStats.doorsReinforced);
    this.revivesValEl.textContent = String(snap.runStats.revives);
    this.trapsValEl.textContent = String(snap.runStats.trapsTriggered);
    this.generatorValEl.textContent = String(snap.runStats.generatorSavedCount);
    this.playAgainBtn.hidden = !canPlayAgain;
    this.playAgainBtn.textContent = 'PLAY AGAIN';
    this.lobbyBtn.textContent = 'BACK TO LOBBY';
    this.statsGrid.hidden = false;
    this.deployBtn.hidden = true;
  }

  showTraining(complete: boolean): void {
    this.el.hidden = false;
    this.el.classList.toggle('is-victory', complete);
    this.titleEl.textContent = complete ? 'TRAINING COMPLETE' : 'TRAINING FAILED';
    this.subtitleEl.textContent = complete ? 'Training Yard secured.' : 'The Training Yard is ready for another run.';
    this.bestBadgeEl.hidden = true;
    this.statsGrid.hidden = true;
    this.playAgainBtn.hidden = complete;
    this.playAgainBtn.textContent = 'RETRY TRAINING';
    this.deployBtn.hidden = !complete;
    this.lobbyBtn.textContent = 'BACK TO LOBBY';
  }

  hide(): void {
    this.el.hidden = true;
  }
}
