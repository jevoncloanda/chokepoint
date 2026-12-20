import { COMPOUND_OFFSET, type MapDef, type MapId } from '@chokepoint/engine';
import {
  drawPropSprite,
  getPropSprite,
  pickByAspect,
  propSpritesVersion,
  type PropFacing,
  type PropSpriteKey,
} from './prop-sprites';

export const CHUNK_SIZE = 512;
/**
 * Every chunk is baked with this many pixels of real neighbouring world on each side and drawn
 * overlapping its neighbours, so bilinear filtering at fractional zoom never reveals a seam.
 */
export const CHUNK_BLEED = 2;

export const CHUNK_CACHE_CAP = 32;
const CHUNK_TEXTURE_SIZE = CHUNK_SIZE + CHUNK_BLEED * 2;

interface Chunk {
  key: number;
  used: number;
  ctx: CanvasRenderingContext2D;
}

export class MapChunkCache {
  private readonly pool: Chunk[] = [];
  private clock = 0;
  private bakes = 0;
  private propVersion = propSpritesVersion();
  readonly lamps: Array<{ x: number; y: number; r: number; tint: 'warm' | 'cold' }> = [];
  cols = 0;
  rows = 0;

  constructor(private map: MapDef) {
    this.setMap(map);
  }

  setMap(map: MapDef): void {
    this.map = map;
    this.cols = Math.ceil(map.width / CHUNK_SIZE);
    this.rows = Math.ceil(map.height / CHUNK_SIZE);
    for (const chunk of this.pool) chunk.key = -1;
    this.lamps.length = 0;
    for (const room of map.zones) {
      if (room.lampRadius !== undefined) {
        this.lamps.push({
          x: room.x + room.w / 2,
          y: room.y + room.h / 2,
          r: room.lampRadius,
          tint: room.lampTint ?? 'warm',
        });
      }
    }
  }

  getStats() {
    return {
      allocated: this.pool.length,
      bakes: this.bakes,
      capacity: CHUNK_CACHE_CAP,
      cols: this.cols,
      rows: this.rows,
      propVersion: this.propVersion,
    };
  }

  /**
   * Chunks baked before the painted prop PNGs settled carry procedural fallbacks; once the
   * sprite set's version moves on, drop every cached tile so visible chunks rebake with sprites.
   */
  private syncPropVersion(): void {
    const current = propSpritesVersion();
    if (current === this.propVersion) return;
    this.propVersion = current;
    for (const chunk of this.pool) chunk.key = -1;
  }

  has(col: number, row: number): boolean {
    this.syncPropVersion();
    const key = row * this.cols + col;
    return this.pool.some((chunk) => chunk.key === key);
  }

  get(col: number, row: number): HTMLCanvasElement {
    this.syncPropVersion();
    const key = row * this.cols + col;
    let oldest: Chunk | undefined;
    const used = ++this.clock;
    for (const chunk of this.pool) {
      if (chunk.key === key) {
        chunk.used = used;
        return chunk.ctx.canvas;
      }
      if (!oldest || chunk.key === -1 || (oldest.key !== -1 && chunk.used < oldest.used)) oldest = chunk;
    }

    let chunk: Chunk;
    if (oldest && (oldest.key === -1 || this.pool.length >= CHUNK_CACHE_CAP)) {
      chunk = oldest;
    } else {
      const surface = document.createElement('canvas');
      surface.width = CHUNK_TEXTURE_SIZE;
      surface.height = CHUNK_TEXTURE_SIZE;
      chunk = { key, used, ctx: surface.getContext('2d')! };
      this.pool.push(chunk);
    }

    chunk.key = key;
    chunk.used = used;
    const { ctx } = chunk;
    const x = col * CHUNK_SIZE - CHUNK_BLEED;
    const y = row * CHUNK_SIZE - CHUNK_BLEED;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // Clear the bleed too, because this surface may have held a different tile.
    ctx.clearRect(0, 0, CHUNK_TEXTURE_SIZE, CHUNK_TEXTURE_SIZE);
    ctx.save();
    ctx.translate(-x, -y);
    renderStaticWorldToContext(ctx, this.map, x, y, CHUNK_TEXTURE_SIZE, CHUNK_TEXTURE_SIZE);
    ctx.restore();
    this.bakes++;
    return ctx.canvas;
  }
}

/** Deterministic spatial hash in [0, 1). World-space, so every chunk agrees on every texel. */
function hash2(ix: number, iy: number, salt = 0): number {
  let n = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(salt, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(x: number, y: number, w: number, h: number, v: View, pad = 52): boolean {
  return x < v.x + v.w + pad && x + w > v.x - pad && y < v.y + v.h + pad && y + h > v.y - pad;
}

/** Iterate world-aligned grid cells of `step` inside rect Ã¢Ë†Â© view (+margin). */
function forCells(
  x: number,
  y: number,
  w: number,
  h: number,
  v: View,
  step: number,
  margin: number,
  fn: (cx: number, cy: number) => void
): void {
  const x0 = Math.floor(Math.max(x, v.x - margin) / step) * step;
  const y0 = Math.floor(Math.max(y, v.y - margin) / step) * step;
  const x1 = Math.min(x + w, v.x + v.w + margin);
  const y1 = Math.min(y + h, v.y + v.h + margin);
  for (let cy = y0; cy < y1; cy += step) {
    for (let cx = x0; cx < x1; cx += step) fn(cx, cy);
  }
}

function clipRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
}

// ------------------------------------------------------------------ Ground surfaces (Darkwood palette)

function drawGrass(ctx: CanvasRenderingContext2D, z: View, v: View, precinct: boolean): void {
  // Deep Darkwood forest-mud / dead matted grass base (#1e241a - #282e22)
  ctx.fillStyle = precinct ? '#1f251b' : '#23291e';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);

  // Organic layered mud, moss, and dead-grass streaks (irregular multi-point polygons Ã¢â‚¬â€ zero geometric circles)
  const patchTones = precinct
    ? [
        'rgba(24, 30, 20, 0.72)',
        'rgba(38, 43, 31, 0.56)',
        'rgba(40, 32, 23, 0.54)', // dark forest mud
        'rgba(18, 22, 16, 0.62)',
      ]
    : [
        'rgba(27, 33, 22, 0.7)',
        'rgba(42, 47, 34, 0.54)',
        'rgba(44, 35, 25, 0.55)', // damp mud
        'rgba(20, 24, 17, 0.6)',
      ];
  forCells(z.x, z.y, z.w, z.h, v, 64, 80, (cx, cy) => {
    const h = hash2(cx, cy, 11);
    if (h > 0.72) return;
    const px = cx + hash2(cx, cy, 14) * 64;
    const py = cy + hash2(cx, cy, 15) * 64;
    const rx = 24 + hash2(cx, cy, 12) * 44;
    const ry = 10 + hash2(cx, cy, 16) * 22;
    const rot = hash2(cx, cy, 17) * Math.PI;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    ctx.fillStyle = patchTones[Math.floor(hash2(cx, cy, 13) * patchTones.length)];
    ctx.beginPath();
    const pts = 7;
    for (let i = 0; i < pts; i++) {
      const a = (i / pts) * Math.PI * 2;
      const jitter = 0.62 + hash2(cx + i * 7, cy + i * 11, 18) * 0.68;
      const lx = Math.cos(a) * rx * jitter;
      const ly = Math.sin(a) * ry * jitter;
      const wx = px + lx * cos - ly * sin;
      const wy = py + lx * sin + ly * cos;
      if (i === 0) ctx.moveTo(wx, wy);
      else ctx.lineTo(wx, wy);
    }
    ctx.closePath();
    ctx.fill();
  });

  // Rutted muddy tire tracks & matted earth grooves along outer turf margins
  ctx.strokeStyle = 'rgba(22, 18, 13, 0.36)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  forCells(z.x, z.y, z.w, z.h, v, 140, 40, (cx, cy) => {
    const h = hash2(cx, cy, 19);
    if (h > 0.38) return;
    const px = cx + hash2(cx, cy, 20) * 80;
    const py = cy + hash2(cx, cy, 24) * 80;
    const len = 36 + h * 54;
    const a = (h - 0.19) * 1.4;
    ctx.moveTo(px, py);
    ctx.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len);
    ctx.moveTo(px - Math.sin(a) * 10, py + Math.cos(a) * 10);
    ctx.lineTo(px - Math.sin(a) * 10 + Math.cos(a) * len, py + Math.cos(a) * 10 + Math.sin(a) * len);
  });
  ctx.stroke();

  // Dense matted grass blades & dark moss tufts (batched per tone)
  const bladeTones = ['rgba(12, 16, 10, 0.72)', 'rgba(68, 72, 48, 0.36)', 'rgba(30, 38, 24, 0.58)'];
  ctx.lineWidth = 1.2;
  for (let tone = 0; tone < bladeTones.length; tone++) {
    ctx.strokeStyle = bladeTones[tone];
    ctx.beginPath();
    forCells(z.x, z.y, z.w, z.h, v, 13, 10, (cx, cy) => {
      const h = hash2(cx, cy, 21);
      if (h > 0.44 || Math.min(2, Math.floor(h / 0.15)) !== tone) return;
      const px = cx + hash2(cx, cy, 22) * 13;
      const py = cy + hash2(cx, cy, 23) * 13;
      ctx.moveTo(px, py);
      ctx.lineTo(px - 2 + h * 6, py - 3.5 - h * 5);
      ctx.moveTo(px + 2, py + 0.5);
      ctx.lineTo(px + 3.5 + h * 4, py - 2.5 - h * 4);
    });
    ctx.stroke();
  }

  // Scattered dry twigs, dead leaves, and damp stones
  forCells(z.x, z.y, z.w, z.h, v, 24, 6, (cx, cy) => {
    const h = hash2(cx, cy, 31);
    if (h > 0.2) return;
    const px = cx + hash2(cx, cy, 32) * 24;
    const py = cy + hash2(cx, cy, 33) * 24;
    if (h < 0.06) {
      // Dry crooked twig
      ctx.strokeStyle = 'rgba(66, 50, 34, 0.65)';
      ctx.lineWidth = 1.3;
      const a = hash2(cx, cy, 34) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(a) * 8, py + Math.sin(a) * 8);
      ctx.stroke();
    } else if (h < 0.13) {
      // Fallen dead leaf
      ctx.fillStyle = h < 0.095 ? 'rgba(84, 58, 32, 0.56)' : 'rgba(98, 70, 36, 0.45)';
      ctx.fillRect(px, py, 3, 2);
    } else {
      // Weathered stone / gravel
      ctx.fillStyle = 'rgba(92, 90, 80, 0.42)';
      ctx.fillRect(px, py, 2.5, 2);
    }
  });
  ctx.restore();
}

function drawDirtTrail(ctx: CanvasRenderingContext2D, z: View, v: View): void {
  const horizontal = z.w >= z.h;
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);
  ctx.fillStyle = '#373329';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.fillStyle = '#27261e';
  for (const lane of [0.32, 0.68]) {
    if (horizontal) ctx.fillRect(z.x, z.y + z.h * lane - 8, z.w, 16);
    else ctx.fillRect(z.x + z.w * lane - 8, z.y, 16, z.h);
  }
  forCells(z.x, z.y, z.w, z.h, v, 25, 0, (x, y) => {
    const grit = hash2(x, y, 204);
    ctx.fillStyle = grit < 0.4 ? '#494137' : '#302e24';
    ctx.fillRect(x + grit * 17, y + grit * 21, 2 + grit * 5, 2);
  });
  ctx.restore();
}

