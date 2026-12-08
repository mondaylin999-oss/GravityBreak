import test from "node:test";
import assert from "node:assert/strict";
import { TILE, ALL_ABILITIES } from "../js/config.js";
import { Player } from "../js/entities/player.js";
import { worldFrom, makeInput, step } from "./helpers.mjs";
import { getLevel } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { AudioSystem, SFX_NAMES, intensityHits, musicIntensity } from "../js/audio/audio.js";
import { GameScene } from "../js/game/scene.js";

/*
 * Evolution Pass 9 — §3.4 gravity wells, §6.3 boss flip re-tune,
 * §8.4 heartbeat SFX, §8.5 music intensity layers, §4.3 checkpoint
 * economy. Each section pins the behaviour its item shipped; balance
 * claims rest on the bot batteries recorded in EVOLUTION_PASS_9.md,
 * not on these unit tests.
 */

/* ------------------------------------------------------------------ §3.4 gravity wells */

const WELL_ROOM = [
  "########################",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "#......................#",
  "########################",
];
// Well over tiles x8..16, y2..12 (px centre 192,120) — the same shape
// parseLevel produces from a level def.
const WELL = { type: "well", x: 8, y: 2, w: 9, h: 11, px: 8 * TILE, py: 2 * TILE, pw: 9 * TILE, ph: 11 * TILE };
const wellWorld = (well = WELL) => worldFrom(WELL_ROOM, { zoneAt: (x, y) => (x >= well.px && x < well.px + well.pw && y >= well.py && y < well.py + well.ph ? well : null) });

test("gravity well bends an airborne trajectory toward its centre (§3.4)", () => {
  const input = makeInput();
  // Directly below the centre: the default pull is purely vertical, so
  // the bleed against gravity is the clean signal (air drag would eat
  // a slow horizontal build-up — that fight is the design budget in
  // PHYS.wellPull's comment).
  const control = new Player(187, 9 * TILE, ALL_ABILITIES);
  step(control, input, worldFrom(WELL_ROOM), 0.25);
  assert.equal(control.vx, 0, "no well: falls straight down");
  assert.ok(control.vy > 200, "no well: gravity builds fall speed");

  const p = new Player(187, 9 * TILE, ALL_ABILITIES);
  step(p, input, wellWorld(), 0.25);
  assert.ok(p.well === WELL, "player registers the well it is inside");
  assert.ok(p.vy < control.vy - 50, `well bleeds fall speed (vy=${p.vy.toFixed(1)} vs ${control.vy.toFixed(1)})`);
  assert.ok(Math.abs(p.vx) < 5, "no sideways drift when centred under the heart");

  // A zone may carry its own stronger pull: off-centre, it wins the
  // argument against air drag and visibly bends the arc sideways.
  const strong = { ...WELL, pull: 1200 };
  const q = new Player(9 * TILE, 6 * TILE, ALL_ABILITIES);
  step(q, input, wellWorld(strong), 0.3);
  assert.ok(q.vx > 40, `strong well bends the arc toward its centre (vx=${q.vx.toFixed(1)})`);
});

test("gravity well leaves grounded players and the run controller alone (§3.4)", () => {
  const p = new Player(10 * TILE, 13 * TILE - 22, ALL_ABILITIES);
  const input = makeInput();
  step(p, input, wellWorld(), 0.1);
  assert.ok(p.grounded, "settles onto the floor inside the well");
  const x0 = p.x;
  step(p, input, wellWorld(), 0.5);
  assert.equal(p.x, x0, "no horizontal drag while grounded");
  assert.ok(p.grounded, "stays grounded — the pull is airborne-only");
});

test("the player's own flip stays legal inside a gravity well (§3.4)", () => {
  const p = new Player(9 * TILE, 6 * TILE, ALL_ABILITIES);
  const input = makeInput();
  step(p, input, wellWorld(), 0.1);
  input.tap("gravity");
  step(p, input, wellWorld(), 0.1);
  assert.equal(p.gravDir, -1, "flip is not denied by a well (it forces no direction)");
  assert.equal(p.flipsLeft, 0, "the flip still spends the airtime budget");
});

