import {
  DASH_COOLDOWN_SEC,
  FRAG_DEFAULT_RANGE,
  FRAG_MAX_RANGE,
  FRAG_MIN_RANGE,
  type InteractPrompt,
  type PlayerState,
  type UtilityType,
} from '@chokepoint/engine';
import { bindPress, type TouchInputState } from './input';
import { icon, type IconName } from './icons';

const STICK_MAX_RADIUS = 52;
const AUTO_FIRE_THRESHOLD = 0.7;
const INTERACT_SLOP_PX = 16;
const FRAG_DRAG_DEADZONE_PX = 14;
const FRAG_DRAG_MAX_PX = 76;

/**
 * Mobile Landscape touch layer:
 * - Floating left move stick
 * - Floating right aim stick with outer-ring >= 70% auto-fire
 * - Large contextual USE pad, DASH pad with radial cooldown, RLD and UTIL chips
 * - Portrait rotate-to-landscape guard with dismiss toggle
 */
export class TouchControlsView {
  readonly el: HTMLElement;
  private rotateGuard: HTMLElement;
  private rotateDismissed = false;
  private visible = false;

  private moveZone: HTMLElement;
  private aimZone: HTMLElement;
  private moveBase: HTMLElement;
  private moveKnob: HTMLElement;
  private aimBase: HTMLElement;
  private aimKnob: HTMLElement;

  private padsEl: HTMLElement;
  private useBtn: HTMLButtonElement;
  private dashBtn: HTMLButtonElement;
  private dashRing: HTMLElement;
  private reloadBtn: HTMLButtonElement;
  private utilityBtn: HTMLButtonElement;
  private utilityCount: HTMLElement;
  private useCost: HTMLElement;
  private useRing: HTMLElement;
  private cancelInteract: (() => void) | null = null;
  private activeUtility: UtilityType | undefined;
  private activeUtilityCount = 0;

  private movePointerId: number | null = null;
  private moveOriginX = 0;
  private moveOriginY = 0;

  private aimPointerId: number | null = null;
  private aimOriginX = 0;
  private aimOriginY = 0;

  private touchState: TouchInputState;
  private onUserGesture: () => void;

