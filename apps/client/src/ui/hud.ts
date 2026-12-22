import { bindPress } from './input';
import {
  findBestInteractPrompt,
  getActiveWeaponSlot,
  getMapById,
  getWeaponEffectiveMagSize,
  getWeaponTier,
  isInsideCompound,
  isLegendaryWeapon,
  MAX_PLAYERS,
  EXPOSURE_WARN_SEC,
  NIGHT_TWIST_LABELS,
  TICK_RATE,
  UTILITY_ORDER,
  WEAPONS,
  type GameState,
  type UtilityType,
  type InteractPrompt,
  type PlayerState,
  type Snapshot,
  type TutorialStep,
} from '@chokepoint/engine';
import { recordCompletedRun } from '../storage/records';
import { PostRunMenuView } from './menus';

import { icon, weaponIcon, type IconName } from './icons';

export const UTILITY_NAMES: Record<UtilityType, string> = { medkit: 'Medkit', frag: 'Frag', stim: 'Stim' };
import { placePopup, type Box } from './popup-position';

export interface HudCallbacks {
  onSwapWeapon: () => void;
  onSelectUtility: (type: UtilityType) => void;
  onToggleReady: () => void;
  onToggleMute: () => boolean;
  onToggleShake: () => boolean;
  onToggleTension: () => boolean;
  onUiTap?: () => void;
  onPlayAgain: () => void;
  onDeploySafehouse: () => void;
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
 * Early-Ready X/Y button, upper-band Boss HP bar, centered 4-slot loadout,
 * contextual world interact prompt, and Survival-Horror Post-Run Summary Card.
 */
export class HudView {
  readonly el: HTMLElement;
  private topBar: HTMLElement;
  private minimapAnchor: { top: number; right: number } | null = null;
  private indicatorInsets: { left: number; right: number; top: number; bottom: number } | null = null;
  private cameraBand: { headerBottom: number; dockTop: number } | null = null;
  private readonly loadoutSlots: Array<{
    chip: HTMLElement;
    name: HTMLElement;
    detail: HTMLElement | null;
    iconWrap: HTMLElement | null;
    tierPip: HTMLElement | null;
  }>;
  private readonly ammoVal: HTMLElement;
  private readonly salvageVal: HTMLElement;
  private readonly loadoutStatus: HTMLElement;
  private readonly utilityChips: Array<{ type: UtilityType; chip: HTMLButtonElement; count: HTMLElement }>;
  private readonly exposurePill: HTMLElement;
  private lastActiveUtility: UtilityType | null = null;
  private squadSignature = '';
  private lastSnapshot: Snapshot | null = null;
  private lastLocalId = '';
  private lastCompact = false;
  private lastPrompt: InteractPrompt | null = null;
  private promptText: HTMLElement;
  private promptKey: HTMLElement;
  private promptIcon: HTMLElement;
  private promptCost: HTMLElement;
  private promptContent = '';
  private promptObstacles: HTMLElement[] = [];
  private promptPads: HTMLElement | null = null;
  private promptLayout: { area: Box; width: number; height: number; obstacles: Box[] } | null = null;
  private readonly layoutObserver: ResizeObserver;
  private promptProgress: HTMLElement;
  private squadStrip: HTMLElement;
  private phasePill: HTMLElement;
  private phaseText: HTMLElement;
  private twistTag: HTMLElement;
  private twistBanner: HTMLElement;
  private trainingBanner: HTMLElement;
  private trainingTitle: HTMLElement;
  private trainingHint: HTMLElement;
  private lastTwistWave = 0;
  private announceUntil = 0;
  private readyBtn: HTMLButtonElement;
  private netBadge: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private fxBtn: HTMLButtonElement;
  private shakeOn = true;
  private tensionOn = true;
  private shakeBtn: HTMLButtonElement;
  private tensionBtn: HTMLButtonElement;
  private bossBarWrap: HTMLElement;
  private bossNameEl: HTMLElement;
  private bossFillEl: HTMLElement;
  private bossHpText: HTMLElement;
  private loadoutEl: HTMLElement;
  readonly interactButton: HTMLButtonElement;
  private postRunMenu: PostRunMenuView;
  private runRecorded = false;
  private canPlayAgain = true;
  private vignetteEl: HTMLElement;
  private dryFlashTimer: number | null = null;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'hud-layer';
    this.el.setAttribute('data-testid', 'hud-layer');
    this.el.hidden = true;

