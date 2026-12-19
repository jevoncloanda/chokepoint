import {
  DEFAULT_MAP,
  getActiveWeaponSlot,
  WEAPONS,
  type MapDef,
  type PlayerState,
  type SimEvent,
  type Snapshot,
} from '@chokepoint/engine';
import type { SnapshotInterpolator } from './interp';
import { bakeMapChunks, type BakedMapChunks } from './map-chunks';

interface TracerFx {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  age: number;
  maxAge: number;
  hit: boolean;
}

interface ExplosionFx {
  x: number;
  y: number;
  radius: number;
  age: number;
  maxAge: number;
}

interface FloatingTextFx {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  maxAge: number;
}

const SQUAD_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#ec4899', '#8b5cf6', '#06b6d4'];

/**
 * Door Kickers-inspired muted daylight cutaway 2D Canvas renderer.
 * - Uses baked 512x512 static map chunks.
 * - Zero ctx.shadowBlur in hot loops.
 */
export class CutawayRenderer {
  private map: MapDef;
  private baked: BakedMapChunks;
  private camX = 1600;
  private camY = 1400;
  private zoom = 1;

  private tracers: TracerFx[] = [];
  private explosions: ExplosionFx[] = [];
  private texts: FloatingTextFx[] = [];

  constructor(map: MapDef = DEFAULT_MAP) {
    this.map = map;
    this.baked = bakeMapChunks(map);
  }