function drawAsphalt(ctx: CanvasRenderingContext2D, z: View, v: View, lot: boolean): void {
  // Deep weathered charcoal asphalt (#26292c)
  ctx.fillStyle = lot ? '#23262a' : '#26292c';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);

  // Worn lighter tire-wear patches, dark oil stains, and branching asphalt cracks
  forCells(z.x, z.y, z.w, z.h, v, 76, 90, (cx, cy) => {
    const h = hash2(cx, cy, 41);
    const px = cx + hash2(cx, cy, 42) * 76;
    const py = cy + hash2(cx, cy, 43) * 76;
    if (h < 0.34) {
      ctx.fillStyle = 'rgba(95, 98, 102, 0.11)';
      ctx.beginPath();
      ctx.ellipse(px, py, 28 + h * 76, 16 + h * 36, h * 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (h < 0.5) {
      // Dark oil stain
      ctx.fillStyle = 'rgba(8, 10, 12, 0.36)';
      ctx.beginPath();
      ctx.ellipse(px, py, 10 + h * 18, 7 + h * 13, h * 7, 0, Math.PI * 2);
      ctx.fill();
    } else if (h < 0.64) {
      // Weathered jagged crack
      ctx.strokeStyle = 'rgba(10, 12, 14, 0.72)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(px, py);
      let ax = px;
      let ay = py;
      for (let i = 0; i < 4; i++) {
        ax += (hash2(cx + i, cy, 44) - 0.5) * 42;
        ay += (hash2(cx, cy + i, 45) - 0.5) * 42;
        ctx.lineTo(ax, ay);
      }
      ctx.stroke();
    }
  });

  // Coarse asphalt aggregate grit
  forCells(z.x, z.y, z.w, z.h, v, 10, 2, (cx, cy) => {
    const h = hash2(cx, cy, 51);
    if (h > 0.24) return;
    ctx.fillStyle = h < 0.12 ? 'rgba(0, 0, 0, 0.24)' : 'rgba(165, 168, 172, 0.08)';
    ctx.fillRect(cx + hash2(cx, cy, 52) * 10, cy + hash2(cx, cy, 53) * 10, 1.6, 1.6);
  });

  // Faded, chipped yellow lane divider
  if (!lot) {
    ctx.strokeStyle = 'rgba(176, 144, 66, 0.52)';
    ctx.lineWidth = 3;
    ctx.setLineDash([24, 24]);
    ctx.beginPath();
    if (z.w >= z.h) {
      ctx.moveTo(z.x + 12, z.y + z.h * 0.5);
      ctx.lineTo(z.x + z.w - 12, z.y + z.h * 0.5);
    } else {
      ctx.moveTo(z.x + z.w * 0.5, z.y + 12);
      ctx.lineTo(z.x + z.w * 0.5, z.y + z.h - 12);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    // Subtle dark asphalt scuffs breaking up the painted line
    ctx.fillStyle = 'rgba(26, 28, 32, 0.55)';
    forCells(z.x, z.y, z.w, z.h, v, 48, 0, (cx, cy) => {
      const h = hash2(cx, cy, 56);
      if (h > 0.42) return;
      if (z.w >= z.h) ctx.fillRect(cx + h * 36, z.y + z.h * 0.5 - 2, 6, 4);
      else ctx.fillRect(z.x + z.w * 0.5 - 2, cy + h * 36, 4, 6);
    });
  }
  ctx.restore();

  // Gutter edge shadow
  ctx.strokeStyle = 'rgba(10, 12, 14, 0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(z.x + 1.5, z.y + 1.5, z.w - 3, z.h - 3);
}

function drawSidewalk(ctx: CanvasRenderingContext2D, z: View, v: View, precinct: boolean): void {
  // Weathered muted concrete slabs
  ctx.fillStyle = precinct ? '#5b5e5a' : '#615f58';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);

  forCells(z.x, z.y, z.w, z.h, v, 64, 0, (cx, cy) => {
    const h = hash2(cx, cy, 61);
    ctx.fillStyle =
      h < 0.5
        ? `rgba(18, 18, 16, ${(0.05 + h * 0.14).toFixed(3)})`
        : `rgba(210, 208, 198, ${((h - 0.5) * 0.1).toFixed(3)})`;
    ctx.fillRect(cx, cy, 64, 64);
    if (h > 0.85) {
      // Cracked concrete slab
      ctx.strokeStyle = 'rgba(18, 18, 16, 0.52)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx + 5, cy + hash2(cx, cy, 62) * 64);
      ctx.lineTo(cx + 32, cy + hash2(cx, cy, 63) * 64);
      ctx.lineTo(cx + 60, cy + hash2(cx, cy, 64) * 64);
      ctx.stroke();
    }
  });

  // Grout / expansion joints
  ctx.strokeStyle = 'rgba(22, 22, 20, 0.48)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  forCells(z.x, z.y, z.w, z.h, v, 64, 0, (cx, cy) => {
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 64, cy);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + 64);
  });
  ctx.stroke();

  // Grime / moisture blotches & grit
  forCells(z.x, z.y, z.w, z.h, v, 14, 2, (cx, cy) => {
    const h = hash2(cx, cy, 65);
    if (h > 0.16) return;
    ctx.fillStyle = 'rgba(16, 16, 14, 0.22)';
    ctx.fillRect(cx + hash2(cx, cy, 66) * 14, cy + hash2(cx, cy, 67) * 14, 2.2, 2.2);
  });
  ctx.restore();

  // Weathered concrete curb edge
  ctx.strokeStyle = '#7c7970';
  ctx.lineWidth = 5;
  ctx.strokeRect(z.x + 2.5, z.y + 2.5, z.w - 5, z.h - 5);
  ctx.strokeStyle = 'rgba(12, 14, 16, 0.72)';
  ctx.lineWidth = 2;
  ctx.strokeRect(z.x + 0.5, z.y + 0.5, z.w - 1, z.h - 1);
}

function drawPlanks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  v: View
): void {
  // Deep worn dark-walnut / weathered timber (#4a3b2c - #5c4a38)
  ctx.fillStyle = '#4e3e2f';
  ctx.fillRect(x, y, w, h);
  ctx.save();
  clipRect(ctx, x, y, w, h);

  const plankShades = ['#47382a', '#524131', '#4a3b2c', '#5a4735', '#443527', '#564433'];
  const rowH = 22;
  const r0 = Math.floor((Math.max(y, v.y - 30) - y) / rowH);
  const r1 = Math.ceil((Math.min(y + h, v.y + v.h + 30) - y) / rowH);

  for (let r = r0; r < r1; r++) {
    const py = y + r * rowH;
    let px = x - hash2(r, 0, 71) * 120;
    let seg = 0;
    while (px < x + w) {
      const len = 88 + hash2(r, seg, 72) * 116;
      const t = hash2(r, seg, 73);
      ctx.fillStyle = plankShades[Math.floor(t * plankShades.length)];
      ctx.fillRect(px, py, len, rowH);

      // Subtle wood grain streaks & occasional scuffed/splintered board
      ctx.fillStyle = 'rgba(22, 14, 8, 0.24)';
      ctx.fillRect(px + 6, py + 5 + t * 9, len * 0.65, 1.2);
      if (t > 0.78) {
        // Scuffed pale wood scratch / splinter
        ctx.fillStyle = 'rgba(138, 114, 86, 0.2)';
        ctx.fillRect(px + 14, py + 3 + (t - 0.78) * 40, len * 0.35, 1.5);
      }

      // Dark butt-joint gap + subtle iron nail dots at plank ends
      ctx.fillStyle = 'rgba(16, 11, 7, 0.72)';
      ctx.fillRect(px, py, 1.6, rowH);
      ctx.fillStyle = 'rgba(18, 14, 10, 0.65)';
      ctx.fillRect(px + 4, py + 5, 2, 2);
      ctx.fillRect(px + 4, py + rowH - 7, 2, 2);
      ctx.fillRect(px + len - 6, py + 5, 2, 2);
      ctx.fillRect(px + len - 6, py + rowH - 7, 2, 2);

      px += len;
      seg += 1;
    }
    // Deep dark horizontal seam gap between boards
    ctx.fillStyle = 'rgba(16, 11, 7, 0.76)';
    ctx.fillRect(x, py, w, 1.6);
  }

  // Water stains & dark grime blotches across the floorboards
  forCells(x, y, w, h, v, 88, 60, (cx, cy) => {
    const hVal = hash2(cx, cy, 77);
    if (hVal > 0.34) return;
    const rx = 20 + hVal * 90;
    const ry = 14 + hash2(cx, cy, 78) * 42;
    ctx.fillStyle = hVal < 0.16 ? 'rgba(18, 12, 8, 0.2)' : 'rgba(32, 24, 16, 0.16)';
    ctx.beginPath();
    ctx.ellipse(
      cx + hash2(cx, cy, 79) * 88,
      cy + hash2(cx, cy, 80) * 88,
      rx,
      ry,
      hVal * 5,
      0,
      Math.PI * 2
    );
    ctx.fill();
  });

  ctx.restore();
}

function drawTiles(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  v: View,
  base: string,
  step: number,
  checker: boolean
): void {
  // Muted scuffed institutional stone/slate (#595b58 - #6a6c68)
  ctx.fillStyle = base;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  clipRect(ctx, x, y, w, h);

  forCells(x, y, w, h, v, step, 0, (cx, cy) => {
    const i = Math.floor(cx / step) + Math.floor(cy / step);
    const t = hash2(cx, cy, 81);
    if (checker && i % 2 === 0) {
      ctx.fillStyle = 'rgba(16, 20, 24, 0.15)';
      ctx.fillRect(cx, cy, step, step);
    }
    ctx.fillStyle =
      t < 0.5
        ? `rgba(14, 16, 18, ${(0.04 + t * 0.14).toFixed(3)})`
        : `rgba(190, 194, 188, ${((t - 0.5) * 0.09).toFixed(3)})`;
    ctx.fillRect(cx, cy, step, step);

    // Subtle tile top-edge bevel
    ctx.fillStyle = 'rgba(215, 220, 214, 0.06)';
    ctx.fillRect(cx + 1, cy + 1, step - 2, 1);

    // Occasional cracked tile
    if (t > 0.87) {
      ctx.strokeStyle = 'rgba(18, 20, 22, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + 3, cy + step * 0.35);
      ctx.lineTo(cx + step * 0.52, cy + step * 0.58);
      ctx.lineTo(cx + step - 3, cy + step * 0.78);
      ctx.stroke();
    }
  });

  // Grime-darkened grout seams
  ctx.strokeStyle = 'rgba(18, 20, 22, 0.52)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  forCells(x, y, w, h, v, step, 0, (cx, cy) => {
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + step, cy);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + step);
  });
  ctx.stroke();

  // Short, irregular scratches from dragged furniture and worn footpaths.
  forCells(x, y, w, h, v, 72, 24, (cx, cy) => {
    const wear = hash2(cx, cy, 85);
    if (wear > 0.42) return;
    const px = cx + hash2(cx, cy, 86) * 72;
    const py = cy + hash2(cx, cy, 87) * 72;
    ctx.strokeStyle = wear < 0.21 ? 'rgba(17, 19, 18, 0.23)' : 'rgba(200, 204, 193, 0.15)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + 7 + wear * 28, py - 3);
    ctx.lineTo(px + 17 + wear * 28, py - 8);
    ctx.moveTo(px + 6, py + 3);
    ctx.lineTo(px + 14 + wear * 18, py);
    ctx.stroke();
  });

  ctx.restore();
}

// ------------------------------------------------------------------ Interior dressing (render-only)

export type Dressing =
  | { kind: 'rug'; x: number; y: number; w: number; h: number; color: string; trim: string }
  | { kind: 'bed'; x: number; y: number; w: number; h: number; color: string }
  | { kind: 'shelf'; x: number; y: number; w: number; h: number }
  | { kind: 'desk'; x: number; y: number; w: number; h: number; chair: 'n' | 's' | 'e' | 'w' }
  | { kind: 'lcounter'; x: number; y: number; w: number; h: number; leg: number }
  | { kind: 'bunk'; x: number; y: number; w: number; h: number }
  | { kind: 'rack'; x: number; y: number; w: number; h: number }
  | { kind: 'seal'; x: number; y: number; r: number }
  | { kind: 'gurney'; x: number; y: number; w: number; h: number }
  | { kind: 'curtain'; x: number; y: number; w: number; h: number }
  | { kind: 'grate'; x: number; y: number; w: number; h: number }
  | { kind: 'iv_stand'; x: number; y: number; tipped?: boolean }
  | { kind: 'prop'; sprite: PropSpriteKey; x: number; y: number; w: number; h: number; back?: PropFacing };

export const DRESSING: Record<MapId, Dressing[]> = {
  tutorial: [],
  safehouse: [
    // Living room and dining wing
    { kind: 'rug', x: 1480, y: 1225, w: 230, h: 150, color: '#582924', trim: '#92754a' },
    { kind: 'shelf', x: 1092, y: 1070, w: 22, h: 120 },
    { kind: 'desk', x: 1116, y: 1450, w: 100, h: 42, chair: 'n' },
    { kind: 'rug', x: 1190, y: 1720, w: 260, h: 166, color: '#364433', trim: '#8b7958' },
    { kind: 'lcounter', x: 1100, y: 1850, w: 86, h: 105, leg: 24 },
    { kind: 'shelf', x: 1110, y: 2040, w: 110, h: 20 },
    // Garage and hall
    { kind: 'rack', x: 1836, y: 1034, w: 130, h: 24 },
    { kind: 'rack', x: 2180, y: 1276, w: 130, h: 24 },
    { kind: 'rug', x: 1900, y: 1446, w: 310, h: 54, color: '#353d34', trim: '#79664a' },
    // Woodshed, corner mart, neighbor shack
    { kind: 'shelf', x: 356, y: 375, w: 128, h: 24 },
    { kind: 'rack', x: 2680, y: 1098, w: 144, h: 24 },
    { kind: 'shelf', x: 3011, y: 1210, w: 20, h: 128 },
    { kind: 'bed', x: 255, y: 2220, w: 106, h: 68, color: '#5b4434' },
    { kind: 'rug', x: 280, y: 2060, w: 152, h: 108, color: '#47332d', trim: '#74644d' },
  ],
  precinct: [
    // Bunks inside the two holding areas
    { kind: 'bunk', x: 993, y: 1024, w: 38, h: 72 },
    { kind: 'bunk', x: 1108, y: 1024, w: 38, h: 72 },
    { kind: 'bunk', x: 1223, y: 1024, w: 38, h: 72 },
    { kind: 'bunk', x: 993, y: 1980, w: 38, h: 80 },
    { kind: 'bunk', x: 1108, y: 1980, w: 38, h: 80 },
    { kind: 'bunk', x: 1223, y: 1980, w: 38, h: 80 },
    // Lobby seal, reception furniture, and wing storage
    { kind: 'seal', x: 1633, y: 1265, r: 46 },
    { kind: 'desk', x: 1750, y: 1006, w: 98, h: 42, chair: 's' },
    { kind: 'rack', x: 1960, y: 1022, w: 132, h: 24 },
    { kind: 'rack', x: 2150, y: 1022, w: 132, h: 24 },
    { kind: 'shelf', x: 2303, y: 1530, w: 22, h: 160 },
    { kind: 'rack', x: 1955, y: 1976, w: 150, h: 22 },
    { kind: 'rack', x: 2150, y: 1976, w: 150, h: 22 },
    // Generator annex and diner
    { kind: 'rack', x: 1020, y: 255, w: 116, h: 44 },
    { kind: 'shelf', x: 1360, y: 270, w: 38, h: 126 },
    { kind: 'desk', x: 2956, y: 2370, w: 68, h: 38, chair: 's' },
    { kind: 'desk', x: 2956, y: 2530, w: 68, h: 38, chair: 'n' },
  ],
  clinic: [
    // Central Reception & Triage Atrium
    { kind: 'grate', x: 1625, y: 1475, w: 50, h: 50 },
    { kind: 'gurney', x: 1412, y: 1550, w: 46, h: 98 },
    { kind: 'curtain', x: 1468, y: 1535, w: 10, h: 126 },
    { kind: 'iv_stand', x: 1474, y: 1664, tipped: true },
    { kind: 'desk', x: 1765, y: 1615, w: 112, h: 40, chair: 'w' },
    // North Exam & Operating Corridor
    { kind: 'gurney', x: 1768, y: 970, w: 52, h: 108 },
    { kind: 'curtain', x: 1752, y: 955, w: 10, h: 134 },
    { kind: 'grate', x: 1645, y: 1140, w: 44, h: 44 },
    { kind: 'iv_stand', x: 1738, y: 1106, tipped: false },
    { kind: 'shelf', x: 1456, y: 932, w: 22, h: 105 },
    // East Pharmacy & Supply Vault
    { kind: 'shelf', x: 1968, y: 1378, w: 148, h: 24 },
    { kind: 'rack', x: 2150, y: 1690, w: 150, h: 26 },
    { kind: 'shelf', x: 1968, y: 1688, w: 132, h: 24 },
    // West Morgue & Ambulance Bay
    { kind: 'grate', x: 1110, y: 1445, w: 64, h: 40 },
    { kind: 'grate', x: 1110, y: 1695, w: 64, h: 40 },
    { kind: 'gurney', x: 1255, y: 1390, w: 72, h: 46 },
    { kind: 'gurney', x: 1255, y: 1758, w: 72, h: 46 },
    { kind: 'iv_stand', x: 1228, y: 1450, tipped: true },
  ],
};