    this.el.innerHTML = `
      <div class="screen-vignette" data-testid="screen-vignette" aria-hidden="true"></div>
      <div class="hud-top" data-testid="hud-top">
        <div class="squad-strip" data-testid="squad-strip"></div>
        <div class="phase-group">
          <div class="phase-pill" data-testid="phase-pill">
            <span class="phase-text">PREP 0:55</span><span class="twist-tag" data-testid="night-twist" hidden></span>
          </div>
          <button type="button" class="hud-btn ready-btn" data-testid="btn-ready">READY 0/1 [F]</button>
        </div>
        <div class="hud-right-tools">
          <span class="room-badge" data-testid="hud-net-badge">SOLO</span>
          <button type="button" class="hud-btn hud-icon-btn" data-testid="btn-mute"
            aria-label="Mute sound effects" title="Mute sound effects">${icon('speaker')}</button>
          <button type="button" class="hud-btn hud-icon-btn" data-testid="btn-fx" aria-expanded="false"
            aria-label="Effects settings" title="Effects settings">${icon('spark')}</button>
          <div class="fx-panel" data-testid="fx-panel" hidden>
            <button type="button" class="hud-btn" data-testid="btn-shake">SHAKE ON</button>
            <button type="button" class="hud-btn" data-testid="btn-tension">PULSE ON</button>
          </div>
          <button type="button" class="hud-btn hud-icon-btn" data-testid="btn-exit"
            aria-label="Exit to lobby" title="Exit to lobby">${icon('exit')}</button>
        </div>
      </div>

      <div class="night-banner" data-testid="night-banner" role="status" hidden></div>
      <div class="exposure-pill" data-testid="exposure-pill" role="status" hidden>EXPOSED · RETURN INSIDE</div>
      <div class="training-objective" data-testid="training-objective" role="status" hidden>
        <strong></strong><span></span>
      </div>
      <div class="boss-bar-wrap" data-testid="boss-bar" hidden>
        <div class="boss-bar-header">
          <span class="boss-name" data-testid="boss-name">JUGGERNAUT</span>
          <span class="boss-hp-text" data-testid="boss-hp-text">100%</span>
        </div>
        <div class="boss-bar-track"><i class="boss-bar-fill" data-testid="boss-bar-fill"></i></div>
      </div>

      <button type="button" tabindex="-1" class="interact-prompt" data-testid="interact-prompt" hidden>
        <kbd class="prompt-key" data-testid="prompt-key">E</kbd>
        <span class="prompt-icon" hidden></span>
        <span class="prompt-text"></span>
        <span class="prompt-cost" hidden></span>
        <span class="prompt-prog" hidden><i></i></span>
      </button>
      <div class="loadout-bar" data-testid="loadout-bar">
        <button type="button" class="slot-chip" data-swap aria-pressed="false">
          <span class="slot-head"><span class="slot-key">PRI</span><span class="tier-pip" hidden>T1</span></span>
          <span class="slot-val"><span class="weapon-icon-wrap" hidden></span><span class="weapon-name"></span> <small></small></span>
        </button>
        <button type="button" class="slot-chip" data-swap aria-pressed="true">
          <span class="slot-head"><span class="slot-key">SIDE</span><span class="tier-pip">T1</span></span>
          <span class="slot-val"><span class="weapon-icon-wrap" data-weapon="glock17">${weaponIcon('glock17')}</span><span class="weapon-name">G17</span> <small></small></span>
        </button>
        <div class="slot-chip util-group" data-testid="util-dock">
          <span class="slot-key">UTIL</span>
          <span class="util-chips">${UTILITY_ORDER.map((type, i) => `
            <button type="button" class="util-chip" data-util="${type}" data-testid="util-${type}"
              aria-pressed="false" aria-label="${UTILITY_NAMES[type]} [${i + 3}]" title="${UTILITY_NAMES[type]} [${i + 3}]">${icon(type)}<b>0</b></button>`).join('')}
          </span>
        </div>
        <div class="slot-chip resource-chip">
          <span class="slot-key">RES</span>
          <span class="slot-val res-vals"><span class="res-item" title="Reserve Ammo">${icon('ammo')}<b data-res="ammo">0</b></span><span class="res-item" title="Salvage">${icon('salvage')}<b data-res="salvage">0</b></span></span>
        </div>
      </div>
    `;

    root.appendChild(this.el);

