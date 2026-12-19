import type { MapDef } from '@chokepoint/engine';

export const CHUNK_SIZE = 512;

export interface BakedMapChunks {
  cols: number;
  rows: number;
  chunkSize: number;
  chunks: HTMLCanvasElement[];
}

/**
 * Bakes static map geometry (grass, asphalt roads, sidewalks, cutaway interior floors,
 * low cover cars/counters/crates, directional cast shadows, beveled walls) into 512x512
 * offscreen tiles once at startup. Zero shadowBlur used.
 */
export function bakeMapChunks(map: MapDef): BakedMapChunks {
  const cols = Math.ceil(map.width / CHUNK_SIZE);
  const rows = Math.ceil(map.height / CHUNK_SIZE);
  const chunks: HTMLCanvasElement[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const canvas = document.createElement('canvas');
      canvas.width = CHUNK_SIZE;
      canvas.height = CHUNK_SIZE;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const ox = col * CHUNK_SIZE;
        const oy = row * CHUNK_SIZE;
        ctx.save();
        ctx.translate(-ox, -oy);
        renderStaticWorldToContext(ctx, map, ox, oy, CHUNK_SIZE, CHUNK_SIZE);
        ctx.restore();
      }
      chunks.push(canvas);
    }
  }

  return { cols, rows, chunkSize: CHUNK_SIZE, chunks };
}

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function renderStaticWorldToContext(
  ctx: CanvasRenderingContext2D,
  map: MapDef,
  vx: number,
  vy: number,
  vw: number,
  vh: number
): void {
  const pad = 40;

  // 1. Zones (grass, roads, sidewalks, building cutaway floors)
  for (const z of map.zones) {
    if (!rectsOverlap(z.x, z.y, z.w, z.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }

    if (z.kind === 'grass') {
      ctx.fillStyle = '#6c7a5c';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      // Subtle muted daylight turf bands
      ctx.fillStyle = '#657356';
      const startX = Math.floor(vx / 64) * 64;
      for (let gx = startX; gx < vx + vw + 64; gx += 128) {
        ctx.fillRect(gx, vy, 64, vh);
      }
    } else if (z.kind === 'road') {
      ctx.fillStyle = '#484c52';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      ctx.strokeStyle = '#383c41';
      ctx.lineWidth = 4;
      ctx.strokeRect(z.x + 2, z.y + 2, z.w - 4, z.h - 4);
      // Dashed yellow lane divider
      ctx.save();
      ctx.strokeStyle = '#c4a85a';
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
      ctx.restore();
    } else if (z.kind === 'sidewalk') {
      ctx.fillStyle = '#aba79c';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      // Concrete slab lines
      ctx.strokeStyle = 'rgba(65, 63, 58, 0.22)';
      ctx.lineWidth = 1;
      const gx0 = Math.max(z.x, Math.floor(vx / 64) * 64);
      const gy0 = Math.max(z.y, Math.floor(vy / 64) * 64);
      ctx.beginPath();
      for (let x = gx0; x <= Math.min(z.x + z.w, vx + vw + 64); x += 64) {
        ctx.moveTo(x, z.y);
        ctx.lineTo(x, z.y + z.h);
      }
      for (let y = gy0; y <= Math.min(z.y + z.h, vy + vh + 64); y += 64) {
        ctx.moveTo(z.x, y);
        ctx.lineTo(z.x + z.w, y);
      }
      ctx.stroke();
      ctx.strokeStyle = '#7c786e';
      ctx.lineWidth = 4;
      ctx.strokeRect(z.x + 2, z.y + 2, z.w - 4, z.h - 4);
    } else if (z.kind === 'compound_floor') {
      // Warm hardwood flanks + tile central foyer
      ctx.fillStyle = '#bfa98a';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      // Central foyer tile corridor
      ctx.fillStyle = '#bdb8aa';
      ctx.fillRect(1392, z.y, 416, z.h);

      // Floorboard / tile subtle lines
      ctx.strokeStyle = 'rgba(72, 58, 42, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = z.y; y <= z.y + z.h; y += 32) {
        ctx.moveTo(z.x, y);
        ctx.lineTo(z.x + z.w, y);
      }
      for (let x = 1392; x <= 1808; x += 32) {
        ctx.moveTo(x, z.y);
        ctx.lineTo(x, z.y + z.h);
      }
      ctx.stroke();

      if (z.label) {
        ctx.fillStyle = 'rgba(42, 46, 52, 0.18)';
        ctx.font = '700 28px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, z.x + z.w * 0.5, z.y + z.h * 0.5);
      }
    } else if (z.kind === 'outbuilding_floor') {
      ctx.fillStyle = '#a7a49b';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      ctx.strokeStyle = 'rgba(55, 55, 52, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = z.x; x <= z.x + z.w; x += 40) {
        ctx.moveTo(x, z.y);
        ctx.lineTo(x, z.y + z.h);
      }
      for (let y = z.y; y <= z.y + z.h; y += 40) {
        ctx.moveTo(z.x, y);
        ctx.lineTo(z.x + z.w, y);
      }
      ctx.stroke();

      if (z.label) {
        ctx.fillStyle = 'rgba(35, 39, 44, 0.24)';
        ctx.font = '700 18px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, z.x + z.w * 0.5, z.y + z.h * 0.5);
      }
    }
  }

  // 2. Doorway threshold strips
  for (const d of map.doorways) {
    if (!rectsOverlap(d.x, d.y, d.w, d.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    ctx.fillStyle = '#8b8374';
    ctx.fillRect(d.x, d.y, d.w, d.h);
    ctx.strokeStyle = '#5f594f';
    ctx.lineWidth = 2;
    ctx.strokeRect(d.x + 1, d.y + 1, d.w - 2, d.h - 2);
  }

  // 3. Directional cast shadows for low cover & solid walls (offset +12, +14)
  ctx.fillStyle = 'rgba(20, 24, 28, 0.26)';
  for (const c of map.lowCover) {
    if (!rectsOverlap(c.x, c.y, c.w + 18, c.h + 18, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    ctx.fillRect(c.x + 8, c.y + 10, c.w, c.h);
  }
  for (const w of map.walls) {
    if (!rectsOverlap(w.x, w.y, w.w + 22, w.h + 22, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    ctx.fillRect(w.x + 12, w.y + 14, w.w, w.h);
  }

  // 4. Low cover (cars, indoor counters, crates)
  for (const c of map.lowCover) {
    if (!rectsOverlap(c.x, c.y, c.w, c.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    if (c.kind === 'car') {
      ctx.fillStyle = c.color ?? '#58697a';
      ctx.fillRect(c.x, c.y, c.w, c.h);
      // Windshield / roof styling
      ctx.fillStyle = '#24303a';
      if (c.w > c.h) {
        ctx.fillRect(c.x + 26, c.y + 6, c.w - 52, c.h - 12);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(c.x + 42, c.y + 9, c.w - 84, c.h - 18);
      } else {
        ctx.fillRect(c.x + 6, c.y + 26, c.w - 12, c.h - 52);
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(c.x + 9, c.y + 42, c.w - 18, c.h - 84);
      }
      ctx.strokeStyle = '#1f252b';
      ctx.lineWidth = 2;
      ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
    } else if (c.kind === 'counter') {
      ctx.fillStyle = '#8b775c';
      ctx.fillRect(c.x, c.y, c.w, c.h);
      ctx.fillStyle = '#a48f71';
      ctx.fillRect(c.x + 4, c.y + 4, c.w - 8, c.h - 8);
      ctx.strokeStyle = '#3e3326';
      ctx.lineWidth = 2;
      ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
    } else {
      ctx.fillStyle = '#8f724d';
      ctx.fillRect(c.x, c.y, c.w, c.h);
      ctx.strokeStyle = '#473723';
      ctx.lineWidth = 2;
      ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
      ctx.beginPath();
      ctx.moveTo(c.x + 4, c.y + 4);
      ctx.lineTo(c.x + c.w - 4, c.y + c.h - 4);
      ctx.moveTo(c.x + c.w - 4, c.y + 4);
      ctx.lineTo(c.x + 4, c.y + c.h - 4);
      ctx.stroke();
    }
  }

  // 5. Thick beveled cutaway walls
  for (const w of map.walls) {
    if (!rectsOverlap(w.x, w.y, w.w, w.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    ctx.fillStyle = '#2d333b';
    ctx.fillRect(w.x, w.y, w.w, w.h);
    // Top-left bevel highlight
    ctx.fillStyle = '#4e5864';
    ctx.fillRect(w.x + 2, w.y + 2, Math.max(0, w.w - 4), 4);
    ctx.fillRect(w.x + 2, w.y + 2, 4, Math.max(0, w.h - 4));
    ctx.strokeStyle = '#191d22';
    ctx.lineWidth = 2;
    ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
  }
}
