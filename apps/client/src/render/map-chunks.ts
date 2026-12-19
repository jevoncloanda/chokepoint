import type { MapDef, MapId } from '@chokepoint/engine';

export const CHUNK_SIZE = 512;
/**
 * Every chunk is baked with this many pixels of real neighbouring world on each side and drawn
 * overlapping its neighbours, so bilinear filtering at fractional zoom never reveals a seam.
 */
export const CHUNK_BLEED = 2;

export interface BakedMapChunks {
  cols: number;
  rows: number;
  chunkSize: number;
  chunks: HTMLCanvasElement[];
}

/** Deterministic spatial hash in [0, 1). World-space, so every chunk agrees on every texel. */
function hash2(ix: number, iy: number, salt = 0): number {
  let n = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(salt, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Bakes static map geometry into 512x512 (+bleed) offscreen tiles once per map: organic grass,
 * weathered asphalt, concrete sidewalks & curbs, plank/tile floors, cutaway interior dressing,
 * vehicles and walls, all lit from the top-left with bottom-right cast shadows.
 */
export function bakeMapChunks(map: MapDef): BakedMapChunks {
  const cols = Math.ceil(map.width / CHUNK_SIZE);
  const rows = Math.ceil(map.height / CHUNK_SIZE);
  const chunks: HTMLCanvasElement[] = [];
  const size = CHUNK_SIZE + CHUNK_BLEED * 2;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const ox = col * CHUNK_SIZE - CHUNK_BLEED;
        const oy = row * CHUNK_SIZE - CHUNK_BLEED;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, size, size);
        ctx.clip();
        ctx.translate(-ox, -oy);
        renderStaticWorldToContext(ctx, map, ox, oy, size, size);
        ctx.restore();
      }
      chunks.push(canvas);
    }
  }

  return { cols, rows, chunkSize: CHUNK_SIZE, chunks };
}

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(x: number, y: number, w: number, h: number, v: View, pad = 48): boolean {
  return x < v.x + v.w + pad && x + w > v.x - pad && y < v.y + v.h + pad && y + h > v.y - pad;
}

/** Iterate world-aligned grid cells of `step` inside rect ∩ view (+margin). */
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

// ------------------------------------------------------------------ Ground surfaces

function drawGrass(ctx: CanvasRenderingContext2D, z: View, v: View, precinct: boolean): void {
  ctx.fillStyle = precinct ? '#5f6a4e' : '#66704f';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);
  // Large soft olive / sage / dry patches (world-space blobs, no stripes)
  const tones = precinct
    ? ['rgba(84, 96, 66, 0.55)', 'rgba(110, 116, 80, 0.4)', 'rgba(74, 86, 60, 0.5)', 'rgba(124, 120, 86, 0.32)']
    : ['rgba(90, 104, 70, 0.55)', 'rgba(118, 124, 84, 0.42)', 'rgba(78, 92, 62, 0.5)', 'rgba(134, 128, 90, 0.3)'];
  forCells(z.x, z.y, z.w, z.h, v, 96, 120, (cx, cy) => {
    const h = hash2(cx, cy, 11);
    if (h > 0.62) return;
    const r = 40 + hash2(cx, cy, 12) * 70;
    ctx.fillStyle = tones[Math.floor(hash2(cx, cy, 13) * tones.length)];
    ctx.beginPath();
    ctx.ellipse(cx + hash2(cx, cy, 14) * 96, cy + hash2(cx, cy, 15) * 96, r, r * (0.6 + h * 0.6), h * 6, 0, Math.PI * 2);
    ctx.fill();
  });
  // Grass tufts / blades: one batched path per tone keeps the one-time bake cheap.
  const bladeTones = ['rgba(40, 52, 30, 0.45)', 'rgba(150, 156, 104, 0.32)', 'rgba(58, 72, 42, 0.4)'];
  ctx.lineWidth = 1.2;
  for (let tone = 0; tone < bladeTones.length; tone++) {
    ctx.strokeStyle = bladeTones[tone];
    ctx.beginPath();
    forCells(z.x, z.y, z.w, z.h, v, 14, 10, (cx, cy) => {
      const h = hash2(cx, cy, 21);
      if (h > 0.34 || Math.min(2, Math.floor(h / 0.12)) !== tone) return;
      const px = cx + hash2(cx, cy, 22) * 14;
      const py = cy + hash2(cx, cy, 23) * 14;
      ctx.moveTo(px, py);
      ctx.lineTo(px - 1.5 + h * 6, py - 4 - h * 6);
      ctx.moveTo(px + 2, py);
      ctx.lineTo(px + 3 + h * 4, py - 3 - h * 5);
    });
    ctx.stroke();
  }
  // Seeded grit / pebbles
  forCells(z.x, z.y, z.w, z.h, v, 22, 4, (cx, cy) => {
    const h = hash2(cx, cy, 31);
    if (h > 0.08) return;
    ctx.fillStyle = 'rgba(160, 150, 120, 0.35)';
    ctx.fillRect(cx + hash2(cx, cy, 32) * 22, cy + hash2(cx, cy, 33) * 22, 2, 2);
  });
  ctx.restore();
}