    this.vignetteEl = this.el.querySelector('[data-testid="screen-vignette"]') as HTMLElement;
    this.squadStrip = this.el.querySelector('[data-testid="squad-strip"]') as HTMLElement;
    this.phasePill = this.el.querySelector('[data-testid="phase-pill"]') as HTMLElement;
    this.phaseText = this.phasePill.querySelector<HTMLElement>('.phase-text')!;
    this.twistTag = this.phasePill.querySelector<HTMLElement>('.twist-tag')!;
    this.twistBanner = this.el.querySelector<HTMLElement>('[data-testid="night-banner"]')!;
    this.trainingBanner = this.el.querySelector<HTMLElement>('[data-testid="training-objective"]')!;
    this.trainingTitle = this.trainingBanner.querySelector('strong')!;
    this.trainingHint = this.trainingBanner.querySelector('span')!;
    this.readyBtn = this.el.querySelector('[data-testid="btn-ready"]') as HTMLButtonElement;
    this.netBadge = this.el.querySelector('[data-testid="hud-net-badge"]') as HTMLElement;
    this.muteBtn = this.el.querySelector('[data-testid="btn-mute"]') as HTMLButtonElement;
    this.bossBarWrap = this.el.querySelector('[data-testid="boss-bar"]') as HTMLElement;
    this.bossNameEl = this.el.querySelector('[data-testid="boss-name"]') as HTMLElement;
    this.bossFillEl = this.el.querySelector('[data-testid="boss-bar-fill"]') as HTMLElement;
    this.bossHpText = this.el.querySelector('[data-testid="boss-hp-text"]') as HTMLElement;
    this.loadoutEl = this.el.querySelector('[data-testid="loadout-bar"]') as HTMLElement;
    this.utilityChips = UTILITY_ORDER.map((type) => {
      const chip = this.loadoutEl.querySelector<HTMLButtonElement>(`[data-util="${type}"]`)!;
      return { type, chip, count: chip.querySelector('b')! };
    });
    this.exposurePill = this.el.querySelector<HTMLElement>('[data-testid="exposure-pill"]')!;
    this.loadoutSlots = [...this.loadoutEl.querySelectorAll<HTMLElement>('.slot-chip')].map((chip) => ({
      chip,
      name: chip.querySelector<HTMLElement>('.weapon-name') ?? chip.querySelector<HTMLElement>('.slot-val > span')!,
      detail: chip.querySelector<HTMLElement>('.slot-val > small'),
      iconWrap: chip.querySelector<HTMLElement>('.weapon-icon-wrap'),
      tierPip: chip.querySelector<HTMLElement>('.tier-pip'),
    }));
    this.ammoVal = this.loadoutEl.querySelector<HTMLElement>('[data-res="ammo"]')!;
    this.salvageVal = this.loadoutEl.querySelector<HTMLElement>('[data-res="salvage"]')!;
    this.loadoutStatus = this.loadoutEl.querySelector<HTMLElement>('.resource-chip .slot-key')!;
    this.topBar = this.el.querySelector<HTMLElement>('.hud-top')!;
    const invalidateLayout = () => {
      this.minimapAnchor = null;
      this.cameraBand = null;
      this.indicatorInsets = null;
      this.promptLayout = null;
    };
    this.layoutObserver = new ResizeObserver(invalidateLayout);
    this.layoutObserver.observe(this.topBar);
    this.layoutObserver.observe(this.el);
    this.layoutObserver.observe(this.loadoutEl);
    window.addEventListener('resize', invalidateLayout);
    for (const button of this.loadoutEl.querySelectorAll<HTMLButtonElement>('button[data-swap]')) {
      bindPress(button, callbacks.onSwapWeapon);
    }
    for (const { type, chip } of this.utilityChips) {
      bindPress(chip, () => callbacks.onSelectUtility(type));
    }
    this.interactButton = this.el.querySelector<HTMLButtonElement>('[data-testid="interact-prompt"]')!;
    this.promptText = this.interactButton.querySelector<HTMLElement>('.prompt-text')!;
    this.promptKey = this.interactButton.querySelector<HTMLElement>('.prompt-key')!;
    this.promptIcon = this.interactButton.querySelector<HTMLElement>('.prompt-icon')!;
    this.promptCost = this.interactButton.querySelector<HTMLElement>('.prompt-cost')!;
    this.promptProgress = this.interactButton.querySelector<HTMLElement>('.prompt-prog')!;
    this.layoutObserver.observe(this.interactButton);
    this.postRunMenu = new PostRunMenuView(this.el, {
      onPlayAgain: () => callbacks.onPlayAgain(),
      onDeploySafehouse: () => callbacks.onDeploySafehouse(),
      onExitToLobby: () => callbacks.onExitToLobby(),
    });

    bindPress(this.readyBtn, () => callbacks.onToggleReady());
    bindPress(this.muteBtn, () => {
      const muted = callbacks.onToggleMute();
      const label = muted ? 'Unmute sound effects' : 'Mute sound effects';
      this.muteBtn.innerHTML = icon(muted ? 'muted' : 'speaker');
      this.muteBtn.setAttribute('aria-label', label);
      this.muteBtn.title = label;
    });
    this.fxBtn = this.el.querySelector<HTMLButtonElement>('[data-testid="btn-fx"]')!;
    const fxPanel = this.el.querySelector<HTMLElement>('[data-testid="fx-panel"]')!;
    this.promptObstacles = [fxPanel, this.bossBarWrap, this.twistBanner, this.trainingBanner, this.exposurePill];
    for (const obstacle of this.promptObstacles) this.layoutObserver.observe(obstacle);
    this.shakeBtn = this.el.querySelector('[data-testid="btn-shake"]') as HTMLButtonElement;
    this.tensionBtn = this.el.querySelector('[data-testid="btn-tension"]') as HTMLButtonElement;
    bindPress(this.fxBtn, () => {
      fxPanel.hidden = !fxPanel.hidden;
      this.fxBtn.setAttribute('aria-expanded', String(!fxPanel.hidden));
      this.promptLayout = null;
      callbacks.onUiTap?.();
    });
    bindPress(this.shakeBtn, () => {
      this.setFxState(callbacks.onToggleShake(), null);
    });
    bindPress(this.tensionBtn, () => {
      this.setFxState(null, callbacks.onToggleTension());
    });
    bindPress(this.el.querySelector<HTMLButtonElement>('[data-testid="btn-exit"]')!, callbacks.onExitToLobby);
  }

