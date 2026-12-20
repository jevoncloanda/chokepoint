import { DASH_COOLDOWN_SEC, type InteractPrompt, type PlayerState } from '@chokepoint/engine';
import type { TouchInputState } from './input';

const STICK_MAX_RADIUS = 52;
const AUTO_FIRE_THRESHOLD = 0.7;

/**
 * Mobile Landscape touch layer:
 * - Floating left move stick
 * - Floating right aim stick with outer-ring >= 70% auto-fire
 * - Large contextual USE pad, DASH pad with radial cooldown, RELOAD, SWAP, and UTIL chips
 * - Portrait rotate-to-landscape guard with dismiss toggle
 */
export class TouchControlsView {
  readonly el: HTMLElement;
  private rotateGuard: HTMLElement;
  private rotateDismissed = false;

  private moveZone: HTMLElement;
  private aimZone: HTMLElement;
  private moveBase: HTMLElement;
  private moveKnob: HTMLElement;
  private aimBase: HTMLElement;
  private aimKnob: HTMLElement;

  private useBtn: HTMLButtonElement;
  private dashBtn: HTMLButtonElement;
  private dashRing: HTMLElement;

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

      <div class="touch-pads">
        <div class="touch-chip-row">
          <button type="button" class="touch-chip" data-testid="touch-reload">RELOAD</button>
          <button type="button" class="touch-chip" data-testid="touch-swap">SWAP</button>
          <button type="button" class="touch-chip" data-testid="touch-util">UTIL</button>
        </div>
        <div class="touch-main-row">
          <button type="button" class="touch-pad dash-pad" data-testid="touch-dash">
            <span class="dash-cd-ring"></span>
            <span>DASH</span>
          </button>
          <button type="button" class="touch-pad use-pad" data-testid="touch-use">USE</button>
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
    this.useBtn = this.el.querySelector('[data-testid="touch-use"]') as HTMLButtonElement;
    this.dashBtn = this.el.querySelector('[data-testid="touch-dash"]') as HTMLButtonElement;
    this.dashRing = this.el.querySelector('.dash-cd-ring') as HTMLElement;

    this.rotateGuard.querySelector('[data-testid="btn-dismiss-rotate"]')?.addEventListener('click', () => {
      this.rotateDismissed = true;
      this.rotateGuard.hidden = true;
    });

    this.bindStick(this.moveZone, 'move');
    this.bindStick(this.aimZone, 'aim');
    this.bindHoldButton(this.useBtn, (down) => (this.touchState.interact = down));
    this.bindHoldButton(this.dashBtn, (down) => (this.touchState.dash = down));
    this.bindHoldButton(
      this.el.querySelector('[data-testid="touch-reload"]') as HTMLButtonElement,
      (down) => (this.touchState.reload = down)
    );
    this.bindHoldButton(
      this.el.querySelector('[data-testid="touch-swap"]') as HTMLButtonElement,
      (down) => (this.touchState.swap = down)
    );
    this.bindHoldButton(
      this.el.querySelector('[data-testid="touch-util"]') as HTMLButtonElement,
      (down) => (this.touchState.useUtility = down)
    );

    window.addEventListener('resize', () => this.checkOrientation());
    this.checkOrientation();
  }

  setVisible(visible: boolean): void {
    const isCompactOrTouch =
      window.matchMedia('(pointer: coarse)').matches ||
      window.innerHeight <= 520 ||
      window.innerWidth <= 900;
    this.el.hidden = !(visible && isCompactOrTouch);
    this.checkOrientation();
  }

  update(player: PlayerState | undefined, prompt: InteractPrompt | null): void {
    if (this.el.hidden) return;
    if (prompt) {
      this.useBtn.classList.add('has-prompt');
      this.useBtn.textContent = prompt.label.split(' ')[0].toUpperCase();
    } else {
      this.useBtn.classList.remove('has-prompt');
      this.useBtn.textContent = 'USE';
    }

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
    this.rotateGuard.hidden = !isPortrait || this.rotateDismissed;
  }

  private bindHoldButton(btn: HTMLButtonElement, setter: (down: boolean) => void): void {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onUserGesture();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic or already-canceled pointers
      }
      btn.classList.add('pressed');
      setter(true);
    });
    const release = () => {
      btn.classList.remove('pressed');
      setter(false);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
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
          this.touchState.hasManualAim = true;
        }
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
        this.touchState.autoFire = false;
        this.aimBase.classList.remove('is-firing');
        this.aimBase.hidden = true;
      }
    };

    zone.addEventListener('pointerup', reset);
    zone.addEventListener('pointercancel', reset);
  }
}
