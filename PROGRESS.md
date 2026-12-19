# CHOKEPOINT — Implementation Progress

## Phases 1 & 2 Complete (Monorepo Foundation, Pure 1–6 Player Co-op Engine, PC+Mobile Canvas Client, Host-as-Server Netcode)

### Architecture Summary
- **Monorepo (`npm` workspaces):** `packages/engine`, `apps/client`, `apps/worker` + root `wrangler.jsonc` (`chokepoint.jevoncl.com`), `SPEC.md`, and `AGENTS.md`.
- **Pure Co-op Engine (`packages/engine/`):**
  - 100% pure ES2022 TypeScript (`types: []`, zero DOM/Canvas/Audio/Network/`Math.random()`/`Date.now()`).
  - Deterministic `mulberry32` PRNG (`src/rng.ts`) and fixed `20 Hz` (`DT = 1/20`) simulation loop (`src/sim.ts`).
  - `3200×2800` neighborhood cutaway map (`src/map.ts`) with a central multi-room Safehouse Compound (`200`-wide barricadable doorways `>= 180`, indoor cover clearance `>= 140 >= 90`), parked cars, sidewalks, asphalt streets, and 4 lootable perimeter outbuildings.
  - Combat & 4-Slot Simple Inventory (`src/combat.ts`): `Glock 17` sidearm (unlimited reserve, usable while downed), `M870` shotgun, `MP5` SMG, `AK-47` rifle, `Field Medkit` & `Frag Grenade` utilities, downed bleed-out (`30s`) & teammate revive (`3.0s` to `40% HP`), friendly fire OFF by default.
  - Scavenge & Fortify (`src/loot.ts`, `src/fortify.ts`): `1.0s` hold loot containers, auto-pickup Salvage/Ammo, explicit interact Weapon/Utility swap, `15 Salvage` doorway barricades, `20 Salvage` Barbed Wire (40% slow + chip damage), `25 Salvage` shootable Explosive Barrels, and Compound Supply Benches.
  - Wave AI & Scaling (`src/ai.ts`, `src/bot.ts`): Prep & Scavenge (`45s` or all-ready inside compound) → Wave Siege with `Swarmer`, `Brute`, and `Spitter` archetypes, 1–6 player scaling with `<= 70` active enemy cap, wave-start JSON checkpoints (`serializeCheckpoint` / `restoreCheckpoint`), and a deterministic 1–6 player headless bot.
- **Playable PC + Mobile Landscape Client (`apps/client/`):**
  - Thin `NetTransport` boundary (`src/net/transport.ts`) with `LocalSoloTransport`, `TrysteroHostTransport` (`trystero/nostr`, 4-letter `?room=XXXX` codes, optional password, max 6 players, `./api/turn` ICE fetch with STUN fallback, `localStorage` wave checkpoints, host inputs routed through `inputsByPlayer`), and `TrysteroPeerTransport`.
  - *Door Kickers*-inspired muted daylight cutaway Canvas renderer (`src/render/map-chunks.ts`, `src/render/canvas-renderer.ts`) using baked `512×512` static map chunks, zero `shadowBlur`, 60 FPS snapshot interpolation + `lastProcessedSeq` local movement prediction (`src/render/interp.ts`), tracers, explosions, and top-right minimap.
  - Zero-file procedural Web Audio synthesizer routed through a `DynamicsCompressorNode` limiter (`src/audio/synth.ts`) with HUD mute toggle.
  - Gunmetal + amber zero-scroll Lobby, single-row tactical HUD, floating dual-stick Mobile Landscape touch layer (`>= 70%` outer-ring auto-fire, contextual `USE`, `DASH` radial cooldown, `RELOAD`/`SWAP`/`UTIL`), and portrait rotate guard with dismiss toggle.
- **Cloudflare Worker (`apps/worker/src/index.ts`):**
  - Serves `apps/client/dist` static assets (`not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*"]`).
  - Implements `GET /api/turn` minting short-lived Cloudflare Realtime TURN credentials (with clean public Cloudflare STUN fallback when secrets are unset).

### Verification Results
- `npm run typecheck`: **PASS** (`packages/engine`, `apps/client`, `apps/worker`).
- `npm test` (Vitest `--reporter=dot`): **11 / 11 passed** (geometry clearances, determinism, container open & weapon swap, barricade build/bash/passthrough, downed & `3.0s` revive, explosive barrel & barbed wire, Supply Bench purchases, JSON checkpoint round-trip, and 1-player, 4-player, and 6-player multi-wave headless co-op simulations with active enemy cap `<= 70`).
- `npm run build`: **PASS** (`packages/engine` + `apps/client` Vite build with `base: './'` + `apps/worker`).
- `npm run test:e2e` (Playwright Chrome): **2 / 2 passed** (`1280×720` Desktop and `844×390` Mobile Landscape solo smoke flows: boot lobby, start solo, zero overflow, zero `console.error`/`pageerror`, move, aim/shoot, build barricade, open loot crate).

### Production Bundle (`apps/client/dist/`)
- **Total files:** 3 (`index.html`, `assets/index-*.css`, `assets/index-*.js`)
- **Total size on disk:** ~120 KB raw (~38.4 KB gzipped)
  - `dist/index.html`: `1.02 kB` (`0.58 kB` gzip)
  - `dist/assets/index-*.css`: `10.13 kB` (`2.65 kB` gzip)
  - `dist/assets/index-*.js`: `109.08 kB` (`35.17 kB` gzip)
