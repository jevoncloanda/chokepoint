# CHOKEPOINT — Implementation Progress

## Expanded Arsenal, Found-Only Legendaries, Bench Weapon Upgrades, Analog `UTIL` Frag Throws & Icon HUD (`feat/weapons-upgrades-util-analog-icons`)

- **5 New Primary Weapons (3 Standard + 2 Found-Only Legendaries):**

| Weapon | Rarity | Pool | Damage | Mag | Reload | Notes |
|---|---|---|---:|---:|---:|---|
| `M4A1` | Standard | Weapon Case, Supply Crate, Bench T2 | 34 | 30 | 1.60s | Tighter spread (`0.024 rad`) than AK-47 |
| `Vector` | Standard | Patrol Trunk, Weapon Case, Bench T2 | 18 | 32 | 1.25s | High-RPM CQB hose (`0.068s` interval) |
| `AA-12` | Standard | Weapon Case, Supply Crate, Bench T3 | 16×5 | 12 | 2.15s | Sustained automatic breach shotgun |
| `M82A1` | Legendary | Outer Weapon Cases & Wave 5+ Boss/HVT drops only | 175 | 6 | 2.35s | Pierces 5 targets with heavy knockback (`46`) and supersonic tracer |
| `Mk48` | Legendary | Outer Weapon Cases & Wave 5+ Boss/HVT drops only | 34 | 120 | 3.10s | Massive suppressive LMG; slight move-speed penalty while firing (`0.72×`) |

- **Bench Weapon Upgrades (`T1 → T2 → T3`):**
  - Upgrade equipped Primary or Sidearm at the Weapon Rack: **T1 → T2 (`40 Salvage`, Bench T1+)** and **T2 → T3 (`75 Salvage`, Bench T2+)**; at Bench T2+, Tap crafts the next weapon while Hold (`0.62s`) upgrades the currently active weapon.
  - Each tier grants **+20% damage**, **+15% magazine capacity**, and **−10% reload time** (`T3` caps at `1.4×` dmg, `1.3×` mag, `0.8×` reload). Tiers persist across floor swaps, co-op snapshots, and checkpoints (legacy saves without `tier` default to `1`).
- **Crosshair (PC) & Analog `UTIL` Button (Mobile) Frag Grenade Throws:**
  - Frag throws now target a world point clamped to `60–420` units (stopping cleanly on solid walls) with parabolic flight time proportional to distance (`0.32–1.05s`).
  - **PC:** Lands at the cursor/crosshair position.
  - **Mobile:** Medkit and Stim keep instant `pointerdown` taps; when Frag is selected, pressing and dragging the `UTIL` pad aims angle and distance (`60–420` units) with a dashed parabolic arc and blast-radius landing ring, releasing throws, dragging back near center cancels safely, and a quick tap lobs `220` units along current facing.
- **Icon + Text HUD Overhaul (`ui/icons.ts`, `ui/hud.ts`, `style.css`):**
  - Added side-profile inline SVG silhouettes for all 11 weapons, `T1`/`T2`/`T3` brass tier pips, weathered brass/gold Legendary card accents and floor beacon rings, compact bullet-stack (`ammo`) and scrap (`salvage`) SVG icons in `RES`, and a subtle drag-ring indicator on the mobile `UTIL` pad when Frag is armed — preserving strict `UTIL` chip containment (5 px gaps) and zero overlap across `1280×720`, `844×390`, and `390×844`.

Verification passed with `npm run typecheck`, `npm test` (69/69), `npm run build` (`apps/client/dist`: 51 files, 765,207 bytes), `ENGINE_PURE_OK`, `RENDERER_CLEAN_OK`, and `npm run test:e2e` (26/26 Playwright specs without screenshots).

## Sparse Atmospheric Title Screen Redesign (`feat/menu-de-slop-overhaul`)

- **Full-Bleed Editorial Layout (`ui/lobby.ts`, `style.css`, `main.ts`, `render/canvas-renderer.ts`):**
  - Replaced the boxed centered modal card, bright red top stripe, 50/50 split cards, and full-width red checkpoint banner with an open, left-aligned title stack floating over the live cutaway compound with a directional dark scrim so the lit compound remains visible on the right (and previews `Safehouse`, `Precinct`, and `Clinic` live as you switch tabs).
  - Stripped developer/SaaS copy (`Offline 20 Hz simulation...`, `CO-OP SQUAD (HOST-AS-SERVER)`, `HOLD THE LINE · 1–6 CO-OP`, host tip, and sprawling controls paragraph) in favor of bare `CHOKEPOINT` typography, grounded `SOLO` / `CO-OP` / `PLAY` / `CONTINUE · W#` / `TRAINING` labels, and a collapsed `? CONTROLS` toggle.
  - Shifted the title palette to weathered bone (`#e7e1d6`), ash (`#9a958b`), dried rust (`#9e3a2f` / `#b54538` on `PLAY` only), muted brass (`#b8924a` active underlines, checkpoint resume, and quiet monospace `W#` Best Wave tags), and translucent soot inputs (`rgba(15, 16, 15, 0.55)`).
  - Kept zero-overflow fit and all existing functionality across `1280×720`, `844×390`, and `390×844`.

Verification passed with `npm run typecheck`, `npm test` (66/66), `npm run build` (`apps/client/dist`: 51 files, 749,540 bytes), `ENGINE_PURE_OK`, `RENDERER_CLEAN_OK`, and `npm run test:e2e` (26/26 Playwright specs without screenshots).

## Tactical HUD Bevel Polish, Reload Arc, Combat Juice & Safari Audio Unlock

- **Tactical HUD & Lobby Polish (`style.css`, `ui/hud.ts`, `ui/lobby.ts`, `ui/tactical-ping-menu.ts`):**
  - Applied matte gunmetal bevel borders and inner hairlines across HUD pills, loadout slots (`PRI`, `SIDE`, `UTIL`, `RES`), `READY` button, lobby/staging cards, world interact prompts, and Post-Run Breakdown cards, with `font-variant-numeric: tabular-nums` on timers, ammo, salvage, Boss HP, Best Wave badges, and post-run stats so numbers never jitter horizontally.
  - Added low-ammo (`<= 25%` magazine) pulse tint, empty-mag crimson state, brief dry-fire flash on the active weapon slot, clearer active-selection borders on armed weapons and utility chips, and a distinct `READY` → `WAITING` / armed border state shift during Prep.
  - Added lightweight GPU-friendly `transform`/`opacity` micro-transitions for lobby cards, banners, toasts, ping choices, and the Post-Run Breakdown card entrance, respecting `prefers-reduced-motion`.
  - Preserved strict `UTIL` chip containment (5 px gaps) and zero-overlap layouts across `1280×720`, `844×390`, and `390×844`.
- **Canvas Readability & Combat Juice (`render/effects.ts`, `render/canvas-renderer.ts`):**
  - Added a tight, soft crimson edge damage vignette pulse on local hits and low-HP (`<= 30%` / downed) heartbeat without obscuring center combat clarity.
  - Added a minimal radial reload progress arc around the aim reticle on PC and around the operator on touch.
  - Added crisp diagonal reticle hit/kill/heavy-kill markers, pooled world-space kill ring pops, outlined scale-pop floating pickup/fortification text, and richer barricade/window wood-chip bursts with zero `shadowBlur` and zero per-frame allocations.
- **Audio Polish & Safari/iOS Unlock (`audio/synth.ts`, `main.ts`):**
  - Added subtle limiter-routed UI clicks for map/mode selection, `READY`, weapon/utility switching, FX toggles, and tactical ping menu open/close.
  - Added faint metallic low-ammo chamber ticks on the final 2–3 rounds and a throttled dry-fire striker click when empty.
  - Hardened Safari/iOS Web Audio unlock with capture-phase gesture (`pointerdown`, `touchend`, `click`, `keydown`) and `visibilitychange` resume handling for both `'suspended'` and `'interrupted'` states, silent-buffer priming, and safe `navigator.audioSession.type = 'playback'` configuration.

Verification passed with `npm run typecheck`, `npm test` (66/66), `npm run build` (`apps/client/dist`: 51 files, 747,329 bytes), `ENGINE_PURE_OK`, `RENDERER_CLEAN_OK`, and `npm run test:e2e` (26/26 Playwright specs without screenshots, including a new `tabular-nums` + Post-Run Breakdown zero-overflow check across `1280×720`, `844×390`, and `390×844`).

## Utility chip containment

- The mobile dock assigned a fractional width to `UTIL`, but its three 48 px touch buttons needed more space and spilled onto `RES`. The grid now sizes `UTIL` to the button row, with 5 px gaps and the slot padding inside the border. The portrait dock is slightly wider to leave room for `AMMO · SALV`.
- The Playwright utility test checks that Medkit, Frag and Stim sit strictly inside `UTIL` and clear `SIDE` and `RES` at 844×390, 390×844 and 1280×720. It also checks clearance from the movement thumbstick and the touch pads.

Typecheck, build, all 66 engine tests, and all 25 Playwright specs passed. Playwright ran without screenshots.

## Session-scoped default callsigns

- CHOKEPOINT picks a short tactical callsign once per page load. Generated names are at most 12 characters and avoid the AI callsigns Voss, Keller, and Marek. The page keeps its pick through lobby transitions, retries, and subsequent Solo runs. Session storage remembers the previous pick so a full refresh can draw a different one. The page still works when browser storage is disabled.
- Starting or joining with a custom callsign saves it across reloads. A legacy saved `Operator` is treated as the former default, and generated names are kept out of the custom-name preference.
- Solo, co-op Host and Join, and checkpoint resumes all receive the lobby callsign. The staging list and HUD display the name from the existing lobby and match state.

