import {
  createNeutralInput,
  type GamePhase,
  type PlayerInput,
  type PlayerState,
  type UtilityType,
} from '@chokepoint/engine';

/** 3 / 4 / 5 select Medkit / Frag / Stim (or quick-use the pocket that is already active). */
const UTILITY_KEYS: Record<string, UtilityType | undefined> = {
  Digit3: 'medkit',
  Digit4: 'frag',
  Digit5: 'stim',
  Numpad3: 'medkit',
  Numpad4: 'frag',
  Numpad5: 'stim',
};

export interface TouchInputState {
  moveX: number;
  moveY: number;
  aimActive: boolean;
  aimStrength: number;
  moveRevision: number;
  moveRevisionAtAimRelease: number;
  aimAngle: number;
  autoFire: boolean;
  interact: boolean;
  interactTap: boolean;
  interactCancel: boolean;
  pressed: NonNullable<PlayerInput['pressed']>;
  fragAim: { active: boolean; cancelled: boolean; angle: number; distance: number };
  pendingThrow?: { angle: number; distance: number };
}

/**
 * Unified Desktop (WASD + Mouse) & Mobile Touch input collector producing
 * fixed-sequence PlayerInput frames for NetTransport.
 *
 * Strictly separates real mouse pointers (`pointerType === 'mouse'`) from touch/pen pointers
 * so Android synthetic mouse events never hijack `aimAngle` or snap the camera to bottom-left.
 */
export class InputManager {
  private keys = new Set<string>();
  private mouseDown = false;
  private rightMouseDown = false;
  private mouseScreenX = 0;
  private mouseScreenY = 0;
  private hasMouseAim = false;
  private lastInputMode: 'mouse' | 'touch' = 'mouse';
  private seq = 1;
  private lastAimAngle = -Math.PI / 2;
  private pendingSwapPulse = false;
  private desiredUtility: UtilityType | null = null;
  private syncedActiveUtility: UtilityType | null = null;
  private syncedCounts: Readonly<Record<UtilityType, number>> | null = null;
  private mouseWorldX: number | null = null;
  private mouseWorldY: number | null = null;

  readonly touch: TouchInputState = {
    moveX: 0,
    moveY: 0,
    aimActive: false,
    aimStrength: 0,
    moveRevision: 0,
    moveRevisionAtAimRelease: -1,
    aimAngle: -Math.PI / 2,
    autoFire: false,
    interact: false,
    interactTap: false,
    interactCancel: false,
    pressed: {},
    fragAim: { active: false, cancelled: false, angle: -Math.PI / 2, distance: 220 },
  };

  private canvas: HTMLCanvasElement;
  private onUserGesture: () => void;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundContextMenu: (e: MouseEvent) => void;
  private boundWheel: (e: WheelEvent) => void;

  constructor(canvas: HTMLCanvasElement, onUserGesture: () => void) {
    this.canvas = canvas;
    this.onUserGesture = onUserGesture;

    this.boundKeyDown = (e) => {
      if (this.isTypingInInput(e.target)) return;
      this.onUserGesture();
      const code = e.code;
      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      if (!e.repeat) {
        const pocket = UTILITY_KEYS[code];
        if (pocket) this.chooseUtility(pocket, true);
      }
      this.keys.add(code);
    };

    this.boundKeyUp = (e) => {
      this.keys.delete(e.code);
    };

    this.boundBlur = () => {
      this.keys.clear();
      this.mouseDown = false;
      this.rightMouseDown = false;
    };

    this.boundPointerMove = (e) => {
      if (e.pointerType !== 'mouse') {
        this.enterTouchMode();
        return;
      }
      if (this.touch.aimActive || Math.hypot(this.touch.moveX, this.touch.moveY) > 0.2) return;
      this.lastInputMode = 'mouse';
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreenX = e.clientX - rect.left;
      this.mouseScreenY = e.clientY - rect.top;
      this.hasMouseAim = true;
    };

    this.boundPointerDown = (e) => {
      if (e.pointerType !== 'mouse') {
        this.enterTouchMode();
        return;
      }
      if (this.isUiControl(e.target)) return;
      this.onUserGesture();
      if (this.touch.aimActive || Math.hypot(this.touch.moveX, this.touch.moveY) > 0.2) return;
      this.lastInputMode = 'mouse';
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreenX = e.clientX - rect.left;
      this.mouseScreenY = e.clientY - rect.top;
      this.hasMouseAim = true;
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.rightMouseDown = true;
    };

    this.boundPointerUp = (e) => {
      if (e.pointerType !== 'mouse') return;
      if (e.button === 0) this.mouseDown = false;
      if (e.button === 2) this.rightMouseDown = false;
    };

    this.boundContextMenu = (e) => {
      e.preventDefault();
    };

    this.boundWheel = () => {
      this.pendingSwapPulse = true;
    };

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointerup', this.boundPointerUp);
    canvas.addEventListener('contextmenu', this.boundContextMenu);
    canvas.addEventListener('wheel', this.boundWheel, { passive: true });
  }

