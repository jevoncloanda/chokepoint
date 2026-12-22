import { PING_LABELS, type PingKind } from '../tactical-ping';
import { bindPress } from './input';

type Point = { x: number; y: number };

export class TacticalPingMenu {
  private readonly el = document.createElement('div');
  private readonly toggle = document.createElement('button');
  private readonly choices = document.createElement('div');
  private target: Point | null = null;

  constructor(
    root: HTMLElement,
    private readonly getTarget: (useCursor: boolean) => Point | null,
    send: (kind: PingKind, pos: Point) => void,
    private readonly onToggle?: (open: boolean) => void,
  ) {
    this.el.className = 'tactical-ping-menu';
    this.el.hidden = true;
    this.toggle.type = 'button';
    this.toggle.className = 'hud-btn';
    this.toggle.textContent = 'PING';
    this.toggle.title = 'Tactical ping (G / middle mouse)';
    this.toggle.setAttribute('aria-controls', 'tactical-ping-choices');
    this.toggle.setAttribute('aria-expanded', 'false');
    this.choices.id = 'tactical-ping-choices';
    this.choices.hidden = true;
    this.choices.setAttribute('role', 'group');
    this.choices.setAttribute('aria-label', 'Tactical callouts');
    for (const kind of PING_LABELS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'hud-btn';
      button.textContent = kind;
      bindPress(button, () => {
        if (this.target) send(kind, this.target);
        this.close();
        if (document.activeElement === button) this.toggle.focus();
      });
      this.choices.append(button);
    }
    bindPress(this.toggle, () => this.open(null));
    this.el.append(this.toggle, this.choices);
    root.append(this.el);
    window.addEventListener('keydown', (event) => {
      if (this.el.hidden || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input,textarea,select')))) return;
      if (event.code === 'KeyG') {
        event.preventDefault();
        this.open(this.getTarget(true));
      } else if (event.code === 'Escape' && !this.choices.hidden) {
        this.close();
      }
    });
    window.addEventListener('pointerdown', (event) => {
      if (!this.choices.hidden && event.target instanceof Node && !this.el.contains(event.target) && event.button !== 1) this.close();
    });
  }

  setVisible(visible: boolean): void {
    if (this.el.hidden === !visible) return;
    this.el.hidden = !visible;
    if (!visible) this.close();
  }

  open(target: Point | null): void {
    if (this.el.hidden) return;
    if (!this.choices.hidden) { this.close(true); return; }
    this.target = target ?? this.getTarget(false);
    if (!this.target) return;
    this.choices.hidden = false;
    this.toggle.setAttribute('aria-expanded', 'true');
    this.onToggle?.(true);
  }

  private close(notify = false): void {
    const wasOpen = !this.choices.hidden;
    this.target = null;
    this.choices.hidden = true;
    this.toggle.setAttribute('aria-expanded', 'false');
    if (notify && wasOpen) this.onToggle?.(false);
  }
}