export const OUTER_DRESSING: Record<MapId, Dressing[]> = {
  tutorial: [
    { kind: 'grate', x: 1050, y: 1005, w: 50, h: 32 },
    { kind: 'rack', x: 686, y: 911, w: 28, h: 100 },
  ],
  safehouse: [
    { kind: 'bed', x: 494, y: 668, w: 64, h: 101, color: '#414c43' },
    { kind: 'shelf', x: 593, y: 668, w: 172, h: 22 },
    { kind: 'bed', x: 4610, y: 860, w: 70, h: 92, color: '#596662' },
    { kind: 'bed', x: 4693, y: 860, w: 70, h: 92, color: '#68736d' },
    { kind: 'shelf', x: 5030, y: 905, w: 18, h: 148 },
    { kind: 'rack', x: 744, y: 3870, w: 176, h: 32 },
    { kind: 'rack', x: 1015, y: 3870, w: 132, h: 32 },
  ],
  precinct: [
    { kind: 'rack', x: 316, y: 1610, w: 153, h: 32 },
    { kind: 'rack', x: 537, y: 1610, w: 104, h: 32 },
    { kind: 'shelf', x: 312, y: 1795, w: 30, h: 145 },
    { kind: 'bed', x: 4670, y: 844, w: 65, h: 100, color: '#616e66' },
    { kind: 'bed', x: 4750, y: 844, w: 65, h: 100, color: '#697671' },
    { kind: 'lcounter', x: 4990, y: 862, w: 103, h: 125, leg: 26 },
    { kind: 'rack', x: 972, y: 3875, w: 145, h: 26 },
  ],
  clinic: [
    // Ambulance Quarantine Tent
    { kind: 'gurney', x: 465, y: 1410, w: 54, h: 106 },
    { kind: 'gurney', x: 830, y: 1410, w: 54, h: 106 },
    { kind: 'curtain', x: 535, y: 1405, w: 10, h: 118 },
    { kind: 'iv_stand', x: 805, y: 1525, tipped: true },
    // Biohazard Containment Trailer
    { kind: 'rack', x: 4510, y: 1060, w: 150, h: 28 },
    { kind: 'grate', x: 4715, y: 1210, w: 56, h: 40 },
    { kind: 'shelf', x: 4965, y: 1090, w: 24, h: 150 },
    // Morgue Overflow Shed
    { kind: 'gurney', x: 485, y: 2670, w: 54, h: 100 },
    { kind: 'grate', x: 625, y: 2810, w: 46, h: 46 },
    // Security Guardhouse
    { kind: 'desk', x: 2260, y: 3940, w: 96, h: 38, chair: 'n' },
    // Blood Bank Annex
    { kind: 'shelf', x: 2725, y: 465, w: 140, h: 24 },
    { kind: 'rack', x: 2980, y: 465, w: 140, h: 24 },
    { kind: 'iv_stand', x: 3060, y: 650, tipped: false },
  ],
};

/**
 * World-space painted furniture (render-only, non-colliding), placed clear of doorways, windows,
 * stations, loot, traps, worklamps and spawns. `back` is the wall the piece backs onto; omitted,
 * it backs onto the nearest wall of its room.
 */
export const FURNITURE: Record<MapId, Dressing[]> = {
  tutorial: [{ kind: 'prop', sprite: 'plant_broad', x: 654, y: 614, w: 36, h: 36 }],
  safehouse: [
    // Living room: TV -> coffee table -> sofa (the low-cover couch), side armchair, corner plants
    { kind: 'prop', sprite: 'tv_crt', x: 2440, y: 2062, w: 52, h: 40, back: 'n' },
    { kind: 'prop', sprite: 'table_round_dark', x: 2452, y: 2122, w: 78, h: 42, back: 'n' },
    { kind: 'prop', sprite: 'armchair_brown', x: 2380, y: 2120, w: 40, h: 42, back: 'w' },
    { kind: 'prop', sprite: 'plant_broad', x: 2928, y: 2162, w: 44, h: 44 },
    { kind: 'prop', sprite: 'plant_fern', x: 2302, y: 2392, w: 40, h: 40 },
    // Kitchen / dining: chairs around the dining table, dresser, plant
    { kind: 'prop', sprite: 'chair_wood', x: 2472, y: 2736, w: 28, h: 30, back: 'n' },
    { kind: 'prop', sprite: 'chair_wood', x: 2556, y: 2736, w: 28, h: 30, back: 'n' },
    { kind: 'prop', sprite: 'chair_wood', x: 2472, y: 2846, w: 28, h: 30, back: 's' },
    { kind: 'prop', sprite: 'chair_wood', x: 2556, y: 2846, w: 28, h: 30, back: 's' },
    { kind: 'prop', sprite: 'cabinet_wood', x: 2900, y: 2618, w: 58, h: 48 },
    { kind: 'prop', sprite: 'plant_fern', x: 2930, y: 2870, w: 40, h: 40 },
    // Hall, neighbor shack, rural clinic, hunter's cabin
    { kind: 'prop', sprite: 'plant_broad', x: 3470, y: 2362, w: 36, h: 36 },
    { kind: 'prop', sprite: 'armchair_slate', x: 1640, y: 3004, w: 40, h: 38 },
    { kind: 'prop', sprite: 'side_table_dark', x: 1572, y: 3228, w: 28, h: 28 },
    { kind: 'prop', sprite: 'washbasin', x: 5040, y: 1080, w: 30, h: 44, back: 'e' },
    { kind: 'prop', sprite: 'plant_fern', x: 4612, y: 1090, w: 36, h: 36 },
    { kind: 'prop', sprite: 'armchair_brown', x: 690, y: 712, w: 40, h: 38 },
  ],
  precinct: [
    // Lobby waiting row and plants
    { kind: 'prop', sprite: 'chair_wood_dark', x: 2640, y: 2088, w: 28, h: 30, back: 'n' },
    { kind: 'prop', sprite: 'chair_wood_dark', x: 2676, y: 2088, w: 28, h: 30, back: 'n' },
    { kind: 'prop', sprite: 'chair_wood_dark', x: 2712, y: 2088, w: 28, h: 30, back: 'n' },
    { kind: 'prop', sprite: 'plant_broad', x: 2580, y: 2084, w: 36, h: 36 },
    { kind: 'prop', sprite: 'plant_fern', x: 3040, y: 2322, w: 36, h: 36 },
    // Roadside diner booths
    { kind: 'prop', sprite: 'table_round_dark', x: 3950, y: 3392, w: 64, h: 38, back: 'n' },
    { kind: 'prop', sprite: 'chair_wood', x: 3916, y: 3396, w: 30, h: 28, back: 'w' },
    { kind: 'prop', sprite: 'chair_wood', x: 4020, y: 3396, w: 30, h: 28, back: 'e' },
    { kind: 'prop', sprite: 'table_dark', x: 3880, y: 3556, w: 60, h: 34, back: 'n' },
    { kind: 'prop', sprite: 'chair_wood', x: 3846, y: 3560, w: 30, h: 28, back: 'w' },
    { kind: 'prop', sprite: 'chair_wood', x: 3946, y: 3560, w: 30, h: 28, back: 'e' },
    // Urgent care
    { kind: 'prop', sprite: 'washbasin', x: 5070, y: 1046, w: 30, h: 44, back: 'e' },
    { kind: 'prop', sprite: 'plant_broad', x: 4664, y: 1052, w: 36, h: 36 },
  ],
  clinic: [
    // Triage atrium waiting chairs along the west wall, plants
    { kind: 'prop', sprite: 'chair_office_grey', x: 2604, y: 2742, w: 30, h: 28, back: 'w' },
    { kind: 'prop', sprite: 'chair_office_grey', x: 2604, y: 2776, w: 30, h: 28, back: 'w' },
    { kind: 'prop', sprite: 'chair_office_grey', x: 2604, y: 2810, w: 30, h: 28, back: 'w' },
    { kind: 'prop', sprite: 'plant_fern', x: 2604, y: 2846, w: 34, h: 34 },
    { kind: 'prop', sprite: 'plant_broad', x: 3060, y: 2842, w: 36, h: 36 },
    // Scrub sinks and guard-post greenery
    { kind: 'prop', sprite: 'washbasin', x: 2662, y: 2160, w: 30, h: 44, back: 'w' },
    { kind: 'prop', sprite: 'plant_fern', x: 2086, y: 3946, w: 34, h: 34 },
    { kind: 'prop', sprite: 'washbasin', x: 3110, y: 520, w: 30, h: 44, back: 'e' },
    { kind: 'prop', sprite: 'plant_broad', x: 2724, y: 650, w: 36, h: 36 },
  ],
};

/** Painted sprites for specific low-cover counters (keyed `x,y`); others stay procedural. */
const COVER_SPRITES: Partial<Record<MapId, Record<string, { sprite: PropSpriteKey; back: PropFacing }>>> = {
  tutorial: { '768,710': { sprite: 'table_dark', back: 'n' } },
  safehouse: {
    '2425,2190': { sprite: 'sofa_brown', back: 's' },
    '2445,2770': { sprite: 'table_long_dark', back: 'n' },
    '4020,2285': { sprite: 'table_dark', back: 'n' },
  },
  precinct: { '3990,3485': { sprite: 'table_long_dark', back: 'n' } },
};

/**
 * The facing that backs a sprite onto the nearest wall of its room (world space), limited to
 * rotations that keep the sprite's long axis along the footprint's long axis.
 */
function nearestWall(map: MapDef, key: PropSpriteKey, x: number, y: number, w: number, h: number): PropFacing {
  const s = getPropSprite(key);
  const tall = s ? s.h > s.w * 1.15 : false;
  const wide = s ? s.w > s.h * 1.15 : false;
  const fpWide = w > h * 1.15;
  const fpTall = h > w * 1.15;
  const keep: PropFacing[] = ['n', 's'];
  const turn: PropFacing[] = ['e', 'w'];
  let allowed: PropFacing[] = ['n', 's', 'e', 'w'];
  if ((fpWide && wide) || (fpTall && tall)) allowed = keep;
  else if ((fpWide && tall) || (fpTall && wide)) allowed = turn;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const room = map.zones.find(
    (z) =>
      (z.kind === 'compound_floor' || z.kind === 'outbuilding_floor') &&
      cx >= z.x && cx <= z.x + z.w && cy >= z.y && cy <= z.y + z.h
  );
  if (!room) return allowed[0];
  const gaps: Array<[PropFacing, number]> = [
    ['n', y - room.y],
    ['s', room.y + room.h - (y + h)],
    ['w', x - room.x],
    ['e', room.x + room.w - (x + w)],
  ];
  let best: PropFacing = allowed[0];
  let gap = Infinity;
  for (const [side, g] of gaps) {
    if (allowed.includes(side) && g < gap) {
      gap = g;
      best = side;
    }
  }
  return best;
}

function castShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  d = 7,
  a = 0.4
): void {
  ctx.fillStyle = `rgba(8, 10, 14, ${a})`;
  ctx.fillRect(x + d, y + d, w, h);
}

const DRESSING_SCALES: Partial<Record<Dressing['kind'], number>> = {
  desk: 0.83,
  lcounter: 0.8,
  gurney: 0.78,
  grate: 0.5,
};

const BEDS_DOUBLE: readonly PropSpriteKey[] = ['bed_double_brown', 'bed_double_slate'];
const BEDS_SINGLE: readonly PropSpriteKey[] = ['bed_single_slate', 'bed_single_black'];
const DESK_TOPS: readonly PropSpriteKey[] = ['table_dark', 'table_long_dark'];

/**
 * Painted-sprite version of a dressing piece. (ox, oy) maps the piece's coordinates to world space
 * for wall lookups. Returns false when the sprite set is not ready, so procedural art draws instead.
 */
