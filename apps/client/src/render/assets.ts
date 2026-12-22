import type { EnemyKind, WeaponId } from '@chokepoint/engine';
import { SPRITE_ANIMS, type SpriteAnimKey, type SpriteAnimMeta } from './sprite-manifest';

/**
 * Riley Gombart sprite bank (CC-BY 3.0).
 * Loads every optimised animation strip once, then pre-bakes per-strip variants
 * (white hit-flash and per-archetype tints) into offscreen canvases so the hot render
 * loop only ever calls drawImage, with zero per-hit or per-frame canvas allocations.
 * Any strip that fails to load stays null and the renderer falls back to procedural art.
 */

export type WeaponFamily = 'handgun' | 'rifle' | 'shotgun';
export type TorsoAction = 'idle' | 'move' | 'shoot' | 'reload';
export type FeetAction = 'idle' | 'walk' | 'strafe_left' | 'strafe_right';
export type ZombieAction = 'idle' | 'move' | 'attack';

export interface SpriteStrip {
  meta: SpriteAnimMeta;
  base: HTMLImageElement;
  flash: HTMLCanvasElement;
  tints: Partial<Record<EnemyKind, HTMLCanvasElement>>;
}

/** Offscreen tint applied with `source-atop` once at load. */
const ENEMY_TINTS: Partial<Record<EnemyKind, { color: string; alpha: number }>> = {
  brute: { color: '#3b1630', alpha: 0.42 },
  // Sickly acidic olive: reads as infected without washing the sprite's head out.
  spitter: { color: '#6b7a1f', alpha: 0.3 },
  shielder: { color: '#334155', alpha: 0.38 },
  marksman: { color: '#0b1220', alpha: 0.5 },
  bomber: { color: '#c2410c', alpha: 0.24 },
  juggernaut: { color: '#450a0a', alpha: 0.46 },
  breacher: { color: '#2e1065', alpha: 0.46 },
};

export function weaponFamily(weaponId: WeaponId): WeaponFamily {
  if (weaponId === 'glock17') return 'handgun';
  if (weaponId === 'm870' || weaponId === 'aa12') return 'shotgun';
  return 'rifle';
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function bakeVariant(img: HTMLImageElement, color: string, alpha: number): HTMLCanvasElement {
  const c = makeCanvas(img.naturalWidth, img.naturalHeight);
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`sprite failed: ${src}`));
    img.src = src;
  });
}

class SpriteBank {
  private strips = new Map<SpriteAnimKey, SpriteStrip>();
  private loading: Promise<void> | null = null;
  private loaded = 0;
  private failed = 0;
  readonly total = Object.keys(SPRITE_ANIMS).length;
  private listeners = new Set<(done: number, total: number, ready: boolean) => void>();

  /** Starts loading (idempotent). Resolves when every strip has loaded or failed. */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    const keys = Object.keys(SPRITE_ANIMS) as SpriteAnimKey[];
    this.loading = Promise.all(
      keys.map(async (key) => {
        const meta: SpriteAnimMeta = SPRITE_ANIMS[key];
        try {
          const img = await loadImage(meta.src);
          await img.decode();
          if (img.naturalWidth < meta.w * meta.frames || img.naturalHeight < meta.h) {
            throw new Error(`sprite dimensions do not match the strip: ${meta.src}`);
          }
          const strip: SpriteStrip = {
            meta,
            base: img,
            flash: bakeVariant(img, '#ffffff', 1),
            tints: {},
          };
          if (key.startsWith('zombie_')) {
            for (const [kind, t] of Object.entries(ENEMY_TINTS) as Array<[EnemyKind, { color: string; alpha: number }]>) {
              strip.tints[kind] = bakeVariant(img, t.color, t.alpha);
            }
          }
          this.strips.set(key, strip);
        } catch {
          this.failed += 1;
        }
        this.loaded += 1;
        this.emit();
      })
    ).then(() => undefined);
    return this.loading;
  }

  isReady(): boolean {
    return this.loaded >= this.total;
  }

  onProgress(cb: (done: number, total: number, ready: boolean) => void): () => void {
    this.listeners.add(cb);
    cb(this.loaded, this.total, this.isReady());
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) cb(this.loaded, this.total, this.isReady());
  }

  get(key: SpriteAnimKey): SpriteStrip | null {
    return this.strips.get(key) ?? null;
  }

  failedCount(): number {
    return this.failed;
  }
}

export const spriteBank = new SpriteBank();

export function torsoKey(family: WeaponFamily, action: TorsoAction): SpriteAnimKey {
  return `${family}_${action}` as SpriteAnimKey;
}

export function feetKey(action: FeetAction): SpriteAnimKey {
  return `feet_${action}` as SpriteAnimKey;
}

export function zombieKey(action: ZombieAction): SpriteAnimKey {
  return `zombie_${action}` as SpriteAnimKey;
}

/**
 * Draws one frame of a strip with its pivot at the current origin (caller has already
 * translated/rotated so +x is the facing direction). `scale` is world units per sprite pixel.
 */
export function drawStripFrame(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  meta: SpriteAnimMeta,
  frame: number,
  scale: number
): void {
  const f = ((frame % meta.frames) + meta.frames) % meta.frames;
  ctx.drawImage(
    source,
    f * meta.w,
    0,
    meta.w,
    meta.h,
    -meta.px * scale,
    -meta.py * scale,
    meta.w * scale,
    meta.h * scale
  );
}