function drawAsphalt(ctx: CanvasRenderingContext2D, z: View & { label?: string }, v: View, lot: boolean): void {
  ctx.fillStyle = lot ? '#43474c' : '#46494e';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);
  // Worn lighter patches & dark oil stains
  forCells(z.x, z.y, z.w, z.h, v, 80, 90, (cx, cy) => {
    const h = hash2(cx, cy, 41);
    const px = cx + hash2(cx, cy, 42) * 80;
    const py = cy + hash2(cx, cy, 43) * 80;
    if (h < 0.35) {
      ctx.fillStyle = 'rgba(120, 120, 116, 0.12)';
      ctx.beginPath();
      ctx.ellipse(px, py, 30 + h * 80, 18 + h * 40, h * 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (h < 0.47) {
      ctx.fillStyle = 'rgba(16, 18, 20, 0.22)';
      ctx.beginPath();
      ctx.ellipse(px, py, 10 + h * 18, 7 + h * 12, h * 7, 0, Math.PI * 2);
      ctx.fill();
    } else if (h < 0.55) {
      // Hairline crack
      ctx.strokeStyle = 'rgba(22, 24, 26, 0.5)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      let ax = px;
      let ay = py;
      for (let i = 0; i < 4; i++) {
        ax += (hash2(cx + i, cy, 44) - 0.5) * 40;
        ay += (hash2(cx, cy + i, 45) - 0.5) * 40;
        ctx.lineTo(ax, ay);
      }
      ctx.stroke();
    }
  });
  // Aggregate grit
  forCells(z.x, z.y, z.w, z.h, v, 9, 2, (cx, cy) => {
    const h = hash2(cx, cy, 51);
    if (h > 0.22) return;
    ctx.fillStyle = h < 0.1 ? 'rgba(0, 0, 0, 0.16)' : 'rgba(200, 200, 196, 0.09)';
    ctx.fillRect(cx + hash2(cx, cy, 52) * 9, cy + hash2(cx, cy, 53) * 9, 1.6, 1.6);
  });
  ctx.restore();

  if (!lot) {
    ctx.save();
    ctx.strokeStyle = 'rgba(196, 168, 90, 0.78)';
    ctx.lineWidth = 3;
    ctx.setLineDash([26, 22]);
    ctx.beginPath();
    if (z.w >= z.h) {
      ctx.moveTo(z.x + 12, z.y + z.h * 0.5);
      ctx.lineTo(z.x + z.w - 12, z.y + z.h * 0.5);
    } else {
      ctx.moveTo(z.x + z.w * 0.5, z.y + 12);
      ctx.lineTo(z.x + z.w * 0.5, z.y + z.h - 12);
    }
    ctx.stroke();
    ctx.restore();
  } else if (z.label) {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.16)';
    ctx.font = '700 22px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(z.label, z.x + z.w * 0.5, z.y + z.h - 28);
  }
}