Verification passed with typecheck, build, 59 engine tests, and 17 Playwright specs without screenshots. The callsign spec covers migration from Operator, two Solo runs with the same name, a new default on refresh, and a saved custom name surviving refresh.

## Mobile touch, Compound Generator and co-op scaling

- Interaction progress appears after 200 ms. Barricade building, boarding, and repairs require a 620 ms hold. Door and window tier upgrades require 720 ms. The authoritative 20 Hz simulation completes holds on the first eligible tick. A release before completion uses the door's tap action, including when both touch events occur between ticks. The Action pad and world prompt capture the pointer and allow 16 px of drift. Cancellation clears the held state.
- Reload, utility use, dash, weapon swap, utility selection, Ready and the HUD utility controls respond to touch or pen on pointerdown. The mobile hit targets are at least 48 × 48 CSS px.
- The Generator starts at 550 HP at Workbench T1, 750 at T2, and 950 at T3. Each additional squadmate adds 5% of tier capacity. Capacity changes and resumed saves preserve the HP percentage. Incoming zombie damage is multiplied by 0.70 and capped at 24 HP per hit. A 620 ms repair or restart costs 20 Salvage and restores full HP. Crossing below 75% or 40% produces a 1.5 s warning flash, metallic clang, and directional pulse when the Generator is off-screen. A nearby reachable defender takes priority over the Generator. Raiders focus on power when the house is empty during Siege or when they reach the Generator area without a defender nearby.
- AI squadmates count identically to humans for all scaling. The roster counts connected humans and deployed AI squadmates, including downed or dead squad slots. A wave's regular spawn budget is set when it starts. Spawn intervals, newly spawned enemy HP, loot payouts and Generator capacity use the current roster. The tutorial keeps its solo settings.
- Standard waves use `round((8 + 5 × wave) × (1 + 0.48 × extra squadmates))` regular spawns. Waves 10 and 15 add one boss each. Spawn interval is `clamp(1.15 / (1 + 0.14 × (wave − 1) + 0.16 × extra squadmates), 0.22, 1.20)` seconds before the live cap or blocked spawn points. Regular enemy HP uses the existing 12% per-wave increase and a 15% per-extra-squadmate multiplier. Bosses use the same squad multiplier on their base HP. Zombie melee, ranged, charge and explosion damage stay flat by squad size. The shared live cap is 70, including bosses and ambushes.
- Kill Salvage uses the HP squad multiplier, rounded per kill. There are no ordinary zombie ammo drops. Container locations, counts, weapons and utility rolls stay fixed by map and seed. Their ammo and Salvage amounts increase by 30% per extra squadmate, rounded per stack. The ammo bench stays at its fixed payout, so the additional Salvage also buys more refills. Prep grants 15 Salvage per eligible player. An intact Generator awards 20 additional Salvage to each surviving squadmate.

| Squad | Regular spawns W1 / W10 / W15 | W1 interval (s) | Squad HP and kill Salvage multiplier | W1 Swarmer HP | Juggernaut / Breacher HP | Generator HP T1 / T2 / T3 | Container ammo and Salvage multiplier | Swarmer Salvage / melee damage | Live cap |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 13 / 58 / 83 | 1.150 | 1.00× | 46 | 780 / 1020 | 550 / 750 / 950 | 1.00× | 5 / 12 | 70 |
| 2 | 19 / 86 / 123 | 0.991 | 1.15× | 53 | 897 / 1173 | 578 / 788 / 998 | 1.30× | 6 / 12 | 70 |
| 3 | 25 / 114 / 163 | 0.871 | 1.30× | 60 | 1014 / 1326 | 605 / 825 / 1045 | 1.60× | 7 / 12 | 70 |
| 4 | 32 / 142 / 203 | 0.777 | 1.45× | 67 | 1131 / 1479 | 633 / 862 / 1093 | 1.90× | 7 / 12 | 70 |
| 5 | 38 / 169 / 242 | 0.701 | 1.60× | 74 | 1248 / 1632 | 660 / 900 / 1140 | 2.20× | 8 / 12 | 70 |
| 6 | 44 / 197 / 282 | 0.639 | 1.75× | 81 | 1365 / 1785 | 688 / 938 / 1188 | 2.50× | 9 / 12 | 70 |

Verification passed with 59 engine tests, 16 Playwright specs without screenshots, typecheck, build, `ENGINE_PURE_OK`, and `RENDERER_CLEAN_OK`. The client build contains 50 files totaling 710,525 bytes.

## Defend the House: Compound Generator, Night Exposure, Utility Pockets and Spitter Fix (`feat/defend-house-multi-util-spitter-fix`)

### Spitter visual fix (`render/actors.ts`, `render/assets.ts`, `canvas-renderer.ts`)
- The opaque 55%-radius acid disc drawn over the Spitter's head is gone. Spitters now draw only the Riley Gombart zombie sprite with an acidic-olive tint (`#6b7a1f` at 30%). They switch to `zombie_attack.png` while spitting, with the frame driven by the spit animation phase.
- Readability comes from a small swelling bile sac on the throat and a `#bef264` jaw seam. A pulsing `#84cc16`/`#bef264` jaw glow is drawn above the night darkness with additive blending. There is no `shadowBlur` and no per-frame string allocation.

### Compound Generator (`engine/map.ts`, `ai.ts`, `fortify.ts`, `sim.ts`)
- Each survival map's main room has a 64×44 Generator with 220 HP. It sits in the Safehouse living room, the Precinct lobby and the Clinic triage atrium. The Training Yard has none. A script placed each one at least 92 from walls, 80 from doorways, 60 from windows and 70 from cover, and clear of stations, loot, traps, worklamps, spawns and dressing. The Generator is also low cover, so it collides and blocks navigation, and every geometry and reachability invariant still passes.
- Roughly one in three ordinary melee zombies is a raider (swarmer, brute or shielder, chosen by a fixed hash of the enemy id). During a siege a raider walks to the Generator and bashes it, once no living player is inside the compound or once the raider itself has breached. A player within 150 units still takes priority.
- At 0 HP the Generator stalls and starts a Power Outage. The ceiling lamps cut out, the view darkens to 0.84, the Workbench and Weapon Rack show `Power Out` and refuse crafting, and the phase tag reads `GEN DOWN`. Holding the action at the Generator for 1.0 s costs 25 Salvage and restores full HP and power.
- A wave cleared with the Generator online the whole time gives every squadmate +20 Salvage, with a pickup label and a soft chime.
- The art is procedural: olive housing, finned motor, a soot-stained exhaust, a control panel, an amber power LED (red and blinking when stalled), sparks while stalled, and an HP bar when damaged. A 64×44 plinth and cable are baked into the chunk. A low two-voice hum plays near a running Generator.

### Night Siege outdoor danger (`OUTSIDE IN THE DARK`)
- This applies only during a wave and never in Prep or the Training Yard. Outside the compound, `exposure` counts up, dash cooldown recovers at 0.65×, the personal light halo shrinks from 112 to 82, and a grey-green mist fades in.
- After 3.5 s outside, the slim `EXPOSED · RETURN INSIDE` pill appears. After 5 s, a Darkwood Stalker spawns every 6 s: a fast swarmer (1.3× speed, 80% HP) placed 640–780 units out on the far side of the player, away from the compound and off-screen.
- Stalkers are capped at 2 near one player and 6 overall. They do not count toward the wave's spawn total and stop once the regular wave is dead, so exposure can never stall a wave.

### Utility pockets (`types.ts`, `combat.ts`, `loot.ts`, `fortify.ts`, `bot.ts`, `ui/*`)
- `utilities: { medkit, frag, stim }` (each capped at 3) and `activeUtility` replace the single slot. Pickups and bench purchases fill only their own pocket and never drop another type. Using the last charge falls back to the next pocket that has charges, and empty pockets cannot be selected.
- `PlayerInput.selectUtility` carries selection to the host. Squad bots select a Medkit or Stim before using it.
- The dock's `UTIL` slot now holds three inline-SVG chips with counts. Empty chips are dimmed and the active chip has a highlighted border.
- **PC controls:** `3`/`4`/`5` select Medkit, Frag or Stim, and pressing the key of the already-active pocket uses it. `Q`, `RMB`, `C` and `F` during a wave use the active pocket. Clicking a chip selects it. Weapon swap stays on `1`, `2` and the mouse wheel. The lobby hint is updated.
- **Touch controls:** tapping a chip selects that pocket and immediately updates the right-side `UTIL` pad's icon and count. Tapping the pad fires the active pocket.
- Checkpoints store the pockets and still restore older single-slot saves. The co-op app id is now `chokepoint-coop-v07`. Generator state goes out with every fortification frame and is part of the `fortTick` change check. Checkpoints save Generator HP.

### Verification
- `npm run typecheck` passed, and `npm test` passed 51 of 51. The 5 new engine tests cover:
  - holding three charges of each pocket at once, switching pockets, automatic fallback, and checkpoint round-trips, including legacy saves;
  - Generator placement and invariants on all three maps, and no Generator in the Training Yard;
  - raider bashing, Power Outage and the bench lockout, and the 25 Salvage repair;
  - the +20 bonus with the Generator intact versus damaged;
  - siege-only exposure, 0.65× dash recovery, and capped ambushes that leave the wave count untouched.
