/**
 * Curated painted top-down furniture (CraftPix free zombie TDS pack + OpenGameArt "Omnihunter"
 * BasicFurniture, see public/assets/props/CREDITS.txt).
 *
 * Every PNG is loaded once and immediately baked into two offscreen canvases:
 *  - `graded`: a one-time Darkwood colour grade (desaturate, olive/soot multiply, grime contrast)
 *    so bright daylight paint sits on the dark walnut, concrete and mint-tile floors;
 *  - `shadow`: a solid silhouette used for the grounded top-left -> bottom-right cast shadow.
 * Nothing here runs per frame: map chunks bake these into their 512x512 tiles, and when the
 * whole set has settled `propSpritesVersion()` bumps so the chunk cache rebakes procedural
 * fallbacks with the real sprites. A sprite that fails to load stays null and callers keep
 * their procedural art.
 *
 * Every sprite is authored "back = north": headboards, sofa/chair backs, TV antennas and shelf
 * backs sit on the top edge, and the usable front faces south.
 */

export const PROP_SPRITES = {
  sofa_brown: './assets/props/sofa_brown.png',
  armchair_brown: './assets/props/armchair_brown.png',
  armchair_slate: './assets/props/armchair_slate.png',
  chair_wood: './assets/props/chair_wood.png',
  chair_wood_dark: './assets/props/chair_wood_dark.png',
  chair_office: './assets/props/chair_office.png',
  chair_office_grey: './assets/props/chair_office_grey.png',
  tv_crt: './assets/props/tv_crt.png',
  bed_double_brown: './assets/props/bed_double_brown.png',
  bed_double_slate: './assets/props/bed_double_slate.png',
  bed_single_slate: './assets/props/bed_single_slate.png',
  bed_single_black: './assets/props/bed_single_black.png',
  table_long_dark: './assets/props/table_long_dark.png',
  table_dark: './assets/props/table_dark.png',
  table_round_dark: './assets/props/table_round_dark.png',
  cabinet_wood: './assets/props/cabinet_wood.png',
  side_table_dark: './assets/props/side_table_dark.png',
  shelf_long_dark: './assets/props/shelf_long_dark.png',
  plant_broad: './assets/props/plant_broad.png',
  plant_fern: './assets/props/plant_fern.png',
  washbasin: './assets/props/washbasin.png',
} as const;

export type PropSpriteKey = keyof typeof PROP_SPRITES;
/** Which side of the footprint the sprite's back (its authored north edge) faces. */
export type PropFacing = 'n' | 'e' | 's' | 'w';

export interface PropSprite {
  graded: HTMLCanvasElement;
  shadow: HTMLCanvasElement;
  w: number;
  h: number;
}

const sprites = new Map<PropSpriteKey, PropSprite>();
let loading: Promise<void> | null = null;
let settled = 0;
let failed = 0;
let version = 0;
const TOTAL = Object.keys(PROP_SPRITES).length;

/** Bumps once every PNG has loaded or failed; map chunks compare it to rebake. */
export function propSpritesVersion(): number {
  return version;
}

export function getPropSprite(key: PropSpriteKey): PropSprite | null {
  return sprites.get(key) ?? null;
}

export function propSpriteStatus(): { loaded: number; failed: number; total: number; version: number } {
  return { loaded: sprites.size, failed, total: TOTAL, version };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Deterministic per-texel grime noise in [0, 1). */
function grime(x: number, y: number): number {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function bake(img: HTMLImageElement): PropSprite {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const graded = makeCanvas(w, h);
  const g = graded.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, w, h);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    const r = px[i] / 255;
    const gg = px[i + 1] / 255;
    const b = px[i + 2] / 255;
    const lum = r * 0.299 + gg * 0.587 + b * 0.114;
    // Knock daylight saturation back ~24%, then an olive/soot multiply (~18% darker overall).
    let nr = (lum + (r - lum) * 0.76) * 0.84;
    let ng = (lum + (gg - lum) * 0.76) * 0.82;
    let nb = (lum + (b - lum) * 0.76) * 0.74;
    // Slight grime contrast around mid-grey plus a faint per-texel soot speckle.
    const k = 1.08;
    const dirt = 1 - grime((i >> 2) % w, ((i >> 2) / w) | 0) * 0.07;
    nr = ((nr - 0.42) * k + 0.42) * dirt;
    ng = ((ng - 0.42) * k + 0.42) * dirt;
    nb = ((nb - 0.42) * k + 0.42) * dirt;
    px[i] = Math.max(0, Math.min(255, nr * 255));
    px[i + 1] = Math.max(0, Math.min(255, ng * 255));
    px[i + 2] = Math.max(0, Math.min(255, nb * 255));
  }
  g.putImageData(data, 0, 0);

  const shadow = makeCanvas(w, h);
  const s = shadow.getContext('2d')!;
  s.drawImage(img, 0, 0);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = 'rgb(6, 8, 12)';
  s.fillRect(0, 0, w, h);
  return { graded, shadow, w, h };
}