  /** Reflect screen-shake / tension-pulse settings (null leaves that toggle unchanged). */
  setFxState(shake: boolean | null, tension: boolean | null): void {
    if (shake !== null) {
      this.shakeOn = shake;
      this.shakeBtn.textContent = shake ? 'SHAKE ON' : 'SHAKE OFF';
    }
    if (tension !== null) {
      this.tensionOn = tension;
      this.tensionBtn.textContent = tension ? 'PULSE ON' : 'PULSE OFF';
    }
    const enabled = this.shakeOn || this.tensionOn;
    const label = enabled ? 'Effects settings' : 'Effects settings (effects off)';
    this.fxBtn.innerHTML = icon(enabled ? 'spark' : 'sparkOff');
    this.fxBtn.setAttribute('aria-label', label);
    this.fxBtn.title = label;
  }

  /** Measure the wrapped header in CSS pixels before drawing the minimap underneath it. */
  getMinimapAnchor(): { top: number; right: number } {
    if (!this.minimapAnchor) {
      const bar = this.topBar.getBoundingClientRect();
      const layer = this.el.getBoundingClientRect();
      this.minimapAnchor = { top: bar.bottom - layer.top + 12, right: layer.right - bar.right };
    }
    return this.minimapAnchor;
  }

  getCameraBand(): { headerBottom: number; dockTop: number } {
    if (!this.cameraBand) {
      this.cameraBand = {
        headerBottom: this.topBar.getBoundingClientRect().bottom,
        dockTop: this.loadoutEl.getBoundingClientRect().top,
      };
    }
    return this.cameraBand;
  }

  getIndicatorInsets() {
    if (!this.indicatorInsets) {
      const layer = this.el.getBoundingClientRect();
      const bar = this.topBar.getBoundingClientRect();
      const dock = this.loadoutEl.getBoundingClientRect();
      const pads = this.promptPads?.getBoundingClientRect();
      this.indicatorInsets = {
        left: bar.left - layer.left,
        right: layer.right - bar.right,
        top: bar.bottom - layer.top,
        bottom: layer.bottom - (pads?.height ? Math.min(dock.top, pads.top) : dock.top),
      };
    }
    return this.indicatorInsets;
  }

  show(telemetry: NetTelemetry): void {
    this.indicatorInsets = null;
    this.el.hidden = false;
    this.runRecorded = false;
    this.canPlayAgain = telemetry.mode !== 'peer';
    this.postRunMenu.hide();
    this.updateTelemetry(telemetry);
  }

  updateTelemetry(telemetry: NetTelemetry): void {
    this.minimapAnchor = null;
    this.canPlayAgain = telemetry.mode !== 'peer';
    if (telemetry.mode === 'solo') {
      this.netBadge.textContent = 'SOLO';
    } else if (telemetry.mode === 'host') {
      this.netBadge.textContent = `${telemetry.roomCode} · ${telemetry.peerCount}/${MAX_PLAYERS}`;
    } else {
      const pingStr = telemetry.pingMs !== null ? `${telemetry.pingMs}ms` : '--ms';
      this.netBadge.textContent = `${pingStr} · ${telemetry.peerCount}/${MAX_PLAYERS}`;
    }
  }

  /** Briefly flash the active weapon slot when the player clicks dry on an empty mag. */
  triggerDryFireFlash(): void {
    const activeChip = this.loadoutSlots[0].chip.classList.contains('active')
      ? this.loadoutSlots[0].chip
      : this.loadoutSlots[1].chip;
    activeChip.classList.add('is-dry-flash');
    if (this.dryFlashTimer !== null) window.clearTimeout(this.dryFlashTimer);
    this.dryFlashTimer = window.setTimeout(() => {
      this.loadoutSlots[0].chip.classList.remove('is-dry-flash');
      this.loadoutSlots[1].chip.classList.remove('is-dry-flash');
      this.dryFlashTimer = null;
    }, 180);
  }