function drawDressingSprite(ctx: CanvasRenderingContext2D, d: Dressing, map: MapDef, ox: number, oy: number): boolean {
  if (!('w' in d)) return false;
  const facing = (key: PropSpriteKey) => nearestWall(map, key, d.x + ox, d.y + oy, d.w, d.h);
  switch (d.kind) {
    case 'prop':
      return drawPropSprite(ctx, d.sprite, d.x, d.y, d.w, d.h, d.back ?? facing(d.sprite));
    case 'bed': {
      const key = BEDS_DOUBLE[hash2(d.x, d.y, 301) > 0.5 ? 1 : 0];
      return drawPropSprite(ctx, key, d.x, d.y, d.w, d.h, facing(key), false, 0.44);
    }
    case 'bunk': {
      const key = BEDS_SINGLE[hash2(d.x, d.y, 302) > 0.5 ? 1 : 0];
      return drawPropSprite(ctx, key, d.x, d.y, d.w, d.h, facing(key), false, 0.44);
    }
    case 'shelf':
      return drawPropSprite(ctx, 'shelf_long_dark', d.x, d.y, d.w, d.h, facing('shelf_long_dark'), true, 0.45);
    case 'desk': {
      const top = pickByAspect(DESK_TOPS, d.w, d.h);
      if (!getPropSprite(top) || !getPropSprite('chair_office')) return false;
      const scale = DRESSING_SCALES.desk ?? 1;
      const cx = d.x + d.w / 2;
      const cy = d.y + d.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
      // Chair first so the desk edge overlaps its tucked seat.
      const chx = d.chair === 'e' ? d.x + d.w + 11 : d.chair === 'w' ? d.x - 11 : d.x + d.w / 2;
      const chy = d.chair === 's' ? d.y + d.h + 11 : d.chair === 'n' ? d.y - 11 : d.y + d.h / 2;
      drawPropSprite(ctx, 'chair_office', chx - 13, chy - 13, 26, 26, d.chair);
      drawPropSprite(ctx, top, d.x, d.y, d.w, d.h, 'n', false, 0.46);
      drawDeskClutter(ctx, d);
      ctx.restore();
      return true;
    }
    default:
      return false;
  }
}

function drawDressing(ctx: CanvasRenderingContext2D, d: Dressing, map: MapDef, ox = 0, oy = 0): void {
  if (drawDressingSprite(ctx, d, map, ox, oy)) return;
  const scale = DRESSING_SCALES[d.kind];
  if (!scale || !('w' in d)) {
    drawDressingDetail(ctx, d);
    return;
  }
  const cx = d.x + d.w / 2;
  const cy = d.y + d.h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  drawDressingDetail(ctx, d);
  ctx.restore();
}