  private enterTouchMode(): void {
    this.lastInputMode = 'touch';
    this.hasMouseAim = false;
    this.mouseDown = false;
    this.rightMouseDown = false;
  }

  resetForMatch(): void {
    this.touch.moveX = 0;
    this.touch.moveY = 0;
    this.touch.aimActive = false;
    this.touch.aimStrength = 0;
    this.touch.moveRevision = 0;
    this.touch.moveRevisionAtAimRelease = -1;
    this.touch.autoFire = false;
    this.touch.interact = false;
    this.touch.interactTap = false;
    this.touch.interactCancel = false;
    this.touch.pressed = {};
    this.touch.fragAim.active = false;
    this.touch.fragAim.cancelled = false;
    this.touch.pendingThrow = undefined;
    this.mouseWorldX = null;
    this.mouseWorldY = null;
    this.pendingSwapPulse = false;
    this.desiredUtility = null;
    this.syncedActiveUtility = null;
    this.syncedCounts = null;
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.hasMouseAim = false;
    this.lastAimAngle = -Math.PI / 2;
    this.touch.aimAngle = -Math.PI / 2;
  }

  triggerReadyToggle(): void {
    this.onUserGesture();
    this.touch.pressed.ready = true;
  }

  triggerWeaponSwap(): void {
    this.onUserGesture();
    this.touch.pressed.swap = true;
  }

  /**
   * Select a utility pocket. From the 3/4/5 keys, pressing the already-active pocket quick-uses
   * it instead; chip taps and clicks only select.
   */
  chooseUtility(type: UtilityType, quickUseIfActive = false): void {
    this.onUserGesture();
    const current = this.desiredUtility ?? this.syncedActiveUtility;
    if (quickUseIfActive && current === type && (this.syncedCounts?.[type] ?? 0) > 0) {
      this.touch.pressed.useUtility = true;
      return;
    }
    this.desiredUtility = type;
  }

  /** Reconcile the local selection with the latest authoritative player state. */
  syncUtility(player: PlayerState | undefined): void {
    if (!player) return;
    this.syncedActiveUtility = player.activeUtility;
    this.syncedCounts = player.utilities;
    // An emptied pocket hands control back to the engine's automatic fallback.
    if (this.desiredUtility && player.utilities[this.desiredUtility] <= 0) this.desiredUtility = null;
  }

  /** The pocket the HUD should highlight: the local choice if it still has charges. */
  displayedUtility(player: PlayerState | undefined): UtilityType | undefined {
    if (!player) return undefined;
    return this.desiredUtility && player.utilities[this.desiredUtility] > 0 ? this.desiredUtility : player.activeUtility;
  }

  isTouchMode(): boolean {
    return this.lastInputMode === 'touch';
  }

  private followsMovement(): boolean {
    return this.isTouchMode() && !this.touch.aimActive &&
      this.touch.moveRevision !== this.touch.moveRevisionAtAimRelease &&
      Math.hypot(this.touch.moveX, this.touch.moveY) > 0.2;
  }

  updateTouchAim(dtSec: number): void {
    if (this.followsMovement()) {
      const desired = Math.atan2(this.touch.moveY, this.touch.moveX);
      const delta = desired - this.lastAimAngle;
      const shortest = Math.atan2(Math.sin(delta), Math.cos(delta));
      this.lastAimAngle += shortest * (1 - Math.exp(-15 * dtSec));
      this.touch.aimAngle = this.lastAimAngle;
    } else if (this.touch.aimActive || this.isTouchMode()) {
      this.lastAimAngle = this.touch.aimAngle;
    }
  }

  cameraLead(width: number, height: number): { x: number; y: number } {
    if (this.touch.aimActive) {
      const maxLead = width < 640 ? 155 : height < 600 ? 180 : 205;
      const distance = maxLead * this.touch.aimStrength;
      return { x: Math.cos(this.lastAimAngle) * distance, y: Math.sin(this.lastAimAngle) * distance };
    }
    if (this.followsMovement()) {
      const distance = (height < 480 ? 58 : 80) * Math.hypot(this.touch.moveX, this.touch.moveY);
      return { x: Math.cos(this.lastAimAngle) * distance, y: Math.sin(this.lastAimAngle) * distance };
    }
    if (!this.isTouchMode() && this.hasMouseAim) {
      const x = this.mouseScreenX - width / 2;
      const y = this.mouseScreenY - height / 2;
      const scale = 112 / Math.max(1, Math.hypot(x, y), Math.min(width, height) * 0.48);
      return { x: x * scale, y: y * scale };
    }
    return { x: 0, y: 0 };
  }

