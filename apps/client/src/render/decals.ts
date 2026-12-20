/**
 * Lightweight pooled floor decals for the current wave: ejected brass, bullet scorch marks,
 * blood / acid splatter and explosion craters. Fixed-size ring buffer (no per-event
 * allocation); everything is cleared when a wave is cleared.
 */

export type DecalKind = 'brass' | 'scorch' | 'blood' | 'acid' | 'crater' | 'glass';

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
        case 'blood': {
          ctx.fillStyle = 'rgba(110, 18, 18, 0.52)';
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
        case 'acid': {
          // Wet organic multi-lobe sizzling acid puddle that fades gently over ~6.5s
          const fade = Math.max(0, 1 - Math.max(0, d.age - 1.5) / 5.0);
          if (fade <= 0.02) {
            d.active = false;
            break;
          }
          const lobes = 5 + (h % 3);
          // Necrotic dark olive outer rim
          ctx.fillStyle = `rgba(28, 46, 20, ${(0.62 * fade).toFixed(2)})`;
          ctx.beginPath();
          for (let i = 0; i < lobes; i++) {
            const hh = (h >>> (i * 3)) & 0xff;
            const ang = d.rot + i * 1.45 + hh / 90;
            const dist = (i === 0 ? 0 : 5.5 + (hh % 12)) * d.size;
            const rr = (i === 0 ? 11.5 : 3.2 + (hh % 5.5)) * d.size;
            const bx = d.x + Math.cos(ang) * dist;
            const by = d.y + Math.sin(ang) * dist;
            ctx.moveTo(bx + rr, by);
            ctx.arc(bx, by, rr, 0, Math.PI * 2);
          }
          ctx.fill();

          // Wet translucent toxic green body
          ctx.fillStyle = `rgba(77, 139, 40, ${(0.56 * fade).toFixed(2)})`;
          ctx.beginPath();
          for (let i = 0; i < lobes; i++) {
            const hh = (h >>> (i * 3)) & 0xff;
            const ang = d.rot + i * 1.45 + hh / 90;
            const dist = (i === 0 ? 0 : 5 + (hh % 10.5)) * d.size;
            const rr = (i === 0 ? 9.2 : 2.3 + (hh % 4.4)) * d.size;
            const bx = d.x + Math.cos(ang) * dist;
            const by = d.y + Math.sin(ang) * dist;
            ctx.moveTo(bx + rr, by);
            ctx.arc(bx, by, rr, 0, Math.PI * 2);
          }
          ctx.fill();

          // Bioluminescent sizzling inner core & fizzing micro-bubbles
          const sizzle = Math.max(0, 1 - d.age / 3.2);
          ctx.fillStyle = `rgba(182, 232, 75, ${((0.35 + 0.4 * sizzle) * fade).toFixed(2)})`;
          ctx.beginPath();
          for (let i = 0; i < 4; i++) {
            const hh = (h >>> (i * 5 + 1)) & 0xff;
            const ang = d.rot + i * 1.9 + hh / 60;
            const dist = (i === 0 ? 1.5 : 3.5 + (hh % 7)) * d.size;
            const pulse = 0.7 + 0.45 * Math.sin(d.age * 11 + i * 2.1 + hh);
            const rr = (1.3 + (i === 0 ? 1.4 : (hh % 2))) * d.size * pulse;
            const bx = d.x + Math.cos(ang) * dist;
            const by = d.y + Math.sin(ang) * dist;
            ctx.moveTo(bx + rr, by);
            ctx.arc(bx, by, Math.max(0.6, rr), 0, Math.PI * 2);
          }
          ctx.fill();
          break;
        }
        case 'glass': {
          // Sharp glinting broken window glass shards on the floor
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.rot);
          for (let i = 0; i < 4; i++) {
            const hh = (h >>> (i * 4)) & 0xff;
            const sx = ((hh % 26) - 13) * d.size;
            const sy = (((hh >>> 4) % 24) - 12) * d.size;
            const sz = (2.4 + (hh % 3.2)) * d.size;
            ctx.fillStyle = i % 2 === 0 ? 'rgba(205, 236, 244, 0.52)' : 'rgba(148, 198, 212, 0.44)';
            ctx.beginPath();
            ctx.moveTo(sx, sy - sz);
            ctx.lineTo(sx + sz * 0.9, sy + sz * 0.4);
            ctx.lineTo(sx - sz * 0.7, sy + sz * 0.7);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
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