  hide(): void {
    this.el.hidden = true;
    this.lastSnapshot = null;
    this.lastTwistWave = 0;
    this.runRecorded = false;
    if (this.dryFlashTimer !== null) {
      window.clearTimeout(this.dryFlashTimer);
      this.dryFlashTimer = null;
    }
    this.loadoutSlots[0].chip.classList.remove('is-dry-flash');
    this.loadoutSlots[1].chip.classList.remove('is-dry-flash');
    this.twistBanner.hidden = true;
    this.trainingBanner.hidden = true;
    this.exposurePill.hidden = true;
    this.postRunMenu.hide();
  }

  observeTouchPads(pads: HTMLElement): void {
    this.promptPads = pads;
    this.layoutObserver.observe(pads);
  }

  updateTrainingObjective(step: TutorialStep | undefined, touch: boolean, minimap: Box): void {
    const lesson = step === undefined ? undefined : TRAINING_LESSONS[step];
    if (!lesson) {
      this.trainingBanner.hidden = true;
      return;
    }
    const [title, keyboardHint, touchHint] = lesson;
    const hint = touch ? touchHint : keyboardHint;
    const top = `${minimap.y + (window.innerWidth <= 640 ? minimap.height + 8 : 0)}px`;
    if (this.trainingBanner.hidden || this.trainingTitle.textContent !== title ||
        this.trainingHint.textContent !== hint || this.trainingBanner.style.top !== top) {
      this.trainingTitle.textContent = title;
      this.trainingHint.textContent = hint;
      this.trainingBanner.style.top = top;
      this.trainingBanner.hidden = false;
      this.promptLayout = null;
    }
  }

  positionBossBar(minimap: Box): void {
    if (this.bossBarWrap.hidden) return;
    const top = window.innerWidth <= 640 ? minimap.y + minimap.height + 8 : minimap.y;
    const offset = `${top}px`;
    if (this.bossBarWrap.style.top !== offset) {
      this.bossBarWrap.style.top = offset;
      this.promptLayout = null;
    }
  }

  positionInteractPrompt(
    prompt: InteractPrompt | null, target: { x: number; y: number } | null,
    touch: boolean, action: IconName, minimap: Box,
  ): void {
    const button = this.interactButton;
    if (!prompt || !target) {
      if (!button.hidden) {
        button.hidden = true;
        this.promptLayout = null;
      }
      return;
    }
    if (button.hidden) this.promptLayout = null;
    button.hidden = false;
    const pct = Math.round((prompt.progress ?? 0) * 100);
    const rawLabel = touch && prompt.touchLabel ? prompt.touchLabel : prompt.label;
    const content = JSON.stringify([rawLabel, prompt.cost, pct > 0, touch, action, prompt.affordable, prompt.dualTapHold]);
    if (content !== this.promptContent) {
      this.promptContent = content;
      this.promptLayout = null;
      button.classList.toggle('is-touch', touch);
      button.classList.toggle('cant-afford', prompt.affordable === false && !prompt.dualTapHold);
      button.setAttribute('aria-label', rawLabel);
      button.tabIndex = touch ? 0 : -1;
      this.promptKey.hidden = touch;
      const showIcon = touch || prompt.deployable !== undefined || prompt.upgradeTier !== undefined || prompt.kind === 'window' || Boolean(prompt.dualTapHold);
      this.promptIcon.hidden = !showIcon;
      if (showIcon && this.promptIcon.dataset.icon !== action) {
        this.promptIcon.dataset.icon = action;
        this.promptIcon.innerHTML = icon(action);
      }
      this.promptText.textContent = prompt.cost === undefined
        ? rawLabel : rawLabel.replace(/\s*\(\d+(?: left)?\)$/, '');
      this.promptCost.hidden = prompt.cost === undefined;
      this.promptCost.textContent = prompt.cost === undefined ? '' : `· ${prompt.cost}${rawLabel.endsWith(' left)') ? ' left' : ''}`;
      this.promptProgress.hidden = pct === 0;
    }
    (this.promptProgress.firstElementChild as HTMLElement).style.width = `${pct}%`;

    if (!this.promptLayout) {
      const header = this.topBar.getBoundingClientRect();
      const loadout = this.loadoutEl.getBoundingClientRect();
      const pads = this.promptPads?.getBoundingClientRect();
      const bottom = pads?.height ? Math.min(loadout.top, pads.top) : loadout.top;
      this.promptLayout = {
        area: { x: header.left + 2, y: header.bottom + 8,
          width: header.width - 4, height: bottom - header.bottom - 21 },
        width: button.offsetWidth + 1,
        height: button.offsetHeight + 1,
        obstacles: this.promptObstacles.map((el) => el.getBoundingClientRect()).filter((b) => b.width && b.height),
      };
    }
    const { area, width, height, obstacles } = this.promptLayout;
    const point = placePopup(target, width, height, area, [minimap, ...obstacles]);
    if (point) {
      button.style.transform = `translate3d(${Math.round(point.x)}px, ${Math.round(point.y)}px, 0)`;
    } else {
      button.hidden = true;
    }
  }