  getCurrentAimAngle(
    playerWorldX: number,
    playerWorldY: number,
    screenToWorld: (sx: number, sy: number) => { x: number; y: number }
  ): number {
    // Project a real mouse pointer through the same camera transform used to draw the player.
    if (!this.isTouchMode() && this.hasMouseAim && !this.touch.aimActive) {
      const world = screenToWorld(this.mouseScreenX, this.mouseScreenY);
      this.mouseWorldX = world.x;
      this.mouseWorldY = world.y;
      const dx = world.x - playerWorldX;
      const dy = world.y - playerWorldY;
      if (dx * dx + dy * dy > 4) {
        this.lastAimAngle = Math.atan2(dy, dx);
        this.touch.aimAngle = this.lastAimAngle;
      }
    }
    return this.lastAimAngle;
  }

  getMouseScreenPos(): { x: number; y: number; active: boolean } {
    return {
      x: this.mouseScreenX,
      y: this.mouseScreenY,
      active: this.hasMouseAim && this.lastInputMode === 'mouse' && !this.touch.aimActive,
    };
  }

  sampleInput(
    aimAngle: number,
    phase: GamePhase = 'prep',
    playerPos?: { x: number; y: number }
  ): PlayerInput {
    const inp = createNeutralInput(this.seq++);

    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;

    if (Math.abs(this.touch.moveX) > 0.05 || Math.abs(this.touch.moveY) > 0.05) {
      inp.moveX = this.touch.moveX;
      inp.moveY = this.touch.moveY;
    } else {
      inp.moveX = kx;
      inp.moveY = ky;
    }

    inp.aimAngle = aimAngle;
    inp.fire = this.mouseDown || this.touch.autoFire;
    inp.reload = this.keys.has('KeyR');
    inp.interact = this.keys.has('KeyE') || this.touch.interact;
    inp.dash = this.keys.has('Space') || this.keys.has('ShiftLeft');
    inp.swap =
      this.keys.has('Digit1') ||
      this.keys.has('Digit2') ||
      this.pendingSwapPulse;

    const isPrep = phase === 'prep';
    inp.ready =
      (isPrep && this.keys.has('KeyF')) ||
      this.keys.has('KeyG');
    inp.useUtility =
      (!isPrep && this.keys.has('KeyF')) ||
      this.keys.has('KeyQ') ||
      this.keys.has('KeyC') ||
      this.rightMouseDown;
    // Sticky selection survives dropped input frames; the host ignores empty pockets.
    if (this.desiredUtility) inp.selectUtility = this.desiredUtility;

    if (this.touch.interactTap) inp.interactTap = true;
    if (this.touch.interactCancel) inp.interactCancel = true;
    if (this.touch.pendingThrow && playerPos) {
      inp.throwTargetX = playerPos.x + Math.cos(this.touch.pendingThrow.angle) * this.touch.pendingThrow.distance;
      inp.throwTargetY = playerPos.y + Math.sin(this.touch.pendingThrow.angle) * this.touch.pendingThrow.distance;
      this.touch.pendingThrow = undefined;
    } else if (
      (inp.useUtility || this.touch.pressed.useUtility) &&
      !this.isTouchMode() &&
      this.hasMouseAim &&
      this.mouseWorldX !== null &&
      this.mouseWorldY !== null
    ) {
      inp.throwTargetX = this.mouseWorldX;
      inp.throwTargetY = this.mouseWorldY;
    }
    if (Object.keys(this.touch.pressed).length) inp.pressed = this.touch.pressed;
    this.touch.interactTap = false;
    this.touch.interactCancel = false;
    this.touch.pressed = {};
    this.touch.fragAim.active = false;
    this.touch.fragAim.cancelled = false;
    this.touch.pendingThrow = undefined;
    this.mouseWorldX = null;
    this.mouseWorldY = null;
    this.pendingSwapPulse = false;

    return inp;
  }

  destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('contextmenu', this.boundContextMenu);
    this.canvas.removeEventListener('wheel', this.boundWheel);
  }

  private isTypingInInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
  }

  private isUiControl(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest('.lobby-screen, .hud-btn, .touch-pads, .loadout-bar, .interact-prompt, .gameover-overlay, .rotate-guard')
    );
  }
}

/** Touch and pen activate immediately. Mouse, keyboard and assistive activation use click. */
export function bindPress(button: HTMLButtonElement, activate: () => void): void {
  const activePointers = new Set<number>();
  let lastTouch = -Infinity;
  button.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') {
      lastTouch = -Infinity;
      return;
    }
    if (event.button !== 0 || button.disabled) return;
    event.preventDefault();
    if (activePointers.has(event.pointerId)) return;
    activePointers.add(event.pointerId);
    lastTouch = event.timeStamp;
    activate();
  });
  const release = (event: PointerEvent) => {
    if (activePointers.delete(event.pointerId)) lastTouch = event.timeStamp;
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  window.addEventListener('blur', () => activePointers.clear());
  button.addEventListener('click', (event) => {
    if (event.detail === 0 || event.timeStamp - lastTouch > 500) activate();
  });
}