function drawSidewalk(ctx: CanvasRenderingContext2D, z: View, v: View, precinct: boolean): void {
  ctx.fillStyle = precinct ? '#a3a49e' : '#aaa598';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);
  // Per-slab tonal variation + expansion joints (world-aligned 64 grid)
  forCells(z.x, z.y, z.w, z.h, v, 64, 0, (cx, cy) => {
    const h = hash2(cx, cy, 61);
    ctx.fillStyle = h < 0.5 ? `rgba(60, 58, 50, ${(0.02 + h * 0.08).toFixed(3)})` : `rgba(255, 255, 250, ${((h - 0.5) * 0.12).toFixed(3)})`;
    ctx.fillRect(cx, cy, 64, 64);
    if (h > 0.93) {
      ctx.strokeStyle = 'rgba(50, 48, 42, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + 6, cy + hash2(cx, cy, 62) * 64);
      ctx.lineTo(cx + 34, cy + hash2(cx, cy, 63) * 64);
      ctx.lineTo(cx + 60, cy + hash2(cx, cy, 64) * 64);
      ctx.stroke();
    }
  });
  ctx.strokeStyle = 'rgba(60, 58, 52, 0.28)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  forCells(z.x, z.y, z.w, z.h, v, 64, 0, (cx, cy) => {
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 64, cy);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + 64);
  });
  ctx.stroke();
  forCells(z.x, z.y, z.w, z.h, v, 12, 2, (cx, cy) => {
    const h = hash2(cx, cy, 65);
    if (h > 0.12) return;
    ctx.fillStyle = 'rgba(40, 38, 32, 0.12)';
    ctx.fillRect(cx + hash2(cx, cy, 66) * 12, cy + hash2(cx, cy, 67) * 12, 2, 2);
  });
  ctx.restore();
  // Raised concrete curb: light top face + dark gutter line toward the road
  ctx.strokeStyle = '#c8c3b5';
  ctx.lineWidth = 6;
  ctx.strokeRect(z.x + 3, z.y + 3, z.w - 6, z.h - 6);
  ctx.strokeStyle = 'rgba(30, 30, 28, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(z.x + 0.5, z.y + 0.5, z.w - 1, z.h - 1);
}

function drawPlanks(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, v: View, base: string): void {
  ctx.fillStyle = base;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  clipRect(ctx, x, y, w, h);
  const rowH = 22;
  const r0 = Math.floor((Math.max(y, v.y - 30) - y) / rowH);
  const r1 = Math.ceil((Math.min(y + h, v.y + v.h + 30) - y) / rowH);
  for (let r = r0; r < r1; r++) {
    const py = y + r * rowH;
    // Board tone per row segment + staggered butt joints
    let px = x - hash2(r, 0, 71) * 120;
    let seg = 0;
    while (px < x + w) {
      const len = 90 + hash2(r, seg, 72) * 110;
      const t = hash2(r, seg, 73);
      ctx.fillStyle = t < 0.5 ? `rgba(70, 48, 26, ${(0.03 + t * 0.12).toFixed(3)})` : `rgba(255, 236, 205, ${((t - 0.5) * 0.14).toFixed(3)})`;
      ctx.fillRect(px, py, len, rowH);
      ctx.fillStyle = 'rgba(60, 42, 24, 0.35)';
      ctx.fillRect(px, py, 1.2, rowH);
      // Wood grain streaks
      ctx.fillStyle = 'rgba(70, 50, 30, 0.12)';
      ctx.fillRect(px + 8, py + 6 + t * 8, len * 0.6, 1);
      px += len;
      seg += 1;
    }
    ctx.fillStyle = 'rgba(55, 38, 22, 0.42)';
    ctx.fillRect(x, py, w, 1.2);
  }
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
  ctx.fillStyle = base;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  clipRect(ctx, x, y, w, h);
  forCells(x, y, w, h, v, step, 0, (cx, cy) => {
    const i = Math.floor(cx / step) + Math.floor(cy / step);
    const t = hash2(cx, cy, 81);
    if (checker && i % 2 === 0) {
      ctx.fillStyle = 'rgba(30, 36, 44, 0.08)';
      ctx.fillRect(cx, cy, step, step);
    }
    ctx.fillStyle = t < 0.5 ? `rgba(20, 24, 30, ${(t * 0.07).toFixed(3)})` : `rgba(255, 255, 255, ${((t - 0.5) * 0.1).toFixed(3)})`;
    ctx.fillRect(cx, cy, step, step);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(cx + 1, cy + 1, step - 2, 1);
  });
  ctx.strokeStyle = 'rgba(30, 34, 40, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  forCells(x, y, w, h, v, step, 0, (cx, cy) => {
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + step, cy);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + step);
  });
  ctx.stroke();
  ctx.restore();
}

// ------------------------------------------------------------------ Interior dressing (render-only)