- The 1-, 4- and 6-bot wave-one sims on every map still clear with no trapped bodies.
- `npm run build` passed. `apps/client/dist` contains 50 files totaling 706,153 bytes.
- The audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- `npm run test:e2e`: 15 of 15 passed, the 14 existing specs plus a new utility-pocket spec, with no screenshots. The new spec runs at 1280×720, 844×390 and 390×844. It checks that all three chips sit inside the centred dock with no HUD overlap or overflow, and that `4` and a chip click (desktop) or a chip tap (touch) switch the active pocket in both the HUD and the snapshot. On touch it also checks that the `UTIL` pad shows the Frag icon and `×3`, and that the move-stick zone stays clear.

---

## Painted Top-Down Furniture PNGs with Darkwood Grading (`feat/painted-prop-png-overhaul`)

- `apps/client/public/assets/props/` holds 21 curated PNGs plus `CREDITS.txt`, 125,692 bytes in total. `scripts/optimize-props.py` crops each pick to its alpha bounds, downsamples it with Lanczos to a 112–256 px longest edge, pads it by 2 px, and saves it as an optimised 256-colour PNG. The raw `BasicFurniture/` and CraftPix folders (102 MB) were deleted and never committed.
  - CraftPix (royalty-free): `sofa_brown`, `armchair_brown`, `armchair_slate`, `chair_wood`, `chair_wood_dark`, `chair_office`, `chair_office_grey`, `tv_crt`, `bed_double_brown`, `bed_double_slate`, `bed_single_slate`, `bed_single_black`, `table_long_dark`, `table_dark`, `table_round_dark`, `cabinet_wood`, `side_table_dark`, `shelf_long_dark`, `plant_broad`, `plant_fern`.
  - OpenGameArt "Omnihunter" BasicFurniture: `washbasin`. The rest of that pack is sci-fi part layers (bed rails, blankets, toilet lids) with no clean whole-object match.
- `apps/client/src/render/prop-sprites.ts` loads the manifest from relative `./assets/props/` paths. On load it bakes each sprite once into a graded canvas and a silhouette canvas. The grade removes about 24% of the saturation, applies an olive/soot multiply of about 16–26% per channel, adds 1.08 contrast, and adds up to 7% deterministic soot speckle. `propSpritesVersion()` increases once the whole set has settled.
- `MapChunkCache` compares that version on every `get`/`has` call. When it changes, the cache drops all 32 tiles, so chunks baked earlier with procedural fallbacks are rebaked with the sprites. `getChunkCacheStats()` reports `propVersion`.
- Drawing a prop into a chunk rotates it so its back faces a wall: the given `back`, or the nearest room wall parallel to its long axis. It is scaled uniformly to fit its footprint and centred, so it never stretches. A silhouette shadow is drawn first, offset towards the bottom-right, with no `shadowBlur`. Shelves tile along their run.
- Mapping: `bed` uses the double beds, `bunk` uses the single beds, and `shelf` uses `shelf_long_dark`. A `desk` becomes the table whose aspect ratio fits best, with an office chair on its chair side and the existing monitor, folder and lamp drawn on top. Five low-cover counters became painted pieces: the Safehouse living-room couch, dining table and corner-mart counter, the Precinct diner counter, and the Tutorial table. Their collision rects are unchanged.
- The new render-only `FURNITURE` list (world space) adds TV, coffee table, armchairs, dining chairs, dresser, diner booths, waiting chairs, scrub sinks and plants. Every piece was checked by script to sit inside its room and clear of walls, doorways, windows, cover, stations, loot, traps, worklamps, spawns and other dressing.
- These stay procedural: rugs, racks, the L-counter, gurneys, curtains, grates, IV stands, the seal, vehicles, crates, steel Precinct and Clinic counters, supply stations, and loot containers. Any sprite that fails to load falls back to its previous procedural art.

### Verification

- `npm run typecheck` passed, and `npm test` passed 46 of 46.
- `npm run build` passed. `apps/client/dist` contains 50 files totaling 693,022 bytes; the 22 new ones are the props folder.
- The audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`. `apps/client/public/assets/pack/`, `package.json`, `wrangler.jsonc` and `packages/engine/` are unchanged.
- `npm run test:e2e`: 14 of 14 passed, the 13 existing specs plus a new props spec, with no screenshots. The new spec checks that every manifest PNG returns HTTP 200 and loads with zero failures, that there are no 4xx responses, `console.error` calls or `pageerror` events, and that the Safehouse chunk cache reaches `propVersion: 1`.

---

## Solid Doors, Vertical Camera Safety, and Floor Pickups

- Exterior and interior leaves require a deliberate interaction. Closed doors block players, squadmates, enemies, and incoming ranged attacks. Open doors admit every actor and retain their reinforcement. A tap swings the leaf. Holding the action for 0.42 seconds builds or repairs, and 0.6 seconds upgrades. Finishing reinforcement closes the leaf once the threshold is clear.
- Squad shots pass through closed wood, steel, and spiked reinforcement. A closed plain leaf stops the shot. Bots tap doors in their route and shut exterior doors after returning inside during a siege. Co-op v06 shares the same collision rules and sends leaf changes through the existing fortification delta.
- Horizontal look-ahead stays wide. Vertical look-ahead scales to the visible world height and clamps the Operator between the measured header and loadout, with room for recoil and pixel snapping.
- Floor pickups use a 2× atlas with distinct medkit, ammo tin, salvage, frag, and stim silhouettes and six firearm profiles. The renderer bakes the atlas once and draws visible items with one blit each.

### Verification

- Typecheck and all 46 engine tests passed. Tests cover closed-door movement and spit, tap and hold behavior, bot door handling, window and lane geometry, and 1-, 4-, and 6-bot survival runs. Training keeps its single trainee when offered larger rosters.
- The production client build contains 28 files totaling 558,724 bytes (624 KiB on disk). The audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- All 13 Playwright specs passed without screenshots. The new 844×390 DPR 2 test checks the Operator's safe band throughout full up and down aim.
- A separate browser run confirmed both weapon and ammo atlas blits and measured 1.9 ms p95 across 300 render callbacks at 844×390 and DPR 2. A wire-format probe verified that an opened reinforced interior door survives a checkpoint and advances the co-op fortification revision.

---

## Tap-to-Close Single Doors, Crawlable Windows, Zombie Animations, Organic Acid FX & Prop Realism Audit

- **Tap-to-Open/Close Doors & Realistic Single Doors:**
  - Unbarricaded compound doorways now split cleanly into **Quick Tap (`< 0.42s`)** to open or shut the door leaf for **FREE** (emitting `door_toggled` with distinct wood/steel latch cues and smooth hinged swing) and **Hold (`0.42s`)** to build/repair Wood barricades (`15 Salvage`), with `0.6s` hold upgrading healthy doors to Steel Plating (`25`) and Spiked Bulkheads (`40`).
  - World-anchored prompts communicate both actions cleanly without adding controls: PC displays `[E] Close · Hold: Barricade · 15` and Touch displays an icon-only badge (`Tap: Close · Hold: Barricade · 15`) with no `[E]` keycap.
  - Standard room and side entrances across `Safehouse`, `Precinct`, `Clinic`, and `Tutorial` now use grounded single-leaf dimensions (`112–116` world units wide, invariant `>= 104`), while architectural vehicle/lobby bays (`Safehouse Garage`, `Precinct Lobby/Sally Port/Gates`, `Clinic Ambulance Bay/Parking Deck Gate`) remain double-leaf (`196–220` units, invariant `>= 180`), preserving fixed leaf lengths and clean Breacher clearance.
- **Shootable, Crawlable & Reinforceable Exterior Windows:**
  - Added 4 recessed exterior compound windows (`100` units wide) across each survival map (`Safehouse`, `Precinct`, `Clinic`) with intact glass panes, diagonal reflections, and baked wall-jamb framing.
  - Player and AI shots pass cleanly through unboarded windows, shattering intact glass on first crossing (`window_shattered` + pooled glass-shard particles, floor glass decals, and high-pass glass-crash audio).
  - Standard zombies (`swarmer`, `spitter`, `bomber`) route to unboarded windows as higher-cost breach paths, shatter glass, and scramble across in `1.5s` (`animState: 'crawl'`, fully shootable mid-climb); `brute`, `breacher`, `juggernaut`, `shielder`, and `marksman` units continue bashing doors instead.
  - Holding `E` / Action icon (`0.42s`) reinforces windows: **Tier 1 Wood Planks** (`12 Salvage`, Workbench T1, `90 HP`, blocks crawling & bullets) and **Tier 2 Steel Bars / Mesh** (`20 Salvage`, Workbench T2, `190 HP`, blocks crawling while letting squad bullets shoot cleanly OUT).
  - Window state (`glassIntact`, `tier`, `hp`) and `doorOpen` sync strictly via `fortTick` deltas (protocol bumped to `chokepoint-coop-v05`) and round-trip through `serializeCheckpoint` / `restoreCheckpoint`.
- **Zombie Action Animations (`bash`, `attack`, `crawl`, `spit`):**
  - Exposed lightweight engine-driven `animState: 'move' | 'attack' | 'bash' | 'crawl' | 'spit'` + `animTimer`/`animPhase`/`animSwing` in snapshots.
  - Bound the Riley Gombart `zombie_attack.png` 5-frame sprite strip directly to `attack` and `bash` states in `actors.ts`, layered with zero-allocation procedural motion: `bash` wind-up & slam lunge + alternating shoulder twist + door/window recoil shudder; `attack` forward lunge + crimson 3-claw arc slash; `crawl` compressed scramble sway; and `spit` pull-back recoil & forward heave.
- **Organic Acid / Bile Projectiles & Splatters:**
  - Replaced the flat green Spitter circle with a velocity-aligned wobbling teardrop/blob (`drawOrganicAcidGlobule` in `effects.ts`: `#1c2e14` necrotic outline, `#4d8b28` translucent body, `#b6e84b` bioluminescent core + pulsing bubbles), emitting 2–3 pooled trailing acid droplets in flight and bursting into a wet multi-lobe sizzling acid puddle decal + mist puffs (`acid_splat`) on impact.