  constructor(root: HTMLElement, touchState: TouchInputState, onUserGesture: () => void) {
    this.touchState = touchState;
    this.onUserGesture = onUserGesture;

    this.el = document.createElement('div');
    this.el.className = 'touch-layer';
    this.el.setAttribute('data-testid', 'touch-layer');
    this.el.hidden = true;

    this.el.innerHTML = `
      <div class="stick-zone stick-zone-left" data-testid="touch-move-zone">
        <div class="stick-base" hidden><div class="stick-knob"></div></div>
      </div>
      <div class="stick-zone stick-zone-right" data-testid="touch-aim-zone">
        <div class="stick-base aim-stick-base" hidden><div class="stick-knob"></div></div>
      </div>

      <div class="touch-pads" data-testid="touch-pads">
        <div class="touch-chip-row">
          <button type="button" class="touch-chip" data-testid="touch-reload" aria-label="Reload" title="Reload">${icon('reload')}</button>
          <button type="button" class="touch-chip" data-testid="touch-util" aria-label="Use utility" title="Use utility">
            <span class="touch-util-icon">${icon('hand')}</span><span class="touch-count" hidden></span>
          </button>
        </div>
        <div class="touch-main-row">
          <button type="button" class="touch-pad dash-pad" data-testid="touch-dash" aria-label="Dash" title="Dash">
            <span class="dash-cd-ring"></span>
            ${icon('dash')}
          </button>
          <button type="button" class="touch-pad use-pad" data-testid="touch-use" aria-label="Interact" title="Interact">
            <span class="use-hold-ring" hidden></span><span class="touch-use-icon">${icon('hand')}</span><span class="touch-cost" hidden></span>
          </button>
        </div>
      </div>
    `;

    this.rotateGuard = document.createElement('div');
    this.rotateGuard.className = 'rotate-guard';
    this.rotateGuard.setAttribute('data-testid', 'rotate-guard');
    this.rotateGuard.hidden = true;
    this.rotateGuard.innerHTML = `
      <div class="rotate-card">
        <div class="card-title">ROTATE FOR TACTICAL VIEW</div>
        <p>Chokepoint plays best in Landscape orientation (dual sticks + wide sightlines).</p>
        <button type="button" class="btn btn-ghost" data-testid="btn-dismiss-rotate">DISMISS &amp; CONTINUE</button>
      </div>
    `;

    root.appendChild(this.el);
    root.appendChild(this.rotateGuard);

    this.moveZone = this.el.querySelector('[data-testid="touch-move-zone"]') as HTMLElement;
    this.aimZone = this.el.querySelector('[data-testid="touch-aim-zone"]') as HTMLElement;
    this.moveBase = this.moveZone.querySelector('.stick-base') as HTMLElement;
    this.moveKnob = this.moveZone.querySelector('.stick-knob') as HTMLElement;
    this.aimBase = this.aimZone.querySelector('.stick-base') as HTMLElement;
    this.aimKnob = this.aimZone.querySelector('.stick-knob') as HTMLElement;
    this.padsEl = this.el.querySelector<HTMLElement>('.touch-pads')!;
    this.useBtn = this.el.querySelector('[data-testid="touch-use"]') as HTMLButtonElement;
    this.dashBtn = this.el.querySelector('[data-testid="touch-dash"]') as HTMLButtonElement;
    this.dashRing = this.el.querySelector<HTMLElement>('.dash-cd-ring')!;
    this.reloadBtn = this.el.querySelector<HTMLButtonElement>('[data-testid="touch-reload"]')!;
    this.utilityBtn = this.el.querySelector<HTMLButtonElement>('[data-testid="touch-util"]')!;
    this.utilityCount = this.utilityBtn.querySelector<HTMLElement>('.touch-count')!;
    this.useRing = this.useBtn.querySelector<HTMLElement>('.use-hold-ring')!;
    this.useCost = this.useBtn.querySelector<HTMLElement>('.touch-cost')!;

    this.rotateGuard.querySelector('[data-testid="btn-dismiss-rotate"]')?.addEventListener('click', () => {
      this.rotateDismissed = true;
      this.rotateGuard.hidden = true;
    });

    this.bindStick(this.moveZone, 'move');
    this.bindStick(this.aimZone, 'aim');
    this.bindInteractControl(this.useBtn);
    bindPress(this.dashBtn, () => this.press('dash'));
    bindPress(this.reloadBtn, () => this.press('reload'));
    this.bindUtilityControl(this.utilityBtn);

    window.addEventListener('resize', () => this.setVisible(this.visible));
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    const isCompactOrTouch =
      window.matchMedia('(pointer: coarse)').matches ||
      window.innerHeight <= 520 ||
      window.innerWidth <= 900;
    this.el.hidden = !(visible && isCompactOrTouch);
    if (this.el.hidden) this.cancelInteract?.();
    this.checkOrientation();
  }

  get pads(): HTMLElement {
    return this.padsEl;
  }

