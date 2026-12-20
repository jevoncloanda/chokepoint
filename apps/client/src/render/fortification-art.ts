import type { Rect } from '@chokepoint/engine';

type Doorway = Rect & { orientation: 'h' | 'v' };

export function drawHingedDoor(
  ctx: CanvasRenderingContext2D, door: Doorway, angle: number, material: 'wood' | 'steel',
  damage: number, boarded: boolean, broken = false,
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
    drawLeaf(ctx, length, material, damage, boarded, broken);
    ctx.restore();
  }
  ctx.restore();
}

function drawLeaf(
  ctx: CanvasRenderingContext2D, length: number, material: 'wood' | 'steel', damage: number,
  boarded: boolean, broken: boolean,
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
    if (boarded) {
      ctx.fillStyle = '#3f2b1b';
      ctx.fillRect(5, -3, length - 21, 6);
      ctx.fillStyle = '#8f643a';
      ctx.fillRect(5, -3, length - 21, 1);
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