- **Strict Prop Realism Audit (Option B — Zero Unfinished Props):**
  - Replaced the placeholder 6-square `shelf` and flat `rack` strips in `map-chunks.ts` with detailed weathered dark-timber shelves (cylindrical supply tins, glass bottles, stacked manila ledgers, cloth packs) and bolted steel warehouse racks (taped supply cartons, red fuel jerrycans, coiled cable/hose).
  - Overhauled closed and opened loot containers in `canvas-renderer.ts` with iron-strapped corners, latch clasps, recessed dark slatted/foam/tray interiors, twin hinge knuckles, and cleanly folded hinged lids (zero floating lid rectangles).
  - Upgraded beds, cell bunks, gurneys (caster wheels, wrinkled linen, rails), desks (manila folders, desk lamps, 5-spoke swivel chairs), counters (double sink/faucet, cutting board, mug), and vehicles (hood V-creases, windshield wipers, roof racks, cruiser lightbar housing, detailed van cab/headlights) with consistent `#101210`–`#181a18` ink contours and top-left shading.

### Verification

- `npm run typecheck` passed cleanly across `@chokepoint/engine`, `@chokepoint/client`, and `@chokepoint/worker`.
- `npm test` passed all **44 / 44** Vitest unit & deterministic bot-sim tests (including single-door `>= 104` / double-door `>= 180` & window invariants, 1-/4-/6-player headless bot sims across all maps, tap-to-close vs hold-to-barricade, shootable/crawlable/boardable windows + Steel Bars + checkpoint round-trip, and zombie `animState` transitions `bash`/`attack`/`crawl`/`spit`).
- `npm run build` produced **28** client files totaling **554,652 bytes** (`620K` on disk; main JS bundle `313.41 kB` / `96.86 kB` gzip).
- Purity & renderer audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`, with `apps/client/public/assets/pack/`, `package.json`, `package-lock.json`, and `wrangler.jsonc` untouched.
- `npm run test:e2e` passed all **12 / 12** Playwright specs without screenshots (verifying tap-to-close/open doors, hold-to-barricade, exterior windows on all survival maps, DPR 1–3 compositing, zero 404s/console/page errors, and zero HUD overlap across `1280×720`, `844×390`, and `390×844`).

---

## Tiered Barricades, Deployables, and Squad Reinforcement

| Fortification | Salvage | Workbench | Durability and effect |
|---|---:|---:|---|
| Wooden planks | 15 | T1 | 120 HP, or 150 with the T3 bench bonus. Brutes, Breachers, and bosses deal 1.5× bash damage to wood. |
| Steel plating | +25 | T2 | 240 HP, or 300 with the T3 bench bonus. Player and squadmate shots pass through the firing ports. |
| Spiked bulkhead | +40 | T3 | 450 HP with the bench bonus. Firing ports stay open and each bash returns 18 damage to the attacker. |
| Bear trap | 15 | T1 | Six build spots per survival compound. The first contact deals 42 damage and roots the target for 2.5 seconds. Re-arm for 5 Salvage. |
| Sandbag cover | 20 | T1 | Four build spots per survival compound. The 180 HP cover blocks enemy movement and can be bashed. Squadmates can cross it and fire over it. |
| Tripwire mine | 30 | T2 | Three build spots per survival compound. Crossing the wire triggers a flash, frag damage, and knockback for nearby survivors. |

Holding the existing interaction upgrades a healthy barricade. Damaged barricades offer repair first. Eligible interior double doors use the same tiers and keep their original hinges and leaf lengths. Wood and steel have distinct impact sounds and debris. The new deployables use marked build spots, world prompts, and matching action-pad icons. Training Yard keeps its solo progression and original fortification rules.

During Prep, AI squadmates keep a Salvage reserve and prioritize steel plating on high-traffic or previously damaged doors. They also re-arm nearby bear traps when the area is clear. Checkpoints retain tiers, interior reinforcements, damage, and deployable state. The v04 co-op protocol sends fortification data when `fortTick` changes.

### Verification

- `npm run typecheck` and all 41 engine tests passed. Survival maps cleared deterministic 1-, 4-, and 6-bot runs with deployables built. Geometry checks covered all four maps, and the Training Yard stayed solo when given larger rosters.
- `npm run build` produced 28 client files totaling 522,857 bytes (588 KiB on disk).
- The audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- All 12 Playwright specs passed without screenshots. The new touch flow deployed a tripwire and upgraded a door through steel and spiked tiers at landscape and portrait sizes.
- A wire-format probe verified movement-only frames omit fortifications and tier and trap changes advance `fortTick`. A 301-frame headless Chromium sample at 844×390 DPR 2 during Wave 5 measured 2.3 ms at the 95th percentile for the render callback.

---

## Proportional Doors, Concertina Wire, Centered Loadout, and Training Yard

- Openings wider than 140 world units draw two mirrored leaves. Each leaf stays exactly half the opening span and pivots from its jamb while it opens or closes. Narrow openings use one full-span leaf. The new 9-unit profiles show hinge pins, handle bars, weathered trim, and damage. Refined drain grates, benches, loot cases, counters, gurneys, and drums use smaller details and silhouettes.
- Placed barbed wire draws irregular steel coils with rust, X-shaped barbs, glints, and angled stakes over the existing slow zone. The renderer reuses the coil paths and the existing chunk cache.
- The loadout uses a centered row. At portrait widths the row sits above the touch pads so the bottom-left thumb can move freely. The weapon buttons stay in place while ammo and reload indicators update. The interaction popup clamps above the dock.
- The one-click Solo Tutorial opens the 2000×1600 Training Yard with two 200-unit exterior doorways, a kickable interior door, an ammo station, a workbench, and outdoor weapon and salvage caches. Players follow the marked route, equip an MP5, gather salvage, barricade the north doorway, and start a six-zombie night wave with Ready. The instructions adapt to keyboard or touch. Training stays self-paced until Ready and keeps survival records and checkpoints separate. The completion card offers a fresh Standard Safehouse deployment or a return to the lobby.

### Verification

- `npm run typecheck` and all 36 engine tests passed. The Training Yard passed the geometry and reachability checks and cleared the guided loop deterministically with a healthy simulation at every tick.
- `npm run build` produced 28 client files totaling 511,972 bytes (580 KiB on disk).
- The audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- All 11 Playwright specs passed without screenshots. They cover the centered dock and clear thumbstick space, the Tutorial launch and input-aware first objective, DPR 1–3, and HUD spacing at 1280×720, 844×390, and 390×844.
- A browser run cleared all six training enemies, verified both loadout buttons, preserved the saved survival records and checkpoint, and deployed to Safehouse. A geometry probe confirmed fixed leaf lengths and hinges at four swing angles in both orientations.

---

## Camera Feel, Icon-First HUD, and World-Anchored Prompts

- The default camera uses 83% of the previous zoom across desktop, mobile landscape, and portrait. Camera lead eases toward the input target and stays within the map bounds. Right-stick lead scales with deflection up to 155 world units in portrait, 180 in compact landscape, and 205 on larger screens. Movement alone leads by up to 58–80 units, and mouse aim leads by up to 112.
- The left stick eases facing toward movement past the deadzone. The right stick takes priority as soon as it is held and keeps its last aim even when centered. Releasing it preserves that heading until the left stick moves again. Releasing the left stick preserves the last facing.
- Inline SVGs identify sound, visual effects, exit, reload, dash, the equipped utility, and each contextual action. Utility count and action cost appear next to their icons, and the reload arrow animates while reloading.
- Interaction prompts follow the door, crate, bench, worklamp, dropped item, trap, or downed teammate through the same camera transform as the world. Placement clears the HUD, minimap, and touch controls. Mouse and keyboard get an E keycap. Touch gets the same icon as the action pad and supports holding the prompt to interact. Off-screen chevrons sit closer to the viewport edges.

### Verification

- `npm run typecheck` and all 34 tests in `npm test` passed.
- `npm run build` produced 28 client files totaling 504,511 bytes (572 KiB on disk).
- The engine and renderer audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- All 10 Playwright specs passed without screenshots. The suite checks stick priority and proportional pan, touch interaction and world anchoring, DPR 1–3 compositing, and HUD clearances at 1280×720, 844×390, and 390×844.

---

## Abandoned Clinic, Fortification Depth, Horror PWA Icon & Post-Run Stats

- **Third `5600 × 4800` Asymmetric Map (`clinic` / `CLINIC`):**
  - Cross-wing Field Hospital compound featuring a central **Reception & Triage Atrium** branching into three wings: **North Exam & Operating Corridor** (tight sightlines, exam curtains, weathered gurneys), **East Pharmacy & Supply Vault** (narrow defensible choke), and **West Morgue & Ambulance Bay** (260-wide vehicle double-door breach point).
  - Static chunk visuals bake institutional mint-grey tiles (`#576560`), mortuary concrete (`#4a5250`), rusted drainage grates, weathered gurneys, privacy curtains, tipped IV stands, and mixed cold-white/warm-tungsten ceiling lamps.
  - Eight asymmetrically scattered outer POIs across overgrown quarantine roads: **Ambulance Quarantine Tent**, **Biohazard Containment Trailer**, **Pharmacy Delivery Van Wreck**, **Parking Garage Deck**, **Morgue Overflow Shed**, **Security Guardhouse**, **Blood Bank Annex**, and **Perimeter Roadblock**, stocked across all 5 loot container types (`weapon_case`, `med_cabinet`, `patrol_trunk`, `tool_cache`, `supply_crate`).
  - Added `CLINIC` to both main and hosted lobby selectors cleanly across `1280×720`, `844×390`, and `390×844` with zero overflow.