/** Monitor, folder and lamp on a desk top (shared by the painted and procedural desks). */
function drawDeskClutter(ctx: CanvasRenderingContext2D, d: { x: number; y: number; w: number; h: number }): void {
  // CRT monitor / radio console + keyboard + tiny indicator LED
  ctx.fillStyle = '#191f26';
  ctx.fillRect(d.x + d.w * 0.36, d.y + 5, 22, 13);
  ctx.strokeStyle = '#0d1012';
  ctx.lineWidth = 1.1;
  ctx.strokeRect(d.x + d.w * 0.36, d.y + 5, 22, 13);
  ctx.fillStyle = '#2d3744';
  ctx.fillRect(d.x + d.w * 0.38, d.y + 20, 18, 5);
  ctx.fillStyle = '#5a8f63';
  ctx.fillRect(d.x + d.w * 0.36 + 18, d.y + 14, 2, 2);
  // Open manila folder with skewed papers & pen
  ctx.save();
  ctx.translate(d.x + 16, d.y + 15);
  ctx.rotate(-0.18);
  ctx.fillStyle = '#9c865b';
  ctx.fillRect(-9, -6, 17, 12);
  ctx.fillStyle = '#c4bfb0';
  ctx.fillRect(-6, -4, 12, 9);
  ctx.fillStyle = 'rgba(28, 28, 28, 0.42)';
  ctx.fillRect(-4, -2, 8, 1);
  ctx.fillRect(-4, 1, 6, 1);
  ctx.fillRect(-4, 3, 7, 1);
  ctx.restore();
  // Articulated brass/iron desk lamp with hood shade
  ctx.strokeStyle = '#1d2226';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(d.x + d.w - 11, d.y + 10);
  ctx.lineTo(d.x + d.w - 18, d.y + 18);
  ctx.stroke();
  ctx.fillStyle = '#2e363b';
  ctx.beginPath();
  ctx.arc(d.x + d.w - 11, d.y + 10, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#101212';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.fillStyle = '#a89f86';
  ctx.beginPath();
  ctx.arc(d.x + d.w - 12.5, d.y + 8.5, 1.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawDressingDetail(ctx: CanvasRenderingContext2D, d: Dressing): void {
  switch (d.kind) {
    case 'prop': {
      // Plain grounded block until (or if never) the painted sprite is available.
      castShadow(ctx, d.x, d.y, d.w, d.h, 5, 0.38);
      ctx.fillStyle = d.sprite.startsWith('plant') ? '#33402c' : '#3d3127';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.strokeStyle = '#121412';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(d.x + 1, d.y + 1, d.w - 2, d.h - 2);
      break;
    }
    case 'rug': {
      // Grounded edge shadow + worn woven fabric + frayed fringe
      ctx.fillStyle = 'rgba(8, 10, 12, 0.25)';
      ctx.fillRect(d.x + 2, d.y + 2, d.w, d.h);
      ctx.fillStyle = d.color;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      // Woven horizontal/vertical thread lines
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      for (let yy = d.y + 4; yy < d.y + d.h - 3; yy += 6) {
        ctx.fillRect(d.x + 2, yy, d.w - 4, 1);
      }
      ctx.strokeStyle = d.trim;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(d.x + 7, d.y + 7, d.w - 14, d.h - 14);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.36)';
      ctx.lineWidth = 1;
      ctx.strokeRect(d.x + 13, d.y + 13, d.w - 26, d.h - 26);
      // Frayed fringe ticks on left/right ends
      ctx.strokeStyle = 'rgba(155, 138, 108, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let fy = d.y + 4; fy < d.y + d.h - 3; fy += 5) {
        ctx.moveTo(d.x - 3, fy);
        ctx.lineTo(d.x, fy);
        ctx.moveTo(d.x + d.w, fy);
        ctx.lineTo(d.x + d.w + 3, fy);
      }
      ctx.stroke();
      // Subtle grime scuff across corner
      ctx.fillStyle = 'rgba(12, 10, 8, 0.2)';
      ctx.beginPath();
      ctx.ellipse(d.x + d.w * 0.65, d.y + d.h * 0.6, d.w * 0.22, d.h * 0.18, 0.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'bed': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 7, 0.44);
      const vertical = d.h > d.w;
      // Timber bedframe + heavier headboard rail
      ctx.fillStyle = '#312217';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#473323';
      if (vertical) {
        ctx.fillRect(d.x + 1, d.y + 1, d.w - 2, 5);
        ctx.fillRect(d.x + 1, d.y + d.h - 4, d.w - 2, 3);
      } else {
        ctx.fillRect(d.x + 1, d.y + 1, 5, d.h - 2);
        ctx.fillRect(d.x + d.w - 4, d.y + 1, 3, d.h - 2);
      }
      // Pale worn under-sheet visible near head end
      ctx.fillStyle = '#9c9689';
      ctx.fillRect(d.x + 4, d.y + 4, d.w - 8, d.h - 8);
      // Folded quilted blanket covering lower 72% of mattress
      ctx.fillStyle = d.color;
      if (vertical) {
        ctx.fillRect(d.x + 4, d.y + Math.round(d.h * 0.27), d.w - 8, Math.round(d.h * 0.69));
      } else {
        ctx.fillRect(d.x + Math.round(d.w * 0.27), d.y + 4, Math.round(d.w * 0.69), d.h - 8);
      }
      // Rumpled blanket fold shadow & soft top-left fabric highlight
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      if (vertical) {
        ctx.beginPath();
        ctx.moveTo(d.x + 4, d.y + d.h * 0.45);
        ctx.quadraticCurveTo(d.x + d.w * 0.5, d.y + d.h * 0.54, d.x + d.w - 4, d.y + d.h * 0.47);
        ctx.lineTo(d.x + d.w - 4, d.y + d.h * 0.58);
        ctx.lineTo(d.x + 4, d.y + d.h * 0.54);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(225, 218, 200, 0.14)';
        ctx.fillRect(d.x + 5, d.y + Math.round(d.h * 0.27), d.w - 10, 2.5);
      } else {
        ctx.beginPath();
        ctx.moveTo(d.x + d.w * 0.45, d.y + 4);
        ctx.quadraticCurveTo(d.x + d.w * 0.54, d.y + d.h * 0.5, d.x + d.w * 0.47, d.y + d.h - 4);
        ctx.lineTo(d.x + d.w * 0.58, d.y + d.h - 4);
        ctx.lineTo(d.x + d.w * 0.54, d.y + 4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(225, 218, 200, 0.14)';
        ctx.fillRect(d.x + Math.round(d.w * 0.27), d.y + 5, 2.5, d.h - 10);
      }
      // Stained off-white pillow with center crease & outline
      ctx.fillStyle = '#b4afa2';
      ctx.strokeStyle = '#332f28';
      ctx.lineWidth = 1.1;
      if (vertical) {
        ctx.fillRect(d.x + 8, d.y + 8, d.w - 16, 16);
        ctx.strokeRect(d.x + 8, d.y + 8, d.w - 16, 16);
        ctx.fillStyle = 'rgba(28, 22, 16, 0.22)';
        ctx.fillRect(d.x + 11, d.y + 15, d.w - 22, 2);
      } else {
        ctx.fillRect(d.x + 8, d.y + 8, 16, d.h - 16);
        ctx.strokeRect(d.x + 8, d.y + 8, 16, d.h - 16);
        ctx.fillStyle = 'rgba(28, 22, 16, 0.22)';
        ctx.fillRect(d.x + 15, d.y + 11, 2, d.h - 22);
      }
      ctx.strokeStyle = '#121412';
      ctx.lineWidth = 2;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'shelf': {
      // Detailed weathered dark-timber supply shelf with recessed bays, tins, bottles & stacked binders
      castShadow(ctx, d.x, d.y, d.w, d.h, 6, 0.45);
      const vertical = d.h > d.w;
      const len = vertical ? d.h : d.w;
      const depth = vertical ? d.w : d.h;
      ctx.save();
      ctx.translate(d.x + d.w * 0.5, d.y + d.h * 0.5);
      if (vertical) ctx.rotate(Math.PI / 2);
      const hx = len * 0.5;
      const hy = depth * 0.5;

      // Dark wooden carcass + recessed interior shadow
      ctx.fillStyle = '#382a1d';
      ctx.fillRect(-hx, -hy, len, depth);
      ctx.fillStyle = '#1d1610';
      ctx.fillRect(-hx + 3, -hy + 3, len - 6, depth - 6);
      // Top-left timber rim highlight
      ctx.fillStyle = 'rgba(196, 166, 126, 0.2)';
      ctx.fillRect(-hx + 2, -hy + 1.5, len - 4, 2);

      // Partitioned shelf bays populated with realistic survival clutter
      const bayW = 26;
      const bays = Math.max(2, Math.floor((len - 6) / bayW));
      const actualBayW = (len - 6) / bays;
      for (let i = 0; i < bays; i++) {
        const bx = -hx + 3 + i * actualBayW;
        // Shelf timber divider post
        if (i > 0) {
          ctx.fillStyle = '#473626';
          ctx.fillRect(bx - 1.5, -hy + 2, 3, depth - 4);
        }
        const hSeed = hash2(Math.round(d.x + i * 19), Math.round(d.y + i * 7), 301);
        if (hSeed < 0.34) {
          // Cylindrical steel supply tins / canned rations
          ctx.fillStyle = '#6b7268';
          ctx.beginPath();
          ctx.arc(bx + 7, 0, Math.min(4.5, hy - 4), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#141614';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#8b4235';
          ctx.beginPath();
          ctx.arc(bx + 17, -1, Math.min(4.2, hy - 4.2), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(230, 232, 224, 0.35)';
          ctx.fillRect(bx + 5.5, -2.5, 2.5, 1.5);
        } else if (hSeed < 0.68) {
          // Stacked manila folders & dark bound ledger
          ctx.fillStyle = '#9b8d6f';
          ctx.fillRect(bx + 4, -hy + 4.5, Math.min(17, actualBayW - 8), depth - 9);
          ctx.strokeStyle = '#1b1712';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + 4, -hy + 4.5, Math.min(17, actualBayW - 8), depth - 9);
          ctx.fillStyle = '#3a4b52';
          ctx.fillRect(bx + 7, -hy + 6, Math.min(11, actualBayW - 12), depth - 12);
          ctx.fillStyle = 'rgba(220, 214, 198, 0.25)';
          ctx.fillRect(bx + 8, -hy + 7, Math.min(9, actualBayW - 14), 1.5);
        } else {
          // Glass bottles + folded cloth bandage pack
          ctx.fillStyle = '#4e7568';
          ctx.beginPath();
          ctx.arc(bx + 6.5, -1.5, Math.min(3.6, hy - 4.5), 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#b9ddd2';
          ctx.fillRect(bx + 5.5, -3, 1.8, 1.8);
          ctx.fillStyle = '#b7b2a2';
          ctx.fillRect(bx + 12, -hy + 4.5, Math.min(10, actualBayW - 15), depth - 9);
          ctx.strokeStyle = '#23201b';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + 12, -hy + 4.5, Math.min(10, actualBayW - 15), depth - 9);
        }
      }

      // Crisp dark ink outer contour
      ctx.strokeStyle = '#121412';
      ctx.lineWidth = 1.9;
      ctx.strokeRect(-hx, -hy, len, depth);
      ctx.restore();
      break;
    }
    case 'desk': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 7, 0.46);
      ctx.fillStyle = '#473422';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      // Wood grain seams + top-left bevel highlight + bottom-right shade
      ctx.fillStyle = 'rgba(20, 12, 6, 0.34)';
      ctx.fillRect(d.x + 2, d.y + d.h * 0.44, d.w - 4, 1.3);
      ctx.fillRect(d.x + 2, d.y + d.h * 0.72, d.w - 4, 1.1);
      ctx.fillStyle = 'rgba(205, 174, 134, 0.18)';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, 2.5);
      ctx.fillStyle = 'rgba(10, 8, 6, 0.32)';
      ctx.fillRect(d.x + 2, d.y + d.h - 4, d.w - 4, 2.5);
      drawDeskClutter(ctx, d);

      ctx.strokeStyle = '#121412';
      ctx.lineWidth = 2;
      ctx.strokeRect(d.x, d.y, d.w, d.h);

      // Tucked swivel chair with caster wheel legs & curved backrest
      const cx = d.chair === 'e' ? d.x + d.w + 13 : d.chair === 'w' ? d.x - 13 : d.x + d.w / 2;
      const cy = d.chair === 's' ? d.y + d.h + 13 : d.chair === 'n' ? d.y - 13 : d.y + d.h / 2;
      ctx.fillStyle = 'rgba(8, 10, 14, 0.44)';
      ctx.beginPath();
      ctx.arc(cx + 3, cy + 4, 10, 0, Math.PI * 2);
      ctx.fill();
      // 5-spoke base
      ctx.strokeStyle = '#181c20';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let s = 0; s < 5; s++) {
        const a = (s / 5) * Math.PI * 2;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * 11, cy + Math.sin(a) * 11);
      }
      ctx.stroke();
      ctx.fillStyle = '#293038';
      ctx.beginPath();
      ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#101212';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      // Backrest bar facing away from desk
      const bAngle = d.chair === 'e' ? 0 : d.chair === 'w' ? Math.PI : d.chair === 's' ? Math.PI / 2 : -Math.PI / 2;
      ctx.strokeStyle = '#1a2026';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 9.5, bAngle - 0.85, bAngle + 0.85);
      ctx.stroke();
      break;
    }
    case 'lcounter': {
      castShadow(ctx, d.x, d.y, d.w, d.leg, 7, 0.44);
      castShadow(ctx, d.x, d.y, d.leg, d.h, 7, 0.44);
      ctx.fillStyle = '#4a3d31';
      ctx.fillRect(d.x, d.y, d.w, d.leg);
      ctx.fillRect(d.x, d.y, d.leg, d.h);
      // Scuffed stone countertop with directional bevel
      ctx.fillStyle = '#7b766c';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, d.leg - 4);
      ctx.fillRect(d.x + 2, d.y + 2, d.leg - 4, d.h - 4);
      ctx.fillStyle = 'rgba(225, 220, 205, 0.18)';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, 2.2);
      ctx.fillRect(d.x + 2, d.y + 2, 2.2, d.h - 4);
      // Recessed stainless sink basin, drain & chrome faucet
      ctx.fillStyle = '#3f474e';
      ctx.fillRect(d.x + d.w - 29, d.y + 4, 22, d.leg - 8);
      ctx.strokeStyle = '#1a1e22';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(d.x + d.w - 29, d.y + 4, 22, d.leg - 8);
      ctx.fillStyle = '#1e2226';
      ctx.beginPath();
      ctx.arc(d.x + d.w - 18, d.y + d.leg * 0.52, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#aeb6bc';
      ctx.fillRect(d.x + d.w - 19, d.y + 2, 2.5, 6);
      // Cutting board & coffee mug clutter
      ctx.fillStyle = '#6c5136';
      ctx.fillRect(d.x + 5, d.y + d.leg + 12, d.leg - 10, 18);
      ctx.strokeStyle = '#241a10';
      ctx.lineWidth = 1;
      ctx.strokeRect(d.x + 5, d.y + d.leg + 12, d.leg - 10, 18);
      ctx.fillStyle = '#a9a295';
      ctx.beginPath();
      ctx.arc(d.x + 11, d.y + d.h - 14, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#121412';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#362317';
      ctx.beginPath();
      ctx.arc(d.x + 11, d.y + d.h - 14, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#121412';
      ctx.lineWidth = 2;
      ctx.strokeRect(d.x, d.y, d.w, d.leg);
      ctx.strokeRect(d.x, d.y, d.leg, d.h);
      break;
    }
    case 'bunk': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 5, 0.44);
      // Riveted steel cell cot frame
      ctx.fillStyle = '#333b42';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#5e666e';
      ctx.fillRect(d.x + 3, d.y + 3, d.w - 6, d.h - 6);
      // Folded wool prison blanket + crease
      ctx.fillStyle = '#474f56';
      ctx.fillRect(d.x + 3, d.y + d.h * 0.36, d.w - 6, d.h * 0.58);
      ctx.fillStyle = 'rgba(0,0,0,0.26)';
      ctx.fillRect(d.x + 3, d.y + d.h * 0.54, d.w - 6, 3.5);
      // Thin institutional pillow with outline
      ctx.fillStyle = '#9aa0a4';
      ctx.fillRect(d.x + 5, d.y + 5, d.w - 10, 12);
      ctx.strokeStyle = '#252a30';
      ctx.lineWidth = 1;
      ctx.strokeRect(d.x + 5, d.y + 5, d.w - 10, 12);
      // Corner steel posts
      ctx.fillStyle = '#1b2024';
      ctx.fillRect(d.x, d.y, 4, 4);
      ctx.fillRect(d.x + d.w - 4, d.y, 4, 4);
      ctx.fillRect(d.x, d.y + d.h - 4, 4, 4);
      ctx.fillRect(d.x + d.w - 4, d.y + d.h - 4, 4, 4);
      ctx.strokeStyle = '#101316';
      ctx.lineWidth = 1.9;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'rack': {
      // Industrial bolted steel warehouse rack with strapped crates, red jerrycan & coiled hose
      castShadow(ctx, d.x, d.y, d.w, d.h, 6, 0.45);
      const vertical = d.h > d.w;
      const len = vertical ? d.h : d.w;
      const depth = vertical ? d.w : d.h;
      ctx.save();
      ctx.translate(d.x + d.w * 0.5, d.y + d.h * 0.5);
      if (vertical) ctx.rotate(Math.PI / 2);
      const hx = len * 0.5;
      const hy = depth * 0.5;

      // Steel rail bed + perforated slat shadow
      ctx.fillStyle = '#242a30';
      ctx.fillRect(-hx, -hy, len, depth);
      ctx.fillStyle = '#161a1e';
      ctx.fillRect(-hx + 3, -hy + 3, len - 6, depth - 6);
      ctx.fillStyle = 'rgba(176, 188, 196, 0.16)';
      ctx.fillRect(-hx + 2, -hy + 1.5, len - 4, 2);

      const bayW = 34;
      const bays = Math.max(2, Math.floor((len - 6) / bayW));
      const actualBayW = (len - 6) / bays;
      for (let i = 0; i < bays; i++) {
        const bx = -hx + 3 + i * actualBayW;
        if (i > 0) {
          ctx.fillStyle = '#38414a';
          ctx.fillRect(bx - 1.5, -hy + 2, 3, depth - 4);
        }
        const seed = hash2(Math.round(d.x + i * 29), Math.round(d.y + i * 13), 407);
        if (seed < 0.36) {
          // Taped cardboard / timber supply box with cross strapping
          const bw = Math.min(24, actualBayW - 6);
          ctx.fillStyle = '#6f583e';
          ctx.fillRect(bx + 3, -hy + 4, bw, depth - 8);
          ctx.fillStyle = '#9c8360';
          ctx.fillRect(bx + 3, -1.5, bw, 3);
          ctx.strokeStyle = '#151412';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(bx + 3, -hy + 4, bw, depth - 8);
        } else if (seed < 0.68) {
          // Red fuel jerrycan + dark olive ammo tin
          ctx.fillStyle = '#7e2a22';
          ctx.fillRect(bx + 3, -hy + 4, 11, depth - 8);
          ctx.strokeStyle = '#141212';
          ctx.lineWidth = 1.1;
          ctx.strokeRect(bx + 3, -hy + 4, 11, depth - 8);
          ctx.fillStyle = '#b9a362';
          ctx.fillRect(bx + 7, -hy + 5, 3, 2.5);
          ctx.fillStyle = '#3b4a32';
          ctx.fillRect(bx + 16, -hy + 5, Math.min(12, actualBayW - 19), depth - 10);
          ctx.strokeRect(bx + 16, -hy + 5, Math.min(12, actualBayW - 19), depth - 10);
        } else {
          // Coiled industrial cable/hose + metal toolbox
          ctx.strokeStyle = '#4f585e';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(bx + 10, 0, Math.min(6, hy - 4), 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = '#181c20';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(bx + 10, 0, Math.min(3.5, hy - 6), 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#4a5560';
          ctx.fillRect(bx + 19, -hy + 4.5, Math.min(11, actualBayW - 22), depth - 9);
          ctx.strokeStyle = '#121518';
          ctx.strokeRect(bx + 19, -hy + 4.5, Math.min(11, actualBayW - 22), depth - 9);
        }
      }

      // Heavy bolted corner uprights
      ctx.fillStyle = '#4d5863';
      ctx.fillRect(-hx, -hy, 4, 4);
      ctx.fillRect(hx - 4, -hy, 4, 4);
      ctx.fillRect(-hx, hy - 4, 4, 4);
      ctx.fillRect(hx - 4, hy - 4, 4, 4);
      ctx.strokeStyle = '#101214';
      ctx.lineWidth = 2;
      ctx.strokeRect(-hx, -hy, len, depth);
      ctx.restore();
      break;
    }
    case 'seal': {
      ctx.fillStyle = 'rgba(24, 42, 82, 0.34)';
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(156, 128, 68, 0.5)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 4) / 5;
        const px = d.x + Math.cos(a) * d.r * 0.55;
        const py = d.y + Math.sin(a) * d.r * 0.55;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(156, 128, 68, 0.42)';
      ctx.fill();
      break;
    }
    case 'gurney': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 6, 0.44);
      // Exposed corner caster wheels
      ctx.fillStyle = '#1a1e20';
      ctx.fillRect(d.x - 2, d.y + 4, 3, 6);
      ctx.fillRect(d.x + d.w - 1, d.y + 4, 3, 6);
      ctx.fillRect(d.x - 2, d.y + d.h - 10, 3, 6);
      ctx.fillRect(d.x + d.w - 1, d.y + d.h - 10, 3, 6);
      // Weathered steel frame + rails
      ctx.fillStyle = '#4e585a';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      // Stained pale mint-grey mattress pad + top-left bevel
      ctx.fillStyle = '#9aa39c';
      ctx.fillRect(d.x + 4, d.y + 4, d.w - 8, d.h - 8);
      ctx.fillStyle = 'rgba(225, 232, 224, 0.22)';
      ctx.fillRect(d.x + 4, d.y + 4, d.w - 8, 2.5);
      // Wrinkled sheet fold + dried rust/blood blotch on sheet
      ctx.fillStyle = 'rgba(30, 36, 34, 0.2)';
      ctx.beginPath();
      ctx.moveTo(d.x + 4, d.y + d.h * 0.36);
      ctx.quadraticCurveTo(d.x + d.w * 0.5, d.y + d.h * 0.44, d.x + d.w - 4, d.y + d.h * 0.38);
      ctx.lineTo(d.x + d.w - 4, d.y + d.h * 0.43);
      ctx.lineTo(d.x + 4, d.y + d.h * 0.41);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(78, 36, 28, 0.28)';
      ctx.beginPath();
      ctx.ellipse(d.x + d.w * 0.52, d.y + d.h * 0.58, d.w * 0.28, d.h * 0.18, 0.25, 0, Math.PI * 2);
      ctx.fill();
      // Pillow at head end with head-indent crease
      ctx.fillStyle = '#b9beb6';
      ctx.strokeStyle = '#3a4240';
      ctx.lineWidth = 1;
      if (d.h >= d.w) {
        ctx.fillRect(d.x + 7, d.y + 7, d.w - 14, 15);
        ctx.strokeRect(d.x + 7, d.y + 7, d.w - 14, 15);
      } else {
        ctx.fillRect(d.x + 7, d.y + 7, 15, d.h - 14);
        ctx.strokeRect(d.x + 7, d.y + 7, 15, d.h - 14);
      }
      // Side guardrails + crisp dark ink outline
      ctx.strokeStyle = '#121616';
      ctx.lineWidth = 2;
      ctx.strokeRect(d.x + 1, d.y + 1, d.w - 2, d.h - 2);
      ctx.strokeStyle = '#8b9799';
      ctx.lineWidth = 1.6;
      if (d.h >= d.w) {
        ctx.beginPath();
        ctx.moveTo(d.x + 2, d.y + 14);
        ctx.lineTo(d.x + 2, d.y + d.h - 14);
        ctx.moveTo(d.x + d.w - 2, d.y + 14);
        ctx.lineTo(d.x + d.w - 2, d.y + d.h - 14);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(d.x + 14, d.y + 2);
        ctx.lineTo(d.x + d.w - 14, d.y + 2);
        ctx.moveTo(d.x + 14, d.y + d.h - 2);
        ctx.lineTo(d.x + d.w - 14, d.y + d.h - 2);
        ctx.stroke();
      }
      break;
    }
    case 'curtain': {
      // Exam privacy curtain track + rumpled faded teal pleats
      ctx.fillStyle = 'rgba(8, 12, 12, 0.34)';
      ctx.fillRect(d.x + 3, d.y + 3, d.w, d.h);
      ctx.fillStyle = '#4c6560';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.strokeStyle = '#253532';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      // Gathered cloth pleat ripples
      ctx.fillStyle = 'rgba(182, 204, 196, 0.22)';
      const vertical = d.h >= d.w;
      const count = Math.max(3, Math.floor((vertical ? d.h : d.w) / 14));
      for (let i = 0; i < count; i++) {
        if (vertical) ctx.fillRect(d.x + 2, d.y + 4 + i * 14, d.w - 4, 5);
        else ctx.fillRect(d.x + 4 + i * 14, d.y + 2, 5, d.h - 4);
      }
      break;
    }
    case 'grate': {
      // Rusted institutional floor drainage grate + damp dark stain ring
      ctx.fillStyle = 'rgba(18, 22, 20, 0.28)';
      ctx.fillRect(d.x - 5, d.y - 5, d.w + 10, d.h + 10);
      ctx.fillStyle = '#181c1c';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.strokeStyle = '#5a4332';
      ctx.lineWidth = 3;
      ctx.strokeRect(d.x + 1.5, d.y + 1.5, d.w - 3, d.h - 3);
      ctx.fillStyle = '#3c342e';
      for (let gx = d.x + 6; gx < d.x + d.w - 4; gx += 7) {
        ctx.fillRect(gx, d.y + 3, 3, d.h - 6);
      }
      ctx.fillStyle = '#4f3a2b';
      ctx.fillRect(d.x + 3, d.y + d.h * 0.5 - 1.5, d.w - 6, 3);
      break;
    }
    case 'iv_stand': {
      // Standing or tipped chrome IV pole with spilled fluid puddle
      if (d.tipped) {
        ctx.fillStyle = 'rgba(128, 168, 162, 0.22)';
        ctx.beginPath();
        ctx.ellipse(d.x + 14, d.y + 8, 16, 10, 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(8, 10, 12, 0.4)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(d.x - 10, d.y + 3);
        ctx.lineTo(d.x + 18, d.y + 11);
        ctx.stroke();
        ctx.strokeStyle = '#8d999e';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(d.x - 12, d.y);
        ctx.lineTo(d.x + 16, d.y + 8);
        ctx.stroke();
        ctx.fillStyle = '#b4c6c4';
        ctx.fillRect(d.x + 12, d.y + 5, 7, 5);
      } else {
        ctx.fillStyle = 'rgba(8, 10, 12, 0.42)';
        ctx.beginPath();
        ctx.arc(d.x + 2, d.y + 3, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#687478';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(d.x - 7, d.y);
        ctx.lineTo(d.x + 7, d.y);
        ctx.moveTo(d.x, d.y - 7);
        ctx.lineTo(d.x, d.y + 7);
        ctx.stroke();
        ctx.fillStyle = '#c4d2d0';
        ctx.beginPath();
        ctx.arc(d.x, d.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }
}

export function dressingBounds(d: Dressing): View {
  if (d.kind === 'seal') return { x: d.x - d.r, y: d.y - d.r, w: d.r * 2, h: d.r * 2 };
  if (d.kind === 'iv_stand') return { x: d.x - 24, y: d.y - 24, w: 56, h: 48 };
  return { x: d.x - 20, y: d.y - 20, w: d.w + 40, h: d.h + 40 };
}

// ------------------------------------------------------------------ Low cover

function drawVehicle(ctx: CanvasRenderingContext2D, c: MapDef['lowCover'][number]): void {
  const horizontal = c.w > c.h;
  const L = c.angle === undefined ? Math.max(c.w, c.h) : 132;
  const W = c.angle === undefined ? Math.min(c.w, c.h) : 62;
  const flip = hash2(Math.round(c.x), Math.round(c.y), 91) > 0.5;
  const isCruiser = c.kind === 'cruiser';

  // Deep grounded cast shadow
  ctx.fillStyle = 'rgba(6, 8, 12, 0.48)';
  ctx.beginPath();
  ctx.roundRect(c.x + 8, c.y + 10, c.w, c.h, 10);
  ctx.fill();

  ctx.save();
  ctx.translate(c.x + c.w / 2, c.y + c.h / 2);
  ctx.rotate(c.angle ?? (horizontal ? 0 : Math.PI / 2));
  if (flip) ctx.rotate(Math.PI);
  const hx = L / 2;
  const hy = W / 2;

  // Body with muted dusty paint wash
  ctx.fillStyle = c.color ?? '#46525e';
  ctx.beginPath();
  ctx.roundRect(-hx, -hy, L, W, 9);
  ctx.fill();
  ctx.fillStyle = 'rgba(16, 18, 20, 0.3)';
  ctx.beginPath();
  ctx.roundRect(-hx, -hy, L, W, 9);
  ctx.fill();

  if (isCruiser) {
    // Weathered off-white police doors
    ctx.fillStyle = '#aeb4bc';
    ctx.fillRect(-hx * 0.42, -hy, hx * 0.92, W);
  }

  // Front & rear dark rubber bumpers
  ctx.fillStyle = '#181c20';
  ctx.fillRect(hx - 4, -hy + 4, 4, W - 8);
  ctx.fillRect(-hx, -hy + 4, 4, W - 8);

  // Side mirrors
  ctx.fillStyle = '#171c22';
  ctx.fillRect(hx * 0.3, -hy - 4, 7, 5);
  ctx.fillRect(hx * 0.3, hy - 1, 7, 5);

  // Hood / trunk V-creases & panel seams
  ctx.strokeStyle = 'rgba(14, 16, 20, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(hx * 0.46, -hy + 7);
  ctx.lineTo(hx - 6, -hy + 12);
  ctx.moveTo(hx * 0.46, hy - 7);
  ctx.lineTo(hx - 6, hy - 12);
  ctx.stroke();
  ctx.fillStyle = 'rgba(210, 215, 220, 0.1)';
  ctx.fillRect(hx * 0.55, -hy + 4, hx * 0.36, 3);
  ctx.fillRect(-hx * 0.93, -hy + 4, hx * 0.28, 3);

  if (c.kind === 'van') {
    // Boxy ribbed cargo roof, split rear doors, cab windshield + wipers, headlights & buckled corner
    ctx.fillStyle = '#766d54';
    ctx.fillRect(-hx + 5, -hy + 3, L * 0.68, W - 6);
    // Roof stiffening ribs
    ctx.fillStyle = 'rgba(20, 22, 18, 0.25)';
    for (let rx = -hx + 16; rx < -hx + L * 0.65; rx += 16) {
      ctx.fillRect(rx, -hy + 5, 2.5, W - 10);
    }
    ctx.strokeStyle = '#181a16';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(-hx + 5, -hy + 3, L * 0.68, W - 6);
    // Cab windshield with diagonal glare & wipers
    ctx.fillStyle = '#1c252c';
    ctx.fillRect(hx * 0.44, -hy + 7, 13, W - 14);
    ctx.strokeStyle = 'rgba(175, 205, 220, 0.28)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(hx * 0.48, -hy + 10);
    ctx.lineTo(hx * 0.54, -hy + 22);
    ctx.stroke();
    ctx.strokeStyle = '#0e1114';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(hx * 0.55, -hy + 10);
    ctx.lineTo(hx * 0.48, -hy + 18);
    ctx.moveTo(hx * 0.55, 2);
    ctx.lineTo(hx * 0.48, 11);
    ctx.stroke();
    // Buckled front fender dent
    ctx.fillStyle = '#4a3b2c';
    ctx.beginPath();
    ctx.moveTo(hx - 18, hy);
    ctx.lineTo(hx, hy - 7);
    ctx.lineTo(hx - 9, hy - 20);
    ctx.closePath();
    ctx.fill();
    // Headlights, taillights & dark ink outline
    ctx.fillStyle = '#d6c89a';
    ctx.fillRect(hx - 4, -hy + 5, 3, 7);
    ctx.fillRect(hx - 4, hy - 12, 3, 7);
    ctx.fillStyle = '#991b1b';
    ctx.fillRect(-hx + 1, -hy + 5, 3, 7);
    ctx.fillRect(-hx + 1, hy - 12, 3, 7);
    ctx.strokeStyle = '#101212';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-hx + 1, -hy + 1, L - 2, W - 2, 8);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Cabin glass
  ctx.fillStyle = '#1a222a';
  ctx.beginPath();
  ctx.moveTo(hx * 0.42, -hy + 5);
  ctx.lineTo(hx * 0.18, -hy + 7);
  ctx.lineTo(-hx * 0.5, -hy + 7);
  ctx.lineTo(-hx * 0.66, -hy + 6);
  ctx.lineTo(-hx * 0.66, hy - 6);
  ctx.lineTo(-hx * 0.5, hy - 7);
  ctx.lineTo(hx * 0.18, hy - 7);
  ctx.lineTo(hx * 0.42, hy - 5);
  ctx.closePath();
  ctx.fill();

  // Subtle diagonal windshield reflection streaks
  ctx.strokeStyle = 'rgba(175, 200, 220, 0.24)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(hx * 0.36, -hy + 10);
  ctx.lineTo(hx * 0.22, -hy + 22);
  ctx.moveTo(hx * 0.34, 2);
  ctx.lineTo(hx * 0.22, 14);
  ctx.stroke();

  // Windshield wiper blades
  ctx.strokeStyle = '#0c0f12';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(hx * 0.4, -hy + 9);
  ctx.lineTo(hx * 0.29, -hy + 20);
  ctx.moveTo(hx * 0.4, 1);
  ctx.lineTo(hx * 0.29, 13);
  ctx.stroke();

  // Roof panel
  ctx.fillStyle = isCruiser ? '#11161d' : (c.color ?? '#46525e');
  ctx.beginPath();
  ctx.roundRect(-hx * 0.44, -hy + 8, hx * 0.62, W - 16, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(10, 12, 16, 0.28)';
  ctx.beginPath();
  ctx.roundRect(-hx * 0.44, -hy + 8, hx * 0.62, W - 16, 4);
  ctx.fill();

  // Roof bevel
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.fillRect(-hx * 0.42, -hy + 9, hx * 0.58, 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
  ctx.fillRect(-hx * 0.42, hy - 11, hx * 0.58, 2.5);

  if (isCruiser) {
    // Cruiser red/blue lightbar with dark steel center speaker housing
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(-hx * 0.2, -hy + 9, 8, hy - 12);
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(-hx * 0.2, 3, 8, hy - 12);
    ctx.fillStyle = '#252a30';
    ctx.fillRect(-hx * 0.21, -3, 9, 6);
    ctx.strokeStyle = '#0d1014';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-hx * 0.2, -hy + 9, 8, W - 18);
  } else if (hash2(Math.round(c.x), Math.round(c.y), 93) > 0.45) {
    // Low-profile roof rack crossbars on civilian station wagons/SUVs
    ctx.fillStyle = '#1b2024';
    ctx.fillRect(-hx * 0.36, -hy + 10, hx * 0.46, 2.2);
    ctx.fillRect(-hx * 0.36, hy - 12.2, hx * 0.46, 2.2);
    ctx.fillRect(-hx * 0.28, -hy + 10, 2.5, W - 20);
    ctx.fillRect(hx * 0.02, -hy + 10, 2.5, W - 20);
  }

  // Headlights & taillights with dark bezel trim
  ctx.fillStyle = '#d6c89a';
  ctx.fillRect(hx - 4, -hy + 5, 3, 8);
  ctx.fillRect(hx - 4, hy - 13, 3, 8);
  ctx.fillStyle = '#991b1b';
  ctx.fillRect(-hx + 1, -hy + 5, 3, 8);
  ctx.fillRect(-hx + 1, hy - 13, 3, 8);

  // Heavy dark outline matching sprite line weight
  ctx.strokeStyle = '#0d1014';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-hx + 1, -hy + 1, L - 2, W - 2, 8);
  ctx.stroke();
  ctx.restore();
}

function drawLowCover(
  ctx: CanvasRenderingContext2D,
  c: MapDef['lowCover'][number],
  precinct: boolean,
  mapId: MapId
): void {
  if (c.kind === 'car' || c.kind === 'cruiser' || c.kind === 'van') {
    drawVehicle(ctx, c);
    return;
  }
  if (c.kind === 'generator') {
    // Only the static plinth and cable run are baked; the live machine is drawn per frame.
    ctx.fillStyle = 'rgba(8, 10, 12, 0.34)';
    ctx.fillRect(c.x - 6, c.y - 6, c.w + 12, c.h + 12);
    ctx.fillStyle = '#3d403c';
    ctx.fillRect(c.x - 4, c.y - 4, c.w + 8, c.h + 8);
    ctx.strokeStyle = '#1a1c1a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(c.x - 4, c.y - 4, c.w + 8, c.h + 8);
    ctx.strokeStyle = '#151715';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(c.x + c.w + 4, c.y + c.h * 0.7);
    ctx.quadraticCurveTo(c.x + c.w + 30, c.y + c.h + 4, c.x + c.w + 18, c.y + c.h + 26);
    ctx.stroke();
    return;
  }
  const painted = COVER_SPRITES[mapId]?.[`${c.x},${c.y}`];
  if (painted && drawPropSprite(ctx, painted.sprite, c.x, c.y, c.w, c.h, painted.back, false, 0.46)) return;
  castShadow(ctx, c.x, c.y, c.w, c.h, 8, 0.44);
  if (c.kind === 'counter') {
    ctx.fillStyle = precinct ? '#2c3540' : '#4a3a29';
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.fillStyle = precinct ? '#545f6b' : '#7a6c58';
    ctx.fillRect(c.x + 3, c.y + 4, c.w - 6, c.h - 12);
    ctx.fillStyle = 'rgba(220, 215, 200, 0.14)';
    ctx.fillRect(c.x + 3, c.y + 3, c.w - 6, 2);
    // Clutter: radio/terminal & weathered papers
    ctx.fillStyle = '#161b22';
    ctx.fillRect(c.x + c.w * 0.62, c.y + 7, 15, 10);
    ctx.fillStyle = '#a8a295';
    ctx.fillRect(c.x + 10, c.y + 8, 12, 8);
    ctx.fillStyle = '#202424';
    for (let x = c.x + 34; x < c.x + c.w - 3; x += 34) ctx.fillRect(x, c.y + c.h - 8, 1, 6);
    ctx.strokeStyle = '#12161b';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
  } else {
    // Weathered dark oak cover crate with cross braces & iron corner brackets
    ctx.fillStyle = '#5e4529';
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.strokeStyle = 'rgba(24, 16, 8, 0.68)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 1; i < 5; i++) {
      ctx.moveTo(c.x + 4, c.y + (c.h * i) / 5);
      ctx.lineTo(c.x + c.w - 4, c.y + (c.h * i) / 5);
    }
    ctx.stroke();
    ctx.strokeStyle = '#3d2b18';
    ctx.lineWidth = 5;
    ctx.strokeRect(c.x + 3, c.y + 3, c.w - 6, c.h - 6);
    ctx.beginPath();
    ctx.moveTo(c.x + 6, c.y + 6);
    ctx.lineTo(c.x + c.w - 6, c.y + c.h - 6);
    ctx.stroke();
    // Iron corner plates + nail heads
    ctx.fillStyle = '#2b3036';
    for (const [px, py] of [
      [2, 2],
      [c.w - 10, 2],
      [2, c.h - 10],
      [c.w - 10, c.h - 10],
    ]) {
      ctx.fillRect(c.x + px, c.y + py, 8, 8);
    }
    ctx.fillStyle = '#9ca3af';
    for (const [px, py] of [
      [5, 5],
      [c.w - 7, 5],
      [5, c.h - 7],
      [c.w - 7, c.h - 7],
    ]) {
      ctx.fillRect(c.x + px, c.y + py, 2, 2);
    }
    ctx.strokeStyle = '#18110a';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
  }
}

// ------------------------------------------------------------------ Compose

function drawSupplyStations(ctx: CanvasRenderingContext2D, map: MapDef, v: View): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 9.5px monospace';
  for (const st of map.supplyStations) {
    if (!overlaps(st.x - 28, st.y - 18, 62, 49, v)) continue;
    const scale = st.kind === 'medkit' ? 0.76 : st.kind === 'ammo' ? 0.8 : 0.86;
    ctx.save();
    ctx.translate(st.x, st.y);
    ctx.scale(scale, scale);
    ctx.translate(-st.x, -st.y);
    const isAmmo = st.kind === 'ammo';
    // Grounded cast shadow
    ctx.fillStyle = 'rgba(6, 8, 12, 0.48)';
    ctx.fillRect(st.x - 24, st.y - 14, 58, 38);

    if (isAmmo) {
      // Heavy dark timber & steel ammo workbench
      ctx.fillStyle = '#2d241b';
      ctx.fillRect(st.x - 28, st.y - 18, 56, 36);
      // Dark timber tabletop planks + steel rim
      ctx.fillStyle = '#473728';
      ctx.fillRect(st.x - 25, st.y - 15, 50, 30);
      ctx.fillStyle = 'rgba(18, 12, 8, 0.45)';
      ctx.fillRect(st.x - 25, st.y - 5, 50, 1.4);
      ctx.fillRect(st.x - 25, st.y + 5, 50, 1.4);
      // Olive-drab metal ammo tins with lid clasps
      ctx.fillStyle = '#3b4a2b';
      ctx.fillRect(st.x - 22, st.y - 12, 18, 13);
      ctx.strokeStyle = '#141a0e';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(st.x - 22, st.y - 12, 18, 13);
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(st.x - 15, st.y - 1, 4, 2);

      ctx.fillStyle = '#354326';
      ctx.fillRect(st.x - 1, st.y - 12, 17, 13);
      ctx.strokeRect(st.x - 1, st.y - 12, 17, 13);
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(st.x + 6, st.y - 1, 4, 2);

      // Brass shell box & clipped rifle magazines
      ctx.fillStyle = '#8b6928';
      ctx.fillRect(st.x - 21, st.y + 4, 15, 8);
      ctx.fillStyle = '#eab308';
      for (let i = 0; i < 4; i++) ctx.fillRect(st.x - 19 + i * 3.4, st.y + 6, 2, 4);
      ctx.fillStyle = '#1f242a';
      ctx.fillRect(st.x + 1, st.y + 4, 14, 4);
      ctx.fillRect(st.x + 3, st.y + 9, 14, 4);

      // Iron corner bolts & outer frame
      ctx.strokeStyle = '#101317';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(st.x - 28, st.y - 18, 56, 36);
      ctx.fillStyle = '#6b7280';
      for (const [bx, by] of [
        [-26, -16],
        [24, -16],
        [-26, 14],
        [24, 14],
      ]) {
        ctx.fillRect(st.x + bx, st.y + by, 2, 2);
      }
      // Subtle warm stenciled tag on dark metal plate
      ctx.fillStyle = 'rgba(18, 22, 26, 0.85)';
      ctx.fillRect(st.x - 18, st.y + 20, 36, 11);
      ctx.fillStyle = '#d99a2b';
      ctx.fillText('AMMO', st.x, st.y + 25.5);
    } else if (st.kind === 'medkit') {
      // Battered white/steel field medical trunk
      ctx.fillStyle = '#2d333a';
      ctx.fillRect(st.x - 27, st.y - 17, 54, 34);
      ctx.fillStyle = '#b9beb8';
      ctx.fillRect(st.x - 24, st.y - 14, 48, 28);
      // Subtle wear grime wash over painted trunk lid
      ctx.fillStyle = 'rgba(42, 46, 44, 0.16)';
      ctx.fillRect(st.x - 24, st.y + 2, 48, 12);
      // Dark latch straps across trunk
      ctx.fillStyle = '#272c32';
      ctx.fillRect(st.x - 18, st.y - 15, 5, 30);
      ctx.fillRect(st.x + 13, st.y - 15, 5, 30);
      // Worn red-cross emblem in center
      ctx.fillStyle = '#a82222';
      ctx.fillRect(st.x - 3, st.y - 8, 6, 16);
      ctx.fillRect(st.x - 8, st.y - 3, 16, 6);
      // Rolled white gauze bandages tucked beside trunk
      ctx.fillStyle = '#d6d3c8';
      ctx.beginPath();
      ctx.arc(st.x - 21, st.y + 7, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4c9d76';
      ctx.beginPath();
      ctx.arc(st.x + 21, st.y - 10, 2.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#11151a';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(st.x - 27, st.y - 17, 54, 34);

      ctx.fillStyle = 'rgba(18, 22, 26, 0.85)';
      ctx.fillRect(st.x - 16, st.y + 19, 32, 11);
      ctx.fillStyle = '#4ade80';
      ctx.fillText('MED', st.x, st.y + 24.5);
    } else if (st.kind === 'workbench') {
      // Heavy bolted fabrication workbench with vise, schematic & wrench
      ctx.fillStyle = '#25292c';
      ctx.fillRect(st.x - 30, st.y - 18, 60, 36);
      ctx.fillStyle = '#4e3c2a';
      ctx.fillRect(st.x - 27, st.y - 15, 54, 30);
      // Blueprint sheet on bench
      ctx.fillStyle = '#2c4a60';
      ctx.fillRect(st.x - 22, st.y - 11, 24, 18);
      ctx.strokeStyle = 'rgba(198, 224, 240, 0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(st.x - 19, st.y - 8, 18, 12);
      // Steel bench vise + tools
      ctx.fillStyle = '#64748b';
      ctx.fillRect(st.x + 8, st.y - 12, 14, 10);
      ctx.fillStyle = '#b8893a';
      ctx.fillRect(st.x + 7, st.y + 3, 16, 4);
      ctx.strokeStyle = '#0f1316';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(st.x - 30, st.y - 18, 60, 36);
      ctx.fillStyle = 'rgba(18, 22, 26, 0.88)';
      ctx.fillRect(st.x - 22, st.y + 20, 44, 11);
      ctx.fillStyle = '#eab308';
      ctx.fillText('BENCH', st.x, st.y + 25.5);
    } else if (st.kind === 'armory') {
      // Steel weapon rack with dark rifle silhouettes
      ctx.fillStyle = '#22282d';
      ctx.fillRect(st.x - 28, st.y - 17, 56, 34);
      ctx.fillStyle = '#363f46';
      ctx.fillRect(st.x - 25, st.y - 14, 50, 28);
      ctx.fillStyle = '#14171a';
      ctx.fillRect(st.x - 21, st.y - 9, 42, 4);
      ctx.fillRect(st.x - 19, st.y + 1, 38, 4);
      ctx.fillStyle = '#785633';
      ctx.fillRect(st.x - 21, st.y - 9, 10, 4);
      ctx.fillRect(st.x - 19, st.y + 1, 9, 4);
      ctx.strokeStyle = '#0d1014';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(st.x - 28, st.y - 17, 56, 34);
      ctx.fillStyle = 'rgba(18, 22, 26, 0.88)';
      ctx.fillRect(st.x - 19, st.y + 19, 38, 11);
      ctx.fillStyle = '#f59e0b';
      ctx.fillText('ARMS', st.x, st.y + 24.5);
    } else {
      // Tactical ordnance crate (Frag grenades)
      ctx.fillStyle = '#2b3324';
      ctx.fillRect(st.x - 26, st.y - 16, 52, 32);
      ctx.fillStyle = '#3e4a32';
      ctx.fillRect(st.x - 23, st.y - 13, 46, 26);
      ctx.fillStyle = '#eab308';
      ctx.fillRect(st.x - 23, st.y - 2, 46, 4);
      ctx.fillStyle = '#181e14';
      ctx.fillRect(st.x - 14, st.y - 10, 6, 20);
      ctx.fillRect(st.x + 8, st.y - 10, 6, 20);
      ctx.strokeStyle = '#0f140d';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(st.x - 26, st.y - 16, 52, 32);
      ctx.fillStyle = 'rgba(18, 22, 26, 0.88)';
      ctx.fillRect(st.x - 18, st.y + 18, 36, 11);
      ctx.fillStyle = '#fb923c';
      ctx.fillText('ORD', st.x, st.y + 23.5);
    }
    ctx.restore();
  }
}

function renderStaticWorldToContext(
  ctx: CanvasRenderingContext2D,
  map: MapDef,
  vx: number,
  vy: number,
  vw: number,
  vh: number
): void {
  const v: View = { x: vx, y: vy, w: vw, h: vh };
  const precinct = map.id === 'precinct';
  const clinic = map.id === 'clinic';

  // 1. Ground zones (no large compound floor text stencils Ã¢â‚¬â€ diegetic Darkwood look)
  for (const z of map.zones) {
    if (!overlaps(z.x, z.y, z.w, z.h, v)) continue;
    if (z.kind === 'grass') {
      drawGrass(ctx, z, v, precinct || clinic);
    } else if (z.surface === 'dirt') {
      drawDirtTrail(ctx, z, v);
    } else if (z.kind === 'road' || z.kind === 'parking_lot') {
      drawAsphalt(ctx, z, v, z.kind === 'parking_lot');
    } else if (z.kind === 'sidewalk') {
      drawSidewalk(ctx, z, v, precinct || clinic);
    } else if (z.floor === 'wood') {
      drawPlanks(ctx, z.x, z.y, z.w, z.h, v);
    } else {
      const tiled = z.floor === 'tile';
      const base = clinic
        ? (tiled ? '#576560' : '#4a5250')
        : tiled
          ? (precinct ? '#5b6369' : '#61625d')
          : '#525654';
      drawTiles(ctx, z.x, z.y, z.w, z.h, v, base, tiled ? 40 : 36, tiled);
    }
  }

  // 2. Map decals (Precinct cell bars, faded parking lines, tactical stripes)
  if (map.decals) {
    for (const d of map.decals) {
      if (!overlaps(d.x, d.y, d.w, d.h, v)) continue;
      if (d.kind === 'cell_bars') {
        ctx.fillStyle = 'rgba(18, 24, 30, 0.28)';
        ctx.fillRect(d.x, d.y, d.w, d.h);
        const front = d.y < 1400 ? d.y + d.h : d.y;
        ctx.fillStyle = 'rgba(6, 8, 12, 0.36)';
        ctx.fillRect(d.x, front + 3, d.w, 5);
        ctx.strokeStyle = '#1e2630';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(d.x, front);
        ctx.lineTo(d.x + d.w, front);
        for (let px = d.x; px <= d.x + d.w + 1; px += d.w / 3) {
          ctx.moveTo(px, d.y);
          ctx.lineTo(px, d.y + d.h);
        }
        ctx.stroke();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let bx = d.x + 8; bx < d.x + d.w; bx += 10) {
          ctx.moveTo(bx, front - 3);
          ctx.lineTo(bx, front + 3);
        }
        ctx.stroke();
      } else if (d.kind === 'parking_lines') {
        ctx.strokeStyle = 'rgba(182, 148, 62, 0.48)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let px = d.x; px <= d.x + d.w; px += 92) {
          ctx.moveTo(px, d.y);
          ctx.lineTo(px, d.y + d.h);
        }
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + d.w, d.y);
        ctx.stroke();
      } else if (d.kind === 'tactical_stripe') {
        ctx.save();
        ctx.strokeStyle = 'rgba(196, 134, 24, 0.34)';
        ctx.lineWidth = 3;
        ctx.setLineDash([12, 10]);
        ctx.strokeRect(d.x, d.y, d.w, d.h);
        ctx.restore();
      }
    }
  }

  // 3. Interior dressing (flat, non-colliding)
  for (const d of DRESSING[map.id] ?? []) {
    const b = dressingBounds(d);
    if (!overlaps(b.x + COMPOUND_OFFSET.x, b.y + COMPOUND_OFFSET.y, b.w, b.h, v)) continue;
    ctx.save();
    ctx.translate(COMPOUND_OFFSET.x, COMPOUND_OFFSET.y);
    drawDressing(ctx, d, map, COMPOUND_OFFSET.x, COMPOUND_OFFSET.y);
    ctx.restore();
  }

  for (const d of OUTER_DRESSING[map.id]) {
    const b = dressingBounds(d);
    if (overlaps(b.x, b.y, b.w, b.h, v)) drawDressing(ctx, d, map);
  }
  for (const d of FURNITURE[map.id]) {
    const b = dressingBounds(d);
    if (overlaps(b.x, b.y, b.w, b.h, v)) drawDressing(ctx, d, map);
  }
  for (const site of map.zones) {
    if (!site.poi || !site.label || !overlaps(site.x, site.y, site.w, site.h, v)) continue;
    ctx.save();
    ctx.font = '800 13px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const center = site.x + site.w / 2;
    const y = site.y + (site.kind === 'outbuilding_floor' ? 40 : 35);
    const w = ctx.measureText(site.label).width + 18;
    ctx.fillStyle = '#151911d9';
    ctx.fillRect(center - w / 2, y - 10, w, 21);
    ctx.fillStyle = '#a7aa8f';
    ctx.fillText(site.label, center, y);
    ctx.restore();
  }

  drawSupplyStations(ctx, map, v);

  // 4. Distinct compound doorframes & threshold plates
  for (const d of map.doorways) {
    if (!overlaps(d.x - 10, d.y - 10, d.w + 20, d.h + 20, v)) continue;
    const horiz = d.orientation === 'h';
    // Recessed worn steel/timber threshold sill
    ctx.fillStyle = precinct || clinic ? '#40454c' : '#4a3d30';
    ctx.fillRect(d.x, d.y, d.w, d.h);
    // Grip ridges across threshold plate
    ctx.fillStyle = 'rgba(15, 18, 22, 0.45)';
    if (horiz) {
      ctx.fillRect(d.x + 8, d.y + 6, d.w - 16, 2);
      ctx.fillRect(d.x + 8, d.y + d.h - 8, d.w - 16, 2);
    } else {
      ctx.fillRect(d.x + 6, d.y + 8, 2, d.h - 16);
      ctx.fillRect(d.x + d.w - 8, d.y + 8, 2, d.h - 16);
    }
    ctx.strokeStyle = '#181c20';
    ctx.lineWidth = 2;
    ctx.strokeRect(d.x + 1, d.y + 1, d.w - 2, d.h - 2);

    // Heavy wooden/steel doorframe jamb posts on both sides of the choke point
    const jambColor = clinic ? '#3b4846' : precinct ? '#363f4a' : '#5e4228';
    const jambTrim = clinic ? '#6c807c' : precinct ? '#64748b' : '#85603d';
    ctx.fillStyle = jambColor;
    if (horiz) {
      ctx.fillRect(d.x - 4, d.y - 2, 12, d.h + 4);
      ctx.fillRect(d.x + d.w - 8, d.y - 2, 12, d.h + 4);
      ctx.fillStyle = jambTrim;
      ctx.fillRect(d.x - 2, d.y, 8, 3);
      ctx.fillRect(d.x + d.w - 6, d.y, 8, 3);
      ctx.strokeStyle = '#0e1114';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(d.x - 4, d.y - 2, 12, d.h + 4);
      ctx.strokeRect(d.x + d.w - 8, d.y - 2, 12, d.h + 4);
    } else {
      ctx.fillRect(d.x - 2, d.y - 4, d.w + 4, 12);
      ctx.fillRect(d.x - 2, d.y + d.h - 8, d.w + 4, 12);
      ctx.fillStyle = jambTrim;
      ctx.fillRect(d.x, d.y - 2, 3, 8);
      ctx.fillRect(d.x, d.y + d.h - 6, 3, 8);
      ctx.strokeStyle = '#0e1114';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(d.x - 2, d.y - 4, d.w + 4, 12);
      ctx.strokeRect(d.x - 2, d.y + d.h - 8, d.w + 4, 12);
    }
  }

  // 4b. Recessed exterior window jamb caps & subtle floor sill shadows
  for (const win of map.windows ?? []) {
    if (!overlaps(win.x - 12, win.y - 12, win.w + 24, win.h + 24, v)) continue;
    const horiz = win.orientation === 'h';
    // Subtle cast shadow onto interior/exterior floor beside the window ledge
    ctx.fillStyle = 'rgba(8, 10, 14, 0.22)';
    if (horiz) ctx.fillRect(win.x - 2, win.y - 4, win.w + 4, win.h + 10);
    else ctx.fillRect(win.x - 4, win.y - 2, win.w + 10, win.h + 4);
    const jambColor = clinic ? '#34403e' : precinct ? '#313a44' : '#4f3823';
    ctx.fillStyle = jambColor;
    ctx.strokeStyle = '#0e1114';
    ctx.lineWidth = 1.6;
    if (horiz) {
      ctx.fillRect(win.x - 3, win.y - 1, 8, win.h + 2);
      ctx.fillRect(win.x + win.w - 5, win.y - 1, 8, win.h + 2);
      ctx.strokeRect(win.x - 3, win.y - 1, 8, win.h + 2);
      ctx.strokeRect(win.x + win.w - 5, win.y - 1, 8, win.h + 2);
    } else {
      ctx.fillRect(win.x - 1, win.y - 3, win.w + 2, 8);
      ctx.fillRect(win.x - 1, win.y + win.h - 5, win.w + 2, 8);
      ctx.strokeRect(win.x - 1, win.y - 3, win.w + 2, 8);
      ctx.strokeRect(win.x - 1, win.y + win.h - 5, win.w + 2, 8);
    }
  }

  // 5. Heavy room-corner ambient occlusion & crisp dark wall cast shadows
  for (const w of map.walls) {
    if (!overlaps(w.x - 22, w.y - 22, w.w + 48, w.h + 48, v)) continue;
    // Wide outer soft AO band + tight inner contact AO
    ctx.fillStyle = 'rgba(8, 10, 14, 0.14)';
    ctx.fillRect(w.x - 14, w.y - 14, w.w + 28, w.h + 28);
    ctx.fillStyle = 'rgba(8, 10, 14, 0.24)';
    ctx.fillRect(w.x - 6, w.y - 6, w.w + 12, w.h + 12);
    // Directional bottom-right cast shadow
    ctx.fillStyle = 'rgba(6, 8, 12, 0.42)';
    ctx.beginPath();
    ctx.moveTo(w.x + w.w, w.y);
    ctx.lineTo(w.x + w.w + 15, w.y + 17);
    ctx.lineTo(w.x + w.w + 15, w.y + w.h + 17);
    ctx.lineTo(w.x + 15, w.y + w.h + 17);
    ctx.lineTo(w.x, w.y + w.h);
    ctx.lineTo(w.x + w.w, w.y + w.h);
    ctx.closePath();
    ctx.fill();
  }

  // 6. Low cover (cars, cruisers, counters, crates)
  for (const c of map.lowCover) {
    if (!overlaps(c.x, c.y, c.w + 20, c.h + 20, v)) continue;
    drawLowCover(ctx, c, precinct || clinic, map.id);
  }

  // 7. Heavy weathered cutaway walls (dark concrete/plaster cap with cracks & beveled inner rim)
  for (const w of map.walls) {
    if (!overlaps(w.x, w.y, w.w, w.h, v)) continue;
    if (w.kind === 'fence') {
      const horiz = w.w > w.h;
      ctx.fillStyle = 'rgba(15, 20, 21, 0.7)';
      ctx.fillRect(w.x, w.y, w.w, w.h);
      ctx.strokeStyle = '#667071';
      ctx.lineWidth = 1.3;
      ctx.save();
      clipRect(ctx, w.x, w.y, w.w, w.h);
      ctx.beginPath();
      const length = horiz ? w.w : w.h;
      for (let step = -24; step <= length; step += 10) {
        ctx.moveTo(w.x + (horiz ? step : 0), w.y + (horiz ? 0 : step));
        ctx.lineTo(w.x + (horiz ? step + 24 : 24), w.y + (horiz ? 24 : step + 24));
      }
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#353c40';
      for (let step = 2; step < length - 5; step += 74) {
        ctx.fillRect(w.x + (horiz ? step : 4), w.y + (horiz ? 4 : step), horiz ? 6 : 16, horiz ? 16 : 6);
      }
      continue;
    }
    ctx.fillStyle = '#22262b';
    ctx.fillRect(w.x, w.y, w.w, w.h);

    // Subtle weathered plaster/brick courses & hairline cracks along the wall cap
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    if (w.w > w.h) {
      for (let x = w.x + 8; x < w.x + w.w - 6; x += 22) {
        ctx.fillRect(x, w.y + 8, 12, 2);
        if (hash2(x, w.y, 95) > 0.72) {
          ctx.fillStyle = 'rgba(8, 10, 12, 0.55)';
          ctx.fillRect(x + 4, w.y + 4, 2, w.h - 8);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
        }
      }
    } else {
      for (let y = w.y + 8; y < w.y + w.h - 6; y += 22) {
        ctx.fillRect(w.x + 8, y, 2, 12);
        if (hash2(w.x, y, 96) > 0.72) {
          ctx.fillStyle = 'rgba(8, 10, 12, 0.55)';
          ctx.fillRect(w.x + 4, y + 4, w.w - 8, 2);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
        }
      }
    }

    // Beveled inner rim (top-left lit, bottom-right shaded)
    ctx.fillStyle = '#434b54';
    ctx.fillRect(w.x + 2, w.y + 2, Math.max(0, w.w - 4), 3);
    ctx.fillRect(w.x + 2, w.y + 2, 3, Math.max(0, w.h - 4));
    ctx.fillStyle = '#14171c';
    ctx.fillRect(w.x + 2, w.y + w.h - 4, Math.max(0, w.w - 4), 2);
    ctx.fillRect(w.x + w.w - 4, w.y + 2, 2, Math.max(0, w.h - 4));
    ctx.strokeStyle = '#0d1014';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
  }

  // 8. Overgrown Darkwood perimeter: gnarled dead/twisted trees & tangled brush outside lanes
  drawPerimeterFoliage(ctx, map, v);
}