type Dressing =
  | { kind: 'rug'; x: number; y: number; w: number; h: number; color: string; trim: string }
  | { kind: 'bed'; x: number; y: number; w: number; h: number; color: string }
  | { kind: 'shelf'; x: number; y: number; w: number; h: number }
  | { kind: 'desk'; x: number; y: number; w: number; h: number; chair: 'n' | 's' | 'e' | 'w' }
  | { kind: 'lcounter'; x: number; y: number; w: number; h: number; leg: number }
  | { kind: 'bunk'; x: number; y: number; w: number; h: number }
  | { kind: 'rack'; x: number; y: number; w: number; h: number }
  | { kind: 'seal'; x: number; y: number; r: number };

/**
 * Flat, non-colliding floor dressing placed against walls and in room corners, clear of doorways,
 * spawn points and the engine's collision rects (engine geometry is untouched).
 */
const DRESSING: Record<MapId, Dressing[]> = {
  safehouse: [
    // West bedroom
    { kind: 'rug', x: 1168, y: 1560, w: 160, h: 120, color: '#7c3f35', trim: '#c9a46a' },
    { kind: 'bed', x: 1132, y: 1034, w: 70, h: 112, color: '#5b6f8a' },
    { kind: 'shelf', x: 1214, y: 1030, w: 70, h: 20 },
    { kind: 'shelf', x: 1128, y: 1666, w: 20, h: 100 },
    // Central living room / kitchen
    { kind: 'lcounter', x: 1410, y: 1030, w: 80, h: 70, leg: 22 },
    { kind: 'lcounter', x: 1710, y: 1030, w: 80, h: 70, leg: 22 },
    { kind: 'rug', x: 1532, y: 1248, w: 136, h: 70, color: '#4a5a46', trim: '#b8a27a' },
    { kind: 'shelf', x: 1410, y: 1700, w: 80, h: 20 },
    { kind: 'shelf', x: 1710, y: 1700, w: 80, h: 20 },
    // East study
    { kind: 'desk', x: 1984, y: 1036, w: 80, h: 40, chair: 's' },
    { kind: 'shelf', x: 2050, y: 1600, w: 20, h: 150 },
    { kind: 'rug', x: 1872, y: 1560, w: 150, h: 120, color: '#3f4a5c', trim: '#a8a29e' },
    { kind: 'bed', x: 1830, y: 1666, w: 104, h: 64, color: '#7a5c48' },
    // Outbuildings
    { kind: 'shelf', x: 210, y: 190, w: 20, h: 120 },
    { kind: 'shelf', x: 2970, y: 190, w: 20, h: 120 },
    { kind: 'shelf', x: 210, y: 2480, w: 20, h: 120 },
    { kind: 'shelf', x: 2970, y: 2480, w: 20, h: 120 },
    { kind: 'desk', x: 420, y: 2575, w: 80, h: 32, chair: 'n' },
    { kind: 'desk', x: 2800, y: 190, w: 80, h: 36, chair: 's' },
  ],
  precinct: [
    // Holding cells (bunks inside the barred cell decals)
    { kind: 'bunk', x: 1078, y: 1000, w: 30, h: 70 },
    { kind: 'bunk', x: 1188, y: 1000, w: 30, h: 70 },
    { kind: 'bunk', x: 1298, y: 1000, w: 30, h: 70 },
    { kind: 'bunk', x: 1078, y: 1730, w: 30, h: 70 },
    { kind: 'bunk', x: 1188, y: 1730, w: 30, h: 70 },
    { kind: 'bunk', x: 1298, y: 1730, w: 30, h: 70 },
    // Armory / evidence racks inside the tactical stripe bays
    { kind: 'rack', x: 1846, y: 1014, w: 120, h: 20 },
    { kind: 'rack', x: 1986, y: 1014, w: 120, h: 20 },
    { kind: 'rack', x: 1846, y: 1766, w: 120, h: 20 },
    { kind: 'rack', x: 1986, y: 1766, w: 120, h: 20 },
    { kind: 'shelf', x: 2108, y: 1110, w: 20, h: 140 },
    { kind: 'shelf', x: 2108, y: 1560, w: 20, h: 140 },
    // Lobby
    { kind: 'seal', x: 1600, y: 1262, r: 40 },
    { kind: 'desk', x: 1416, y: 1000, w: 76, h: 38, chair: 's' },
    { kind: 'desk', x: 1708, y: 1000, w: 76, h: 38, chair: 's' },
    { kind: 'shelf', x: 1416, y: 1770, w: 80, h: 20 },
    { kind: 'shelf', x: 1704, y: 1770, w: 80, h: 20 },
    // Outbuildings
    { kind: 'desk', x: 200, y: 180, w: 80, h: 36, chair: 'n' },
    { kind: 'desk', x: 2920, y: 180, w: 80, h: 36, chair: 'n' },
    { kind: 'rack', x: 200, y: 2600, w: 140, h: 20 },
    { kind: 'rack', x: 2860, y: 2600, w: 140, h: 20 },
  ],
};