  /**
   * `activeUtility` is the locally selected pocket, which can lead the snapshot by a tick so a
   * chip tap or 3/4/5 key highlights immediately.
   */
  update(snap: Snapshot, localPlayerId: string, activeUtility?: UtilityType): InteractPrompt | null {
    const compact = window.innerHeight <= 460;
    if (snap === this.lastSnapshot && localPlayerId === this.lastLocalId && compact === this.lastCompact &&
        (activeUtility ?? null) === this.lastActiveUtility) {
      return this.lastPrompt;
    }
    this.lastActiveUtility = activeUtility ?? null;
    this.minimapAnchor = null;
    this.lastSnapshot = snap;
    this.lastLocalId = localPlayerId;
    this.lastCompact = compact;
    const map = getMapById(snap.mapId);

    // 1. Top phase pill
    if (snap.phase === 'prep') {
      const secs = Math.max(0, Math.ceil(snap.phaseTimer));
      const mm = Math.floor(secs / 60);
      const ss = String(secs % 60).padStart(2, '0');
      this.phaseText.textContent = map.training ? 'TRAINING YARD' : `PREP W${snap.wave}/${snap.targetWaves} · ${mm}:${ss}`;
      this.phasePill.className = 'phase-pill is-prep';
    } else if (snap.phase === 'wave' && map.training) {
      // The Training Yard keeps its explicit objective counter.
      this.phaseText.textContent = `WAVE ${snap.wave}/${snap.targetWaves} · ${snap.enemiesRemaining} LEFT`;
      this.phasePill.className = 'phase-pill is-wave';
    } else if (snap.phase === 'wave') {
      // Survival nights never reveal the exact remaining count.
      const night = `NIGHT ${snap.wave}/${snap.targetWaves}`;
      this.phaseText.textContent = snap.nightStatus === 'dawn' ? 'DAWN BREAKING'
        : snap.nightStatus === 'quiet' ? `${night} · QUIET...` : `${night} · HOSTILES`;
      this.phasePill.className = snap.nightStatus === 'dawn' ? 'phase-pill is-dawn'
        : snap.nightStatus === 'quiet' ? 'phase-pill is-wave is-quiet' : 'phase-pill is-wave';
    } else if (snap.phase === 'victory') {
      this.phaseText.textContent = `VICTORY · ${snap.targetWaves}W CLEARED`;
      this.phasePill.className = 'phase-pill is-prep';
    } else {
      this.phaseText.textContent = `WAVE ${snap.wave} · OVER`;
      this.phasePill.className = 'phase-pill is-wave';
    }

    const twist = snap.phase === 'wave' && snap.nightTwist ? NIGHT_TWIST_LABELS[snap.nightTwist] : '';
    // A stalled Compound Generator outranks the night twist in the slim phase tag.
    const tag = snap.generator && !snap.generator.online ? 'GEN DOWN' : twist;
    this.twistTag.hidden = !tag;
    setText(this.twistTag, tag);
    this.twistTag.classList.toggle('is-gen-down', tag === 'GEN DOWN');
    if (twist && snap.wave !== this.lastTwistWave) {
      this.lastTwistWave = snap.wave;
      this.announceUntil = snap.tick + 3 * TICK_RATE;
      this.twistBanner.textContent = twist;
    }
    this.twistBanner.hidden = !twist || snap.tick >= this.announceUntil;

    // 2. Squad status strip & Ready count
    let localPlayer: PlayerState | undefined;
    let livingCount = 0;
    let readyInsideCount = 0;

    const squadSignature = JSON.stringify([
      localPlayerId, snap.phase, snap.players.map((p) => [p.id, p.name, p.status, p.ready, p.hp, p.maxHp]),
    ]);
    const squadChanged = squadSignature !== this.squadSignature;
    if (squadChanged) this.squadStrip.replaceChildren();
    for (const p of snap.players) {
      if (p.id === localPlayerId) localPlayer = p;
      if (p.status === 'alive' && !p.isBot) {
        livingCount += 1;
        if (p.ready && isInsideCompound(p.x, p.y, map)) {
          readyInsideCount += 1;
        }
      }
      if (!squadChanged) continue;
      const item = document.createElement('div');
      item.className = `squad-pill ${p.status === 'downed' ? 'is-downed' : ''} ${p.status === 'dead' ? 'is-dead' : ''} ${p.id === localPlayerId ? 'is-local' : ''}`;
      const hpPct = Math.round((p.hp / p.maxHp) * 100);
      item.innerHTML = `
        <span class="sq-name"></span>
        <span class="sq-bar"><i style="width:${hpPct}%"></i></span>
      `;
      item.querySelector<HTMLElement>('.sq-name')!.textContent =
        p.name + (p.isBot ? ' · AI' : '') + (p.ready && snap.phase === 'prep' ? ' ✓' : '');
      this.squadStrip.appendChild(item);
    }
    this.squadSignature = squadSignature;

    // 3. Early-Ready button during Prep (shows Ready X/Y [F], shifts cleanly to Waiting/Armed)
    if (snap.phase === 'prep' && localPlayer && localPlayer.status === 'alive' &&
        (!map.training || snap.tutorialStep === 3)) {
      this.readyBtn.hidden = false;
      const inCompound = isInsideCompound(localPlayer.x, localPlayer.y, map);
      const keyTag = compact ? '' : ' [F]';
      if (localPlayer.ready && !inCompound) {
        setText(this.readyBtn, `ENTER BASE (${readyInsideCount}/${livingCount})`);
      } else if (localPlayer.ready && livingCount > 1) {
        setText(this.readyBtn, `WAITING ${readyInsideCount}/${livingCount}${keyTag}`);
      } else if (localPlayer.ready) {
        setText(this.readyBtn, `READY ✓ ${readyInsideCount}/${livingCount}${keyTag}`);
      } else {
        setText(this.readyBtn, `READY ${readyInsideCount}/${livingCount}${keyTag}`);
      }
      this.readyBtn.classList.toggle('is-active', localPlayer.ready && inCompound);
      this.readyBtn.classList.toggle('is-outside', localPlayer.ready && !inCompound);
      this.readyBtn.setAttribute('aria-pressed', String(localPlayer.ready));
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
          (localPlayer.status === 'alive' && localPlayer.hp / localPlayer.maxHp <= 0.3))
    );
    this.vignetteEl.classList.toggle('is-low-hp', lowHp);

