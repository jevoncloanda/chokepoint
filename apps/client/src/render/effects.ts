import type { MapDef, ProjectileState, WindowState } from '@chokepoint/engine';

const AMBIENT_TILE = 256;

/** Slow, phase-shifted ballast flutter, independent of the existing hit/outage flicker. */
export function ambientLampFlicker(x: number, y: number, nowMs: number): number {
  const seed = x * 0.017 + y * 0.031;
  return 0.975 + 0.016 * Math.sin(nowMs * 0.0037 + seed)
    + 0.009 * Math.sin(nowMs * 0.011 + seed * 1.7);
}

/** Tiny motes stay in the core of the lamp pool and inherit its power and tint. */
export function drawLampDust(
  ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, zoom: number,
  cold: boolean, power: number, nowMs: number, seed: number,
): void {
  ctx.fillStyle = cold ? '#d4ebe6' : '#ffe0a5';
  for (let i = 0; i < 8; i++) {
    const age = (nowMs * (0.00010 + i * 0.000006) + i * 0.618) % 1;
    const px = x + radius * (Math.sin(seed + i * 2.4) * 0.66 + 0.15 * Math.sin(age * 6.28 + i));
    const py = y + radius * (0.66 - age * 1.32);
    const size = (0.9 + (i % 3) * 0.45) * zoom;
    ctx.globalAlpha = 0.3 * power * (4 * age * (1 - age));
    ctx.fillRect(px, py, size, size);
  }
  ctx.globalAlpha = 1;
}

/** World-anchored exterior drift; only visible tiles are visited, with no emitter objects. */
export function drawExteriorNightParticles(
  ctx: CanvasRenderingContext2D, map: MapDef, left: number, top: number,
  right: number, bottom: number, nowMs: number,
): void {
  const minCol = Math.max(0, Math.floor(left / AMBIENT_TILE));
  const minRow = Math.max(0, Math.floor(top / AMBIENT_TILE));
  const maxCol = Math.floor(Math.min(right, map.width) / AMBIENT_TILE);
  const maxRow = Math.floor(Math.min(bottom, map.height) / AMBIENT_TILE);
  ctx.fillStyle = '#b8cbd2';
  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      for (let i = 0; i < 5; i++) {
        const seed = (Math.imul(col + 1, 73856093) ^ Math.imul(row + 1, 19349663)
          ^ Math.imul(i + 1, 83492791)) >>> 0;
        const age = (nowMs * (0.000055 + i * 0.000009) + (seed & 255) / 256) % 1;
        // Drift within each tile; fade to zero before the motion wraps.
        const x = col * AMBIENT_TILE + 12 + ((seed >>> 8) & 255) * 0.72 + age * 54;
        const y = row * AMBIENT_TILE + 9 + ((seed >>> 16) & 255) * 0.89 + Math.sin(age * 6.28 + i) * 7;
        const size = 1.25 + (i % 3) * 0.5;
        if (x + size < left || x > right || y + size < top || y > bottom
          || x + size > map.width || y + size > map.height) continue;
        let indoors = false;
        for (let z = 0; z < map.zones.length; z++) {
          const zone = map.zones[z];
          if ((zone.kind === 'compound_floor' || zone.kind === 'outbuilding_floor')
            && x + size > zone.x && x < zone.x + zone.w && y + size > zone.y && y < zone.y + zone.h) {
            indoors = true;
            break;
          }
        }
        if (indoors) continue;
        ctx.globalAlpha = 0.22 * (4 * age * (1 - age));
        ctx.fillRect(x, y, size, size);
      }
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * Pure Canvas2D tactical FX & architectural window drawing helpers.
 * No canvas blur filters, zero per-frame allocations, zero net imports.
 */

function idHash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
}

/**
 * Render an organic wobbling acid/bile globule aligned to projectile velocity:
 * dark necrotic-olive outline (#1c2e14), translucent toxic green body (#4d8b28),
 * bright bioluminescent bile core (#b6e84b) + pulsing internal bubbles.
 */
