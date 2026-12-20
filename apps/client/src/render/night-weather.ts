import type { MapDef, NightTwist } from '@chokepoint/engine';

const RAIN_PARTICLES = Array.from({ length: 76 }, (_, i) => ({
  x: (i * 0.61803398875) % 1,
  y: (i * 0.75487766625) % 1,
  speed: 0.56 + (i % 9) * 0.047,
  length: 8 + i % 12,
}));

/** Paint exterior weather before the renderer's readable combat overlays. All coordinates are CSS pixels. */
export function drawNightWeather(
  ctx: CanvasRenderingContext2D, twist: NightTwist, map: MapDef,
  width: number, height: number, originX: number, originY: number, zoom: number,
  playerX: number, playerY: number, nowMs: number,
): void {
  if (twist === 'power_outage') return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  for (const zone of map.zones) {
    if (zone.kind !== 'compound_floor' && zone.kind !== 'outbuilding_floor') continue;
    ctx.rect(originX + zone.x * zoom, originY + zone.y * zoom, zone.w * zoom, zone.h * zoom);
  }
  ctx.clip('evenodd');

  if (twist === 'heavy_fog') {
    // Keep the entire local melee range clear while the far exterior loses contrast.
    const clearRadius = 105 * zoom;
    const sight = ctx.createRadialGradient(playerX, playerY, clearRadius, playerX, playerY, clearRadius + 245 * zoom);
    sight.addColorStop(0, 'rgba(13, 21, 20, 0)');
    sight.addColorStop(1, 'rgba(13, 21, 20, 0.33)');
    ctx.fillStyle = sight;
    ctx.fillRect(0, 0, width, height);

    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.moveTo(playerX + clearRadius, playerY);
    ctx.arc(playerX, playerY, clearRadius, 0, Math.PI * 2);
    ctx.clip('evenodd');
    for (let i = 0; i < 5; i++) {
      const r = 116 + i * 20;
      const x = (nowMs * (0.026 + i * 0.006) + i * 191) % (width + 2 * r) - r;
      const y = height * (i + 0.6) / 5.3 + Math.sin(nowMs / 2800 + i) * 26;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1.65, 0.48);
      const bank = ctx.createRadialGradient(0, 0, 6, 0, 0, r);
      bank.addColorStop(0, 'rgba(132, 154, 138, 0.21)');
      bank.addColorStop(0.55, 'rgba(104, 126, 118, 0.12)');
      bank.addColorStop(1, 'rgba(104, 126, 118, 0)');
      ctx.fillStyle = bank;
      ctx.fillRect(-r, -r, 2 * r, 2 * r);
      ctx.restore();
    }
  } else {
    const flashAge = (nowMs + 3600) % 12600;
    if (flashAge < 120) {
      ctx.fillStyle = `rgba(175, 200, 228, ${0.31 * (1 - flashAge / 120)})`;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.strokeStyle = 'rgba(162, 188, 204, 0.33)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const drop of RAIN_PARTICLES) {
      const x = (drop.x * (width + 32) + nowMs * drop.speed * 0.29) % (width + 32) - 16;
      const y = (drop.y * (height + 40) + nowMs * drop.speed) % (height + 40) - 20;
      ctx.moveTo(x, y);
      ctx.lineTo(x + drop.length * 0.29, y + drop.length);
    }
    ctx.stroke();
  }
  ctx.restore();
}