    // 5. Centered 4-slot loadout + resources
    if (localPlayer) {
      const activeSlot = getActiveWeaponSlot(localPlayer);
      const activeDef = WEAPONS[activeSlot.weaponId];
      const primaryDef = localPlayer.primary ? WEAPONS[localPlayer.primary.weaponId] : null;
      const primaryName = primaryDef ? primaryDef.name : 'EMPTY';
      const primaryMagCap = localPlayer.primary ? getWeaponEffectiveMagSize(localPlayer.primary) : 0;
      const primaryMag = localPlayer.primary && primaryDef
        ? `${localPlayer.primary.mag}/${primaryMagCap}`
        : '--';
      const sidearmMagSize = getWeaponEffectiveMagSize(localPlayer.sidearm);
      const sidearmMag = `${localPlayer.sidearm.mag}/${sidearmMagSize}`;
      const primaryActive = localPlayer.activeSlot === 'primary' && Boolean(localPlayer.primary);
      const status = localPlayer.reloadTimer > 0
        ? `RELOADING ${activeDef.name}`
        : localPlayer.stimTimer > 0 ? `STIM ${localPlayer.stimTimer.toFixed(1)}s` : '';
      const [primary, sidearm, utility] = this.loadoutSlots;
      setText(primary.name, primaryName);
      setText(primary.detail!, primaryMag);
      setText(sidearm.detail!, `${sidearmMag} ∞`);
      setText(this.ammoVal, String(localPlayer.ammo));
      setText(this.salvageVal, String(localPlayer.salvage));
      setText(this.loadoutStatus, status || 'RES');

      if (primary.iconWrap) {
        if (localPlayer.primary) {
          primary.iconWrap.hidden = false;
          if (primary.iconWrap.dataset.weapon !== localPlayer.primary.weaponId) {
            primary.iconWrap.dataset.weapon = localPlayer.primary.weaponId;
            primary.iconWrap.innerHTML = weaponIcon(localPlayer.primary.weaponId);
          }
        } else {
          primary.iconWrap.hidden = true;
          primary.iconWrap.dataset.weapon = '';
          primary.iconWrap.textContent = '';
        }
      }
      if (primary.tierPip) {
        primary.tierPip.hidden = !localPlayer.primary;
        if (localPlayer.primary) setText(primary.tierPip, `T${getWeaponTier(localPlayer.primary)}`);
      }
      primary.chip.classList.toggle('is-legendary', Boolean(localPlayer.primary && isLegendaryWeapon(localPlayer.primary.weaponId)));

      if (sidearm.tierPip) {
        setText(sidearm.tierPip, `T${getWeaponTier(localPlayer.sidearm)}`);
      }

      const priLow = Boolean(
        localPlayer.primary && primaryMagCap > 0 && localPlayer.primary.mag > 0 &&
        localPlayer.primary.mag <= Math.ceil(primaryMagCap * 0.25)
      );
      const priEmpty = Boolean(localPlayer.primary && localPlayer.primary.mag === 0);
      primary.detail!.classList.toggle('is-low-ammo', priLow);
      primary.detail!.classList.toggle('is-empty-ammo', priEmpty);
      const sideLow = localPlayer.sidearm.mag > 0 && localPlayer.sidearm.mag <= Math.ceil(sidearmMagSize * 0.25);
      const sideEmpty = localPlayer.sidearm.mag === 0;
      sidearm.detail!.classList.toggle('is-low-ammo', sideLow);
      sidearm.detail!.classList.toggle('is-empty-ammo', sideEmpty);
      for (const [slot, active] of [[primary, primaryActive], [sidearm, !primaryActive]] as const) {
        slot.chip.classList.toggle('active', active);
        if (slot.chip.getAttribute('aria-pressed') !== String(active)) {
          slot.chip.setAttribute('aria-pressed', String(active));
        }
      }
      const active = activeUtility && localPlayer.utilities[activeUtility] > 0 ? activeUtility : localPlayer.activeUtility;
      for (const { type, chip, count } of this.utilityChips) {
        const n = localPlayer.utilities[type];
        setText(count, String(n));
        const isActive = type === active;
        chip.classList.toggle('is-active', isActive);
        chip.classList.toggle('is-empty', n <= 0);
        chip.classList.toggle('is-live', type === 'stim' && localPlayer.stimTimer > 0);
        if (chip.getAttribute('aria-pressed') !== String(isActive)) chip.setAttribute('aria-pressed', String(isActive));
      }
      utility.chip.dataset.active = active;

      // OUTSIDE IN THE DARK: slim warning once the player has lingered outside during a siege.
      this.exposurePill.hidden = !(snap.phase === 'wave' && localPlayer.status === 'alive' &&
        localPlayer.exposure > EXPOSURE_WARN_SEC);
    } else {
      this.exposurePill.hidden = true;
    }