function loadOne(key: PropSpriteKey): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        sprites.set(key, bake(img));
      } catch {
        failed += 1;
      }
      settled += 1;
      resolve();
    };
    img.onerror = () => {
      failed += 1;
      settled += 1;
      resolve();
    };
    img.src = PROP_SPRITES[key];
  });
}

/** Starts loading every prop PNG (idempotent). */
export function loadPropSprites(): Promise<void> {
  if (loading) return loading;
  const keys = Object.keys(PROP_SPRITES) as PropSpriteKey[];
  loading = Promise.all(keys.map(loadOne)).then(() => {
    if (sprites.size > 0) version += 1;
  });
  return loading;
}

const FACING_ANGLE: Record<PropFacing, number> = { n: 0, e: Math.PI / 2, s: Math.PI, w: -Math.PI / 2 };

/** Picks the sprite whose (orientation-free) aspect ratio is closest to the footprint's. */
export function pickByAspect(keys: readonly PropSpriteKey[], w: number, h: number): PropSpriteKey {
  const target = Math.max(w, h) / Math.max(1, Math.min(w, h));
  let best = keys[0];
  let bestErr = Infinity;
  for (const key of keys) {
    const s = sprites.get(key);
    if (!s) continue;
    const err = Math.abs(Math.log(Math.max(s.w, s.h) / Math.min(s.w, s.h) / target));
    if (err < bestErr) {
      bestErr = err;
      best = key;
    }
  }
  return best;
}

/**
 * Bakes a graded prop sprite into the footprint (x, y, w, h) without stretching: it is rotated
 * so its back faces `back`, uniformly scaled to fit, and centred. `tile` repeats it along the
 * footprint's long axis (shelving runs). A solid silhouette shadow is laid first, offset towards
 * the bottom-right. Returns false when the sprite is not available so callers can fall back.
 */
export function drawPropSprite(
  ctx: CanvasRenderingContext2D,
  key: PropSpriteKey,
  x: number,
  y: number,
  w: number,
  h: number,
  back: PropFacing = 'n',
  tile = false,
  shadowAlpha = 0.42
): boolean {
  const s = sprites.get(key);
  if (!s) return false;
  const turned = back === 'e' || back === 'w';
  const rw = turned ? s.h : s.w;
  const rh = turned ? s.w : s.h;
  const horizontal = w >= h;
  let count = 1;
  if (tile) {
    const fa = Math.max(w, h) / Math.min(w, h);
    const sa = (horizontal ? rw : rh) / (horizontal ? rh : rw);
    count = Math.max(1, Math.ceil(fa / sa - 0.25));
  }
  const segW = horizontal ? w / count : w;
  const segH = horizontal ? h : h / count;
  const scale = Math.min(segW / rw, segH / rh);
  const dw = s.w * scale;
  const dh = s.h * scale;
  const angle = FACING_ANGLE[back];
  const off = Math.max(3, Math.min(8, Math.min(rw, rh) * scale * 0.16));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < count; i++) {
      const cx = x + (horizontal ? segW * (i + 0.5) : w / 2);
      const cy = y + (horizontal ? h / 2 : segH * (i + 0.5));
      ctx.save();
      if (pass === 0) {
        ctx.globalAlpha = shadowAlpha;
        ctx.translate(cx + off, cy + off * 1.15);
      } else {
        ctx.translate(cx, cy);
      }
      if (angle !== 0) ctx.rotate(angle);
      ctx.drawImage(pass === 0 ? s.shadow : s.graded, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    }
  }
  return true;
}
