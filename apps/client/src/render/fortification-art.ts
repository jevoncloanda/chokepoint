import type { BarricadeTier, Rect, TrapSlotState } from '@chokepoint/engine';

type Doorway = Rect & { orientation: 'h' | 'v' };

export function drawHingedDoor(
  ctx: CanvasRenderingContext2D, door: Doorway, angle: number, material: 'wood' | 'steel',
  damage: number, boarded: boolean, broken = false, tier: BarricadeTier = 1,
): void {
  const horizontal = door.orientation === 'h';
  const span = horizontal ? door.w : door.h;
  const leaves = span > 140 ? 2 : 1;
  const length = span / leaves;
  ctx.save();
  ctx.translate(door.x + (horizontal ? 0 : door.w / 2), door.y + (horizontal ? door.h / 2 : 0));
  if (!horizontal) ctx.rotate(Math.PI / 2);
  for (let leaf = 0; leaf < leaves; leaf++) {
    ctx.save();
    ctx.translate(leaf * span, 0);
    ctx.rotate(leaf ? Math.PI - angle : angle);
    drawLeaf(ctx, length, material, damage, boarded, broken, tier);
    ctx.restore();
  }
  ctx.restore();
}

function drawLeaf(
  ctx: CanvasRenderingContext2D, length: number, material: 'wood' | 'steel', damage: number,
  boarded: boolean, broken: boolean, tier: BarricadeTier,
): void {
  const steel = material === 'steel';
  const thick = 9;
  ctx.fillStyle = steel ? '#545b57' : '#725035';
  ctx.strokeStyle = '#201812';
  ctx.lineWidth = 1.4;
  if (broken) {
    ctx.beginPath();
    ctx.moveTo(0, -4.5);
    ctx.lineTo(17, -4.5);
    ctx.lineTo(11, -0.5);
    ctx.lineTo(16, 4.5);
    ctx.lineTo(0, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillRect(0, -4.5, length, thick);
    ctx.strokeRect(0, -4.5, length, thick);
    ctx.fillStyle = steel ? '#88928b' : '#9c7550';
    ctx.fillRect(5, -3.5, length - 10, 1.2);
    ctx.fillStyle = steel ? '#303a39' : '#4a3120';
    ctx.fillRect(9, 2, length - 20, 1.5);
    if (boarded && tier > 1) {
      drawSteelPlate(ctx, length, tier === 3);
    } else if (boarded) {
      ctx.fillStyle = '#3f2b1b';
      ctx.fillRect(5, -3, length - 21, 6);
      ctx.fillStyle = '#8f643a';
      ctx.fillRect(5, -3, length - 21, 1);
      ctx.fillStyle = '#1b1c15';
      ctx.fillRect(13, -0.7, length - 34, 1.5);
      ctx.fillStyle = '#a07951';
      ctx.fillRect(13, 0.8, length - 34, 0.8);
      ctx.fillStyle = '#a29e8b';
      ctx.fillRect(9, -1, 2, 2);
      ctx.fillRect(length - 20, -1, 2, 2);
    }
    ctx.fillStyle = '#bcaa7c';
    ctx.fillRect(length - 14, -1.5, 8, 3);
    if (damage > 0.15) {
      ctx.beginPath();
      ctx.moveTo(length * 0.58, -4.5);
      ctx.lineTo(length * 0.56, 0);
      ctx.lineTo(length * 0.63, 4.5);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#232725';
  ctx.fillRect(-3, -4, 6, 8);
  ctx.fillStyle = '#a29e8b';
  ctx.fillRect(-1, -3, 2, 6);
}

function drawSteelPlate(ctx: CanvasRenderingContext2D, length: number, spiked: boolean): void {
  const slit = Math.min(28, length * 0.36);
  const start = (length - slit) / 2;
  ctx.fillStyle = spiked ? '#535956' : '#737a73';
  ctx.fillRect(5, -4, length - 10, 8);
  ctx.fillStyle = '#48504d';
  ctx.fillRect(5, 2.5, length - 10, 1.4);
  ctx.fillStyle = '#262a25';
  if (spiked) {
    for (let x = 13; x < length - 10; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x - 3, -4);
      ctx.lineTo(x + 2, -11);
      ctx.lineTo(x + 4, -4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillRect(8, -4, length - 16, 1.7);
    ctx.strokeStyle = '#303633';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(8, 3);
    ctx.lineTo(start - 3, -3);
    ctx.moveTo(8, -3);
    ctx.lineTo(start - 3, 3);
    ctx.moveTo(start + slit + 3, 3);
    ctx.lineTo(length - 8, -3);
    ctx.moveTo(start + slit + 3, -3);
    ctx.lineTo(length - 8, 3);
    ctx.stroke();
  }
  ctx.fillStyle = '#131814';
  ctx.fillRect(start, -1.5, slit, 3.4);
  ctx.fillStyle = '#a8aea0';
  ctx.fillRect(start, 2, slit, 0.9);
  for (let x = 9; x < length - 6; x += 12) {
    ctx.fillRect(x, -2.9, 1.4, 1.4);
    ctx.fillRect(x + 1, 2.5, 1.4, 1.4);
  }
}

export function drawDeployable(ctx: CanvasRenderingContext2D, trap: TrapSlotState): void {
  ctx.save();
  ctx.translate(trap.x, trap.y);
  if (!trap.built) {
    ctx.strokeStyle = '#b59a5e8c';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-6, -6);
    ctx.lineTo(6, 6);
    ctx.moveTo(6, -6);
    ctx.lineTo(-6, 6);
    ctx.stroke();
  } else if (trap.kind === 'bear_trap') {
    drawBearTrap(ctx, trap.sprung === true);
  } else if (trap.kind === 'sandbag') {
    if (trap.bounds && trap.bounds.h > trap.bounds.w) ctx.rotate(Math.PI / 2);
    drawSandbags(ctx, trap.hp / trap.maxHp);
  } else if (trap.kind === 'tripwire' && trap.bounds) {
    if (trap.bounds.h > trap.bounds.w) ctx.rotate(Math.PI / 2);
    const half = trap.radius;
    ctx.fillStyle = '#1815118a';
    ctx.fillRect(-half - 2, -1, 2 * half + 6, 4);
    ctx.strokeStyle = '#aaa68a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-half, 0);
    ctx.lineTo(half, 0);
    ctx.stroke();
    ctx.fillStyle = '#614735';
    ctx.fillRect(-half - 3, -5, 6, 10);
    ctx.fillRect(half - 3, -5, 6, 10);
    ctx.fillStyle = '#bc5344';
    ctx.fillRect(-half + 2, -1, 5, 2);
  }
  ctx.restore();
}

function drawBearTrap(ctx: CanvasRenderingContext2D, sprung: boolean): void {
  const jaw = sprung ? 4 : 14;
  ctx.fillStyle = '#1716108c';
  ctx.beginPath();
  ctx.ellipse(2, 3, 21, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#252622';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(0, 0, 17, jaw, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = sprung ? '#8d5141' : '#8c958c';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = sprung ? '#532922' : '#5e5544';
  ctx.fillRect(-6, -4, 12, 8);
  ctx.strokeStyle = '#c2b9a0';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let x = -10; x <= 10; x += 5) {
    const y = jaw * Math.sqrt(1 - (x / 17) ** 2);
    ctx.moveTo(x, -y);
    ctx.lineTo(x + 2, -y + 3);
    ctx.moveTo(x, y);
    ctx.lineTo(x + 2, y - 3);
  }
  ctx.stroke();
}

function drawSandbags(ctx: CanvasRenderingContext2D, health: number): void {
  ctx.fillStyle = '#16171290';
  ctx.beginPath();
  ctx.ellipse(3, 4, 38, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 4; i++) {
    const x = i * 17 - 35;
    const y = i === 0 || i === 3 ? 1 : -6;
    ctx.fillStyle = i % 2 ? '#726747' : '#857957';
    ctx.strokeStyle = '#322c20';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y - 6, 18, 15, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = health < 0.5 ? '#4f4230' : '#aa9870';
    ctx.fillRect(x + 4, y - 3, 10, 1.4);
  }
}

const wirePaths = new Map<number, { coils: Path2D; rust: Path2D; barbs: Path2D; glints: Path2D }>();

function getWirePaths(radius: number) {
  const existing = wirePaths.get(radius);
  if (existing) return existing;
  const art = { coils: new Path2D(), rust: new Path2D(), barbs: new Path2D(), glints: new Path2D() };
  for (let coil = 0; coil < 8; coil++) {
    const path = coil % 3 === 0 ? art.rust : art.coils;
    const center = (coil - 3.5) * radius * 0.19;
    const height = Math.sqrt(1 - (center / radius) ** 2) * radius * 0.72;
    for (let i = 0; i <= 16; i++) {
      const angle = i * Math.PI / 8;
      const jitter = Math.sin(i * 2.8 + coil * 3.1);
      const y = Math.sin(angle) * (height + jitter * 2);
      const x = center + Math.cos(angle) * (radius * 0.21 + jitter * 3) + y * 0.24;
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
      if (i % 5 === (coil % 3)) {
        art.barbs.moveTo(x - 3, y - 4);
        art.barbs.lineTo(x + 3, y + 4);
        art.barbs.moveTo(x - 4, y + 3);
        art.barbs.lineTo(x + 4, y - 3);
      }
      if (i === 12 || i === 2) {
        art.glints.moveTo(x - 2, y + 1);
        art.glints.lineTo(x + 2, y - 1);
      }
    }
  }
  wirePaths.set(radius, art);
  return art;
}

export function drawConcertinaWire(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  const { coils, rust, barbs, glints } = getWirePaths(radius);
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#16171755';
  ctx.beginPath();
  ctx.ellipse(1, 4, radius, radius * 0.93, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#191612';
  ctx.beginPath();
  ctx.moveTo(-radius * 0.82, 11);
  ctx.lineTo(-radius * 0.92, -9);
  ctx.moveTo(radius * 0.83, -8);
  ctx.lineTo(radius * 0.94, 11);
  ctx.stroke();
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = '#76614b';
  ctx.stroke();

  ctx.lineWidth = 3.1;
  ctx.strokeStyle = '#1a1c19';
  ctx.stroke(rust);
  ctx.stroke(coils);
  ctx.stroke(barbs);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#52392b';
  ctx.stroke(rust);
  ctx.strokeStyle = '#7a8280';
  ctx.stroke(coils);
  ctx.stroke(barbs);
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = '#b4b6a5';
  ctx.stroke(glints);
  ctx.restore();
}
