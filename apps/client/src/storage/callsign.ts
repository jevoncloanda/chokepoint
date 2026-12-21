const CUSTOM_CALLSIGN_KEY = 'chokepoint_callsign';
const LAST_DEFAULT_KEY = 'chokepoint_last_default_callsign';
const DEFAULT_CALLSIGNS = [
  'Ash', 'Bramble', 'Cinder', 'Flint', 'Grit', 'Hollow', 'Lantern', 'Lynx',
  'Moth', 'Rook', 'Sable', 'Slate', 'Sparrow', 'Thorn', 'Vale', 'Warden',
];

let pageDefault: string | undefined;

function getPageDefault(): string {
  if (pageDefault) return pageDefault;

  let previous: string | null = null;
  try {
    previous = sessionStorage.getItem(LAST_DEFAULT_KEY);
  } catch {
    // The page cache still works when browser storage is unavailable.
  }

  const candidates = DEFAULT_CALLSIGNS.filter((name) => name !== previous);
  pageDefault = candidates[Math.floor(Math.random() * candidates.length)];
  try {
    sessionStorage.setItem(LAST_DEFAULT_KEY, pageDefault);
  } catch {
    // Keep the selected name in memory for this page load.
  }
  return pageDefault;
}

function normalizeCustomName(value: string | null): string | undefined {
  const name = value?.trim();
  return name && name.toLowerCase() !== 'operator' ? name : undefined;
}

export function loadCallsign(): string {
  try {
    const custom = normalizeCustomName(localStorage.getItem(CUSTOM_CALLSIGN_KEY));
    if (custom) return custom;
  } catch {
    // Continue with a generated callsign when browser storage is unavailable.
  }
  return getPageDefault();
}

export function commitCallsign(value: string): string {
  const custom = normalizeCustomName(value);
  const name = custom ?? getPageDefault();
  try {
    if (custom && custom !== pageDefault) {
      localStorage.setItem(CUSTOM_CALLSIGN_KEY, custom);
    } else {
      localStorage.removeItem(CUSTOM_CALLSIGN_KEY);
    }
  } catch {
    // The lobby input retains the name for this page load.
  }
  return name;
}
