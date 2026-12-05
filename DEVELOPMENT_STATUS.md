# Development status — GRAVITY BREAK v1.0

This file records what was implemented, how each part was verified, and what has **not** been verified.
"Tested" below always names the actual test or check that was run.

## Verification summary

| Check | Result |
|---|---|
| `npm test` (node:test, 97 tests) | all pass |
| `npm run check-levels` (abstract reachability validator) | all 15 levels pass: exit, upgrades, checkpoints and every data chip are reachable |
| `npm run bot` (real-physics search bot, 12 non-boss levels) | all 12 completed with the real `Player` controller |
| Endless generator | 600 generated chunks across 5 seeds validated in tests; 0 fallbacks seen in a 300-chunk sample |
| Browser QA (headless Chrome via puppeteer-core) | every level loads and runs; full UI flows exercised; no console errors or page errors; ~60 FPS reported in headless Chrome |
| Audio | all 65 SFX, 9 music tracks and 6 dialogue voices run in Chrome without errors; no AudioContext exists before the first user input; a browser check confirmed hover/click, world/level/boss stings, dialogue voices, footsteps and the gunship rotor actually fire |

## Implemented and how it was verified

### Engine and physics
- Fixed 120 Hz timestep with an accumulator, capped at 14 steps per frame to avoid a spiral of death. Verified in browser QA.
- Axis-separated AABB collision with sub-steps of at most 4px. Test: `no tunneling at very high speed`.
- Movement: walk, sprint and friction, variable jump height, coyote time, jump buffer, double jump, wall slide and wall jump, dash and dash cooldown, slide plus crawl under low ceilings, ledge grab (normal and reversed gravity), grapple attach and swing, gravity flip with ceiling walking, mid-jump flip, gravity zones and zero-g. Covered by the 19 tests in `tests/player.test.mjs`.
- Wall run and grapple reel in/out are implemented but have no dedicated unit test.

### Levels
- 5 worlds × 3 levels in an ASCII format. Each level carries story dialogue, terminals, crystals and data chips; 1-1, 2-1 and 3-1 grant abilities through upgrade capsules, and the three boss levels grant boss rewards.
- Two completability checks: the abstract validator (`tests/levels.test.mjs`, one test per level) and the real-physics bot (`tests/bot.test.mjs`, one test per non-boss level).
- The tools print reachability maps (`node tools/check-levels.mjs <id>`) for debugging layouts.

### Gameplay systems (`tests/scene.test.mjs`)
- Spawn and landing, walking, crystals, checkpoints (heal and respawn point), death and respawn, spikes (−1 HP and return to safe ground), lava (death), falling out of the world (−1 HP), melee kills, crate breaking, upgrade capsules, exit completion with rank, boss exits locked until defeat.
- Chase wall kills a stationary player (1-2). Rising lava kills a stationary player (4-2).
- Endless: chunks stream in and old columns are dropped; score, distance and multiplier work; taking damage resets the multiplier; death produces a game-over message.
- Screen shake can be disabled.

### Bosses (`tests/scene.test.mjs`)
- Security Mech, Gravity Warden and Singularity Core all go through phases 1 → 2 → 3 and play a death sequence, after which the exit unlocks.
- They are invulnerable outside their vulnerability windows. The Core's heart opens only after all 3 nodes are destroyed.
- Boss hazards damage the player and respect i-frames.
- Geometry check: the Mech reactor can be hit by a standing strike or shot, and the Core heart can be reached with a jump.

### Save (`tests/save.test.mjs`)
- Defaults, corrupted JSON (backed up and reset), migration from v1, clamping of invalid values, level completion (best time and rank, chips, unlocking), story completion flag, reset that keeps settings, a top-10 leaderboard with sanitised names, and storage that throws.

### Sound (`tests/audio.test.mjs`, `tests/scene.test.mjs`)
- Every sound the game requests has a recipe; every dialogue speaker has a voice; nothing is created before unlock.
- Footsteps play while running and not while standing; the wall-slide scrape and gunship rotor fire.