test("world 5 ships gravity wells with teaching, clear of the forcing zones (§3.4)", () => {
  const w51 = getLevel("5-1").zones.filter((z) => z.type === "well");
  assert.equal(w51.length, 1, "5-1 has one teaching well");
  assert.deepEqual([w51[0].x, w51[0].y, w51[0].w, w51[0].h], [20, 5, 11, 9], "5-1's well hangs over the first spike gap");
  const w52 = getLevel("5-2").zones.filter((z) => z.type === "well");
  assert.equal(w52.length, 1, "5-2 has one well");
  assert.deepEqual([w52[0].x, w52[0].y, w52[0].w, w52[0].h], [116, 2, 20, 11], "5-2's well centres on the high chip platform");
  for (const id of ["5-1", "5-2"]) {
    const zones = getLevel(id).zones;
    for (const well of zones.filter((z) => z.type === "well"))
      for (const z of zones)
        if (z !== well)
          assert.ok(well.x + well.w <= z.x || z.x + z.w <= well.x || well.y + well.h <= z.y || z.y + z.h <= well.y, `${id}: well never overlaps zone ${z.type} (zoneAt is first-match)`);
  }
  const p51 = parseLevel(getLevel("5-1"));
  const spawnText = p51.terminals.find((t) => t.tx === 4 && t.ty === 13).text;
  assert.match(spawnText, /gravity well/i, "5-1's spawn terminal teaches the well");
  assert.match(spawnText, /bend your jump/i);
  const p52 = parseLevel(getLevel("5-2"));
  assert.match(p52.terminals[0].text, /gravity well/i, "5-2's briefing warns about its well");
});

/* ------------------------------------------------------------------ §8.4 heartbeat / §8.5 music layers */

test("heartbeat recipe exists; intensity control is clamped and safe pre-unlock (§8.4/§8.5)", () => {
  assert.ok(SFX_NAMES.includes("heartbeat"), "the heartbeat has a recipe");
  const a = new AudioSystem();
  a.setIntensity(0.6);
  assert.equal(a.intensity, 0.6);
  a.setIntensity(2);
  assert.equal(a.intensity, 1, "intensity clamps to 1");
  a.setIntensity(-1);
  assert.equal(a.intensity, 0, "intensity clamps to 0");
  a.setIntensity(0);
  assert.equal(a.ctx, null, "no AudioContext is created before unlock");
});

test("intensity layer pattern and gameplay mapping are pinned (§8.5)", () => {
  assert.deepEqual(intensityHits(0), { hat: false, kick: true, ghost: false }, "beat 1: kick");
  assert.deepEqual(intensityHits(1), { hat: true, kick: false, ghost: false }, "off-beat: hat");
  assert.deepEqual(intensityHits(4), { hat: false, kick: true, ghost: false }, "beat 2: kick");
  assert.deepEqual(intensityHits(14), { hat: false, kick: false, ghost: true }, "bar end: ghost snare");
  assert.deepEqual(intensityHits(16 + 4), intensityHits(4), "the pattern wraps per bar");
  assert.deepEqual(intensityHits(-1), intensityHits(15), "negative steps wrap too");
  assert.equal(musicIntensity({ boss: true, combat: true }), 1, "a boss fight outranks combat");
  assert.equal(musicIntensity({ combat: true }), 0.6);
  assert.equal(musicIntensity({}), 0);
  assert.equal(musicIntensity(), 0);
});

test("the scene paces the low-HP heartbeat at ~1.05 s, only at exactly 1 HP (§8.4)", () => {
  const DT = 1 / 120;
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  let beats = 0;
  const run = (sec) => {
    for (let i = 0; i < Math.round(sec / DT); i++) {
      s.update(DT, input);
      input.endFrame();
      for (const n of s.sfxQueue) if (n === "heartbeat") beats++;
      s.sfxQueue.length = 0;
    }
  };
  s.player.hp = s.player.maxHp;
  run(2.5);
  assert.equal(beats, 0, "silent at full HP");
  s.player.hp = 1;
  run(2.3);
  assert.equal(beats, 3, "beats on entry, then ~1.05 s apart (0, 1.05, 2.10)");
  s.player.hp = 2;
  run(2.3);
  assert.equal(beats, 3, "stops as soon as HP rises above 1");
});

