# CHOKEPOINT — Implementation Progress

## Pre-Playtest Content, Co-op UX & Visual Polish Pass (`feat/arsenal-bosses-coop-polish`)

### Expanded Arsenal (`packages/engine/src/combat.ts`)
| ID | Name | Slot | Damage | Mag | Special |
|---|---|---|---|---|---|
| `glock17` | Glock 17 | Sidearm | 24 | 15 (∞ reserve) | Usable while downed |
| `m870` | M870 | Primary | 20 × 6 | 6 | Buckshot cone spread |
| `mp5` | MP5 | Primary | 22 | 30 | Rapid automatic SMG |
| `ak47` | AK-47 | Primary | 38 | 28 | High-impact rifle |
| `m24` | M24 DMR | Primary | 88 | 8 | Pierces up to 3 targets, 920 range |
| `m249` | M249 LMG | Primary | 28 | 75 | High-capacity suppressive LMG (`0.84×` move weight) |
| `medkit` | Field Medkit | Utility | +55 HP | Max 2 | Instant self-heal |
| `frag` | Frag Grenade | Utility | 145 AoE | Max 2 | Bypasses shields, chains barrels |
| `stim` | Combat Stim | Utility | 6.0s buff | Max 2 | `+32%` move speed & `1.65×` reload haste |

### Tactical Enemies & Boss Siege (`packages/engine/src/ai.ts`)
| Archetype | Unlock | Role & Mechanics |
|---|---|---|
| `swarmer` | Wave 1+ | Fast close-range rusher |
| `spitter` | Wave 1+ | Mid-range acid projectile threat |
| `brute` | Wave 1+ | Heavy doorway barricade breaker |
| `shielder` | Wave 4+ | Frontal ballistic shield (`~70%` bullet mitigation); vulnerable to flanks, frags, and barrels |
| `marksman` | Wave 5+ | Visible `1.1s` red laser lock (respects solid wall LOS) before high-damage round |
| `bomber` | Wave 6+ | Fast rusher that detonates on contact/death, hurting players & enemies and chaining barrels |
| `juggernaut` | Wave 10 Boss | Heavy siege boss with 5-round sustained burst fire & high barricade damage |
| `breacher` | Wave 15 Boss (Marathon) | Armored charger with `0.85s` wide red lane telegraph & instant barricade smash |

### Cutaway Maps & Modes (`packages/engine/src/map.ts`)
| Map ID | Name | Layout Highlights | Modes |
|---|---|---|---|
| `safehouse` | Safehouse | Central multi-room suburban safehouse (`200` doorways, `>= 140` cover clearance), asphalt streets, 4 outer buildings | Standard (10W) / Marathon (15W) |
| `precinct` | Precinct | Police HQ with central lobby, Holding Cells (west), Armory/Evidence (east), South Patrol Lot with police cruisers, 4 outer buildings | Standard (10W) / Marathon (15W) |

### Co-op UX, Visual & PWA Upgrades (`apps/client/`)
- **Lobby & Room Sync:** Safehouse/Precinct map selector and Standard 10W / Marathon 15W mode selector synced from host to peers; one-click **Copy Invite Link** (`?room=XXXX`) with confirmation toast; connected peer count (`1–6`); saved Wave Checkpoint banner showing wave, map, and mode.
- **In-Game HUD:** Top-bar **Ping / Peers** badge (`SOLO`, `ROOM · X/6`, or `XXms · X/6`), **Early-Ready** button/key (`F` during Prep showing `READY X/Y`), upper-band **Boss HP Bar** on boss waves, Stim active chip, and Victory (`SECTOR SECURED`) / Game Over overlays.
- **Renderer & Audio:** Seeded surface grain, soft wall-edge ambient occlusion strips, Precinct decals (cell bars, painted parking lines, tactical stripes, patrol cruisers) baked once into `512×512` chunks; tapered caliber-distinct tracers & weapon-shaped muzzle flashes; 140-particle pooled surface-aware impact FX (metal sparks, wood splinters, wall dust, flesh); single-pass low-res offscreen dusk lighting (`destination-out`, max ~36% twilight opacity) on Wave 7+ and Boss waves; safe-area edge-of-screen directional chevrons for Downed allies, Bosses, and nearby Prep crates; expanded procedural Web Audio cues.
- **PWA:** Matte gunmetal/amber `public/icon.svg` and landscape `public/manifest.webmanifest` linked via relative `./` paths.

### Verification Results
- `npm run typecheck`: **PASS** (`packages/engine`, `apps/client`, `apps/worker`).
- `npm test` (Vitest `--reporter=dot`): **14 / 14 passed** (Safehouse & Precinct geometry + BFS reachability invariants, determinism, M24 pierce, M249 weight/fire, Stim haste, Shielder mitigation vs flank, Marksman wall-LOS lock, Bomber chain detonation, Wave 10 Juggernaut & Wave 15 Breacher bosses, Victory modes, checkpoint round-trip, and 1-, 4-, and 6-player headless bot sims on both Safehouse and Precinct).
- `npm run build`: **PASS** (`packages/engine` + `apps/client` Vite build with `base: './'` + `apps/worker`).
- Purity & Renderer Audits: **`ENGINE_PURE_OK`** and **`RENDERER_CLEAN_OK`**.
- `npm run test:e2e` (Playwright Chrome): **2 / 2 passed** (`1280×720` Desktop selecting Precinct and `844×390` Mobile Landscape on Safehouse — zero 404s, zero `console.error`, zero `pageerror`, zero overflow).

### Production Bundle (`apps/client/dist/`)
- **Total files:** 5 (`index.html`, `icon.svg`, `manifest.webmanifest`, `assets/index-*.css`, `assets/index-*.js`)
- **Total size on disk:** 176 KB (~47.7 KB gzipped core bundle)
  - `dist/index.html`: `0.81 kB` (`0.45 kB` gzip)
  - `dist/icon.svg`: `0.47 kB`
  - `dist/manifest.webmanifest`: `0.44 kB`
  - `dist/assets/index-*.css`: `12.71 kB` (`3.12 kB` gzip)
  - `dist/assets/index-*.js`: `143.00 kB` (`44.08 kB` gzip)