  bindInteractControl(button: HTMLButtonElement, touchOnly = false): void {
    let pointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    const finish = (tap: boolean) => {
      const captured = pointerId;
      pointerId = null;
      this.cancelInteract = null;
      this.touchState.interact = false;
      if (tap) this.touchState.interactTap = true;
      else this.touchState.interactCancel = true;
      button.classList.remove('pressed');
      if (captured !== null && button.hasPointerCapture(captured)) button.releasePointerCapture(captured);
    };
    button.addEventListener('pointerdown', (event) => {
      if (this.cancelInteract || event.button !== 0 || (touchOnly && event.pointerType === 'mouse')) return;
      event.preventDefault();
      this.onUserGesture();
      pointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      this.cancelInteract = () => finish(false);
      this.touchState.interact = true;
      button.classList.add('pressed');
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers can still release through the window listeners.
      }
    });
    const withinSlop = (event: PointerEvent) =>
      Math.hypot(event.clientX - startX, event.clientY - startY) <= INTERACT_SLOP_PX;
    window.addEventListener('pointermove', (event) => {
      if (event.pointerId === pointerId && !withinSlop(event)) finish(false);
    });
    window.addEventListener('pointerup', (event) => {
      if (event.pointerId === pointerId) finish(withinSlop(event));
    });
    const cancel = (event: PointerEvent) => {
      if (event.pointerId === pointerId) finish(false);
    };
    window.addEventListener('pointercancel', cancel);
    button.addEventListener('lostpointercapture', cancel);
    window.addEventListener('blur', () => {
      if (pointerId !== null) finish(false);
    });
    button.addEventListener('click', (event) => {
      if (event.detail === 0 && !this.cancelInteract) {
        this.onUserGesture();
        this.touchState.interactTap = true;
      }
    });
  }

  private press(action: 'dash' | 'reload' | 'useUtility'): void {
    this.onUserGesture();
    this.touchState.pressed[action] = true;
  }

  /**
   * Instant pointerdown tap for Medkit/Stim; dedicated mini analog aim-stick when Frag is armed.
   * Drag direction + magnitude maps cleanly to throw angle and distance (60–420 units);
   * dragging back near center cancels safely; quick tap throws a mid-range lob along current facing.
   */
  private bindUtilityControl(button: HTMLButtonElement): void {
    let fragPointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let hasDragged = false;
    let lastTouch = -Infinity;

    const resetFrag = () => {
      const captured = fragPointerId;
      fragPointerId = null;
      hasDragged = false;
      this.touchState.fragAim.active = false;
      this.touchState.fragAim.cancelled = false;
      button.classList.remove('pressed', 'is-frag-aiming', 'is-frag-cancel');
      if (captured !== null && button.hasPointerCapture(captured)) {
        button.releasePointerCapture(captured);
      }
    };

    button.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse') {
        lastTouch = -Infinity;
        return;
      }
      if (event.button !== 0 || button.disabled) return;
      event.preventDefault();
      this.onUserGesture();
      lastTouch = event.timeStamp;

      if (this.activeUtility === 'frag' && this.activeUtilityCount > 0) {
        if (fragPointerId !== null) return;
        fragPointerId = event.pointerId;
        startX = event.clientX;
        startY = event.clientY;
        hasDragged = false;
        this.touchState.fragAim.active = true;
        this.touchState.fragAim.cancelled = false;
        this.touchState.fragAim.angle = this.touchState.aimAngle;
        this.touchState.fragAim.distance = FRAG_DEFAULT_RANGE;
        button.classList.add('pressed', 'is-frag-aiming');
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic pointers still release via window listeners.
        }
        return;
      }

      this.press('useUtility');
    });

    window.addEventListener('pointermove', (event) => {
      if (event.pointerId !== fragPointerId) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      const d = Math.hypot(dx, dy);
      if (d > FRAG_DRAG_DEADZONE_PX) {
        hasDragged = true;
        const frac = Math.min(1, (d - FRAG_DRAG_DEADZONE_PX) / (FRAG_DRAG_MAX_PX - FRAG_DRAG_DEADZONE_PX));
        this.touchState.fragAim.cancelled = false;
        this.touchState.fragAim.angle = Math.atan2(dy, dx);
        this.touchState.fragAim.distance = FRAG_MIN_RANGE + frac * (FRAG_MAX_RANGE - FRAG_MIN_RANGE);
        button.classList.remove('is-frag-cancel');
      } else if (hasDragged) {
        this.touchState.fragAim.cancelled = true;
        button.classList.add('is-frag-cancel');
      }
    });

    window.addEventListener('pointerup', (event) => {
      if (event.pointerId !== fragPointerId) return;
      lastTouch = event.timeStamp;
      const cancelled = this.touchState.fragAim.cancelled;
      const dragged = hasDragged;
      const angle = this.touchState.fragAim.angle;
      const distance = this.touchState.fragAim.distance;
      resetFrag();
      if (cancelled) return;
      if (dragged) {
        this.touchState.pendingThrow = { angle, distance };
      } else {
        this.touchState.pendingThrow = { angle: this.touchState.aimAngle, distance: FRAG_DEFAULT_RANGE };
      }
      this.press('useUtility');
    });

    const cancel = (event: PointerEvent) => {
      if (event.pointerId === fragPointerId) resetFrag();
    };
    window.addEventListener('pointercancel', cancel);
    button.addEventListener('lostpointercapture', cancel);
    window.addEventListener('blur', () => {
      if (fragPointerId !== null) resetFrag();
    });
    button.addEventListener('click', (event) => {
      if (event.detail === 0 || event.timeStamp - lastTouch > 500) {
        this.press('useUtility');
      }
    });
  }

  update(
    player: PlayerState | undefined, prompt: InteractPrompt | null, action: IconName, activeUtility?: UtilityType,
  ): void {
    if (this.el.hidden) return;
    const progress = prompt?.progress ?? 0;
    this.useRing.hidden = progress <= 0;
    if (progress > 0) this.useRing.style.setProperty('--hold-progress', `${progress * 100}%`);
    this.useBtn.classList.toggle('has-prompt', Boolean(prompt));
    this.useBtn.classList.toggle('cant-afford', prompt?.affordable === false && !prompt.dualTapHold);
    this.updateIcon(this.useBtn, '.touch-use-icon', action, (prompt?.touchLabel ?? prompt?.label) ?? 'Interact');
    this.useCost.hidden = prompt?.cost === undefined || prompt.affordable === false;
    if (!this.useCost.hidden) this.useCost.textContent = String(prompt?.cost);

    // The UTIL pad fires the active pocket; its icon and count follow a chip tap immediately.
    const utility = activeUtility ?? player?.activeUtility;
    const count = utility && player ? player.utilities[utility] : 0;
    this.activeUtility = utility;
    this.activeUtilityCount = count;
    const utilityLabel = utility === 'medkit' ? 'Medkit' : utility === 'frag' ? 'Frag grenade' : 'Stim';
    this.updateIcon(this.utilityBtn, '.touch-util-icon', utility && count > 0 ? utility : 'hand',
      utility && count > 0 ? `Use ${utilityLabel} (×${count})` : 'No utility equipped');
    this.utilityBtn.classList.toggle('is-frag-armed', utility === 'frag' && count > 0);
    this.utilityCount.hidden = !utility || count === 0;
    const countText = `×${count}`;
    if (!this.utilityCount.hidden && this.utilityCount.textContent !== countText) this.utilityCount.textContent = countText;
    this.reloadBtn.classList.toggle('is-reloading', (player?.reloadTimer ?? 0) > 0);

    if (player && player.dashCooldown > 0) {
      const pct = Math.min(100, Math.round((player.dashCooldown / DASH_COOLDOWN_SEC) * 100));
      this.dashRing.style.setProperty('--cd-pct', `${pct}%`);
      this.dashBtn.classList.add('on-cooldown');
    } else {
      this.dashRing.style.setProperty('--cd-pct', '0%');
      this.dashBtn.classList.remove('on-cooldown');
    }
  }

  private checkOrientation(): void {
    const isPortrait = window.innerHeight > window.innerWidth && window.innerWidth < 760;
    this.rotateGuard.hidden = !this.visible || !isPortrait || this.rotateDismissed;
  }

  private updateIcon(button: HTMLButtonElement, selector: string, name: IconName, label: string): void {
    const slot = button.querySelector<HTMLElement>(selector)!;
    if (slot.dataset.current !== name) {
      slot.dataset.current = name;
      slot.innerHTML = icon(name);
    }
    if (button.getAttribute('aria-label') !== label) {
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }

  private bindStick(zone: HTMLElement, side: 'move' | 'aim'): void {
    zone.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && !window.matchMedia('(pointer: coarse)').matches) {
        return;
      }
      e.preventDefault();
      this.onUserGesture();
      if (side === 'move' && this.movePointerId !== null) return;
      if (side === 'aim' && this.aimPointerId !== null) return;

      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic or already-canceled pointers
      }
      const rect = zone.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;

      if (side === 'move') {
        this.movePointerId = e.pointerId;
        this.moveOriginX = lx;
        this.moveOriginY = ly;
        this.moveBase.hidden = false;
        this.moveBase.style.left = `${lx}px`;
        this.moveBase.style.top = `${ly}px`;
        this.moveKnob.style.transform = 'translate(-50%, -50%)';
      } else {
        this.aimPointerId = e.pointerId;
        this.aimOriginX = lx;
        this.aimOriginY = ly;
        this.aimBase.hidden = false;
        this.aimBase.style.left = `${lx}px`;
        this.aimBase.style.top = `${ly}px`;
        this.aimKnob.style.transform = 'translate(-50%, -50%)';
        this.touchState.aimActive = true;
        this.touchState.aimStrength = 0;
      }
    });

    zone.addEventListener('pointermove', (e) => {
      const rect = zone.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;

      if (side === 'move' && e.pointerId === this.movePointerId) {
        const dx = lx - this.moveOriginX;
        const dy = ly - this.moveOriginY;
        const d = Math.hypot(dx, dy);
        const clamped = Math.min(d, STICK_MAX_RADIUS);
        const nx = d > 1 ? dx / d : 0;
        const ny = d > 1 ? dy / d : 0;
        const ratio = clamped / STICK_MAX_RADIUS;
        this.touchState.moveX = nx * ratio;
        this.touchState.moveY = ny * ratio;
        this.touchState.moveRevision++;
        this.moveKnob.style.transform = `translate(calc(-50% + ${nx * clamped}px), calc(-50% + ${ny * clamped}px))`;
      } else if (side === 'aim' && e.pointerId === this.aimPointerId) {
        const dx = lx - this.aimOriginX;
        const dy = ly - this.aimOriginY;
        const d = Math.hypot(dx, dy);
        const clamped = Math.min(d, STICK_MAX_RADIUS);
        const nx = d > 1 ? dx / d : 0;
        const ny = d > 1 ? dy / d : 0;
        const ratio = clamped / STICK_MAX_RADIUS;
        if (d > 8) {
          this.touchState.aimAngle = Math.atan2(dy, dx);
        }
        this.touchState.aimStrength = Math.max(0, (clamped - 8) / (STICK_MAX_RADIUS - 8));
        // Outer-ring >= 70% triggers automatic fire
        this.touchState.autoFire = ratio >= AUTO_FIRE_THRESHOLD;
        this.aimBase.classList.toggle('is-firing', this.touchState.autoFire);
        this.aimKnob.style.transform = `translate(calc(-50% + ${nx * clamped}px), calc(-50% + ${ny * clamped}px))`;
      }
    });

    const reset = (e: PointerEvent) => {
      if (side === 'move' && e.pointerId === this.movePointerId) {
        this.movePointerId = null;
        this.touchState.moveX = 0;
        this.touchState.moveY = 0;
        this.moveBase.hidden = true;
      } else if (side === 'aim' && e.pointerId === this.aimPointerId) {
        this.aimPointerId = null;
        this.touchState.aimActive = false;
        this.touchState.aimStrength = 0;
        this.touchState.moveRevisionAtAimRelease = this.touchState.moveRevision;
        this.touchState.autoFire = false;
        this.aimBase.classList.remove('is-firing');
        this.aimBase.hidden = true;
      }
    };

    zone.addEventListener('pointerup', reset);
    zone.addEventListener('pointercancel', reset);
    zone.addEventListener('lostpointercapture', reset);
  }
}