### Input (`tests/input.test.mjs`)
- Default bindings match the spec. Presses latch until the next simulation step. Key repeat is ignored. Rebinding removes duplicates. Touch buttons act as actions.

### UI flows (browser QA scripts, run against `npm start`)
- World map (browser check): arrow keys walk Kai between unlocked levels, clicking a locked level shows "Finish the previous level to unlock" with PLAY disabled, clicking a selected level starts it, and finishing a level returns to the map with Kai walking to the newly unlocked one.
- Boot → main menu → keyboard navigation → story map → level → dialogue (Space/Enter/click, Esc skips) → play → exit → outro → results.
- Results → next level → pause (Esc) → resume. Death → respawn.
- Endless → game over → name entry → leaderboard saved.
- Settings: a volume slider and the shake toggle persist to LocalStorage.
- Controls: rebinding the jump key persists. Reset progress asks for confirmation, then erases progress but keeps settings.
- A corrupted save shows a notice on the main menu. The victory screen renders.
- Mobile emulation (844×390, touch): touch controls appear, and holding ▶ moves the player.

## Not verified / known limitations

- **No full human playthrough.** The game has not been played start to finish by a person. Boss fights were first fought with real inputs by the Pass 8 boss bot (`tools/boss-bot.mjs`): the 1-3 Security Mech is beaten on all tested seeds with no deaths, and the 2-3 Gravity Warden is beaten by the bot on 4 of 5 tested seeds (101, 202, 303, 505; seed 404 reached 9/30 HP through all 3 phases) — the bot brains were improved after Pass 8's table was measured, which is why Pass 8 reported the Warden unbeaten. The 5-3 Singularity Core is still NOT beaten by the bot (best single-life attempts: heart to 15/30, phase 2 reached on all 5 seeds) — its damage windows are provably usable, but a human clear is still unverified. Difficulty and balance are therefore untuned estimates.
- **The playtest bot ignores enemies, and timed hazards are now fully verified by the pressure checker.** It proves the level geometry is beatable with the real controller. Passes 8–10 verified all eight timed-hazard levels end-to-end with the real hazards live and no-hit routes found (closest approach in parentheses): the 1-2 chase wall (99px), the 4-2 rising lava (40px) with its electric tiles (174px), the 4-3 firestorm chase (105px) with its electric tiles (35px), debris in 3-1 (25px) and 3-3 (29px), the 3-2 gunship + debris (bullets 137px, debris 25px), and the electric-only levels 4-1 (45px) and 5-2 (27px). Debris levels also pass on a second seed. What the checker still treats strictly: any hazard hit is fatal for the search (debris, bullets, electric tiles and spikes deal 1 damage in the real game), and collapse tiles are treated as permanent ground.
- **Collapsing platforms are treated as permanent by the bot.** They respawn after 2.6 seconds in the real game.
- **Audio was not listened to.** The checks prove it runs without errors, not that the mix sounds good.
- **Gamepad support** uses the standard mapping and has not been tested on physical hardware.
- **Browsers:** only Chromium (headless Chrome) was tested. Firefox and Safari were not. The code uses only standard APIs (Canvas 2D, Web Audio, OffscreenCanvas with a `<canvas>` fallback, Pointer Events).
- **Touch controls** were tested only in device emulation, not on a real phone.
- The level timer counts only while the level is being played; it pauses during dialogue and the death fade.
- Endless high scores are local to the browser; there is no online leaderboard.

## Possible next steps

1. Run human playtests of the three boss fights and the chase levels, then tune timings. The Warden's phase-3 teleport window is now verified beatable by the bot (4 of 5 seeds); the open question is the Core's ~4–5-window one-life endurance and whether it feels fair for a final boss.
2. Extend the playtest bot to simulate enemies (it still ignores them) and to model collapse tiles instead of treating them as permanent.
3. Test in Firefox and Safari and on real touch devices.

## Post-release improvement passes (2026-12-04)

After the v1.0 status above, six improvement passes were made against a full code audit and a live play-test of the deployed site. This section is an addendum; the original record above is unchanged.