/* ------------------------------------------------------------------ §6.3 Warden flip re-tune */

import { WardenBoss } from "../js/game/bosses.js";

function wardenStubScene(py) {
  return {
    player: { cx: 240, cy: py, x: 235, y: py - 11, gravDir: 1 },
    sfx() {}, shake() {}, flashScreen() {}, slowMotion() {}, bossPhaseCine() {},
    forcePlayerGravity() {},
    projectiles: { spawn() {} },
    particles: { burst() {}, spawn() {} },
  };
}

function driveField(boss, scene, seconds, moveAt = -1, moveTo = 0) {
  const DT = 1 / 120;
  const transitions = [];
  const burns = []; // y of each distinct active-field window, in order
  let last = boss.state;
  let burning = false;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    if (moveAt >= 0 && i === Math.round(moveAt / DT)) {
      scene.player.cy = moveTo;
      scene.player.y = moveTo - 11;
    }
    boss.update(DT, scene);
    if (boss.state !== last) {
      transitions.push(boss.state);
      last = boss.state;
    }
    const active = boss.warnings.find((w) => w.kind === "field" && w.active);
    if (active && !burning) burns.push(active.y);
    burning = !!active;
  }
  return { transitions, burns };
}

test("Warden field is a single firing in every phase (§6.3 — double field reverted on bot evidence)", () => {
  // Pass 9 tried a phase-3 double field twice (short fuse, then same
  // fuse); both regressed the boss bot's Warden clears, so the single
  // field is the shipped, evidence-backed behaviour — pin it here so
  // the re-tune is not re-attempted blind. See EVOLUTION_PASS_9.md.
  for (const phase of [1, 3]) {
    const boss = new WardenBoss({ w: 480, h: 288 });
    boss.phase = phase;
    const scene = wardenStubScene(220); // bottom half (mid = 144)
    boss.setState("field");
    // The player escapes to the top half during the burn; a re-reading
    // second field would follow them up — the shipped one does not.
    const { transitions, burns } = driveField(boss, scene, 4, 2.0, 60);
    assert.deepEqual(burns, [144], `phase ${phase}: one burn on the half the player started in`);
    assert.equal(transitions[0], "teleportOut", `phase ${phase}: one warning, one burn, done`);
  }
});

/* ------------------------------------------------------------------ §4.3 checkpoint economy */

test("checkpoints: full refill on first activation, +2 on re-pass, no farming (§4.3)", () => {
  const DT = 1 / 120;
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  const k = s.checkpoints[0];
  assert.ok(k, "1-1 has checkpoints");
  const run = (sec) => {
    for (let i = 0; i < Math.round(sec / DT); i++) {
      s.update(DT, input);
      input.endFrame();
      s.sfxQueue.length = 0;
    }
  };
  const standOn = () => {
    s.player.x = k.x + 3;
    s.player.y = k.y + 2 * TILE - 22;
    s.player.vx = 0;
    s.player.vy = 0;
  };
  const stepAway = () => {
    // Back to the level spawn (x=19) — checkpoints[0] is at x=1488 since
    // Pass 43 (R5-2) added the tile-93 checkpoint to 1-1, so this fully
    // leaves its area and re-arms the entry edge.
    s.player.x = s.level.spawn.x;
    s.player.y = s.level.spawn.y;
    s.player.vx = 0;
    s.player.vy = 0;
  };
  // First activation: full refill (the pre-Pass-9 behaviour, unchanged).
  s.player.hp = 3;
  standOn();
  run(0.3);
  assert.equal(k.active, true);
  assert.equal(s.player.hp, s.player.maxHp, "first activation refills to full");
  // Re-pass at low HP: +2, exactly once per entry.
  s.player.hp = 1;
  stepAway();
  run(0.2);
  standOn();
  run(0.2);
  assert.equal(s.player.hp, 3, "re-pass restores +2 HP");
  run(1.0);
  assert.equal(s.player.hp, 3, "standing in the light does not farm the heal");
  // Leave and return: another +2, capped at maxHp.
  s.player.hp = s.player.maxHp - 1;
  stepAway();
  run(0.2);
  standOn();
  run(0.2);
  assert.equal(s.player.hp, s.player.maxHp, "the heal caps at maxHp");
});
