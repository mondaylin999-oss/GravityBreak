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

- **No full human playthrough.** The game has not been played start to finish by a person. Boss fights were checked through unit tests and design measurements, not by beating them with real inputs. Difficulty and balance are therefore untuned estimates.
- **The playtest bot ignores enemies and timed hazards.** It proves the level geometry is beatable with the real controller. It does not prove beatability while being chased by the drone wall, firestorm, rising lava, gunship or debris. Their speeds were chosen with slack: the 1-2 drone wall moves at 92 px/s against a sprint speed of 172 px/s, and it only speeds up while it is more than 300px behind. This is reasoning, not a test.
- **Collapsing platforms are treated as permanent by the bot.** They respawn after 2.6 seconds in the real game.
- **Audio was not listened to.** The checks prove it runs without errors, not that the mix sounds good.
- **Gamepad support** uses the standard mapping and has not been tested on physical hardware.
- **Browsers:** only Chromium (headless Chrome) was tested. Firefox and Safari were not. The code uses only standard APIs (Canvas 2D, Web Audio, OffscreenCanvas with a `<canvas>` fallback, Pointer Events).
- **Touch controls** were tested only in device emulation, not on a real phone.
- The level timer counts only while the level is being played; it pauses during dialogue and the death fade.
- Endless high scores are local to the browser; there is no online leaderboard.

## Possible next steps

1. Run human playtests of the three boss fights and the chase levels, then tune timings.
2. Extend the bot to simulate chase walls and rising lava so time pressure is checked too.
3. Test in Firefox and Safari and on real touch devices.