function castShadow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, d = 6, a = 0.24): void {
  ctx.fillStyle = `rgba(14, 16, 20, ${a})`;
  ctx.fillRect(x + d, y + d, w, h);
}

function drawDressing(ctx: CanvasRenderingContext2D, d: Dressing): void {
  switch (d.kind) {
    case 'rug': {
      ctx.fillStyle = d.color;
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.strokeStyle = d.trim;
      ctx.lineWidth = 3;
      ctx.strokeRect(d.x + 7, d.y + 7, d.w - 14, d.h - 14);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(d.x + 13, d.y + 13, d.w - 26, d.h - 26);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      for (let i = 0; i < 6; i++) ctx.fillRect(d.x + 16 + i * ((d.w - 32) / 6), d.y + 16, 2, d.h - 32);
      break;
    }
    case 'bed': {
      castShadow(ctx, d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#4a3628';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = d.color;
      const vertical = d.h > d.w;
      ctx.fillRect(d.x + 3, d.y + 3, d.w - 6, d.h - 6);
      ctx.fillStyle = '#e7e2d6';
      if (vertical) ctx.fillRect(d.x + 8, d.y + 6, d.w - 16, 18);
      else ctx.fillRect(d.x + 6, d.y + 8, 18, d.h - 16);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
      if (vertical) ctx.fillRect(d.x + 3, d.y + d.h * 0.55, d.w - 6, 3);
      else ctx.fillRect(d.x + d.w * 0.55, d.y + 3, 3, d.h - 6);
      ctx.strokeStyle = '#231a12';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'shelf': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 5);
      ctx.fillStyle = '#5c4a36';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      const vertical = d.h > d.w;
      const n = Math.floor((vertical ? d.h : d.w) / 16);
      const colors = ['#8b5e3c', '#3f5f7a', '#9a8a5a', '#6b4a6a', '#4d6b4a'];
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = colors[i % colors.length];
        if (vertical) ctx.fillRect(d.x + 3, d.y + 3 + i * 16, d.w - 6, 11);
        else ctx.fillRect(d.x + 3 + i * 16, d.y + 3, 11, d.h - 6);
      }
      ctx.strokeStyle = '#2b2219';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'desk': {
      castShadow(ctx, d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#6b5136';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = 'rgba(255, 230, 190, 0.14)';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, 3);
      ctx.fillStyle = '#1f2937';
      ctx.fillRect(d.x + d.w * 0.35, d.y + 6, 22, 14);
      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(d.x + 8, d.y + 8, 14, 10);
      ctx.strokeStyle = '#2a1f14';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      const cx = d.chair === 'e' ? d.x + d.w + 12 : d.chair === 'w' ? d.x - 12 : d.x + d.w / 2;
      const cy = d.chair === 's' ? d.y + d.h + 12 : d.chair === 'n' ? d.y - 12 : d.y + d.h / 2;
      ctx.fillStyle = '#2b2f36';
      ctx.beginPath();
      ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#111418';
      ctx.stroke();
      break;
    }
    case 'lcounter': {
      castShadow(ctx, d.x, d.y, d.w, d.leg);
      castShadow(ctx, d.x, d.y, d.leg, d.h);
      ctx.fillStyle = '#7d6a55';
      ctx.fillRect(d.x, d.y, d.w, d.leg);
      ctx.fillRect(d.x, d.y, d.leg, d.h);
      ctx.fillStyle = '#c8c0b0';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, d.leg - 4);
      ctx.fillRect(d.x + 2, d.y + 2, d.leg - 4, d.h - 4);
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(d.x + d.w - 26, d.y + 4, 18, d.leg - 8);
      ctx.strokeStyle = '#3a3028';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(d.x, d.y, d.w, d.leg);
      ctx.strokeRect(d.x, d.y, d.leg, d.h);
      break;
    }
    case 'bunk': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 4);
      ctx.fillStyle = '#6b7280';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(d.x + 3, d.y + 3, d.w - 6, d.h - 6);
      ctx.fillStyle = '#d1d5db';
      ctx.fillRect(d.x + 5, d.y + 5, d.w - 10, 12);
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'rack': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 5);
      ctx.fillStyle = '#374151';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      const vertical = d.h > d.w;
      const n = Math.floor((vertical ? d.h : d.w) / 20);
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 3 === 0 ? '#a8896a' : '#6b7280';
        if (vertical) ctx.fillRect(d.x + 3, d.y + 3 + i * 20, d.w - 6, 15);
        else ctx.fillRect(d.x + 3 + i * 20, d.y + 3, 15, d.h - 6);
      }
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'seal': {
      ctx.fillStyle = 'rgba(30, 58, 138, 0.28)';
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(202, 168, 90, 0.6)';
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
      ctx.fillStyle = 'rgba(202, 168, 90, 0.5)';
      ctx.fill();
      break;
    }
  }
}

