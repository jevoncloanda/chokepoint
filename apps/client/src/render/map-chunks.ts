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
 * Bakes static map geometry into 512x512 (+bleed) offscreen tiles once per map using a gritty,
 * Darkwood-inspired weathered survival palette: dark-walnut timber planks, scuffed institutional
 * stone tiles, cracked charcoal asphalt, muddy forest-olive turf, heavy cutaway concrete walls
 * with room-corner AO, distinct timber/steel doorframes, and detailed grounded interior props.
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

function overlaps(x: number, y: number, w: number, h: number, v: View, pad = 52): boolean {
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

// ------------------------------------------------------------------ Ground surfaces (Darkwood palette)

function drawGrass(ctx: CanvasRenderingContext2D, z: View, v: View, precinct: boolean): void {
  // Deep Darkwood forest-mud / dead matted grass base (#1e241a - #282e22)
  ctx.fillStyle = precinct ? '#1f251b' : '#23291e';
  ctx.fillRect(z.x, z.y, z.w, z.h);
  ctx.save();
  clipRect(ctx, z.x, z.y, z.w, z.h);

  // Organic layered mud, moss, and dead-grass streaks (irregular multi-point polygons — zero geometric circles)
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

  // Floor scuff & grime blotches
  forCells(x, y, w, h, v, 92, 48, (cx, cy) => {
    const hVal = hash2(cx, cy, 85);
    if (hVal > 0.28) return;
    ctx.fillStyle = 'rgba(16, 18, 16, 0.16)';
    ctx.beginPath();
    ctx.ellipse(
      cx + hash2(cx, cy, 86) * 92,
      cy + hash2(cx, cy, 87) * 92,
      24 + hVal * 64,
      16 + hVal * 34,
      hVal * 4,
      0,
      Math.PI * 2
    );
    ctx.fill();
  });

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

const DRESSING: Record<MapId, Dressing[]> = {
  safehouse: [
    // West bedroom
    { kind: 'rug', x: 1168, y: 1560, w: 160, h: 120, color: '#582924', trim: '#92754a' },
    { kind: 'bed', x: 1132, y: 1034, w: 70, h: 112, color: '#3b4a5e' },
    { kind: 'shelf', x: 1214, y: 1030, w: 70, h: 20 },
    { kind: 'shelf', x: 1128, y: 1666, w: 20, h: 100 },
    // Central living room / kitchen
    { kind: 'lcounter', x: 1410, y: 1030, w: 80, h: 70, leg: 22 },
    { kind: 'lcounter', x: 1710, y: 1030, w: 80, h: 70, leg: 22 },
    { kind: 'rug', x: 1532, y: 1248, w: 136, h: 70, color: '#364433', trim: '#8b7958' },
    { kind: 'shelf', x: 1410, y: 1700, w: 80, h: 20 },
    { kind: 'shelf', x: 1710, y: 1700, w: 80, h: 20 },
    // East study
    { kind: 'desk', x: 1984, y: 1036, w: 80, h: 40, chair: 's' },
    { kind: 'shelf', x: 2050, y: 1600, w: 20, h: 150 },
    { kind: 'rug', x: 1872, y: 1560, w: 150, h: 120, color: '#2f3947', trim: '#7a756d' },
    { kind: 'bed', x: 1830, y: 1666, w: 104, h: 64, color: '#5b4434' },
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
    // Armory / evidence racks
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

function drawDressing(ctx: CanvasRenderingContext2D, d: Dressing): void {
  switch (d.kind) {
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
      castShadow(ctx, d.x, d.y, d.w, d.h, 7, 0.42);
      ctx.fillStyle = '#332418';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = d.color;
      const vertical = d.h > d.w;
      ctx.fillRect(d.x + 3, d.y + 3, d.w - 6, d.h - 6);
      // Rumpled blanket fold shadow & crease
      ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
      if (vertical) {
        ctx.beginPath();
        ctx.moveTo(d.x + 3, d.y + d.h * 0.42);
        ctx.quadraticCurveTo(d.x + d.w * 0.5, d.y + d.h * 0.5, d.x + d.w - 3, d.y + d.h * 0.44);
        ctx.lineTo(d.x + d.w - 3, d.y + d.h * 0.56);
        ctx.lineTo(d.x + 3, d.y + d.h * 0.52);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(d.x + d.w * 0.44, d.y + 3);
        ctx.quadraticCurveTo(d.x + d.w * 0.52, d.y + d.h * 0.5, d.x + d.w * 0.46, d.y + d.h - 3);
        ctx.lineTo(d.x + d.w * 0.58, d.y + d.h - 3);
        ctx.lineTo(d.x + d.w * 0.54, d.y + 3);
        ctx.closePath();
        ctx.fill();
      }
      // Weathered off-white pillows with crease shadow
      ctx.fillStyle = '#aba69a';
      if (vertical) {
        ctx.fillRect(d.x + 7, d.y + 6, d.w - 14, 17);
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(d.x + 7, d.y + 21, d.w - 14, 3);
      } else {
        ctx.fillRect(d.x + 6, d.y + 7, 17, d.h - 14);
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(d.x + 21, d.y + 7, 3, d.h - 14);
      }
      ctx.strokeStyle = '#140f0a';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'shelf': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 6, 0.42);
      ctx.fillStyle = '#3b2e21';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      const vertical = d.h > d.w;
      const n = Math.floor((vertical ? d.h : d.w) / 14);
      const colors = ['#5c3d28', '#2d4356', '#695c3c', '#4b344a', '#354b33'];
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = colors[i % colors.length];
        if (vertical) ctx.fillRect(d.x + 3, d.y + 3 + i * 14, d.w - 6, 10);
        else ctx.fillRect(d.x + 3 + i * 14, d.y + 3, 10, d.h - 6);
      }
      ctx.strokeStyle = '#14100c';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'desk': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 7, 0.44);
      ctx.fillStyle = '#473422';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      // Wood grain lines + top bevel
      ctx.fillStyle = 'rgba(20, 12, 6, 0.3)';
      ctx.fillRect(d.x + 2, d.y + d.h * 0.45, d.w - 4, 1.2);
      ctx.fillStyle = 'rgba(180, 150, 115, 0.14)';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, 2.5);
      // Radio / monitor & keyboard silhouette
      ctx.fillStyle = '#191f26';
      ctx.fillRect(d.x + d.w * 0.36, d.y + 5, 22, 12);
      ctx.fillStyle = '#2d3744';
      ctx.fillRect(d.x + d.w * 0.38, d.y + 19, 18, 5);
      // Scattered skewed papers
      ctx.save();
      ctx.translate(d.x + 15, d.y + 14);
      ctx.rotate(-0.18);
      ctx.fillStyle = '#b9b4a4';
      ctx.fillRect(-7, -5, 13, 10);
      ctx.fillStyle = 'rgba(30, 30, 30, 0.35)';
      ctx.fillRect(-5, -2, 8, 1);
      ctx.fillRect(-5, 1, 6, 1);
      ctx.restore();
      // Desk lamp silhouette
      ctx.fillStyle = '#262b30';
      ctx.beginPath();
      ctx.arc(d.x + d.w - 11, d.y + 10, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#15100b';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(d.x, d.y, d.w, d.h);

      // Scuffed swivel chair with shadow
      const cx = d.chair === 'e' ? d.x + d.w + 12 : d.chair === 'w' ? d.x - 12 : d.x + d.w / 2;
      const cy = d.chair === 's' ? d.y + d.h + 12 : d.chair === 'n' ? d.y - 12 : d.y + d.h / 2;
      ctx.fillStyle = 'rgba(8, 10, 14, 0.4)';
      ctx.beginPath();
      ctx.arc(cx + 3, cy + 4, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#242930';
      ctx.beginPath();
      ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0e1114';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      break;
    }
    case 'lcounter': {
      castShadow(ctx, d.x, d.y, d.w, d.leg, 7, 0.42);
      castShadow(ctx, d.x, d.y, d.leg, d.h, 7, 0.42);
      ctx.fillStyle = '#4a3d31';
      ctx.fillRect(d.x, d.y, d.w, d.leg);
      ctx.fillRect(d.x, d.y, d.leg, d.h);
      // Scuffed stone countertop
      ctx.fillStyle = '#7b766c';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, d.leg - 4);
      ctx.fillRect(d.x + 2, d.y + 2, d.leg - 4, d.h - 4);
      ctx.fillStyle = 'rgba(220, 214, 200, 0.14)';
      ctx.fillRect(d.x + 2, d.y + 2, d.w - 4, 2);
      // Recessed stainless sink basin + drain
      ctx.fillStyle = '#474e56';
      ctx.fillRect(d.x + d.w - 28, d.y + 4, 20, d.leg - 8);
      ctx.fillStyle = '#262b30';
      ctx.beginPath();
      ctx.arc(d.x + d.w - 18, d.y + d.leg * 0.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
      // Subtle counter clutter (plate / mug)
      ctx.fillStyle = '#9b9589';
      ctx.beginPath();
      ctx.arc(d.x + 11, d.y + d.h - 14, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1b1612';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(d.x, d.y, d.w, d.leg);
      ctx.strokeRect(d.x, d.y, d.leg, d.h);
      break;
    }
    case 'bunk': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 5, 0.42);
      ctx.fillStyle = '#3b424b';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = '#5c646d';
      ctx.fillRect(d.x + 3, d.y + 3, d.w - 6, d.h - 6);
      ctx.fillStyle = '#8b9096';
      ctx.fillRect(d.x + 5, d.y + 5, d.w - 10, 12);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(d.x + 3, d.y + d.h * 0.5, d.w - 6, 4);
      ctx.strokeStyle = '#14181e';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
      break;
    }
    case 'rack': {
      castShadow(ctx, d.x, d.y, d.w, d.h, 6, 0.42);
      ctx.fillStyle = '#262c34';
      ctx.fillRect(d.x, d.y, d.w, d.h);
      const vertical = d.h > d.w;
      const n = Math.floor((vertical ? d.h : d.w) / 20);
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 3 === 0 ? '#785f45' : '#4a525c';
        if (vertical) ctx.fillRect(d.x + 3, d.y + 3 + i * 20, d.w - 6, 15);
        else ctx.fillRect(d.x + 3 + i * 20, d.y + 3, 15, d.h - 6);
      }
      ctx.strokeStyle = '#0e1217';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(d.x, d.y, d.w, d.h);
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
  const flip = hash2(Math.round(c.x), Math.round(c.y), 91) > 0.5;
  const isCruiser = c.kind === 'cruiser';

  // Deep grounded cast shadow
  ctx.fillStyle = 'rgba(6, 8, 12, 0.48)';
  ctx.beginPath();
  ctx.roundRect(c.x + 8, c.y + 10, c.w, c.h, 10);
  ctx.fill();

  ctx.save();
  ctx.translate(c.x + c.w / 2, c.y + c.h / 2);
  if (!horizontal) ctx.rotate(Math.PI / 2);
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

  // Hood / trunk crease highlights & dust grime
  ctx.fillStyle = 'rgba(210, 215, 220, 0.08)';
  ctx.fillRect(hx * 0.55, -hy + 4, hx * 0.36, 3);
  ctx.fillRect(-hx * 0.93, -hy + 4, hx * 0.28, 3);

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
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(-hx * 0.2, -hy + 9, 8, hy - 9);
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(-hx * 0.2, 0, 8, hy - 9);
  }

  // Headlights & taillights
  ctx.fillStyle = '#d6c89a';
  ctx.fillRect(hx - 4, -hy + 5, 3, 7);
  ctx.fillRect(hx - 4, hy - 12, 3, 7);
  ctx.fillStyle = '#991b1b';
  ctx.fillRect(-hx + 1, -hy + 5, 3, 7);
  ctx.fillRect(-hx + 1, hy - 12, 3, 7);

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
  precinct: boolean
): void {
  if (c.kind === 'car' || c.kind === 'cruiser') {
    drawVehicle(ctx, c);
    return;
  }
  castShadow(ctx, c.x, c.y, c.w, c.h, 8, 0.44);
  if (c.kind === 'counter') {
    ctx.fillStyle = precinct ? '#2c3540' : '#4a3a29';
    ctx.fillRect(c.x, c.y, c.w, c.h);
    ctx.fillStyle = precinct ? '#545f6b' : '#7a6c58';
    ctx.fillRect(c.x + 3, c.y + 3, c.w - 6, c.h - 9);
    ctx.fillStyle = 'rgba(220, 215, 200, 0.14)';
    ctx.fillRect(c.x + 3, c.y + 3, c.w - 6, 2);
    // Clutter: radio/terminal & weathered papers
    ctx.fillStyle = '#161b22';
    ctx.fillRect(c.x + c.w * 0.62, c.y + 7, 22, 14);
    ctx.fillStyle = '#a8a295';
    ctx.fillRect(c.x + 10, c.y + 8, 16, 11);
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

  // 1. Ground zones (no large compound floor text stencils — diegetic Darkwood look)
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
        drawTiles(ctx, z.x, z.y, z.w, z.h, v, '#5d605d', 36, false);
        drawTiles(ctx, z.x, z.y, 352, z.h, v, '#525654', 36, false);
        drawTiles(ctx, foyerX, z.y, 416, z.h, v, '#5b6369', 48, true);
      } else {
        drawPlanks(ctx, z.x, z.y, z.w, z.h, v);
        drawTiles(ctx, foyerX, z.y, 416, z.h, v, '#61625d', 32, true);
      }
      // Subtle corner grime gradient along interior compound perimeter
      ctx.strokeStyle = 'rgba(12, 10, 8, 0.24)';
      ctx.lineWidth = 22;
      ctx.strokeRect(z.x + 26, z.y + 26, z.w - 52, z.h - 52);
    } else if (z.kind === 'outbuilding_floor') {
      drawTiles(ctx, z.x, z.y, z.w, z.h, v, '#585752', 40, false);
      ctx.strokeStyle = 'rgba(12, 10, 8, 0.2)';
      ctx.lineWidth = 14;
      ctx.strokeRect(z.x + 24, z.y + 24, z.w - 48, z.h - 48);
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
    if (overlaps(b.x, b.y, b.w, b.h, v)) drawDressing(ctx, d);
  }

  // 4. Distinct compound doorframes & threshold plates
  for (const d of map.doorways) {
    if (!overlaps(d.x - 10, d.y - 10, d.w + 20, d.h + 20, v)) continue;
    const horiz = d.orientation === 'h';
    // Recessed worn steel/timber threshold sill
    ctx.fillStyle = precinct ? '#40454c' : '#4a3d30';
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
    const jambColor = precinct ? '#363f4a' : '#5e4228';
    const jambTrim = precinct ? '#64748b' : '#85603d';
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
    drawLowCover(ctx, c, precinct);
  }

  // 7. Heavy weathered cutaway walls (dark concrete/plaster cap with cracks & beveled inner rim)
  for (const w of map.walls) {
    if (!overlaps(w.x, w.y, w.w, w.h, v)) continue;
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
  const spots: Array<{ x: number; y: number; r: number; dead: boolean }> = [
    // North outer forest edge
    { x: 760, y: 120, r: 44, dead: false },
    { x: 940, y: 210, r: 36, dead: true },
    { x: 1180, y: 150, r: 48, dead: false },
    { x: 1320, y: 310, r: 34, dead: false },
    { x: 1860, y: 160, r: 46, dead: false },
    { x: 2040, y: 290, r: 38, dead: true },
    { x: 2260, y: 140, r: 44, dead: false },
    { x: 2440, y: 260, r: 36, dead: false },
    // South outer forest edge
    { x: 780, y: 2640, r: 46, dead: false },
    { x: 1010, y: 2540, r: 36, dead: true },
    { x: 1240, y: 2660, r: 44, dead: false },
    { x: 1920, y: 2650, r: 48, dead: false },
    { x: 2150, y: 2530, r: 35, dead: true },
    { x: 2420, y: 2640, r: 44, dead: false },
    // West & East overgrown alleys / margins
    { x: 120, y: 680, r: 42, dead: false },
    { x: 260, y: 740, r: 34, dead: true },
    { x: 130, y: 1020, r: 44, dead: false },
    { x: 130, y: 1740, r: 42, dead: false },
    { x: 240, y: 2040, r: 36, dead: true },
    { x: 3060, y: 690, r: 44, dead: false },
    { x: 2940, y: 760, r: 34, dead: true },
    { x: 3070, y: 1040, r: 42, dead: false },
    { x: 3070, y: 1760, r: 44, dead: false },
    { x: 2940, y: 2050, r: 36, dead: false },
  ];

  for (const s of spots) {
    if (s.x < 40 || s.x > map.width - 40 || s.y < 40 || s.y > map.height - 40) continue;
    if (!overlaps(s.x - s.r - 20, s.y - s.r - 20, s.r * 2 + 40, s.r * 2 + 40, v)) continue;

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
  }
}