export function drawOrganicAcidGlobule(
  ctx: CanvasRenderingContext2D,
  pr: ProjectileState,
  nowMs: number,
): void {
  const angle = Math.atan2(pr.vy, pr.vx);
  const seed = idHash(pr.id) * 0.031;
  const t = nowMs * 0.017 + seed;
  const r = pr.radius;
  const wobA = Math.sin(t) * 1.45;
  const wobB = Math.cos(t * 1.37 + 1.1) * 1.25;
  const pulse = 1 + 0.1 * Math.sin(t * 1.9);

  ctx.save();
  ctx.translate(pr.x, pr.y);
  ctx.rotate(angle);

  // Subtle trailing slime tendril behind the droplet
  ctx.fillStyle = 'rgba(77, 139, 40, 0.55)';
  ctx.beginPath();
  ctx.moveTo(-r * 0.6, -r * 0.45);
  ctx.quadraticCurveTo(-r * 2.1, wobA * 0.65, -r * 2.8, wobB * 0.45);
  ctx.quadraticCurveTo(-r * 1.9, r * 0.45 + wobA * 0.35, -r * 0.6, r * 0.45);
  ctx.closePath();
  ctx.fill();

  // Organic irregular teardrop/blob silhouette
  ctx.beginPath();
  ctx.moveTo(r * 1.45 * pulse, 0);
  ctx.bezierCurveTo(
    r * 1.25, -r * 1.05 + wobA * 0.4,
    -r * 0.25, -r * 1.18 - wobB * 0.45,
    -r * 1.35, -r * 0.32 + wobA * 0.35,
  );
  ctx.quadraticCurveTo(-r * 1.95, wobB * 0.5, -r * 1.35, r * 0.34 + wobA * 0.35);
  ctx.bezierCurveTo(
    -r * 0.2, r * 1.18 + wobB * 0.4,
    r * 1.25, r * 1.05 - wobA * 0.4,
    r * 1.45 * pulse, 0,
  );
  ctx.closePath();
  ctx.fillStyle = 'rgba(77, 139, 40, 0.9)';
  ctx.fill();
  ctx.strokeStyle = '#1c2e14';
  ctx.lineWidth = 2.1;
  ctx.stroke();

  // Translucent mid-bile lobe
  ctx.fillStyle = 'rgba(130, 198, 52, 0.78)';
  ctx.beginPath();
  ctx.ellipse(r * 0.22, wobA * 0.14, r * 0.85 * pulse, r * 0.62, wobB * 0.08, 0, Math.PI * 2);
  ctx.fill();

  // Bright bioluminescent bile core
  ctx.fillStyle = '#b6e84b';
  ctx.beginPath();
  ctx.ellipse(r * 0.42, -wobB * 0.1, r * 0.48 * pulse, r * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();

  // Tiny internal pulsing bubbles
  ctx.fillStyle = '#e7fa9c';
  ctx.beginPath();
  ctx.arc(r * 0.65, -r * 0.15 + wobA * 0.12, 1.35, 0, Math.PI * 2);
  ctx.arc(-r * 0.22, r * 0.24 - wobB * 0.12, 1.1, 0, Math.PI * 2);
  ctx.arc(r * 0.1, -r * 0.35, 0.95, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * Render a brief crimson 3-claw swipe arc in front of an attacking zombie.
 */
export function drawClawSlash(
  ctx: CanvasRenderingContext2D,
  radius: number,
  phase: number,
  swing: 1 | -1,
): void {
  if (phase < 0.18 || phase > 0.78) return;
  const localT = (phase - 0.18) / 0.6;
  const alpha = Math.sin(localT * Math.PI) * 0.88;
  const arcSpan = 1.25;
  const startA = -arcSpan * 0.5 * swing;
  const endA = startA + arcSpan * Math.min(1, localT * 1.45) * swing;
  const ccw = swing < 0;

  ctx.save();
  ctx.lineCap = 'round';
  for (let claw = -1; claw <= 1; claw++) {
    const r = radius + 11 + claw * 4.2;
    ctx.strokeStyle = `rgba(185, 28, 28, ${(alpha * (claw === 0 ? 0.95 : 0.72)).toFixed(2)})`;
    ctx.lineWidth = claw === 0 ? 2.6 : 1.7;
    ctx.beginPath();
    ctx.arc(3, 0, r, startA, endA, ccw);
    ctx.stroke();
  }
  // Bright crimson-white leading edge glint
  ctx.strokeStyle = `rgba(254, 202, 202, ${(alpha * 0.75).toFixed(2)})`;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(3, 0, radius + 11, endA - 0.22 * swing, endA, ccw);
  ctx.stroke();
  ctx.restore();
}

/**
 * Render a recessed exterior compound window with intact glass sheen, shattered corner shards,
 * Tier 1 Wood Planks, or Tier 2 Steel Bars / Mesh.
 */
export function drawWindowUnit(
  ctx: CanvasRenderingContext2D,
  win: WindowState,
  shudder: number,
  material: 'wood' | 'steel',
): void {
  const horizontal = win.orientation === 'h';
  const span = horizontal ? win.w : win.h;
  const depth = horizontal ? win.h : win.w;
  const jitter = shudder > 0 ? Math.sin(shudder * 82) * shudder * 3.2 : 0;

  ctx.save();
  ctx.translate(win.x + win.w * 0.5 + (horizontal ? 0 : jitter), win.y + win.h * 0.5 + (horizontal ? jitter : 0));
  if (!horizontal) ctx.rotate(Math.PI / 2);

  const hx = span * 0.5;
  const hy = depth * 0.5;

  // Recessed stone/wood sill + outer jamb shadows
  ctx.fillStyle = material === 'steel' ? '#2c3236' : '#3a2b1e';
  ctx.fillRect(-hx, -hy + 2, span, depth - 4);
  ctx.strokeStyle = '#121412';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(-hx, -hy + 2, span, depth - 4);

  // Dark inner window channel
  ctx.fillStyle = '#14191b';
  ctx.fillRect(-hx + 4, -5, span - 8, 10);

  // Sill lip highlight (top-left light)
  ctx.fillStyle = material === 'steel' ? 'rgba(182, 194, 198, 0.22)' : 'rgba(196, 168, 130, 0.2)';
  ctx.fillRect(-hx + 2, -hy + 3, span - 4, 2);

  if (win.glassIntact) {
    // Intact pale institutional glass pane + mullion divider + subtle diagonal reflection sheen
    ctx.fillStyle = 'rgba(148, 196, 206, 0.34)';
    ctx.fillRect(-hx + 5, -3.5, span - 10, 7);
    ctx.strokeStyle = 'rgba(218, 240, 246, 0.52)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let sx = -hx + 16; sx < hx - 12; sx += 26) {
      ctx.moveTo(sx, -3.2);
      ctx.lineTo(sx + 9, 3.2);
    }
    ctx.stroke();
    // Center mullion bar
    ctx.fillStyle = material === 'steel' ? '#3f474c' : '#533c29';
    ctx.fillRect(-2.5, -5.5, 5, 11);
  } else {
    // Jagged corner glass shards remaining in the frame
    ctx.fillStyle = 'rgba(186, 224, 232, 0.55)';
    ctx.beginPath();
    ctx.moveTo(-hx + 5, -3.5);
    ctx.lineTo(-hx + 15, -1);
    ctx.lineTo(-hx + 11, 3.5);
    ctx.lineTo(-hx + 5, 3.5);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(hx - 5, -3.5);
    ctx.lineTo(hx - 14, -2.5);
    ctx.lineTo(hx - 9, 2.5);
    ctx.lineTo(hx - 5, 3.5);
    ctx.closePath();
    ctx.fill();
  }

  // Tier 1: Nailed Wood Planks across the sill
  if (win.tier === 1 && win.hp > 0) {
    const damage = 1 - win.hp / Math.max(1, win.maxHp);
    const plankCount = damage > 0.55 ? 2 : 3;
    for (let i = 0; i < plankCount; i++) {
      const py = -7.5 + i * 5.8;
      const tilt = i === 1 ? -0.055 : i === 2 ? 0.04 : 0.02;
      ctx.save();
      ctx.translate(0, py);
      ctx.rotate(tilt);
      ctx.fillStyle = i % 2 === 0 ? '#785436' : '#65452b';
      ctx.fillRect(-hx + 2, -2.4, span - 4, 4.8);
      ctx.fillStyle = '#9c734c';
      ctx.fillRect(-hx + 4, -2.1, span - 8, 1.1);
      ctx.strokeStyle = '#1d140e';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-hx + 2, -2.4, span - 4, 4.8);
      // Nail heads
      ctx.fillStyle = '#aeb4ac';
      ctx.fillRect(-hx + 7, -0.8, 2, 2);
      ctx.fillRect(hx - 9, -0.8, 2, 2);
      ctx.restore();
    }
  } else if (win.tier === 2 && win.hp > 0) {
    // Tier 2: Riveted Steel Bars / Mesh (allows squad bullets cleanly OUT)
    ctx.fillStyle = '#3c4347';
    ctx.fillRect(-hx + 2, -6.5, span - 4, 3);
    ctx.fillRect(-hx + 2, 3.5, span - 4, 3);
    ctx.strokeStyle = '#121618';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-hx + 2, -6.5, span - 4, 3);
    ctx.strokeRect(-hx + 2, 3.5, span - 4, 3);

    // Cross-bars spaced so firing gaps read clearly
    for (let bx = -hx + 10; bx <= hx - 10; bx += 13) {
      ctx.fillStyle = '#1a2022';
      ctx.fillRect(bx - 2, -7.5, 4, 15);
      ctx.fillStyle = '#8b9692';
      ctx.fillRect(bx - 1, -6.5, 2, 13);
    }
    // Corner rivets
    ctx.fillStyle = '#c2c8be';
    ctx.fillRect(-hx + 5, -5.6, 2, 2);
    ctx.fillRect(hx - 7, -5.6, 2, 2);
    ctx.fillRect(-hx + 5, 4.2, 2, 2);
    ctx.fillRect(hx - 7, 4.2, 2, 2);
  }

  // Jamb end caps
  ctx.fillStyle = '#1c2020';
  ctx.fillRect(-hx, -hy + 1, 5, depth - 2);
  ctx.fillRect(hx - 5, -hy + 1, 5, depth - 2);

  // Subtle HP bar when damaged
  if (win.tier > 0 && win.hp > 0 && win.hp < win.maxHp) {
    const ratio = Math.max(0, win.hp / win.maxHp);
    ctx.fillStyle = 'rgba(12, 14, 16, 0.86)';
    ctx.fillRect(-20, -hy - 8, 40, 4);
    ctx.fillStyle = win.tier === 2 ? '#94a3b8' : '#d97706';
    ctx.fillRect(-19, -hy - 7, Math.round(38 * ratio), 2);
  }

  ctx.restore();
}