function dressingBounds(d: Dressing): View {
  if (d.kind === 'seal') return { x: d.x - d.r, y: d.y - d.r, w: d.r * 2, h: d.r * 2 };
  return { x: d.x - 20, y: d.y - 20, w: d.w + 40, h: d.h + 40 };
}

// ------------------------------------------------------------------ Low cover

function drawVehicle(ctx: CanvasRenderingContext2D, c: MapDef['lowCover'][number]): void {
  const horizontal = c.w > c.h;
  const L = horizontal ? c.w : c.h;
  const W = horizontal ? c.h : c.w;
  // Deterministic facing so a row of cars doesn't all point the same way
  const flip = hash2(Math.round(c.x), Math.round(c.y), 91) > 0.5;
  const isCruiser = c.kind === 'cruiser';

  // Cast shadow (top-left light)
  ctx.fillStyle = 'rgba(12, 14, 18, 0.34)';
  ctx.beginPath();
  ctx.roundRect(c.x + 8, c.y + 10, c.w, c.h, 10);
  ctx.fill();

  ctx.save();
  ctx.translate(c.x + c.w / 2, c.y + c.h / 2);
  if (!horizontal) ctx.rotate(Math.PI / 2);
  if (flip) ctx.rotate(Math.PI);
  const hx = L / 2;
  const hy = W / 2;

  // Body
  ctx.fillStyle = c.color ?? '#58697a';
  ctx.beginPath();
  ctx.roundRect(-hx, -hy, L, W, 9);
  ctx.fill();
  if (isCruiser) {
    // White doors
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(-hx * 0.42, -hy, hx * 0.92, W);
  }
  // Side mirrors
  ctx.fillStyle = '#1f2937';
  ctx.fillRect(hx * 0.3, -hy - 4, 7, 5);
  ctx.fillRect(hx * 0.3, hy - 1, 7, 5);
  // Hood / trunk crease highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.fillRect(hx * 0.55, -hy + 4, hx * 0.38, 3);
  ctx.fillRect(-hx * 0.95, -hy + 4, hx * 0.3, 3);
  // Cabin: windshield, roof, rear window
  ctx.fillStyle = '#2c3a47';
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
  ctx.fillStyle = 'rgba(160, 190, 210, 0.32)';
  ctx.fillRect(hx * 0.2, -hy + 9, hx * 0.18, W - 18);
  ctx.fillStyle = isCruiser ? '#111827' : (c.color ?? '#58697a');
  ctx.beginPath();
  ctx.roundRect(-hx * 0.44, -hy + 8, hx * 0.62, W - 16, 4);
  ctx.fill();
  // Roof bevel
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(-hx * 0.42, -hy + 9, hx * 0.58, 2.5);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.fillRect(-hx * 0.42, hy - 11, hx * 0.58, 2.5);
  if (isCruiser) {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(-hx * 0.2, -hy + 9, 8, hy - 9);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(-hx * 0.2, 0, 8, hy - 9);
  }
  // Headlights (front = +x) & taillights
  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(hx - 4, -hy + 4, 3, 8);
  ctx.fillRect(hx - 4, hy - 12, 3, 8);
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(-hx + 1, -hy + 4, 3, 8);
  ctx.fillRect(-hx + 1, hy - 12, 3, 8);
  // Outline
  ctx.strokeStyle = '#11151a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-hx + 1, -hy + 1, L - 2, W - 2, 8);
  ctx.stroke();
  ctx.restore();
}