  pushEvents(events: readonly SimEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'shot') {
        this.tracers.push({
          x1: ev.x1,
          y1: ev.y1,
          x2: ev.x2,
          y2: ev.y2,
          age: 0,
          maxAge: 0.1,
          hit: Boolean(ev.hitEnemy),
        });
      } else if (ev.type === 'explosion') {
        this.explosions.push({
          x: ev.x,
          y: ev.y,
          radius: ev.radius,
          age: 0,
          maxAge: 0.42,
        });
      } else if (ev.type === 'pickup') {
        this.texts.push({
          x: ev.x,
          y: ev.y - 16,
          text: ev.label,
          color: ev.kind === 'salvage' ? '#fbbf24' : '#e2e8f0',
          age: 0,
          maxAge: 0.9,
        });
      } else if (ev.type === 'barricade_built') {
        this.texts.push({
          x: ev.x,
          y: ev.y - 14,
          text: 'FORTIFIED',
          color: '#fbbf24',
          age: 0,
          maxAge: 0.75,
        });
      } else if (ev.type === 'player_revived') {
        this.texts.push({
          x: ev.x,
          y: ev.y - 24,
          text: 'REVIVED',
          color: '#34d399',
          age: 0,
          maxAge: 1.0,
        });
      }
    }
  }

  screenToWorld(
    screenX: number,
    screenY: number,
    viewportW: number,
    viewportH: number
  ): { x: number; y: number } {
    return {
      x: (screenX - viewportW * 0.5) / this.zoom + this.camX,
      y: (screenY - viewportH * 0.5) / this.zoom + this.camY,
    };
  }

  render(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot | null,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number,
    nowMs: number,
    dtSec: number
  ): void {
    // Update transient FX
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].age += dtSec;
      if (this.tracers[i].age >= this.tracers[i].maxAge) this.tracers.splice(i, 1);
    }
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].age += dtSec;
      if (this.explosions[i].age >= this.explosions[i].maxAge) this.explosions.splice(i, 1);
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      this.texts[i].age += dtSec;
      this.texts[i].y -= 28 * dtSec;
      if (this.texts[i].age >= this.texts[i].maxAge) this.texts.splice(i, 1);
    }

    ctx.fillStyle = '#24292e';
    ctx.fillRect(0, 0, viewportW, viewportH);

    // Responsive zoom so mobile landscape (844x390) still sees generous tactical surroundings
    this.zoom = viewportH < 480 ? 0.68 : 0.92;

    const alpha = interpolator.getRenderAlpha(nowMs);
    if (snap) {
      const local = snap.players.find((p) => p.id === localPlayerId) ?? snap.players[0];
      if (local) {
        const lp = interpolator.getInterpolatedPlayerPos(local, localPlayerId, alpha);
        const leadX = Math.cos(localAimAngle) * 55;
        const leadY = Math.sin(localAimAngle) * 55;
        const targetX = lp.x + leadX;
        const targetY = lp.y + leadY;
        const lerpRate = Math.min(1, dtSec * 8.5);
        this.camX += (targetX - this.camX) * lerpRate;
        this.camY += (targetY - this.camY) * lerpRate;
      }
    }

    const halfW = (viewportW * 0.5) / this.zoom;
    const halfH = (viewportH * 0.5) / this.zoom;
    this.camX = Math.max(halfW * 0.4, Math.min(this.map.width - halfW * 0.4, this.camX));
    this.camY = Math.max(halfH * 0.4, Math.min(this.map.height - halfH * 0.4, this.camY));

    ctx.save();
    ctx.translate(viewportW * 0.5, viewportH * 0.5);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.camX, -this.camY);

    // 1. Blit only visible baked 512x512 map chunks
    const minCol = Math.max(0, Math.floor((this.camX - halfW) / this.baked.chunkSize));
    const maxCol = Math.min(
      this.baked.cols - 1,
      Math.floor((this.camX + halfW) / this.baked.chunkSize)
    );
    const minRow = Math.max(0, Math.floor((this.camY - halfH) / this.baked.chunkSize));
    const maxRow = Math.min(
      this.baked.rows - 1,
      Math.floor((this.camY + halfH) / this.baked.chunkSize)
    );

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const chunk = this.baked.chunks[r * this.baked.cols + c];
        ctx.drawImage(chunk, c * this.baked.chunkSize, r * this.baked.chunkSize);
      }
    }

    if (snap) {
      this.drawSupplyStations(ctx);
      this.drawTraps(ctx, snap);
      this.drawBarricades(ctx, snap);
      this.drawContainers(ctx, snap);
      this.drawDrops(ctx, snap);
      this.drawEnemies(ctx, snap, interpolator, alpha);
      this.drawPlayers(ctx, snap, interpolator, localPlayerId, localAimAngle, alpha);
      this.drawProjectiles(ctx, snap);
      this.drawEffects(ctx);
    }

    ctx.restore();

    if (snap) {
      this.drawMinimap(ctx, viewportW, viewportH, snap, localPlayerId);
    }
  }

  private drawSupplyStations(ctx: CanvasRenderingContext2D): void {
    for (const st of this.map.supplyStations) {
      ctx.fillStyle = st.kind === 'ammo' ? '#3f4b56' : '#3d544c';
      ctx.fillRect(st.x - 24, st.y - 16, 48, 32);
      ctx.strokeStyle = st.kind === 'ammo' ? '#fbbf24' : '#34d399';
      ctx.lineWidth = 2;
      ctx.strokeRect(st.x - 24, st.y - 16, 48, 32);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 10px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.kind === 'ammo' ? 'AMMO' : 'MED', st.x, st.y);
    }
  }

  private drawTraps(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const tr of snap.traps) {
      if (!tr.built) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.kind === 'wire' ? tr.radius * 0.65 : tr.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (tr.kind === 'wire') {
        ctx.fillStyle = 'rgba(71, 85, 105, 0.22)';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          ctx.moveTo(tr.x + Math.cos(a) * (tr.radius * 0.35), tr.y + Math.sin(a) * (tr.radius * 0.35));
          ctx.lineTo(tr.x + Math.cos(a + 0.9) * tr.radius, tr.y + Math.sin(a + 0.9) * tr.radius);
        }
        ctx.stroke();
      } else {
        // Explosive red drum barrel
        ctx.fillStyle = 'rgba(15, 20, 25, 0.28)';
        ctx.beginPath();
        ctx.arc(tr.x + 4, tr.y + 5, tr.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#c8322b';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius - 5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  private drawBarricades(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const b of snap.barricades) {
      if (b.hp <= 0) {
        // Subtle dashed doorway fortification outline
        ctx.save();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(b.x + 3, b.y + 3, b.w - 6, b.h - 6);
        ctx.restore();
        continue;
      }

      const ratio = b.hp / b.maxHp;
      const planks = Math.max(1, Math.ceil(ratio * 4));
      for (let p = 0; p < planks; p++) {
        ctx.fillStyle = p % 2 === 0 ? '#a16c3c' : '#8a592e';
        ctx.strokeStyle = '#3d2614';
        ctx.lineWidth = 1.5;
        if (b.orientation === 'h') {
          const py = b.y + 2 + (p * (b.h - 4)) / 4;
          const ph = Math.max(4, (b.h - 6) / 4);
          ctx.fillRect(b.x + 2, py, b.w - 4, ph);
          ctx.strokeRect(b.x + 2, py, b.w - 4, ph);
        } else {
          const px = b.x + 2 + (p * (b.w - 4)) / 4;
          const pw = Math.max(4, (b.w - 6) / 4);
          ctx.fillRect(px, b.y + 2, pw, b.h - 4);
          ctx.strokeRect(px, b.y + 2, pw, b.h - 4);
        }
      }
    }
  }

  private drawContainers(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const c of snap.containers) {
      ctx.fillStyle = 'rgba(15, 20, 24, 0.25)';
      ctx.fillRect(c.x - 16, c.y - 10, 38, 28);

      if (c.opened) {
        ctx.fillStyle = '#575c61';
        ctx.fillRect(c.x - 18, c.y - 14, 36, 28);
        ctx.strokeStyle = '#2d3238';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 18, c.y - 14, 36, 28);
        continue;
      }

      if (c.kind === 'weapon') {
        ctx.fillStyle = '#4c5b3e';
        ctx.fillRect(c.x - 20, c.y - 13, 40, 26);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 20, c.y - 13, 40, 26);
      } else if (c.kind === 'med') {
        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(c.x - 16, c.y - 14, 32, 28);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(c.x - 3, c.y - 9, 6, 18);
        ctx.fillRect(c.x - 9, c.y - 3, 18, 6);
        ctx.strokeStyle = '#374151';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 16, c.y - 14, 32, 28);
      } else {
        ctx.fillStyle = '#9c7c4e';
        ctx.fillRect(c.x - 18, c.y - 14, 36, 28);
        ctx.strokeStyle = '#3f2e18';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 18, c.y - 14, 36, 28);
      }

      if (c.openProgress > 0) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(
          c.x,
          c.y,
          26,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * c.openProgress
        );
        ctx.stroke();
      }
    }
  }

  private drawDrops(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const d of snap.drops) {
      ctx.save();
      if (d.kind === 'salvage') {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(d.x, d.y, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (d.kind === 'ammo') {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(d.x - 8, d.y - 6, 16, 12);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(d.x - 8, d.y - 6, 16, 12);
      } else if (d.kind === 'weapon' && d.weaponId) {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(d.x - 22, d.y - 10, 44, 20);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.strokeRect(d.x - 22, d.y - 10, 44, 20);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(WEAPONS[d.weaponId].name, d.x, d.y);
      } else if (d.kind === 'utility') {
        ctx.fillStyle = d.utilityType === 'medkit' ? '#ef4444' : '#4d7c0f';
        ctx.beginPath();
        ctx.arc(d.x, d.y, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawEnemies(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    alpha: number
  ): void {
    for (const e of snap.enemies) {
      const pos = interpolator.getInterpolatedEnemyPos(e.id, e.x, e.y, alpha);

      // Ground shadow
      ctx.fillStyle = 'rgba(15, 20, 24, 0.28)';
      ctx.beginPath();
      ctx.arc(pos.x + 4, pos.y + 5, e.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.rotate(e.angle);

      if (e.kind === 'brute') {
        ctx.fillStyle = e.slowTimer > 0 ? '#7c3aed' : '#7f1d1d';
        ctx.fillRect(-e.radius * 0.85, -e.radius * 0.9, e.radius * 1.7, e.radius * 1.8);
        ctx.fillStyle = '#450a0a';
        ctx.beginPath();
        ctx.arc(2, 0, e.radius * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.kind === 'spitter') {
        ctx.fillStyle = e.slowTimer > 0 ? '#0ea5e9' : '#65a30d';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#bef264';
        ctx.beginPath();
        ctx.arc(e.radius * 0.45, 0, 5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = e.slowTimer > 0 ? '#6366f1' : '#b91c1c';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fca5a5';
        ctx.fillRect(4, -4, 8, 8);
      }

      ctx.strokeStyle = '#18181b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (e.hp < e.maxHp) {
        const bw = e.radius * 2;
        const bx = pos.x - bw * 0.5;
        const by = pos.y - e.radius - 10;
        ctx.fillStyle = '#18181b';
        ctx.fillRect(bx, by, bw, 4);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), 4);
      }
    }
  }

  private drawPlayers(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number,
    alpha: number
  ): void {
    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      const isLocal = p.id === localPlayerId;
      const aim = isLocal ? localAimAngle : p.aimAngle;
      const vestColor = SQUAD_COLORS[p.colorIndex % SQUAD_COLORS.length];

      // Subtle tactical laser sight for local player
      if (isLocal) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pos.x + Math.cos(aim) * 20, pos.y + Math.sin(aim) * 20);
        ctx.lineTo(pos.x + Math.cos(aim) * 260, pos.y + Math.sin(aim) * 260);
        ctx.stroke();
        ctx.restore();
      }

      // Ground shadow
      ctx.fillStyle = 'rgba(12, 16, 20, 0.3)';
      ctx.beginPath();
      ctx.arc(pos.x + 4, pos.y + 5, 16, 0, Math.PI * 2);
      ctx.fill();

      // Downed pulsing ring & revive progress arc
      if (p.status === 'downed') {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 24, 0, Math.PI * 2);
        ctx.stroke();

        if (p.reviveProgress > 0) {
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(
            pos.x,
            pos.y,
            29,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * p.reviveProgress
          );
          ctx.stroke();
        }
      }

      // Operator body & weapon silhouette
      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.rotate(aim);

      // Tactical shoulders
      ctx.fillStyle = p.status === 'downed' ? '#7f1d1d' : vestColor;
      ctx.fillRect(-10, -14, 18, 28);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.strokeRect(-10, -14, 18, 28);

      // Gun silhouette
      const weaponId = getActiveWeaponSlot(p).weaponId;
      ctx.fillStyle = '#18181b';
      if (weaponId === 'glock17') {
        ctx.fillRect(8, 2, 13, 4);
      } else if (weaponId === 'm870') {
        ctx.fillRect(6, 1, 22, 5);
        ctx.fillStyle = '#78350f';
        ctx.fillRect(10, 1, 8, 5);
      } else if (weaponId === 'mp5') {
        ctx.fillRect(6, 1, 18, 5);
      } else {
        ctx.fillRect(5, 1, 25, 5);
        ctx.fillStyle = '#92400e';
        ctx.fillRect(9, 1, 8, 5);
      }

      // Helmet
      ctx.fillStyle = '#272c33';
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = isLocal ? 2 : 1.2;
      ctx.stroke();

      ctx.restore();

      // Reload ring
      if (p.reloadTimer > 0) {
        const def = WEAPONS[getActiveWeaponSlot(p).weaponId];
        const frac = 1 - Math.min(1, p.reloadTimer / def.reloadSec);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
      }

      // Nameplate & HP bar
      this.drawPlayerTag(ctx, p, pos.x, pos.y);
    }
  }

  private drawPlayerTag(ctx: CanvasRenderingContext2D, p: PlayerState, x: number, y: number): void {
    const bw = 36;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(x - bw * 0.5, y - 30, bw, 5);
    ctx.fillStyle = p.status === 'downed' ? '#ef4444' : p.hp > 40 ? '#22c55e' : '#f59e0b';
    ctx.fillRect(x - bw * 0.5, y - 30, bw * (p.hp / p.maxHp), 5);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const label = p.status === 'downed' ? `${p.name} [DOWN]` : p.ready ? `${p.name} ✓` : p.name;
    ctx.fillText(label, x, y - 33);
  }

  private drawProjectiles(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const pr of snap.projectiles) {
      if (pr.kind === 'acid') {
        ctx.fillStyle = '#a3e635';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#1f2937';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  private drawEffects(ctx: CanvasRenderingContext2D): void {
    for (const tr of this.tracers) {
      const a = 1 - tr.age / tr.maxAge;
      ctx.strokeStyle = tr.hit
        ? `rgba(251, 191, 36, ${a.toFixed(2)})`
        : `rgba(254, 243, 199, ${(a * 0.85).toFixed(2)})`;
      ctx.lineWidth = 2.4 * a;
      ctx.beginPath();
      ctx.moveTo(tr.x1, tr.y1);
      ctx.lineTo(tr.x2, tr.y2);
      ctx.stroke();

      // Muzzle flash on fresh shot
      if (tr.age < 0.04) {
        ctx.fillStyle = 'rgba(253, 224, 71, 0.9)';
        ctx.beginPath();
        ctx.arc(tr.x1, tr.y1, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (const ex of this.explosions) {
      const t = ex.age / ex.maxAge;
      const r = ex.radius * (0.35 + 0.65 * t);
      ctx.fillStyle = `rgba(249, 115, 22, ${((1 - t) * 0.45).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(254, 215, 170, ${(1 - t).toFixed(2)})`;
      ctx.lineWidth = 4 * (1 - t);
      ctx.stroke();
    }

    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    for (const ft of this.texts) {
      const a = Math.max(0, 1 - ft.age / ft.maxAge);
      ctx.globalAlpha = a;
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;
  }

  private drawMinimap(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot,
    localPlayerId: string
  ): void {
    const compact = viewportH < 480;
    const mapW = compact ? 116 : 156;
    const mapH = Math.round((mapW * this.map.height) / this.map.width);
    const x0 = viewportW - mapW - 12;
    const y0 = compact ? 48 : 56;
    const sx = mapW / this.map.width;
    const sy = mapH / this.map.height;

    ctx.save();
    ctx.fillStyle = 'rgba(18, 22, 27, 0.82)';
    ctx.fillRect(x0, y0, mapW, mapH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0, y0, mapW, mapH);

    // Compound & outbuilding zones
    for (const z of this.map.zones) {
      if (z.kind === 'compound_floor') {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
        ctx.fillRect(x0 + z.x * sx, y0 + z.y * sy, z.w * sx, z.h * sy);
      } else if (z.kind === 'outbuilding_floor') {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.fillRect(x0 + z.x * sx, y0 + z.y * sy, z.w * sx, z.h * sy);
      }
    }

    // Unopened crates
    ctx.fillStyle = '#fbbf24';
    for (const c of snap.containers) {
      if (c.opened) continue;
      ctx.fillRect(x0 + c.x * sx - 1.5, y0 + c.y * sy - 1.5, 3, 3);
    }

    // Enemies
    ctx.fillStyle = '#ef4444';
    for (const e of snap.enemies) {
      ctx.fillRect(x0 + e.x * sx - 1.5, y0 + e.y * sy - 1.5, 3, 3);
    }

    // Players
    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      ctx.fillStyle =
        p.status === 'downed'
          ? '#f87171'
          : p.id === localPlayerId
            ? '#ffffff'
            : SQUAD_COLORS[p.colorIndex % SQUAD_COLORS.length];
      ctx.beginPath();
      ctx.arc(x0 + p.x * sx, y0 + p.y * sy, p.id === localPlayerId ? 3.5 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