/**
 * Tight, soft crimson edge vignette for instant damage hits & low-HP heartbeat.
 * Stays clear of the center so combat readability on mobile screens is never obscured.
 */
export function drawDamageVignette(
  ctx: CanvasRenderingContext2D,
  viewportW: number,
  viewportH: number,
  intensity: number,
): void {
  if (intensity <= 0.01) return;
  const cx = viewportW * 0.5;
  const cy = viewportH * 0.5;
  const inner = Math.min(viewportW, viewportH) * 0.36;
  const outer = Math.hypot(cx, cy) * 1.08;
  const peak = Math.min(0.42, intensity * 0.38);

  ctx.save();
  const grad = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
  grad.addColorStop(0, 'rgba(120, 16, 16, 0)');
  grad.addColorStop(0.68, `rgba(120, 16, 16, ${(peak * 0.35).toFixed(3)})`);
  grad.addColorStop(1, `rgba(92, 10, 10, ${peak.toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, viewportW, viewportH);
  ctx.restore();
}

/**
 * Minimal radial reload progress arc drawn around the reticle (PC) or operator (touch).
 */
export function drawReloadArc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  progress: number,
): void {
  const p = Math.max(0, Math.min(1, progress));
  const start = -Math.PI * 0.5;
  const end = start + Math.PI * 2 * p;

  ctx.save();
  ctx.lineCap = 'round';
  // Subtle dark track ring
  ctx.strokeStyle = 'rgba(10, 12, 14, 0.72)';
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();

  // Muted groove
  ctx.strokeStyle = 'rgba(216, 210, 197, 0.16)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Active tungsten progress arc
  if (p > 0.01) {
    ctx.strokeStyle = p > 0.85 ? '#fde047' : '#cfa04e';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.arc(x, y, radius, start, end);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Crisp 4-tick diagonal hit-marker around the reticle (hit / kill / heavy kill).
 */
export function drawHitMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  alpha: number,
  kind: 'hit' | 'kill' | 'heavy',
): void {
  if (alpha <= 0.02) return;
  const inner = kind === 'heavy' ? 7 : 6;
  const outer = kind === 'heavy' ? 14 : kind === 'kill' ? 12.5 : 10.5;
  const expand = (1 - alpha) * 2.5;
  const i = inner + expand;
  const o = outer + expand;

  ctx.save();
  ctx.translate(Math.round(x) + 0.5, Math.round(y) + 0.5);
  ctx.lineCap = 'round';
  ctx.globalAlpha = alpha;

  // Dark backing for readability over bright flashes/floors
  ctx.strokeStyle = 'rgba(8, 10, 12, 0.86)';
  ctx.lineWidth = kind === 'heavy' ? 3.8 : 3.0;
  ctx.beginPath();
  ctx.moveTo(-o, -o); ctx.lineTo(-i, -i);
  ctx.moveTo(o, -o); ctx.lineTo(i, -i);
  ctx.moveTo(-o, o); ctx.lineTo(-i, i);
  ctx.moveTo(o, o); ctx.lineTo(i, i);
  ctx.stroke();

  ctx.strokeStyle = kind === 'heavy' ? '#fbbf24' : kind === 'kill' ? '#f87171' : '#f8fafc';
  ctx.lineWidth = kind === 'heavy' ? 2.1 : 1.6;
  ctx.stroke();
  ctx.restore();
}

/**
 * Brief world-space impact ring/cross pop on heavy or boss kills.
 */
export function drawWorldKillPop(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  progress: number,
  heavy: boolean,
): void {
  const a = Math.max(0, 1 - progress);
  if (a <= 0.02) return;
  const r = (heavy ? 10 : 7) + progress * (heavy ? 14 : 9);

  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = a * 0.85;
  ctx.strokeStyle = heavy ? '#fbbf24' : '#f87171';
  ctx.lineWidth = heavy ? 2.0 : 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Faint dashed parabolic trajectory arc + blast-radius landing ring for Frag Grenade aim & flight.
 * No canvas blur filters, zero allocations.
 */
export function drawFragTrajectory(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  blastRadius: number,
  cancelled: boolean,
): void {
  const dist = Math.hypot(tx - sx, ty - sy);
  const arcLift = Math.min(54, Math.max(14, dist * 0.16));
  const mx = (sx + tx) * 0.5;
  const my = (sy + ty) * 0.5 - arcLift;

  ctx.save();
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = cancelled ? 'rgba(148, 163, 184, 0.36)' : 'rgba(208, 170, 96, 0.62)';
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.quadraticCurveTo(mx, my, tx, ty);
  ctx.stroke();

  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = cancelled ? 'rgba(148, 163, 184, 0.28)' : 'rgba(197, 48, 48, 0.58)';
  ctx.fillStyle = cancelled ? 'rgba(148, 163, 184, 0.05)' : 'rgba(158, 58, 47, 0.12)';
  ctx.beginPath();
  ctx.arc(tx, ty, blastRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.fillStyle = cancelled ? 'rgba(148, 163, 184, 0.55)' : '#e7e1d6';
  ctx.beginPath();
  ctx.arc(tx, ty, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