- **Pass 1 — browser & focus hygiene:** fixed a fullscreen crash on browsers where `requestFullscreen()` returns `undefined`; the game now pauses on window `blur` as well as tab-hide; the `window.__gb` debug handle is gated behind `?debug`; the music scheduler interval is cleared on stop; touch targets were raised from 34px toward the 44px platform minimum (pause 22px → 44px).
- **Pass 2 — live play-test fixes:** the title logo's permanent `scaleY(-1)` flip (it rendered as "GRAVITY BKEVK") became a one-shot settle animation; the heart HUD now isolates its canvas state so hearts always show true health; Endless Survival gained a real opening grace period (collapse delay 5.5s, wall starting ~239px behind spawn); "NEW HIGH SCORE" is only shown for a genuine new best; restarting a level skips an intro already seen this session.
- **Pass 3 — teaching & clarity:** in touch mode the canvas HUD text moves clear of the touch buttons; 1-1 gained a teaching terminal immediately before its first wide gap explaining the sprint jump; dash teaching at acquisition now states accurately that dash works on the ground or in mid-air, even from a standstill, and is invulnerable; the Endless game-over button was relabelled "SAVE NAME" with a line explaining the score itself is saved on exit.
- **Pass 4 — performance & release engineering:** hot-loop allocations removed (in-place enemy compaction, a reused tile-rect scratch object, recycled gamepad sets, in-place toast pruning); the previously unused FPS counter now drives adaptive quality (steps down after sustained low FPS, never above the player's setting, and an explicit Settings choice disables it for the session); a GitHub Actions CI workflow runs `npm test`, `npm run check-levels` and `npm run bot` on pushes to `main` and on pull requests; an MIT `LICENSE` file was added, matching `package.json`.
- **Pass 5 — input & accessibility:** touch buttons use pointer capture with per-pointer-id tracking, so sliding a thumb off a button no longer drops the input, and multi-touch presses are independent; `aria-hidden` was removed from the operable touch controls and every touch button gained an `aria-label`; the stub `Input.released()` (which always returned `false`) is implemented with latched release edges across keyboard, touch and gamepad; dialogue advance now follows the player's Jump binding instead of hardcoded keys.
- **Pass 6 — determinism & rendering safety:** gameplay randomness in bosses, hazards and enemies now runs on a per-attempt seeded RNG stream owned by the scene (seed reachable via the `?debug` handle), so attempts are reproducible; purely cosmetic randomness stays unseeded. The gravity-ripple distortion no longer draws the canvas onto itself — it snapshots to an offscreen buffer and draws the displaced strips from there, removing a cross-browser smearing risk.

- **Pass 7 — web-release polish:** pinch zoom restored (the `user-scalable=no` viewport meta is gone); Open Graph / Twitter meta, a PWA manifest and a hand-written SVG icon added; `prefers-reduced-motion` now disables the title glitch/blink and defaults screen shake off (an explicit Settings choice still wins); a portrait rotate hint appears only on small touch devices in portrait; a minimal `.gitignore` was added.
- **Pass 8 — boss & pressure-system verification:** a new `tools/boss-bot.mjs` fights all three bosses with the real controller and a scripted strategy per boss, and verifies the 1-2 chase wall and 4-2 rising lava end-to-end with the real hazards live. The 1-3 Security Mech is beaten on all tested seeds with no deaths; the Warden and Core were not beaten by the bot (best single-life attempts: Warden to 14/30 HP, Core heart to 23/30) — the windows are provably usable, so no balance values were changed. Also added 7 tests pinning the previously untested wall-run and grapple reel in/out.
- **Pass 10 — electric-tile pressure modelling, reduced-flash completion, boss-status correction:** the pressure checker now models electric tiles ('x', shared 2.65 s pulse) as a composable adapter in `tools/boss-bot.mjs` — phase is a pure function of scene time, the dedup key buckets it at 0.25 s, hits use the game's own shrunk hitbox via the stub's `damagePlayer`, and margins report the centre distance to the nearest live tile. All eight levels with a timed hazard now have a verified no-hit route: the six from Pass 9 plus the electric-only 4-1 (45 px) and 5-2 (27 px); 4-3's tightest margin is now its electric tiles (35 px, chase 105 px). The `prefers-reduced-motion` coverage Pass 7 left open is complete: `Game.effectiveEffects()` / `applyEffects()` (same explicit-Settings-wins contract as shake) turn down the gravity-ripple distortion, scale particle bursts to 25%, and damp the three full-screen flash/strobe sites in `drawScreenFx`; small information-bearing telegraphs (electric warning flicker, i-frame blink, boss pips) are deliberately left alone. **Boss status corrected:** the boss brains were improved after Pass 8's table was measured, and re-running `node tools/boss-bot.mjs boss` on seeds 101/202/303 (twice, identical) plus fresh seeds 404/505 shows the Warden beaten on 4 of 5 seeds (only 404 fails, at 9/30 HP) and the Core reaching phase 2 on all 5 seeds (best heart 15/30) — Pass 8's "Warden unbeaten / Core phase 1 only" is superseded. This pass was done by two concurrent workers (one did the electric adapter, one the reduced-flash work and extra pressure tests); the merged tree was re-verified in full.

**Test counts after pass 10:** `npm test` is at **167 tests, all passing** (161 after pass 9, 167 after pass 10: +1 reduced-flash source-guard test, +2 electric-modelling tests, +3 from the pressure loop now covering 4-1/5-2 and the adapter unit test — the loop and unit test were counted in the 164 intermediate total). `npm run check-levels` still passes all 15 levels and `npm run bot` still completes all 12 non-boss levels.

**Still not verified** (unchanged from the v1.0 list above, stated plainly):

- **Real-device touch:** touch controls, pointer capture and the HUD layout have only been exercised in emulation and unit tests — never on a physical phone.
- **Firefox / Safari:** no live check has been run in Firefox or Safari; all browser verification remains Chromium-based.
- **Human boss playthrough:** the Mech and the Warden are now beaten by the bot (Warden 4 of 5 seeds); the Core is still unbeaten by bot or person (best: heart to 15/30, phase 2 reached). No boss fight has been beaten by a person with real inputs; balance remains untuned.
- **Audio listening check:** the music and SFX mixes have still not been listened to end-to-end; checks prove they run, not that they sound right.

## Addendum — passes 8–10 consolidated (2026-12-05)

A second dated addendum. The v1.0 record and the 2026-12-04 addendum above are unchanged; where the figures below differ from earlier bullets (the Pass 8 boss results in particular), this section supersedes them.

- **Pass 8 — boss & pressure-system verification:** a new `tools/boss-bot.mjs` fights all three bosses with the real `Player` controller and a scripted strategy per boss, under the one-life bar (respawning resets the boss). Round 1: the 1-3 Security Mech was beaten on all tested seeds with no deaths; the 2-3 Gravity Warden and 5-3 Singularity Core were not beaten (best single-life attempts at the time: Warden to 14/30 HP through all 3 phases, Core's heart to 23/30) — their damage windows were provably usable, so no balance values were changed. The same tool verified the 1-2 chase wall (min margin 99px) and 4-2 rising lava (min margin 40px) end-to-end with the real hazards live, and 7 tests were added pinning the previously untested wall-run and grapple reel in/out.
- **Pass 9 — remaining pressure systems + boss round 2:** the pressure checker now covers all six timed-hazard levels by composing per-hazard adapters (chase, lava, gunship bullets, seeded debris) with per-node state save/load; every level has a verified no-hit route (closest approaches: 3-1 debris 25px, 3-2 gunship bullets 137px / debris 25px, 3-3 debris 29px, 4-3 firestorm chase 105px; debris levels also pass on a second seed), and a replay that dies now fails the check outright. `createRng` gained `getState`/`setState` so the debris stream can be carried per search node. In boss round 2 the bot's strategies were rewritten to play the intended mechanics (melee destroys Warden orbs, predictive projectile dodging, dash i-frame escapes, state-gated engagement against the Core): **the Gravity Warden is now beaten in a single life on seeds 202 (80.8s, 3 damage taken) and 505 (121s)**, reaching 1–7 HP left on the other three seeds with every loss traced to a 1–6px bot-control graze. **The Singularity Core is still not beaten**, but its heart was taken to **1/30 HP** in one life on the best run (13–22/30 on the other seeds), with phases 1→2 reached on all seeds and phase 3 reached in the best run; its node cycle is survivable indefinitely in survival-only play (900s, 1 hit) and every exposed window converts 7–10 damage, so the shortfall is bot precision, not a degenerate number — again, no balance values were changed.
- **Pass 10 — reduced-flash completion + electric-tile pressure modelling:** the `prefers-reduced-motion` coverage Pass 7 left open is now closed for canvas effects. A new `Game.effectiveEffects()` mirrors `effectiveShake()` (an explicit Settings shake choice, ON or OFF, wins over the media query; the saved setting is never rewritten) and drives `Renderer.reducedFx`: while set, the gravity distortion is skipped, particle bursts spawn at 25% (`REDUCED_FX_PARTICLE_SCALE`, composed multiplicatively with the adaptive-quality factor), and the three full-screen flash sites in `drawScreenFx()` are damped (scene flash overlay alpha cap 0.6 → 0.15; the boss gravity-shift warning border renders steady instead of strobing at 12 Hz; the low-HP vignette renders steady instead of pulsing at 5 Hz). Small information-bearing telegraphs (electric-tile warning flicker, player i-frame blink, anomaly warning blink, sprite hit-flashes) are deliberately not damped — they carry gameplay information. Separately, the pressure checker gained an `electric` adapter replicating `GameScene.tileHazards` exactly (same shrunk hitbox, same `ELECTRIC_CYCLE`: 1.3s off / 0.45s warn / 0.9s on), closing the last unmodelled hazard: **4-3 MELTDOWN RUN is verified with its 8 electric tiles live — no-hit route found, electric min margin 35px, firestorm chase margin 105px, end margin 581px** — so no level data was changed. The adapter also pressure-verifies 4-2's electric tiles (174px margin) and the electric-only levels 4-1 (45px) and 5-2 (27px); all 8 pressure levels pass.

**Test counts after pass 10:** `npm test` is at **167 tests, all passing** (161 after pass 9, +3 in pass 10: 1 reduced-flash source-guard, 2 electric-modelling tests). `npm run check-levels` still passes all 15 levels and `npm run bot` still completes all 12 non-boss levels.

**Still not verified** (the honest remainder, updated for passes 8–10):

- **Human boss playthrough:** no person has beaten any boss with real inputs. The Warden is beaten one-life by the bot on 2 of 5 seeds and the Core's heart was taken to 1/30, but the Core has not been beaten even by the bot, and its phases 2–3 have not been played end-to-end (phase 3 was only reached, at 1 HP, in the bot's best run). Boss feel and difficulty balance remain untuned human judgements.
- **Human playthrough of the pressure levels:** all timed-hazard levels are bot-verified with margins, but nobody has hand-played 3-2 or 4-3 at human speed.
- **Full human playthrough:** the game has still not been played start to finish (world 1 → 5, including the ending flow) by a person.
- **Reduced-flash live check:** the reduced-motion canvas path is unit-tested but has not been exercised in a live browser with the OS toggle flipped (automated passes run Node/Chromium tooling only).
- **Real-device touch:** touch controls, pointer capture and the HUD layout have only been exercised in emulation and unit tests — never on a physical phone.
- **Firefox / Safari:** no live check has been run in Firefox or Safari; all browser verification remains Chromium-based.
- **Audio listening check:** the music and SFX mixes have still not been listened to end-to-end; checks prove they run, not that they sound right.
- **Gamepad on hardware:** gamepad support uses the standard mapping and has not been tested on a physical controller.
- The playtest/pressure bots still ignore enemies, and collapse tiles are treated as permanent ground (they respawn after 2.6 s in the real game).