function drawLowCover(ctx: CanvasRenderingContext2D, c: MapDef['lowCover'][number], precinct: boolean): void {
  if (c.kind === 'car' || c.kind === 'cruiser') {
    drawVehicle(ctx, c);
    return;
  }
  castShadow(ctx, c.x, c.y, c.w, c.h, 8, 0.3);
  if (c.kind === 'counter') {
    ctx.fillStyle = precinct ? '#3f4c5a' : '#6f5c45';
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.fillStyle = precinct ? '#7b8794' : '#b9ab92';
    ctx.fillRect(c.x + 3, c.y + 3, c.w - 6, c.h - 9);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(c.x + 3, c.y + 3, c.w - 6, 2);
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(c.x + c.w * 0.62, c.y + 8, 20, 13);
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(c.x + 10, c.y + 9, 16, 11);
    ctx.strokeStyle = '#1e242b';
    ctx.lineWidth = 2;
    ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
  } else {
    // Wooden cover crate with planks + braces
    ctx.fillStyle = '#8d6e46';
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.strokeStyle = 'rgba(55, 40, 22, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 5; i++) {
      ctx.moveTo(c.x + 4, c.y + (c.h * i) / 5);
      ctx.lineTo(c.x + c.w - 4, c.y + (c.h * i) / 5);
    }
    ctx.stroke();
    ctx.strokeStyle = '#5a4226';
    ctx.lineWidth = 5;
    ctx.strokeRect(c.x + 3, c.y + 3, c.w - 6, c.h - 6);
    ctx.beginPath();
    ctx.moveTo(c.x + 6, c.y + 6);
    ctx.lineTo(c.x + c.w - 6, c.y + c.h - 6);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 236, 200, 0.16)';
    ctx.fillRect(c.x + 2, c.y + 2, c.w - 4, 2);
    ctx.fillStyle = '#c7c7c7';
    for (const [px, py] of [
      [6, 6],
      [c.w - 8, 6],
      [6, c.h - 8],
      [c.w - 8, c.h - 8],
    ]) {
      ctx.fillRect(c.x + px, c.y + py, 2, 2);
    }
    ctx.strokeStyle = '#33250f';
    ctx.lineWidth = 2;
    ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
  }
}