- **Fortification Depth (contextual `E` / `USE`):**
  - **Placeable Tactical Worklamps (`20 Salvage`, cap 4 per compound, unlocked at Workbench Tier 2):** Tripod floodlights positioned at compound doorway sightlines that cast a steady warm directional light cone and remain **ON** during `POWER OUTAGE` waves. Undefended worklamps can be bashed/destroyed by zombies and repaired (`10 Salvage`) or redeployed (`20 Salvage`).
  - **Breakable / Kickable Interior Wooden Doors:** Placed on interior compound wing dividers across all 3 maps (distinct from heavy barricaded exterior doorways). Players and AI squadmates auto-kick them open smoothly without snagging; enemies must briefly bash them open (emitting wood-splinter debris and thud cues). All interior doors reset cleanly to closed with full HP between waves.
  - **Upgradeable Compound Workbench (`T1 → T2: 60 Salvage`, `T2 → T3: 110 Salvage`):** Squadmates can pool shared or personal Salvage into the compound Workbench:
    - **Tier 1:** Basic Ammo refill & Medkit benches.
    - **Tier 2:** Unlocks **Worklamps**, **Frag Grenades** (`25 Salvage`), and Tier 2 primary weapon crafting (`M870`, `MP5`, `AK-47`, `45 Salvage`).
    - **Tier 3:** Unlocks high-tier primary weapon crafting (`M24 DMR`, `M249 LMG`, `70 Salvage`), **Stim Packs** (`30 Salvage`), and **+25% stronger Door Barricades** (`120 → 150 HP`, upgrading existing and new barricades).
  - All fortification, interior door, worklamp, and workbench state syncs strictly on state-change deltas (`fortTick` in `trystero-host.ts` / `trystero-peer.ts`, room protocol `chokepoint-coop-v03`) and round-trips through `serializeCheckpoint` / `restoreCheckpoint`.
- **Horror PWA App Icon & Post-Run Stats / Local Records:**
  - Created *Darkwood*-styled `apps/client/public/icon.svg` (`512×512` maskable badge on `#101210` charcoal with rusted bolted doorway, tungsten flashlight cone, and `#b91c1c` crimson crosshair) and rasterized `icon-192.png`, `icon-512.png`, and `apple-touch-icon.png` (`180×180`), wired via relative `./` paths in `manifest.webmanifest` and `index.html` (`theme-color: #101210`).
  - Added safe `localStorage` persistence (`chokepoint_records_v1` in `apps/client/src/storage/records.ts`) tracking Best Wave cleared per map (`Safehouse`, `Precinct`, `Clinic`) and mode (`Standard`, `Marathon`), total kills, total revives, and total victories, surfaced as compact Best Wave badges on Lobby map buttons.
  - Added a zero-scroll **Survival-Horror Post-Run Summary Card** (`apps/client/src/ui/menus.ts`) on Victory and Defeat showing Wave Reached, Squad Kills, Barricades Built, Revives, a `NEW BEST WAVE` badge, and Play Again / Return to Lobby buttons.

### Verification

- `npm run typecheck` passed across `packages/engine`, `apps/client`, and `apps/worker`.
- `npm test` passed all **34 engine tests** across 2 files (`movement.test.ts`: 5, `engine.test.ts`: 29), verifying `Clinic` `5600×4800` geometry & reachability invariants, deterministic 1-, 4-, and 6-player bot sims and mixed human+AI Wave 1–3 clears on all 3 maps, Worklamp deployment/damage/repair, kickable interior door auto-kick/bashing/reset, and Workbench T1→T2→T3 shared Salvage upgrades + checkpoint round-trips.
- `npm run build` succeeded: `apps/client/dist` contains **28 files totaling 493,342 bytes** (556 KiB on disk).
- Purity and renderer audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- `npm run test:e2e` passed all **10 Playwright specs** with zero screenshots, verifying `Clinic` on `1280×720` and `844×390` (including interior door auto-kick), `manifest.webmanifest` and all PWA icons returning HTTP `200`, Best Wave lobby badges, DPR 1/2/3 painted-frame checks, and HUD/lobby non-overlap across `1280×720`, `844×390`, and `390×844`.

---

## Optional AI Squadmates, Night Twists, and Horror Audio

- Solo and hosted lobbies offer 0–3 optional AI squadmates. Voss, Keller, and Marek use ordinary player slots and distinct squad colors. The host drives their inputs through the same fixed-step simulation as human input, and peers receive the bot state in normal snapshots. Late human arrivals take priority over AI slots at the six-player cap. Version 1 checkpoints keep the chosen count, current Night Twist, and bot loadouts. Resuming with a different human roster rebinds saved human equipment without claiming bot seats.
- During Prep, squadmates split up to search nearby and mid-distance loot, collect supplies, equip primary weapons, use salvage on defenses, and share surplus with a nearby human who is short of a barricade. They run back at the ten-second warning or when all living humans Ready. During combat they hold different entry angles, aim their flashlight cones along their sightlines, and prioritize safe revives for downed humans. They advance on the last few enemies to finish the wave.

| Night Twist | Siege effect |
|---|---|
| Power Outage | Ceiling lamps briefly sputter and then go dark. Tactical flashlights, muzzle flashes, and explosions remain. |
| Heavy Fog | Mist drifts outdoors, and distant exterior sight fades while the local melee radius stays clear. |
| Storm Rain | Angled rain crosses outdoor areas, with brief distant lightning. |

The seed and wave number select twists from Wave 3 onward through a separate RNG roll. A brief announcement and persistent HUD tag identify the active twist. Weather draws below Marksman lasers, Bomber beacons, boss telegraphs, nameplates, and health bars.

The procedural audio keeps the master compressor. A smoothed indoor low-pass and quieter weather bed change the sound when you cross a building threshold. Barricade hits combine distance-attenuated wood thuds and splinters. Wave starts bring distant groans and shuffles, while power cuts have a breaker clunk and falling hum. Low health and Downed status trigger a heartbeat under the FX Pulse toggle. SFX mute still controls the full mix.

### Verification

- Type checking and all 29 engine tests passed. Mixed teams with one or two human seats and two AI squadmates cleared Waves 1–3 deterministically on both maps with geometry and finite-state checks at every tick.
- All seven Playwright specs passed without screenshots. Coverage includes the existing DPR 1–3 and HUD checks, the persisted Solo squad selector and three living teammates, and all three restored Wave 3 twists rendered outdoors at DPR 2.
- A browser transport probe with simulated signaling verified identical host and peer squad snapshots at three humans plus three bots, then four humans plus two bots after a late join. Live WebRTC relay connectivity was outside this probe.
- A Web Audio probe verified indoor filtering, the rain bed, low-health heartbeat, SFX and FX toggles, and cleanup on leaving a match.
- The production client build contains 25 files totaling 380,804 bytes. Purity audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.

---

## Android High-DPI Canvas and Portrait Minimap

- The main renderer filled a CSS-sized rectangle and composited its darkness buffer using the existing context transform. DPR was set only during canvas resize. If the context returned to identity between frames, both operations covered only the upper-left CSS-sized portion of the backing store. The world and sprite passes inherited the same incorrect scale. The DPR 2 and 3 tests inject that state loss before painting. The condition that triggered it on physical Android remains unverified.
- Each frame now restores source-over and full opacity, fills the full backing store at identity, and applies the display scale before any world or lighting draw. The backing scale is capped at 3. Chunk culling inverts the same CSS-space camera transform used to paint, including pixel snapping and shake. The darkness mask's cutouts stay scoped to the offscreen buffer, and the final composite covers the full CSS viewport at the active DPR. The Operator base sprite draws from its decoded image after strip dimensions are validated.
- Recycled chunk canvases previously cleared with inherited context state. Rebaking now resets the transform, composite operation, and opacity before clearing the full 516×516 surface, including the bleed. A browser probe dirtied and evicted the oldest tile, confirmed the same canvas was reused, and checked that the pool stayed at 32.
- The minimap uses the measured position of the complete HUD header, with 12 CSS pixels of clearance below the wrapped portrait rows. The measurement is refreshed on HUD and layout changes.

### Verification

- Type checking and all 23 engine tests passed. The engine and renderer audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- The production client build contains 25 files totaling 365,621 bytes (432 KiB allocated on disk).
- All five Playwright tests passed with no screenshots. Pixel tests exercised DPR 1, 2, and 3. The mobile cases walked inside Safehouse, entered Night Siege, and rotated between 390×844 and 844×390 while checking the four quadrants, the Operator's pixels, and canvas state. HUD bounding boxes passed at both mobile sizes and 1280×720 desktop.

---

## 5600×4800 Worlds, Loot Variety, Chunk Cache, and HUD

Each compound keeps its footprint and room sizes. The Safehouse still has its L-shaped homestead, and the Precinct keeps its U-shaped station and two-stage sally port. Both maps now span 5600×4800, with eight outer points of interest each. The longest direct runs from the compounds take about 10–12 seconds at base movement speed. The bent suburban road connects to muddy trails, while the Precinct's wider avenues link to fenced yards and service alleys.

| Map | Outer points of interest |
|---|---|
| Safehouse | Abandoned tool shed, corner mart, delivery van roadblock, neighbor shack, rural clinic, hunter's cabin, neighbor's garage, gas station canopy |
| Precinct | Fenced impound, roadside diner, generator annex, National Guard checkpoint, urgent care, subway utility annex, construction yard, armored bank van crash |

