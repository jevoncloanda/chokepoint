/**
 * Lightweight pooled floor decals for the current wave: ejected brass, bullet scorch marks,
 * blood / acid splatter and explosion craters. Fixed-size ring buffer (no per-event
 * allocation); everything is cleared when a wave is cleared.
 */

export type DecalKind = 'brass' | 'scorch' | 'blood' | 'acid' | 'crater';

interface Decal {
  active: boolean;
  kind: DecalKind;
  x: number;
  y: number;
  rot: number;
  size: number;
  seed: number;
  age: number;
}

const MAX_DECALS = 320;
/** Brass settles quickly; we animate a tiny slide for the first 0.18 s. */
const BRASS_SLIDE_SEC = 0.18;

export class DecalPool {
  private pool: Decal[] = [];
  private cursor = 0;
  private seedCounter = 1;

  constructor() {
    for (let i = 0; i < MAX_DECALS; i++) {
      this.pool.push({ active: false, kind: 'brass', x: 0, y: 0, rot: 0, size: 1, seed: 0, age: 0 });
    }
  }

  add(kind: DecalKind, x: number, y: number, rot: number, size = 1): void {
    const d = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_DECALS;
    d.active = true;
    d.kind = kind;
    d.x = x;
    d.y = y;
    d.rot = rot;
    d.size = size;
    d.seed = this.seedCounter = (Math.imul(this.seedCounter, 1103515245) + 12345) >>> 0;
    d.age = 0;
  }

  clear(): void {
    for (const d of this.pool) d.active = false;
  }

  update(dtSec: number): void {
    for (const d of this.pool) if (d.active && d.age < 10) d.age += dtSec;
  }

  draw(ctx: CanvasRenderingContext2D, minX: number, minY: number, maxX: number, maxY: number): void {
    for (const d of this.pool) {
      if (!d.active) continue;
      if (d.x < minX - 60 || d.x > maxX + 60 || d.y < minY - 60 || d.y > maxY + 60) continue;
      const h = d.seed;
      switch (d.kind) {
        case 'brass': {
          const slide = Math.min(1, d.age / BRASS_SLIDE_SEC);
          const ox = Math.cos(d.rot) * 10 * slide;
          const oy = Math.sin(d.rot) * 10 * slide;
          ctx.save();
          ctx.translate(d.x + ox, d.y + oy);
          ctx.rotate(d.rot + (h % 628) / 100 + slide * 3);
          ctx.fillStyle = '#c99a3c';
          ctx.fillRect(-2.2 * d.size, -0.9, 4.4 * d.size, 1.8);
          ctx.fillStyle = '#7c5a1d';
          ctx.fillRect(1.4 * d.size, -0.9, 0.8, 1.8);
          ctx.restore();
          break;
        }
        case 'scorch': {
          ctx.fillStyle = 'rgba(20, 20, 20, 0.42)';
          ctx.beginPath();
          ctx.arc(d.x, d.y, 2.6 * d.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(20, 20, 20, 0.16)';
          ctx.beginPath();
          ctx.arc(d.x, d.y, 5 * d.size, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'blood':
        case 'acid': {
          const isAcid = d.kind === 'acid';
          ctx.fillStyle = isAcid ? 'rgba(132, 204, 22, 0.42)' : 'rgba(110, 18, 18, 0.5)';
          ctx.beginPath();
          const blobs = 4 + (h % 3);
          for (let i = 0; i < blobs; i++) {
            const hh = (h >>> (i * 3)) & 0xff;
            const ang = d.rot + i * 1.7 + hh / 80;
            const dist = (i === 0 ? 0 : 5 + (hh % 11)) * d.size;
            const rr = (i === 0 ? 9 : 2.5 + (hh % 5)) * d.size;
            const bx = d.x + Math.cos(ang) * dist;
            const by = d.y + Math.sin(ang) * dist;
            ctx.moveTo(bx + rr, by);
            ctx.arc(bx, by, rr, 0, Math.PI * 2);
          }
          ctx.fill();
          break;
        }
        case 'crater': {
          const r = 26 * d.size;
          ctx.fillStyle = 'rgba(18, 16, 14, 0.38)';
          ctx.beginPath();
          ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(18, 16, 14, 0.45)';
          ctx.beginPath();
          ctx.arc(d.x, d.y, r * 0.55, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(60, 52, 44, 0.5)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let i = 0; i < 7; i++) {
            const ang = d.rot + i * 0.9;
            ctx.moveTo(d.x + Math.cos(ang) * r * 0.6, d.y + Math.sin(ang) * r * 0.6);
            ctx.lineTo(d.x + Math.cos(ang) * r * 1.15, d.y + Math.sin(ang) * r * 1.15);
          }
          ctx.stroke();
          break;
        }
      }
    }
  }
}
