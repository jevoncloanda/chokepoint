export interface IndicatorInsets { left: number; right: number; top: number; bottom: number }
export interface IndicatorBox { x: number; y: number; width: number; height: number }

/** Point toward an off-screen target, stopping short of the padded HUD and minimap. */
export function edgeIndicator(
  x: number, y: number, w: number, h: number, insets: IndicatorInsets, minimap: IndicatorBox,
): { x: number; y: number; angle: number } | null {
  if (x >= 0 && x <= w && y >= 0 && y <= h) return null;
  const pad = 22;
  const left = insets.left + pad;
  const right = w - insets.right - pad;
  const top = insets.top + pad;
  const bottom = h - insets.bottom - pad;
  if (right <= left || bottom <= top) return null;
  const mapLeft = minimap.x - pad;
  const mapBottom = minimap.y + minimap.height + pad;
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const dx = x - cx;
  const dy = y - cy;
  let t = Math.min(dx ? ((dx > 0 ? right : left) - cx) / dx : Infinity,
    dy ? ((dy > 0 ? bottom : top) - cy) / dy : Infinity);
  if (cx + dx * t > mapLeft && cy + dy * t < mapBottom) {
    if (cx < mapLeft && dx > 0) {
      const fromLeft = (mapLeft - cx) / dx;
      const fromBottom = cy >= mapBottom && dy < 0 ? (mapBottom - cy) / dy : -Infinity;
      t = Math.min(t, Math.max(fromLeft, fromBottom));
    } else return null;
  }
  return { x: cx + dx * t, y: cy + dy * t, angle: Math.atan2(dy, dx) };
}
