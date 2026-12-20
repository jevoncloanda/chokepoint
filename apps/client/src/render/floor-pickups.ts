import type { FloorDropState, WeaponId } from '@chokepoint/engine';

const W = 76;
const H = 42;
const SCALE = 2;
const COLUMNS = 4;
const INK = '#101210';
const WEAPON_CELL: Record<WeaponId, number> = { glock17: 5, m870: 6, mp5: 7, ak47: 8, m24: 9, m249: 10 };

function shape(ctx: CanvasRenderingContext2D, path: string, color: string): void {
  const outline = new Path2D(path);
  ctx.fillStyle = color;
  ctx.fill(outline);
  ctx.stroke(outline);
}

function shadow(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = '#080a08aa';
  ctx.beginPath();
  ctx.ellipse(2, 4, width, height, 0, 0, Math.PI * 2);
  ctx.fill();
}

function paintSupply(ctx: CanvasRenderingContext2D, cell: number): void {
  shadow(ctx, cell === 3 ? 12 : 16, 9);
  if (cell === 0) {
    // Medical pouch: handle, grimy panels, clasps and a cloth cross.
    shape(ctx, 'M-8 -8 V-13 H8 V-8', '#353931');
    shape(ctx, 'M-15 -8 Q-15 -11 -12 -11 H12 Q15 -11 15 -8 V9 H-15 Z', '#bdb9a4');
    shape(ctx, 'M-14 4 H14 V9 H-14 Z', '#888677');
    ctx.fillStyle = '#d9d0ba';
    ctx.fillRect(-12, -9, 24, 2);
    ctx.fillStyle = '#a43436';
    ctx.fillRect(-2, -7, 4, 12);
    ctx.fillRect(-6, -3, 12, 4);
    ctx.fillStyle = '#44473c';
    ctx.fillRect(-11, 4, 3, 5);
    ctx.fillRect(8, 4, 3, 5);
  } else if (cell === 1) {
    shape(ctx, 'M-14 -8 H12 L15 -4 V9 H-14 Z', '#3f4934');
    shape(ctx, 'M-14 -8 H12 L15 -4 V1 H-14 Z', '#69724c');
    ctx.fillStyle = '#293124';
    ctx.fillRect(-9, -7, 3, 14);
    ctx.fillRect(8, -5, 3, 12);
    ctx.fillStyle = '#b29b62';
    for (let i = 0; i < 4; i++) ctx.fillRect(-4 + 3 * i, 2, 1.5, 4);
    ctx.fillStyle = '#a3a078';
    ctx.fillRect(-10, -7, 19, 1);
  } else if (cell === 2) {
    ctx.rotate(-0.20);
    shape(ctx, 'M-16 -8 H12 V-2 H-16 Z M-15 1 H15 V7 H-15 Z', '#846749');
    shape(ctx, 'M-11 -4 H16 L13 6 H-10 Z', '#676b61');
    ctx.fillStyle = '#8d9080';
    ctx.fillRect(-9, -3, 21, 1.5);
    shape(ctx, 'M-7 -9 L-3 -9 L-3 8 L-7 8 Z', '#503d2a');
    shape(ctx, 'M7 1 L9 -2 H12 L14 1 L12 4 H9 Z', '#9b9275');
    ctx.fillStyle = INK;
    ctx.fillRect(10, 0, 2, 2);
  } else if (cell === 3) {
    ctx.rotate(0.28);
    shape(ctx, 'M-6 -11 Q0 -15 7 -10 Q13 2 7 10 Q0 15 -8 9 Q-13 0 -6 -11 Z', '#4e5936');
    ctx.strokeStyle = '#292e21';
    ctx.beginPath();
    for (let i = -6; i <= 6; i += 4) {
      ctx.moveTo(-8, i);
      ctx.lineTo(8, i);
    }
    ctx.moveTo(-3, -10);
    ctx.lineTo(-3, 10);
    ctx.moveTo(3, -10);
    ctx.lineTo(3, 9);
    ctx.stroke();
    ctx.strokeStyle = INK;
    shape(ctx, 'M-4 -13 H6 L10 -9 V3 L7 4 V-8 H-4 Z', '#888570');
    ctx.strokeStyle = '#b6a378';
    ctx.beginPath();
    ctx.arc(-7, -13, 3.2, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.rotate(-0.42);
    shape(ctx, 'M-14 -6 H9 L14 -3 V3 L9 6 H-14 Z', '#424c3e');
    shape(ctx, 'M-7 -4 H5 V4 H-7 Z', '#5f9d76');
    ctx.fillStyle = '#b8db9a';
    ctx.fillRect(-5, -3, 8, 1.5);
    ctx.fillStyle = '#bea15e';
    ctx.fillRect(7, -4, 3, 8);
    ctx.fillStyle = '#b8b9a4';
    ctx.fillRect(-14, -3, 4, 6);
  }
}

const GUNS = [
  { path: 'M-14 -5 H15 V1 H2 L-3 11 H-11 L-8 1 H-14 Z', rail: 24, accent: '#777a6d' },
  { path: 'M-33 5 L-29 -4 H28 V-2 H34 V2 H-4 L-9 5 L-15 3 L-30 10 Z', rail: 49, accent: '#98714f' },
  { path: 'M-26 1 L-21 -4 H15 V-2 H24 V1 H8 L10 11 H5 L1 3 H-6 L-10 8 H-15 L-12 2 L-26 6 Z', rail: 42, accent: '#787c70' },
  { path: 'M-32 4 L-27 -5 H18 V-3 H32 V1 H14 L11 8 L6 13 L1 10 L6 4 H-8 L-12 9 H-18 L-15 3 L-31 10 Z', rail: 53, accent: '#ad7851' },
  { path: 'M-33 6 L-27 -4 H23 V-2 H35 V2 H19 L15 6 H-3 L-8 9 H-15 L-10 4 L-32 11 Z', rail: 56, accent: '#838b7d' },
  { path: 'M-34 6 L-28 -6 H19 V-3 H35 V2 H20 L25 8 H20 L16 5 H10 V13 H0 V5 H-7 L-12 10 H-18 L-13 4 L-33 11 Z', rail: 54, accent: '#9c8b5a' },
] as const;

function paintGun(ctx: CanvasRenderingContext2D, variant: number): void {
  const gun = GUNS[variant];
  shadow(ctx, variant === 0 ? 17 : 34, 10);
  ctx.strokeStyle = '#b8a26b62';
  ctx.beginPath();
  ctx.ellipse(0, 3, variant === 0 ? 21 : 35, 13, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.rotate(-0.15);
  shape(ctx, gun.path, '#41483f');
  ctx.fillStyle = gun.accent;
  ctx.fillRect(variant === 0 ? -12 : -27, -3.2, gun.rail, 1.3);
  if (variant === 1 || variant === 3) {
    ctx.fillRect(variant === 1 ? 2 : 8, -3, 14, 4);
    ctx.fillRect(-28, 0, 12, 3);
  }
  if (variant === 4) shape(ctx, 'M-10 -8 H11 V-5 H-10 Z', '#626d64');
  if (variant === 5) {
    ctx.fillStyle = '#aaa077';
    ctx.fillRect(2, 5, 6, 4);
  }
  ctx.fillStyle = '#9d9f89';
  ctx.fillRect(variant === 0 ? 9 : 15, -4, 2, 2);
}

/** Bake once at 2×. Drawing an item is one atlas blit. */
export class FloorPickupPainter {
  private readonly atlas = document.createElement('canvas');

  constructor() {
    this.atlas.width = W * COLUMNS * SCALE;
    this.atlas.height = H * 3 * SCALE;
    const ctx = this.atlas.getContext('2d');
    if (!ctx) return;
    ctx.scale(SCALE, SCALE);
    ctx.lineWidth = 1.4;
    ctx.lineJoin = 'round';
    for (let cell = 0; cell < 11; cell++) {
      ctx.save();
      ctx.translate((cell % COLUMNS + 0.5) * W, (Math.floor(cell / COLUMNS) + 0.5) * H);
      ctx.strokeStyle = INK;
      if (cell < 5) paintSupply(ctx, cell);
      else paintGun(ctx, cell - 5);
      ctx.restore();
    }
  }

  draw(ctx: CanvasRenderingContext2D, item: FloorDropState): void {
    const cell = item.kind === 'salvage' ? 2 : item.kind === 'ammo' ? 1
      : item.kind === 'weapon' ? WEAPON_CELL[item.weaponId ?? 'glock17']
      : item.utilityType === 'stim' ? 4 : item.utilityType === 'frag' ? 3 : 0;
    ctx.drawImage(this.atlas, cell % COLUMNS * W * SCALE, Math.floor(cell / COLUMNS) * H * SCALE,
      W * SCALE, H * SCALE, item.x - W / 2, item.y - H / 2, W, H);
  }
}