/**
 * Non-colliding gnarled trees and tangled brush clusters placed around outer map margins
 * and street corners (strictly clear of roads, buildings, and doorways).
 */
function drawPerimeterFoliage(ctx: CanvasRenderingContext2D, map: MapDef, v: View): void {
  // Offset wooded banks frame each map and push in farther where lots give way to grass.
  const b = map.compoundBounds;
  const ground = map.zones.filter((z) => z.kind !== 'grass');
  forCells(0, 0, map.width, map.height, v, 106, 96, (cx, cy) => {
    const x = cx + 22 + hash2(cx, cy, 171) * 66;
    const y = cy + 22 + hash2(cx, cy, 172) * 66;
    const r = 23 + hash2(cx, cy, 173) * 28;
    const clearing = map.id === 'safehouse' ? 420 : 645;
    if (x > b.x - clearing && x < b.x + b.w + clearing &&
        y > b.y - clearing && y < b.y + b.h + clearing) return;
    if (map.id === 'precinct' && hash2(cx, cy, 177) < 0.55) return;
    if (x < 32 || y < 32 || x > map.width - 32 || y > map.height - 32) return;
    if (ground.some((z) => overlaps(x - r, y - r, r * 2, r * 2, z, 22))) return;
    if (map.containerSpawns.some((loot) => Math.hypot(loot.x - x, loot.y - y) < r + 60)) return;
    const s = { x, y, r, dead: hash2(cx, cy, 174) < 0.28 };
    if (!overlaps(s.x - s.r - 20, s.y - s.r - 20, s.r * 2 + 40, s.r * 2 + 40, v)) return;

    // Grounded dark tree cast shadow
    ctx.fillStyle = 'rgba(6, 8, 6, 0.44)';
    ctx.beginPath();
    ctx.arc(s.x + 12, s.y + 14, s.r * 0.92, 0, Math.PI * 2);
    ctx.fill();

    if (s.dead) {
      // Twisted dead tree: dark bark trunk + jagged leafless branches
      ctx.strokeStyle = '#181410';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let b = 0; b < 6; b++) {
        const a = (b / 6) * Math.PI * 2 + hash2(s.x, s.y, b) * 0.5;
        const len = s.r * (0.75 + hash2(s.x + b, s.y, 7) * 0.35);
        const mx = s.x + Math.cos(a) * len * 0.55;
        const my = s.y + Math.sin(a) * len * 0.55;
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(mx, my);
        ctx.lineTo(s.x + Math.cos(a + 0.25) * len, s.y + Math.sin(a + 0.25) * len);
      }
      ctx.stroke();

      ctx.strokeStyle = '#3a2f24';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.lineCap = 'butt';

      ctx.fillStyle = '#2b221a';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0e0c0a';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      // Dense gnarled Darkwood pine/thorn canopy (irregular jagged clusters, not a flat circle)
      const layers = [
        { scale: 1.0, fill: '#151c13', stroke: '#0a0e09' },
        { scale: 0.78, fill: '#1f291c', stroke: '#10150e' },
        { scale: 0.52, fill: '#2a3524', stroke: '#171f14' },
      ];
      for (let li = 0; li < layers.length; li++) {
        const layer = layers[li];
        const pts = 10;
        ctx.fillStyle = layer.fill;
        ctx.strokeStyle = layer.stroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < pts; i++) {
          const a = (i / pts) * Math.PI * 2 + li * 0.35;
          const jag = 0.76 + hash2(s.x + i * 5, s.y + li * 13, 88) * 0.42;
          const rr = s.r * layer.scale * jag;
          const px = s.x - li * 2 + Math.cos(a) * rr;
          const py = s.y - li * 2 + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  });
}