Prep lasts 55 seconds with a siren at 10 seconds remaining. Early-Ready still starts the wave immediately when all living players are ready inside. Wave enemies use valid exterior spawn points 1100–1750 units beyond the compound bounds and at least 1000 units from active players, even while the squad is scavenging. Spawns also check for enemy crowding and active barricades.

| Container | Visual and guaranteed loot | Additional rolls |
|---|---|---|
| Weapon case | Olive steel case, primary weapon and 26–46 ammo | M870, MP5, AK-47, M24, or M249, with heavier weapons more likely on later waves |
| Med cabinet | Weathered white locker, medkit or stim, and 8–16 salvage | Medkits are more common |
| Patrol trunk | Rounded cruiser hatch, 20–38 ammo and 12–24 salvage | Frag, MP5, M870, or a loaded replacement G17 for the sidearm slot |
| Tool cache | Rusted tool chest and 25–45 salvage | — |
| Supply crate | Banded wood crate, 16–34 ammo and 14–28 salvage | Utility or occasional primary weapon |

Nearby containers show the relevant action and leave an opened shell. The minimap uses muted rust for weapon cases, green for medicine, and subdued neutral or amber tones for the rest. Co-op sends a complete loot state at match start and late join and transmits it again on changes, including opening progress. The wire format has a new room protocol ID so clients on older builds cannot join by mistake. The transport interface and existing checkpoint format remain compatible with their current callers.

Both maps use a single on-demand LRU pool of 32 reusable 512×512 chunk canvases with a 2 px bleed. That caps raw chunk pixel storage at about 32.5 MiB, plus browser overhead. Visible tiles bake on demand, with at most one tile warmed ahead on a frame with time to spare. The minimap reads the whole map definition independently of the chunk pool.

The HUD uses a single desktop loadout row and a two-row mobile grid, with the interact strip above both the loadout and touch pads. Weapon cards handle swapping, leaving RLD and UTIL above DASH and the contextual USE pad. The canvas minimap anchors below the measured top bar so wrapped portrait controls stay clear.

### Verification

- Type checks passed for the engine, client, and worker.
- All 23 engine tests passed. Coverage includes the five loot tables, legal spawn bands, both maps' geometry and reachability, and deterministic wave-one clears with 1, 4, and 6 players per map.
- The production build produced 25 files totaling 364,722 bytes (432 KiB allocated on disk).
- Purity and renderer audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- All three Playwright specs passed without screenshots. The bounding-box checks cover 390×844 portrait, 844×390 landscape, and 1280×720 desktop.
- A headless Chromium cache probe traversed all 220 tile positions across the two maps using 32 canvas elements. An 844×390 DPR 2 production-browser walking probe measured 2.3 ms p95 JS frame work on both maps, with maxima of 19.5 ms on Safehouse and 13.6 ms on Precinct. Physical Android memory and timing were outside this probe.

---

## Asymmetric Safehouse and Precinct (`feat/asymmetric-maps`)

- **Safehouse** has an L-shaped homestead with a living room, a kitchen and dining wing, a narrow hall into the northeast garage, and a recessed front porch. The offset neighborhood road bends around the lot. Loot is spread among a northwest woodshed, an east corner mart, a south delivery van roadblock, and a southwest shack in the trees.
- **Precinct** has a U-shaped station with a central lobby, a west cellblock corridor and two holding areas, and an east armory and evidence wing. The wings enclose a south sally-port courtyard with an outer gate and a separate inner lobby door. The west fenced impound has angled cruisers. The north generator annex sits by the service alley, the southeast diner sits across the avenue, and an emergency checkpoint occupies the northeast.
- Both maps use their room footprints for indoor checks and ceiling lamps. Static chunks bake the room finishes, furnishings, supply benches, and perimeter foliage. Precinct tile wear uses angular cracks and scuffs with grime along the walls. The minimap draws the actual floor, wall, fence, and cover geometry.
- Bots and enemies share deterministic routes around walls and cover. Enemies bash barricades on their approach, and a regression test verifies the outer gate falls before the inner sally port on a direct south approach.

### Verification

- `npm run typecheck` passed for the engine, client, and worker.
- `npm test` passed all 21 tests. Both maps passed doorway, clear lane, indoor cover clearance, and reachability checks. Seeded 1-, 4-, and 6-player bot runs on each map cleared wave one and reproduced the same end state on replay.
- `npm run build` passed. `apps/client/dist` contains 25 files totaling 353,594 bytes (420 KiB on disk).
- Purity and renderer audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- `npm run test:e2e` passed all three Chromium specs with screenshots disabled. Coverage includes 1280×720 Precinct, 844×390 Safehouse, and mobile touch-aim lock with 390×844 portrait lobby fit.

---

## Android Aim Lock, Survival-Horror HUD & Deeper Darkwood Exterior (`feat/mobile-aim-horror-darkwood`)

### Android Touch Aim & Camera Lock (`apps/client/src/ui/input.ts`, `touch.ts`, `main.ts`)
- **Strict Pointer Separation:** Replaced `mousemove`/`mousedown`/`mouseup` listeners with `pointermove`/`pointerdown`/`pointerup` strictly gated on `e.pointerType === 'mouse'`. Any touch/pen pointer calls `enterTouchMode()`, clearing stale mouse coordinates so Android taps on `PLAY SOLO`, the left movement stick, `DASH`, `USE`, or HUD pills can never hijack `aimAngle` or snap the camera toward the bottom-left.
- **Persistent Touch Aim & Safe Capture:** Releasing the right aim stick holds the last manual `aimAngle` (`touch.hasManualAim`) indefinitely (and gently faces the movement vector only before the first right-stick aim of a match, reset via `resetForMatch()`). Guarded `setPointerCapture` against synthetic/canceled pointers and enabled the touch layer on narrow viewports (`<= 900px` wide or `<= 520px` tall).
- **Narrow & Portrait Layout Fit:** Added `@media (max-width: 640px)` rules so `ROOM CODE` / `Password` lobby inputs and top HUD pills (`PREP`, `READY`, `SFX`, `FX`, `EXIT`) wrap/compact cleanly without clipping on `390×844` portrait as well as `844×390` landscape.

### Survival-Horror HUD & Lobby Overhaul (`apps/client/src/style.css`, `apps/client/src/ui/hud.ts`)
- **Darkwood Horror Theme:** Replaced bright tactical amber/blue UI accents with weathered charcoal/soot panels (`#101210` / `#171916`), aged bone/ash typography (`#d8d2c5`), muted olive-rust borders (`#3a3830`), dried crimson danger/wave/boss accents (`#9b2c2c` / `#c53030`), muted tungsten prep cues (`#b8893a`), sharp distressed borders, and a lightweight inline SVG `fractalNoise` grunge overlay (zero external requests).
- **Atmospheric Vignette & Distressed Touch Pads:** Added a permanent non-blocking `.screen-vignette` overlay that deepens and pulses crimson when the local player is below 35% HP or Downed, plus cohesive weathered lobby buttons and high-contrast dark horror mobile `USE` / `DASH` / `RELOAD` pads.

### Deeper Darkwood World Atmosphere (`apps/client/src/render/map-chunks.ts`, `canvas-renderer.ts`)
- **Organic Forest-Mud & Perimeter Decay:** Replaced geometric grass circles with irregular 7-point forest-mud/moss patches (`#1e241a`–`#282e22`), rutted tire tracks, matted grass tufts, crooked dry twigs, dead leaves, and stones, plus non-colliding gnarled pine/thorn canopies and twisted dead trees around outer map margins (preserving all lane/doorway/cover invariants).
- **Moodier Overcast Prep Gloom & Deep Night Siege:** Deepened Prep gloom to `~0.30` with a cool desaturated fog tint while keeping soft player halos and warm compound interior lamps glowing softly; Wave Siege transitions smoothly into deep night (`~0.68` Waves 1–3, `~0.80` Wave 4+ & Boss waves) with crisp manual-aim flashlight cones.

### Verification Results (`feat/mobile-aim-horror-darkwood`)
- `npm run typecheck`: **PASS** (`packages/engine`, `apps/client`, `apps/worker`)
- `npm test` (Vitest `--reporter=dot`): **19 / 19 passed** (`engine.test.ts` 14 + `movement.test.ts` 5)
- `npm run build`: **PASS** (`apps/client/dist/`: **25 files**, **420 KB** on disk including 19 Riley Gombart sprite strips; JS `193.70 kB` / `59.99 kB` gzip, CSS `16.77 kB` / `4.13 kB` gzip)
- Purity & Renderer Audits: **`ENGINE_PURE_OK`** and **`RENDERER_CLEAN_OK`**
- `npm run test:e2e` (Playwright Chrome): **3 / 3 passed** (`1280×720` Precinct, `844×390` Safehouse, and mobile touch-aim lock + `390×844` portrait lobby zero-overflow — zero 404s, zero `console.error`, zero `pageerror`, zero overflow)

---

## Darkwood Art Direction, Gritty Props, Night-Siege Lighting & Desktop HUD Overhaul (`feat/darkwood-art-hud-overhaul`)

