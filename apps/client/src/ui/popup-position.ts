export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Find the closest unclipped position, preferring directly above the object. */
export function placePopup(
  target: { x: number; y: number }, width: number, height: number, area: Box, obstacles: readonly Box[],
): { x: number; y: number } | null {
  if (width > area.width || height > area.height) return null;

  const x = target.x - width / 2;
  const y = target.y - height - 22;
  const right = area.x + area.width - width;
  const bottom = area.y + area.height - height;
  const gap = 8;
  const isClear = (px: number, py: number) => !obstacles.some((b) =>
    px < b.x + b.width + gap && px + width > b.x - gap &&
    py < b.y + b.height + gap && py + height > b.y - gap);
  const preferredX = Math.max(area.x, Math.min(x, right));
  const preferredY = Math.max(area.y, Math.min(y, bottom));
  if (isClear(preferredX, preferredY)) return { x: preferredX, y: preferredY };

  const xs = [x, ...obstacles.flatMap((b) => [b.x - gap - width, b.x + b.width + gap])];
  const ys = [y, target.y + 22, ...obstacles.flatMap((b) => [b.y - gap - height, b.y + b.height + gap])];
  let best: { x: number; y: number } | null = null;
  let bestCost = Infinity;
  for (const candidateX of xs) {
    for (const candidateY of ys) {
      const px = Math.max(area.x, Math.min(candidateX, right));
      const py = Math.max(area.y, Math.min(candidateY, bottom));
      if (!isClear(px, py)) continue;
      const cost = (px - x) ** 2 + (py - y) ** 2;
      if (cost < bestCost) {
        bestCost = cost;
        best = { x: px, y: py };
      }
    }
  }
  return best;
}
