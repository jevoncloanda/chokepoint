import { createNeutralInput, type GamePhase, type PlayerInput } from '@chokepoint/engine';

export interface TouchInputState {
  moveX: number;
  moveY: number;
  aimActive: boolean;
  aimAngle: number;
  autoFire: boolean;
  interact: boolean;
  dash: boolean;
  reload: boolean;
  swap: boolean;
  useUtility: boolean;
}

/**
 * Unified Desktop (WASD + Mouse) & Mobile Touch input collector producing
 * fixed-sequence PlayerInput frames for NetTransport.
 */
export class InputManager {
  private keys = new Set<string>();
  private mouseDown = false;
  private rightMouseDown = false;
  private mouseScreenX = 0;
  private mouseScreenY = 0;
  private hasMouseAim = false;
  private seq = 1;
  private lastAimAngle = -Math.PI / 2;
  private pendingReadyToggle = false;
  private pendingSwapPulse = false;

  readonly touch: TouchInputState = {
    moveX: 0,
    moveY: 0,
    aimActive: false,
    aimAngle: -Math.PI / 2,
    autoFire: false,
    interact: false,
    dash: false,
    reload: false,
    swap: false,
    useUtility: false,
  };

  private canvas: HTMLCanvasElement;
  private onUserGesture: () => void;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundMouseMove: (e: MouseEvent) => void;
  private boundMouseDown: (e: MouseEvent) => void;
  private boundMouseUp: (e: MouseEvent) => void;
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

    this.boundMouseMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreenX = e.clientX - rect.left;
      this.mouseScreenY = e.clientY - rect.top;
      this.hasMouseAim = true;
    };

    this.boundMouseDown = (e) => {
      if (this.isUiControl(e.target)) return;
      this.onUserGesture();
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreenX = e.clientX - rect.left;
      this.mouseScreenY = e.clientY - rect.top;
      this.hasMouseAim = true;
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2) this.rightMouseDown = true;
    };

    this.boundMouseUp = (e) => {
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
    window.addEventListener('mousemove', this.boundMouseMove);
    window.addEventListener('mousedown', this.boundMouseDown);
    window.addEventListener('mouseup', this.boundMouseUp);
    canvas.addEventListener('contextmenu', this.boundContextMenu);
    canvas.addEventListener('wheel', this.boundWheel, { passive: true });
  }

  triggerReadyToggle(): void {
    this.onUserGesture();
    this.pendingReadyToggle = true;
  }

  getCurrentAimAngle(
    playerWorldX: number,
    playerWorldY: number,
    screenToWorld: (sx: number, sy: number) => { x: number; y: number }
  ): number {
    if (this.touch.aimActive) {
      this.lastAimAngle = this.touch.aimAngle;
      return this.lastAimAngle;
    }
    if (this.hasMouseAim) {
      const world = screenToWorld(this.mouseScreenX, this.mouseScreenY);
      const dx = world.x - playerWorldX;
      const dy = world.y - playerWorldY;
      if (dx * dx + dy * dy > 4) {
        this.lastAimAngle = Math.atan2(dy, dx);
      }
    }
    return this.lastAimAngle;
  }

  getMouseScreenPos(): { x: number; y: number; active: boolean } {
    return {
      x: this.mouseScreenX,
      y: this.mouseScreenY,
      active: this.hasMouseAim && !this.touch.aimActive,
    };
  }

  sampleInput(aimAngle: number, phase: GamePhase = 'prep'): PlayerInput {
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
    inp.reload = this.keys.has('KeyR') || this.touch.reload;
    inp.interact = this.keys.has('KeyE') || this.touch.interact;
    inp.dash = this.keys.has('Space') || this.keys.has('ShiftLeft') || this.touch.dash;
    inp.swap =
      this.keys.has('KeyQ') ||
      this.keys.has('Digit1') ||
      this.keys.has('Digit2') ||
      this.touch.swap ||
      this.pendingSwapPulse;

    // F triggers Early-Ready during Prep (and Utility during Wave); RMB / 3 / C always use Utility
    const isPrep = phase === 'prep';
    inp.ready =
      (isPrep && this.keys.has('KeyF')) ||
      this.keys.has('KeyG') ||
      this.pendingReadyToggle;
    inp.useUtility =
      (!isPrep && this.keys.has('KeyF')) ||
      this.keys.has('KeyC') ||
      this.keys.has('Digit3') ||
      this.rightMouseDown ||
      this.touch.useUtility;

    this.pendingReadyToggle = false;
    this.pendingSwapPulse = false;

    return inp;
  }

  destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    window.removeEventListener('mousemove', this.boundMouseMove);
    window.removeEventListener('mousedown', this.boundMouseDown);
    window.removeEventListener('mouseup', this.boundMouseUp);
    this.canvas.removeEventListener('contextmenu', this.boundContextMenu);
    this.canvas.removeEventListener('wheel', this.boundWheel);
  }

  private isTypingInInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable;
  }

  private isUiControl(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(
      target.closest('.lobby-screen, .hud-btn, .touch-pads, .gameover-overlay, .rotate-guard')
    );
  }
}