### Darkwood Weathered World & Props (`apps/client/src/render/map-chunks.ts`, `canvas-renderer.ts`)
- **Weathered Floors & Cutaway Architecture:**
  - **Safehouse Timber:** Deep worn dark-walnut planks (`#443527`–`#5a4735`) with dark seam gaps, nail dots, water/grime blotches, and occasional scuffed boards; removed the large `SAFEHOUSE` floor text stencil for a grounded diegetic look.
  - **Institutional Stone/Slate Tiles:** Muted scuffed slate (`#525654`–`#61625d`) with cracked tile seams, darkened grout, and perimeter corner grime.
  - **Heavy Cutaway Walls & Doorframes:** Dark concrete/plaster caps (`#22262b`) with hairline cracks, beveled inner rims, dual-pass room-corner ambient occlusion + crisp dark cast shadows, and riveted timber/steel doorframe jambs & threshold plates on all compound choke points.
  - **Exterior Streets & Grounds:** Weathered charcoal asphalt (`#26292c`) with oil stains, branching cracks, and worn chipped yellow lane paint; muted forest-olive / muddy earth turf (`#2b3326`–`#2f3828`) with scrub blades, pebbles, and dead leaves.
- **Gritty Survival Props:**
  - **Ammo Bench:** Dark timber/steel table with iron corner bolts, olive-drab metal ammo tins with clasps, brass shell box, clipped mags, and warm stenciled `AMMO` tag.
  - **Med Station:** Battered off-white/steel field medical trunk with dark latch straps, bandage roll, worn red-cross emblem, and pulsing green status LED.
  - **Interior Dressing, Barricades, Crates & Vehicles:** Frayed woven rugs, rumpled beds, cluttered desks with skewed papers/lamp/radio, recessed stainless sinks on L-counters, rough hand-nailed timber barricades with damage cracks, banded wooden/military steel loot crates, and dusty muted cars/cruisers with windshield reflections and bumpers.

### Darkwood Day-Prep vs. Night-Siege Lighting (`apps/client/src/render/canvas-renderer.ts`, `actors.ts`)
- **Prep Phase:** Light overcast dusk edge vignette (`~0.16` max) keeping outer buildings, crates, and barricades clear for scouting.
- **Wave Siege (Smooth Transition):** Smoothly transitions into deep survival darkness (`~0.58` Waves 1–3, `~0.76` Wave 4+ & Boss waves) via a reusable low-res offscreen `destination-out` buffer (zero `shadowBlur`, zero per-frame allocations).
- **Tactical Flashlights & Warm Refuge Lamps:** Manual-aim flashlight cone (`~390` reach, `55°` spread) + personal ambient halo (`~112` radius) per living player; 3 warm tungsten compound ceiling lamps with gentle flicker when barricades take damage or on Boss waves; dynamic light bursts on muzzle flashes & explosions.
- **Always-Readable Above-Darkness Layer:** Marksman red lasers, Breacher charge lanes, Bomber blinking beacons, player nameplates, HP bars, floating combat text, and a crisp dark-outlined tactical aim reticle + broken laser sightline render above the darkness buffer.

### Desktop HUD Scaling & Edge Chevrons (`apps/client/src/style.css`, `canvas-renderer.ts`)
- **Desktop (`>= 960×600`):** Scaled up top-left Squad/HP pills, top-center `PREP/WAVE/READY` pill, top-right `PING/SFX/FX/EXIT` controls, Boss HP bar, interact prompt, bottom-left 4-slot loadout strip, and minimap (`162px–176px`) for effortless legibility on 1080p/1440p displays while keeping `1280×720` and `844×390` (`<= 520px` height) zero-scroll and non-overlapping.
- **Backed Edge Chevrons:** Added crisp dark backing discs to off-screen Downed Teammate, Boss, and Prep Crate directional chevrons so they never blend into dark edges.

### Verification Results (`feat/darkwood-art-hud-overhaul`)
- `npm run typecheck`: **PASS** (`packages/engine`, `apps/client`, `apps/worker`)
- `npm test` (Vitest `--reporter=dot`): **19 / 19 passed** (`engine.test.ts` 14 + `movement.test.ts` 5)
- `npm run build`: **PASS** (`apps/client/dist/`: **25 files**, **412 KB** on disk including 19 Riley Gombart sprite strips; JS `189.74 kB` / `58.85 kB` gzip, CSS `14.49 kB` / `3.50 kB` gzip)
- Purity & Renderer Audits: **`ENGINE_PURE_OK`** and **`RENDERER_CLEAN_OK`**
- `npm run test:e2e` (Playwright Chrome): **2 / 2 passed** (`1280×720` Precinct & `844×390` Safehouse — zero 404s, zero `console.error`, zero `pageerror`, zero overflow)

---

## Gritty Sprite Art, Cutaway World Polish, Smooth Movement & Audio Overhaul (`feat/riley-art-movement-polish`)

### Riley Gombart Sprite Pipeline (CC-BY 3.0)
- **Optimizer:** `scripts/optimize-sprites.py` (Pillow, dev-time only; no runtime npm deps). Picks a frame subset, crops each animation to its union alpha bounds, downsamples ×0.45 (Lanczos), packs one horizontal strip per animation, quantises to a 256-colour palette, and auto-detects the rotation pivot (head/shoulder centroid) and barrel tip. Writes `apps/client/src/render/sprite-manifest.ts`.
- **Size:** raw repo-root pack **14.9 MB / 463 PNGs** → **19 strips, 135 KB** in `apps/client/public/assets/pack/` (+ `ATTRIBUTION.txt`). Raw folder deleted and `/public/assets/pack/` git-ignored.

| Strip | Frames (of raw) | Frame px | Used for |
|---|---|---|---|
| `survivor/feet_idle` · `feet_walk` · `feet_strafe_left` · `feet_strafe_right` | 1 · 6/20 · 6/20 · 6/20 | 46–68 | Feet layer, rotated to aim; walk / reversed walk / strafe picked from velocity vs aim, frame advanced by distance travelled |
| `survivor/handgun_{idle,move,shoot,reload}` | 3/20 · 6/20 · 3/3 · 6/15 | 96–98 × 71–80 | `glock17` |
| `survivor/shotgun_{idle,move,shoot,reload}` | 3/20 · 6/20 · 3/3 · 6/20 | 119–122 × 71–75 | `m870` |
| `survivor/rifle_{idle,move,shoot,reload}` | 3/20 · 6/20 · 3/3 · 6/20 | 119–122 × 71–75 | `mp5`, `ak47`, `m24`, `m249` |
| `zombie/zombie_{idle,move,attack}` | 4/17 · 6/17 · 5/9 | 91–104 × 82–110 | All enemy archetypes (scaled to radius, tinted, gear overlays) |

- **Loader (`render/assets.ts`):** preloads all strips at boot; PLAY SOLO / HOST GAME show a thin non-blocking progress bar until ready. Bakes white hit-flash and per-archetype tint canvases once at load (no per-hit allocations). Any failed strip falls back to procedural art.
- **Players (`render/actors.ts`):** soft elliptical ground shadow → squad-coloured ring + aim chevron (6 high-contrast colours) → animated feet → torso (idle/move/shoot recoil frames/reload frames timed to `reloadTimer`) with a recoil kick → nameplate pill with squad tab + HP bar drawn above all bodies. Tracers, muzzle flash and ejected brass are anchored to each sprite's measured barrel tip.
- **Enemies:** zombie idle/move/attack frames (`attack` when in reach of a player or barricade, or while Spitter/Marksman aim), grounded shadow, smoothed facing. Archetypes: `brute` bruised tint + bulk + shoulder slabs; `spitter` acid tint + glowing mouth; `shielder` heavy front ballistic shield with viewport slit; `marksman` dark hood + optic + two-pass crisp laser with a lock dot; `bomber` vest with blinking charge light; `juggernaut` / `breacher` armoured shoulder plates, helmet, rotary cannon / breach ram shield, animated boss aura ring.

### Camera & Cutaway World (`render/canvas-renderer.ts`, `render/map-chunks.ts`)
- **Zoom:** 1.6× at 1280×720 (scales 0.9–1.35 with height), 1.2× at 844×390. Camera is locked to the rendered player with a smoothed aim look-ahead (84 / 58 units); world origin snapped to device pixels.
- **Seams fixed:** chunks bake a 2 px bleed of real neighbouring world and are drawn overlapping, so no anti-aliased grid lines appear at fractional zoom. All textures are world-space hashed, so chunks agree texel for texel.
- **Surfaces:** organic olive-sage grass (soft patches + batched blade tufts + grit, no stripes), weathered asphalt (worn patches, oil stains, hairline cracks, aggregate), concrete sidewalk slabs with joints and raised curbs, staggered wood planks, tiled foyers / linoleum / outbuilding tiles.
- **Interior dressing (render-only, engine geometry untouched):** rugs, beds, shelving, L-counters, desks with chairs, Precinct bunks inside barred cells, armory/evidence racks, lobby seal. Counters and crates redrawn on their real collision rects. Cars and cruisers have windshields, roof bevels, head/tail lights, mirrors, lightbars and cast shadows. Walls, crates, barricades (skewed nailed planks), barrels, wire and benches share top-left → bottom-right shadows.
- **Wave decals (`render/decals.ts`):** 320-slot ring buffer of brass, scorch marks, blood, acid splats (from vanished acid globs) and explosion craters, cleared on `wave_clear`.

