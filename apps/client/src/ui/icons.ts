import type { InteractPrompt } from '@chokepoint/engine';

// Inline, stroke-based art shares currentColor with the control and never fetches assets.
const paths = {
  reload: '<path d="M20 8a8 8 0 1 0 1 8M20 3v6h-6"/>',
  medkit: '<path d="M5 7h14a2 2 0 0 1 2 2v10H3V9a2 2 0 0 1 2-2Zm4 0V4h6v3m-3 3v6m-3-3h6"/>',
  frag: '<path d="M10 7V4h5v3m-3-3V2m3 2 4 4M6 13a6 6 0 1 1 12 0c0 4-2 8-6 8s-6-4-6-8Zm2-1h8m-9 4h10m-5-7v10"/>',
  stim: '<path d="m14 4 6 6m-3-9 6 6m-4-4-4 4M7 13l6-6 4 4-6 6H7v-4Zm0 4-5 5m8-13 2 2m-5 1 2 2"/>',
  dash: '<path d="m4 5 7 7-7 7m9-14 7 7-7 7"/>',
  hammer: '<path d="m3 21 10-10m-7-7 3-3 5 2 3 3 3 1 1 3-4 4h-3l-1-3-3-3-4-1Z"/>',
  crate: '<path d="M3 7h18v13H3zm0 0 3-4h12l3 4M3 12h18M8 8v11m8-11v11"/>',
  revive: '<path d="M12 21 4 13a5 5 0 1 1 8-6 5 5 0 1 1 8 6Zm0-12v7m-3-3.5h6"/>',
  wrench: '<path d="M20 3a6 6 0 0 1-7 8l-8 9-3-3 9-8a6 6 0 0 1 8-7l-4 4 3 2 3-4Z"/>',
  lamp: '<path d="M7 5h10v7H7zm5 7v3m0 0-5 6m5-6 5 6M4 5 2 3m18 2 2-2M4 9H2m18 0h2"/>',
  swap: '<path d="M3 8h17l-4-4m4 12H3l4 4m13-12-4 4M3 16l4-4"/>',
  hand: '<path d="M8 12V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 5-3 8-7 8-3 0-5-2-7-5l-3-4c0-2 2-2 3-1l2 2"/>',
  speaker: '<path d="M3 9h4l5-5v16l-5-5H3zm12 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12"/>',
  muted: '<path d="M3 9h4l5-5v16l-5-5H3zm13 0 5 6m0-6-5 6"/>',
  spark: '<path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z"/>',
  sparkOff: '<path d="m12 2 2.5 7.5L22 12l-4.5 1.5M14 17l-2 5-2.5-7.5L2 12l5-2M3 3l18 18"/>',
  exit: '<path d="M10 21H4V3h9v4m0 10v4h-3m0-9h11m-4-4 4 4-4 4"/>',
  door: '<path d="M3 21h18M5 21V4h14v17M8 21V3l8 2v16m-3-9h1"/>',
  steel: '<path d="M4 4h16v16H4zM8 11h8v2H8zM7 7h.1M17 7h.1M7 17h.1M17 17h.1"/>',
  spiked: '<path d="M4 9h16v11H4zM4 9l3-5 3 5 3-5 3 5 3-5 1 5M6 18l12-7m-12 0 12 7"/>',
  bearTrap: '<path d="M3 7c2-5 16-5 18 0M3 17c2 5 16 5 18 0M3 7l3 4 3-4 3 4 3-4 3 4 3-4M3 17l3-4 3 4 3-4 3 4 3-4 3 4"/>',
  sandbag: '<path d="M3 15h8v5H3zM13 15h8v5h-8zM6 9h12v4H6zM8 4h8v3H8z"/>',
  tripwire: '<path d="M4 5v14m16-14v14M4 11h5l3 3 3-3h5m-9 6h2"/>',
  window: '<path d="M4 5h16v14H4zM12 5v14M4 12h16M7 8l2 2M15 14l2 2"/>',
} as const;

export type IconName = keyof typeof paths;

export function icon(name: IconName): string {
  return `<svg class="control-icon" data-icon="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]}</svg>`;
}

export function actionIcon(prompt: InteractPrompt | null, weaponDrop = false): IconName {
  if (prompt?.upgradeTier) return prompt.upgradeTier === 2 ? 'steel' : 'spiked';
  if (prompt?.deployable === 'bear_trap') return 'bearTrap';
  if (prompt?.deployable === 'sandbag') return 'sandbag';
  if (prompt?.deployable === 'tripwire') return 'tripwire';
  switch (prompt?.kind) {
    case 'barricade':
    case 'trap': return 'hammer';
    case 'window': return 'window';
    case 'container': return 'crate';
    case 'revive': return 'revive';
    case 'bench':
    case 'generator': return 'wrench';
    case 'worklamp': return 'lamp';
    case 'drop': return weaponDrop ? 'swap' : 'hand';
    case 'interior_door': return 'door';
    default: return 'hand';
  }
}
