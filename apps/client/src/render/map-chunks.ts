import type { MapDef } from '@chokepoint/engine';

export const CHUNK_SIZE = 512;

export interface BakedMapChunks {
  cols: number;
  rows: number;
  chunkSize: number;
  chunks: HTMLCanvasElement[];
}

/**
 * Deterministic spatial hash for subtle surface grain baked once per tile.
 */
function grainHash(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Bakes static map geometry (grass, asphalt roads, sidewalks, parking lots, cutaway floors,
 * seeded surface grain, Precinct decals, wall-edge ambient occlusion strips, low cover cars/cruisers,
 * directional cast shadows, beveled walls) into 512x512 offscreen tiles once per map.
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

function drawSurfaceGrain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  vx: number,
  vy: number,
  vw: number,
  vh: number,
  step: number,
  alphaLight: string,
  alphaDark: string
): void {
  const x0 = Math.max(x, Math.floor(vx / step) * step);
  const y0 = Math.max(y, Math.floor(vy / step) * step);
  const x1 = Math.min(x + w, vx + vw);
  const y1 = Math.min(y + h, vy + vh);

  for (let gy = y0; gy < y1; gy += step) {
    for (let gx = x0; gx < x1; gx += step) {
      const hVal = grainHash(gx, gy);
      if (hVal < 0.24) {
        ctx.fillStyle = alphaDark;
        ctx.fillRect(gx + Math.floor(hVal * 20), gy + Math.floor((hVal * 43) % step), 3, 3);
      } else if (hVal > 0.78) {
        ctx.fillStyle = alphaLight;
        ctx.fillRect(gx + Math.floor((hVal * 17) % step), gy + Math.floor((hVal * 31) % step), 2, 2);
      }
    }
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
  const pad = 44;
  const isPrecinct = map.id === 'precinct';

  // 1. Zones (grass, roads, sidewalks, parking lot, building cutaway floors)
  for (const z of map.zones) {
    if (!rectsOverlap(z.x, z.y, z.w, z.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }

    if (z.kind === 'grass') {
      ctx.fillStyle = isPrecinct ? '#616f58' : '#6c7a5c';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      ctx.fillStyle = isPrecinct ? '#5a6851' : '#657356';
      const startX = Math.floor(vx / 64) * 64;
      for (let gx = startX; gx < vx + vw + 64; gx += 128) {
        ctx.fillRect(gx, vy, 64, vh);
      }
      drawSurfaceGrain(ctx, z.x, z.y, z.w, z.h, vx, vy, vw, vh, 24, 'rgba(255,255,255,0.04)', 'rgba(15,24,12,0.06)');
    } else if (z.kind === 'road' || z.kind === 'parking_lot') {
      ctx.fillStyle = z.kind === 'parking_lot' ? '#434850' : '#484c52';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      drawSurfaceGrain(ctx, z.x, z.y, z.w, z.h, vx, vy, vw, vh, 18, 'rgba(255,255,255,0.05)', 'rgba(0,0,0,0.09)');
      ctx.strokeStyle = '#34383e';
      ctx.lineWidth = 4;
      ctx.strokeRect(z.x + 2, z.y + 2, z.w - 4, z.h - 4);

      if (z.kind === 'road') {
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
      } else if (z.label) {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.16)';
        ctx.font = '700 22px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, z.x + z.w * 0.5, z.y + z.h - 28);
      }
    } else if (z.kind === 'sidewalk') {
      ctx.fillStyle = isPrecinct ? '#a4a6a2' : '#aba79c';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      drawSurfaceGrain(ctx, z.x, z.y, z.w, z.h, vx, vy, vw, vh, 22, 'rgba(255,255,255,0.06)', 'rgba(35,35,30,0.06)');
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
      if (isPrecinct) {
        // Precinct: cool institutional linoleum flanks + slate-blue tiled lobby corridor
        ctx.fillStyle = '#aeb3b8';
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.fillStyle = '#9aa8b8';
        ctx.fillRect(1392, z.y, 416, z.h);
        ctx.fillStyle = '#9ea4aa';
        ctx.fillRect(z.x, z.y, 352, z.h);
        drawSurfaceGrain(ctx, z.x, z.y, z.w, z.h, vx, vy, vw, vh, 24, 'rgba(255,255,255,0.05)', 'rgba(15,23,42,0.06)');

        ctx.strokeStyle = 'rgba(30, 41, 59, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = z.x; x <= z.x + z.w; x += 36) {
          ctx.moveTo(x, z.y);
          ctx.lineTo(x, z.y + z.h);
        }
        for (let y = z.y; y <= z.y + z.h; y += 36) {
          ctx.moveTo(z.x, y);
          ctx.lineTo(z.x + z.w, y);
        }
        ctx.stroke();

        // Subtle wing stencil labels
        ctx.fillStyle = 'rgba(30, 41, 59, 0.22)';
        ctx.font = '700 18px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('HOLDING CELLS', 1220, 1400);
        ctx.fillText('ARMORY', 1975, 1400);
      } else {
        // Safehouse: warm hardwood planks + tile central foyer
        ctx.fillStyle = '#bfa98a';
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.fillStyle = '#bdb8aa';
        ctx.fillRect(1392, z.y, 416, z.h);
        drawSurfaceGrain(ctx, z.x, z.y, z.w, z.h, vx, vy, vw, vh, 22, 'rgba(255,255,255,0.05)', 'rgba(62,46,30,0.07)');

        ctx.strokeStyle = 'rgba(72, 58, 42, 0.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let y = z.y; y <= z.y + z.h; y += 28) {
          ctx.moveTo(z.x, y);
          ctx.lineTo(z.x + z.w, y);
        }
        for (let x = 1392; x <= 1808; x += 32) {
          ctx.moveTo(x, z.y);
          ctx.lineTo(x, z.y + z.h);
        }
        ctx.stroke();
      }

      if (z.label) {
        ctx.fillStyle = 'rgba(30, 36, 44, 0.2)';
        ctx.font = '700 28px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(z.label, z.x + z.w * 0.5, z.y + z.h * 0.5);
      }
    } else if (z.kind === 'outbuilding_floor') {
      ctx.fillStyle = '#a7a49b';
      ctx.fillRect(z.x, z.y, z.w, z.h);
      drawSurfaceGrain(ctx, z.x, z.y, z.w, z.h, vx, vy, vw, vh, 24, 'rgba(255,255,255,0.05)', 'rgba(30,30,28,0.06)');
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

  // 2. Map-specific decals (Precinct cell bars, parking stall lines, tactical stripes)
  if (map.decals) {
    for (const d of map.decals) {
      if (!rectsOverlap(d.x, d.y, d.w, d.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
        continue;
      }
      if (d.kind === 'cell_bars') {
        ctx.fillStyle = 'rgba(51, 65, 85, 0.16)';
        ctx.fillRect(d.x, d.y, d.w, d.h);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 3;
        ctx.strokeRect(d.x, d.y, d.w, d.h);
        ctx.beginPath();
        for (let bx = d.x + 22; bx < d.x + d.w; bx += 22) {
          ctx.moveTo(bx, d.y);
          ctx.lineTo(bx, d.y + d.h);
        }
        ctx.stroke();
      } else if (d.kind === 'parking_lines') {
        ctx.strokeStyle = 'rgba(234, 179, 8, 0.62)';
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
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.36)';
        ctx.lineWidth = 3;
        ctx.setLineDash([12, 10]);
        ctx.strokeRect(d.x, d.y, d.w, d.h);
        ctx.restore();
      }
    }
  }

  // 3. Doorway threshold strips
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

  // 4. Wall-edge soft ambient occlusion strips & directional cast shadows (baked statically)
  for (const w of map.walls) {
    if (!rectsOverlap(w.x - 16, w.y - 16, w.w + 38, w.h + 38, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    ctx.fillStyle = 'rgba(15, 20, 26, 0.11)';
    ctx.fillRect(w.x - 10, w.y - 10, w.w + 20, w.h + 20);
    ctx.fillStyle = 'rgba(15, 20, 26, 0.16)';
    ctx.fillRect(w.x - 4, w.y - 4, w.w + 8, w.h + 8);
    ctx.fillStyle = 'rgba(18, 22, 26, 0.28)';
    ctx.fillRect(w.x + 12, w.y + 14, w.w, w.h);
  }

  ctx.fillStyle = 'rgba(20, 24, 28, 0.26)';
  for (const c of map.lowCover) {
    if (!rectsOverlap(c.x, c.y, c.w + 18, c.h + 18, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    ctx.fillRect(c.x + 8, c.y + 10, c.w, c.h);
  }

  // 5. Low cover (cars, patrol cruisers, indoor counters, crates)
  for (const c of map.lowCover) {
    if (!rectsOverlap(c.x, c.y, c.w, c.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    if (c.kind === 'car' || c.kind === 'cruiser') {
      ctx.fillStyle = c.color ?? '#58697a';
      ctx.fillRect(c.x, c.y, c.w, c.h);
      if (c.kind === 'cruiser') {
        // White police doors & roof panel + red/blue lightbar
        ctx.fillStyle = '#e2e8f0';
        if (c.w > c.h) {
          ctx.fillRect(c.x + 34, c.y + 3, c.w - 68, c.h - 6);
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(c.x + 26, c.y + 6, 14, c.h - 12);
          ctx.fillRect(c.x + c.w - 40, c.y + 6, 14, c.h - 12);
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(c.x + c.w * 0.5 - 4, c.y + 8, 8, c.h * 0.5 - 9);
          ctx.fillStyle = '#3b82f6';
          ctx.fillRect(c.x + c.w * 0.5 - 4, c.y + c.h * 0.5 + 1, 8, c.h * 0.5 - 9);
        } else {
          ctx.fillRect(c.x + 3, c.y + 34, c.w - 6, c.h - 68);
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(c.x + 6, c.y + 26, c.w - 12, 14);
          ctx.fillRect(c.x + 6, c.y + c.h - 40, c.w - 12, 14);
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(c.x + 8, c.y + c.h * 0.5 - 4, c.w * 0.5 - 9, 8);
          ctx.fillStyle = '#3b82f6';
          ctx.fillRect(c.x + c.w * 0.5 + 1, c.y + c.h * 0.5 - 4, c.w * 0.5 - 9, 8);
        }
      } else {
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
      }
      ctx.strokeStyle = '#14191f';
      ctx.lineWidth = 2;
      ctx.strokeRect(c.x + 1, c.y + 1, c.w - 2, c.h - 2);
    } else if (c.kind === 'counter') {
      ctx.fillStyle = isPrecinct ? '#4c5b6b' : '#8b775c';
      ctx.fillRect(c.x, c.y, c.w, c.h);
      ctx.fillStyle = isPrecinct ? '#64748b' : '#a48f71';
      ctx.fillRect(c.x + 4, c.y + 4, c.w - 8, c.h - 8);
      ctx.strokeStyle = '#262d36';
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

  // 6. Thick beveled cutaway walls
  for (const w of map.walls) {
    if (!rectsOverlap(w.x, w.y, w.w, w.h, vx - pad, vy - pad, vw + pad * 2, vh + pad * 2)) {
      continue;
    }
    ctx.fillStyle = '#2b323b';
    ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.fillStyle = '#505c6a';
    ctx.fillRect(w.x + 2, w.y + 2, Math.max(0, w.w - 4), 4);
    ctx.fillRect(w.x + 2, w.y + 2, 4, Math.max(0, w.h - 4));
    ctx.strokeStyle = '#181c22';
    ctx.lineWidth = 2;
    ctx.strokeRect(w.x + 1, w.y + 1, w.w - 2, w.h - 2);
  }
}