// ------------------------------------------------------------------ Compose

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

  // 1. Ground zones
  for (const z of map.zones) {
    if (!overlaps(z.x, z.y, z.w, z.h, v)) continue;
    if (z.kind === 'grass') {
      drawGrass(ctx, z, v, precinct);
    } else if (z.kind === 'road' || z.kind === 'parking_lot') {
      drawAsphalt(ctx, z, v, z.kind === 'parking_lot');
    } else if (z.kind === 'sidewalk') {
      drawSidewalk(ctx, z, v, precinct);
    } else if (z.kind === 'compound_floor') {
      const foyerX = z.x + z.w * 0.5 - 208;
      if (precinct) {
        drawTiles(ctx, z.x, z.y, z.w, z.h, v, '#a9aeb3', 36, false);
        drawTiles(ctx, z.x, z.y, 352, z.h, v, '#989fa6', 36, false);
        drawTiles(ctx, foyerX, z.y, 416, z.h, v, '#94a3b4', 48, true);
      } else {
        drawPlanks(ctx, z.x, z.y, z.w, z.h, v, '#b39b78');
        drawTiles(ctx, foyerX, z.y, 416, z.h, v, '#c3beb1', 32, true);
      }
      if (z.label) {
        ctx.fillStyle = 'rgba(30, 36, 44, 0.16)';
        ctx.font = '700 28px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, z.x + z.w * 0.5, z.y + z.h * 0.5 + 120);
      }
    } else if (z.kind === 'outbuilding_floor') {
      drawTiles(ctx, z.x, z.y, z.w, z.h, v, '#a29e94', 40, false);
      if (z.label) {
        ctx.fillStyle = 'rgba(35, 39, 44, 0.22)';
        ctx.font = '700 18px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, z.x + z.w * 0.5, z.y + z.h * 0.5);
      }
    }
  }

  // 2. Map decals (Precinct cell bars, parking lines, tactical stripes)
  if (map.decals) {
    for (const d of map.decals) {
      if (!overlaps(d.x, d.y, d.w, d.h, v)) continue;
      if (d.kind === 'cell_bars') {
        ctx.fillStyle = 'rgba(51, 65, 85, 0.14)';
        ctx.fillRect(d.x, d.y, d.w, d.h);
        // Barred front facing the corridor + cell partitions
        const front = d.y < 1400 ? d.y + d.h : d.y;
        ctx.fillStyle = 'rgba(12, 16, 20, 0.22)';
        ctx.fillRect(d.x, front + 3, d.w, 4);
        ctx.strokeStyle = '#2a3442';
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
        ctx.strokeStyle = 'rgba(234, 179, 8, 0.6)';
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
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.4)';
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
    if (overlaps(b.x, b.y, b.w, b.h, v)) drawDressing(ctx, d);
  }

  // 4. Doorway thresholds
  for (const d of map.doorways) {
    if (!overlaps(d.x, d.y, d.w, d.h, v)) continue;
    ctx.fillStyle = '#7f776a';
    ctx.fillRect(d.x, d.y, d.w, d.h);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    if (d.orientation === 'h') ctx.fillRect(d.x, d.y + 2, d.w, 2);
    else ctx.fillRect(d.x + 2, d.y, 2, d.h);
    ctx.strokeStyle = '#4f4a42';
    ctx.lineWidth = 2;
    ctx.strokeRect(d.x + 1, d.y + 1, d.w - 2, d.h - 2);
  }

  // 5. Wall cast shadows (consistent bottom-right) + soft contact AO
  for (const w of map.walls) {
    if (!overlaps(w.x - 16, w.y - 16, w.w + 40, w.h + 40, v)) continue;
    ctx.fillStyle = 'rgba(14, 18, 24, 0.1)';
    ctx.fillRect(w.x - 6, w.y - 6, w.w + 12, w.h + 12);
    ctx.fillStyle = 'rgba(14, 18, 24, 0.24)';
    ctx.beginPath();
    ctx.moveTo(w.x + w.w, w.y);
    ctx.lineTo(w.x + w.w + 14, w.y + 16);
    ctx.lineTo(w.x + w.w + 14, w.y + w.h + 16);
    ctx.lineTo(w.x + 14, w.y + w.h + 16);
    ctx.lineTo(w.x, w.y + w.h);
    ctx.lineTo(w.x + w.w, w.y + w.h);
    ctx.closePath();
    ctx.fill();
  }

  // 6. Low cover (cars, cruisers, counters, crates)
  for (const c of map.lowCover) {
    if (!overlaps(c.x, c.y, c.w + 20, c.h + 20, v)) continue;
    drawLowCover(ctx, c, precinct);
  }

  // 7. Thick beveled cutaway walls (top-left lit)
  for (const w of map.walls) {
    if (!overlaps(w.x, w.y, w.w, w.h, v)) continue;
    ctx.fillStyle = '#2d333b';
    ctx.fillRect(w.x, w.y, w.w, w.h);
    // Cut-face texture: faint brick courses
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    if (w.w > w.h) {
      for (let x = w.x + 6; x < w.x + w.w - 4; x += 18) ctx.fillRect(x, w.y + 8, 10, 2);
    } else {
      for (let y = w.y + 6; y < w.y + w.h - 4; y += 18) ctx.fillRect(w.x + 8, y, 2, 10);
    }
    ctx.fillStyle = '#56616e';
    ctx.fillRect(w.x + 2, w.y + 2, Math.max(0, w.w - 4), 3);
    ctx.fillRect(w.x + 2, w.y + 2, 3, Math.max(0, w.h - 4));
    ctx.fillStyle = '#1d2228';
    ctx.fillRect(w.x + 2, w.y + w.h - 4, Math.max(0, w.w - 4), 2);
    ctx.fillRect(w.x + w.w - 4, w.y + 2, 2, Math.max(0, w.h - 4));
    ctx.strokeStyle = '#14181d';
    ctx.lineWidth = 2;
    ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
  }
}