### Smooth Movement, Wall Sliding & Gun Feel
- **Root causes of "bad movement":** (1) the local player was only advanced when the 20 Hz input timer fired, so it visibly stepped at 20 Hz; (2) prediction ignored weapon weight, stim and dash, so every M249 / stim / dash move rubber-banded on reconcile; (3) remote entities lerped prev→curr from receive time, so timer jitter showed as stutter; (4) aim was re-derived from the stale server position in the input pump.
- **Engine (`packages/engine/src/movement.ts`):** shared `applyPlayerLocomotion` with fixed blend constants (accel 0.78/tick, decel 0.84/tick, so ~95% speed in 2 ticks and a crisp stop), speed cap, axis-separated sub-stepped `moveCircleWithSlide` (wall sliding, circle-vs-rect corner bevel, no dash tunnelling), velocity bleed into walls and NaN guards. `stepSimulation` uses it, still deterministic.
- **Client (`render/interp.ts`):** prediction runs the same engine function (weapon weight, stim, dash). The local player is rendered by lerping between the last two predicted ticks, and reconciliation error becomes a decaying visual offset (no snaps under 120 u). Remote players and enemies use a 10-snapshot tick-timeline buffer rendered 1.6 ticks behind with angle interpolation.
- **Aim:** resolved every frame against this frame's camera (zoom + look-ahead, DPR-correct CSS pixels). The e2e test asserts the cursor straight right of / below the drawn player gives aim 0 / π/2 within 0.06 rad.
- **Feel:** per-weapon recoil kick on the torso; capped (6 px) micro screen-shake on local fire, local hits and nearby explosions. Toggle it under HUD **FX → SHAKE** (persisted).

### Audio (`audio/synth.ts`) & Worker
- `DynamicsCompressorNode` limiter kept. Gunshots are four layers (transient crack, powder body, low thump, room tail) with per-caliber profiles (crisp 9mm, M870 boom, punchy AK, sharp M24 crack with long tail, M249 rattle) plus pitch jitter. Shotgun pellets play once per trigger pull.
- New cues: mechanical reload clacks (mag out/in, slide or pump), 2–3 strike barricade hammering, Marksman lock whine timed to the remaining lock, Bomber proximity beep that speeds up as it closes (<320 u), Boss arrival horn, and a subtle tension pulse during waves (HUD **FX → PULSE** toggle, persisted).
- **`GET /api/turn` guard:** `Origin` (or `Referer` when Origin is absent) must be `https://chokepoint.jevoncl.com`, `https://*.workers.dev`, `http://localhost:*`, `http://127.0.0.1:*`, or the Worker's own origin. Anything else, including missing headers, gets `403`. This deters hotlinking; it does not authenticate, since non-browser clients can spoof headers.

### Verification Results
- `npm run typecheck`: **PASS** (engine, client, worker).
- `npm test` (Vitest `--reporter=dot`): **19 / 19 passed**: the 14 existing tests plus 5 new movement tests (accel/stop crispness, diagonal wall slide keeps >60 u of parallel motion, off-centre doorway entry glides past the jamb, dash-spam in 8 directions from every spawn on both maps never overlaps walls/cover or NaNs, non-finite input sanitised).
- `npm run build`: **PASS**. `apps/client/dist`: **25 files, 326.5 KB** total (JS 179.8 kB / 55.9 kB gzip, CSS 13.2 kB, sprites 135 KB).
- Purity & renderer audits: **`ENGINE_PURE_OK`**, **`RENDERER_CLEAN_OK`**.
- `npm run test:e2e` (Playwright Chromium, `list` reporter, no screenshots): **2 / 2 passed**, 1280×720 Precinct and 844×390 Safehouse. Both check that all sprite strips load from `./assets/pack/` with 200 and zero failures, the loading bar clears, aim is 1:1 under zoom, the FX popover causes no overflow, and there are zero 404s, zero `console.error`, zero `pageerror` and zero overflow.
- Frame probe (headless Chromium, 1280×720, walking): avg frame 16.64 ms, p95 16.7 ms; local player screen position stays within ±1 px per frame while the camera follows; sprites ready ~140 ms after load.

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

## V1 polish: tactical pings, run breakdown, and PWA

- Tactical callouts use a separate host-validated event channel, not recurring snapshot data. Off-screen indicators highlight downed allies, Generator damage, and fresh zombie breaches.
- Run statistics accumulate in the deterministic engine and survive checkpoint restores. The end-of-run card displays the squad breakdown, while existing Best Wave records remain scoped by map and mode.
- Production PWA testing covers install assets and reopening the lobby offline after an online visit. TURN and multiplayer requests remain network-only.
- Added independently flickering lamps, lamp-lit dust, and drifting outdoor night particles without changing game balance.
- Workspace typecheck, engine tests, and production build passed, as did focused Playwright tests for tactical pings, PWA assets, offline lobby, and Best Wave badges. Live host-to-peer ping delivery and ambient visual quality were not verified.

- Source audits: `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`. Production client output: 725,881 bytes across 51 files, including static assets.

## Slow-burn night pacing, mystery status, dawn fade and outdoor danger

Survival nights now build tension in pulses instead of one burst. Per-wave totals, the 1-6 player scaling table, zombie damage, Salvage and the 70 live-enemy cap are unchanged. The Training Yard keeps its fast continuous six-zombie drill, its `LEFT` counter and no dawn.

### Pulse and tempo table (`computeNightPulsePlan` in `packages/engine/src/ai.ts`)
| Waves | Pulses | Lull between pulses | Tempo mix |
|---|---|---|---|
| 1-2 | 2 (total <= 20) or 3 | 6-9 s | Runners per pulse: `round(2 + (players - 1) * 0.2)` (2 for 1-3 players, 3 for 4-6), capped at a third of the pulse. Everything else is a Shambler, about 69-80% of the wave. Runners are always Swarmers from a random perimeter angle; Shamblers gather around the pulse's spawn anchor. |
| 3-4 | 3 | 4-6 s | About 50% Shamblers, the rest normal-speed Runners, Spitters and Shielders. |
| 5+ | 2 | 1.5-2.5 s | About 10% Shamblers; the full heavy mix and bosses are unchanged. |

- **Speeds:** a Shambler moves at `0.6x` the wave's baseline Swarmer speed (105 px/s on Wave 1 against 175 px/s for Runners). Kinds that are already slower, such as Brutes, keep their own speed.
- **Pulse warning:** a `night_stir` event (distant groan, twig snap and a faint edge chevron toward the anchor) fires 1.75 s before each new pulse spawns.
- **Stragglers:** once every pulse has spawned and only 1-2 regular enemies are left, all outside the compound, any Shamblers among them ramp to `1.1x` their natural speed over about 2.5 s after 27 s.

### Mystery status and DAWN BREAKING
- The survival HUD pill reads `NIGHT W/MAX · HOSTILES` while a pulse is underway or enemies are close, `NIGHT W/MAX · QUIET...` during a lull with no enemy inside the compound or within 650 px of a squadmate, and `DAWN BREAKING` during the dawn fade. The exact count stays in engine state and `Snapshot.enemiesRemaining` for tests, bots and wave completion.
- **Dawn sub-phase:** after the last survival kill, the phase stays `wave` with `dawnTimer = 6 s`, synced in snapshots, and a `dawn_breaking` event fires. Wave-clear, the +15 Salvage, the Generator bonus and the checkpoint all happen once, when dawn ends. Bleedout pauses during dawn. The renderer eases night darkness through pre-dawn blue-grey into warm morning light; night particles and weather lift halfway through, and the ambience fades out. `createGameState({ skipDawn: true })` is the explicit test fast-forward.

### Outdoor danger rules
- Night Exposure (tighter 82 px halo, `0.65x` dash recovery, `EXPOSED · RETURN INSIDE` after 3.5 s) holds through every lull and the first 3 s of dawn.
- Treeline ambushes start after 4.5 s outside, at most every 6 s, within the existing caps (2 per player, 6 total) and the 70-enemy cap. Each one is telegraphed for 0.85 s (`ambush_warning` event, twig snap and low snarl, pulsing red edge chevron, or a rustle ring when on screen). Going back inside cancels the tell. Stalkers always run at full Runner speed (`1.3x` Swarmer). No new ambushes start once dawn begins.
- **Loud yard:** a gunshot outdoors during a siege trims 0.5 s off the next ambush timer (at most once per second) and for 4 s pulls outdoor enemies within 900 px toward the shot when their nearest target is over 520 px away.

### Verification
- `npm run typecheck`: PASS.
- `npm test` (Vitest `--reporter=dot`): 66 / 66 passed. New engine tests cover the Wave 1-2 pulse and tempo mix for 1, 2 and 6 players, Wave 3 and Wave 5 lulls, straggler catch-up, dawn timing and single payout, the Tutorial and `skipDawn` skips, telegraphed full-speed ambushes during a quiet lull, the live-enemy cap and the loud-yard rules. The headless bot sims now also run with 2 bots.
- `npm run build`: PASS. `apps/client/dist`: 51 files, 733,850 bytes.
- Audits: `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
- `npm run test:e2e`: 22 / 22 passed, including a new survival pill check at 1280x720 and 844x390 and the existing 390x844 DPR 2 and DPR 3 night lighting runs. The `DAWN BREAKING` pill text is covered by engine tests only, because the page has no debug hook to clear a wave.

## Night-lull and dawn audio polish

- Quiet survival lulls use a softer wind bed and occasional wood creaks. Storms keep their rain bed. At dawn, the night ambience fades under a gentle two-tone swell. The cues share the existing SFX mute and limiter.
- Playwright covers 390×844 night lighting at DPR 1, 2, and 3 and checks that `DAWN BREAKING` fits on one line at 1280×720 and 844×390. The dawn fixture temporarily supplies the status to the client frame through its existing snapshot accessor.
- An offline Chromium audio render peaked at −26.4 dBFS for dawn and −8.9 dBFS with the new cues, three gunshots, and an explosion. It also verified silence with SFX muted at startup and after muting during the swell. Physical phone speakers were not tested.
- `npm run typecheck`, `npm test` (66 / 66), `npm run build`, and `npm run test:e2e` (25 / 25, no screenshots) passed. The source audits returned `ENGINE_PURE_OK` and `RENDERER_CLEAN_OK`.