    // 6. Contextual interact prompt
    let prompt: InteractPrompt | null = null;
    if (localPlayer) {
      const pseudoState = snapshotToPseudoState(snap);
      prompt = findBestInteractPrompt(pseudoState, localPlayer, map);
    }

    this.lastPrompt = snap.phase === 'prep' || snap.phase === 'wave' ? prompt : null;

    // 7. Survival-Horror Post-Run Summary Card + Local Best Wave Records
    if (snap.phase === 'gameover' || snap.phase === 'victory') {
      if (!this.runRecorded) {
        this.runRecorded = true;
        if (snap.mapId === 'tutorial') {
          this.postRunMenu.showTraining(snap.tutorialStep === 5);
        } else {
          const outcome = recordCompletedRun({
            mapId: snap.mapId,
            mode: snap.mode,
            waveReached: snap.runStats.waveReached,
            targetWaves: snap.targetWaves,
            victory: snap.phase === 'victory',
            kills: snap.runStats.kills,
            revives: snap.runStats.revives,
          });
          this.postRunMenu.show(snap, outcome.isNewBest, this.canPlayAgain);
        }
      }
    } else {
      this.runRecorded = false;
      this.postRunMenu.hide();
    }

    return this.lastPrompt;
  }
}

const TRAINING_LESSONS: ReadonlyArray<readonly [string, string, string]> = [
  ['1 / 5 · MOVE & AIM', 'WASD through the north door · Mouse to aim', 'Left Stick through the north door · Right Stick to aim'],
  ['2 / 5 · SCAVENGE LOOT', 'Hold E at both cases, then equip the primary with E', 'Hold the action icon at both cases, then equip the primary'],
  ['3 / 5 · FORTIFY THE DOOR', 'Return inside · Hold E to barricade the marked door', 'Return inside · Hold the hammer at the marked door'],
  ['4 / 5 · READY UP', 'F or READY inside to start · Optional wire outside', 'Tap READY inside to start · Optional wire outside'],
  ['4 / 5 · HOLD THE LINE', 'Mouse to aim and fire · R to reload', 'Right Stick to aim and fire · Tap the reload icon'],
];

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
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
    botCount: 0,
    nightTwist: snap.nightTwist,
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
    pulsesLeft: 0,
    pulseSpawnLeft: 0,
    pulseRunnersLeft: 0,
    lullTimer: 0,
    pulseAnchor: -1,
    stirPending: false,
    stragglerTimer: 0,
    dawnTimer: snap.dawnTimer ?? 0,
    nextEntitySeq: 0,
    friendlyFire: false,
    players,
    playerOrder,
    enemies: snap.enemies,
    projectiles: snap.projectiles,
    barricades: snap.barricades,
    traps: snap.traps,
    worklamps: snap.worklamps,
    interiorDoors: snap.interiorDoors,
    windows: snap.windows,
    generator: snap.generator,
    workbenchTier: snap.workbenchTier,
    workbenchProgress: snap.workbenchProgress,
    workbenchCraftIdx: snap.workbenchCraftIdx,
    containers: snap.containers,
    drops: snap.drops,
    runStats: snap.runStats,
    totalKills: snap.totalKills,
    barricadesBuilt: snap.barricadesBuilt,
    revives: snap.revives,
  };
}
