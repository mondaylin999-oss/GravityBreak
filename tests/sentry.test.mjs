import test from "node:test";
import assert from "node:assert/strict";
import { createEnemy, Sentry } from "../js/game/enemies.js";
import { LEVELS, getLevel } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { combatProbe } from "../tools/boss-bot.mjs";
import { worldFrom } from "./helpers.mjs";

/*
 * Round 5, Slice R5-1 (EVOLUTION_PLAN_R5.md): the Sentry — the roster's
 * first space-controlling enemy. A stationary gun-pod that tracks the
 * player with a laser sight (the Soldier's taught tell, extended to 2D),
 * locks the player's position at the end of its aim, and fires one aimed
 * bolt at the locked point. These tests pin the state machine, the lock
 * semantics (the bolt goes where you *were* — it does not home), the
 * placement census, and killability of every placed sentry via the real
 * combat probe.
 */

const DT = 1 / 120;

function stubScene(player, world, los = true) {
  const spawned = [];
  return {
    player,
    world,
    spawned,
    projectiles: { spawn: (p) => spawned.push({ ...p }) },
    particles: { burst() {} },
    sfx() {},
    shake() {},
    lineOfSight: () => los,
    gravityPulse() {},
    onEnemyKilled() {},
  };
}

const FLOOR = () =>
  worldFrom([
    "..............................",
    "..............................",
    "..............................",
    "..............................",
    "..............................",
    "##############################",
  ]);

function run(e, scene, seconds) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) e.update(DT, scene);
}

test("createEnemy builds the sentry with soldier-class stats", () => {
  const s = createEnemy("sentry", 0, 0);
  assert.ok(s instanceof Sentry);
  assert.equal(s.hp, 3);
  assert.equal(s.maxHp, 3);
  assert.equal(s.score, 70);
  assert.equal(s.contactDamage, 1);
  assert.equal(s.variant, null, "the sentry is a base type, not a variant");
  assert.equal(s.aimTime, 0.65);
  assert.equal(s.coolTime, 1.5);
});

test("sentry stays dormant beyond range or without line of sight", () => {
  const far = createEnemy("sentry", 80, 64);
  const farScene = stubScene({ cx: far.cx + 300, cy: far.cy, dead: false }, FLOOR());
  run(far, farScene, 3);
  assert.equal(far.state, "idle");
  assert.equal(farScene.spawned.length, 0, "no shots at a player outside its 210px range");

  const blind = createEnemy("sentry", 80, 64);
  const blindScene = stubScene({ cx: blind.cx + 100, cy: blind.cy, dead: false }, FLOOR(), false);
  run(blind, blindScene, 3);
  assert.equal(blind.state, "idle");
  assert.equal(blindScene.spawned.length, 0, "no shots without line of sight");
});

test("sentry never patrols: it settles on its floor and holds position", () => {
  const s = createEnemy("sentry", 80, 64);
  const scene = stubScene({ cx: s.cx + 120, cy: s.cy + 30, dead: false }, FLOOR());
  const x0 = s.x;
  const y0 = s.y;
  run(s, scene, 3);
  assert.ok(Math.abs(s.x - x0) < 1, `sentry held its x (${x0} -> ${s.x})`);
  assert.ok(Math.abs(s.y - y0) < 1, `sentry settled and held its y (${y0} -> ${s.y})`);
});

test("sentry tracks during aim, then fires one bolt at the locked point", () => {
  const s = createEnemy("sentry", 80, 64);
  const player = { cx: s.cx + 120, cy: s.cy + 40, dead: false };
  const scene = stubScene(player, FLOOR());
  // Walk the aim phase: the track point must follow the player live.
  let sawAim = false;
  for (let i = 0; i < 2 / DT && scene.spawned.length === 0; i++) {
    s.update(DT, scene);
    if (s.state === "aim") {
      sawAim = true;
      assert.equal(s.trackX, player.cx, "sight tracks the player's live x");
      assert.equal(s.trackY, player.cy, "sight tracks the player's live y");
    }
  }
  assert.ok(sawAim, "sentry entered its aim state");
  assert.equal(scene.spawned.length, 1, "exactly one bolt per cycle");
  const b = scene.spawned[0];
  assert.equal(b.owner, "enemy");
  assert.equal(b.kind, "bolt");
  assert.ok(!b.homing, "the bolt does not home — the lock is the whole fight");
  const d = Math.hypot(player.cx - s.cx, player.cy - s.cy);
  const speed = Math.hypot(b.vx, b.vy);
  assert.ok(Math.abs(speed - 175) < 1, `bolt speed is 175 (got ${speed.toFixed(1)})`);
  assert.ok(Math.abs(b.vx - ((player.cx - s.cx) / d) * 175) < 1, "bolt flies at the locked point (x)");
  assert.ok(Math.abs(b.vy - ((player.cy - s.cy) / d) * 175) < 1, "bolt flies at the locked point (y)");
  assert.equal(s.state, "cool", "firing hands over to the cooldown");
});

test("the lock reads the player's position at the lock beat, not before", () => {
  const s = createEnemy("sentry", 80, 64);
  const player = { cx: s.cx + 150, cy: s.cy, dead: false };
  const scene = stubScene(player, FLOOR());
  // Let it aim at the first position, then move the player mid-aim: the
  // bolt must go to the *second* position (the lock is at the end of aim),
  // and the player keeps moving afterwards — the bolt never re-aims.
  for (let i = 0; i < 2 / DT && s.state !== "aim"; i++) s.update(DT, scene);
  assert.equal(s.state, "aim");
  player.cy = s.cy + 60; // drop during the aim — the flip/dash/drop dodge
  run(s, scene, 2);
  assert.equal(scene.spawned.length, 1);
  const b = scene.spawned[0];
  // Locked at the dropped position: direction (150, 60) — vy/vx ≈ 0.4 and
  // vy clearly non-zero (a lock on the pre-drop position would give vy = 0).
  assert.ok(b.vy > 40, `bolt was re-aimed at the dropped position before the lock (vy=${b.vy.toFixed(1)})`);
  assert.ok(Math.abs(b.vy / b.vx - 0.4) < 0.05, `bolt direction matches the lock point (vy/vx=${(b.vy / b.vx).toFixed(2)})`);
});

test("sentry refires on its cooldown cycle while the player stays in range", () => {
  const s = createEnemy("sentry", 80, 64);
  const scene = stubScene({ cx: s.cx + 120, cy: s.cy, dead: false }, FLOOR());
  const times = [];
  const n = Math.round(6 / DT);
  for (let i = 0; i < n; i++) {
    const before = scene.spawned.length;
    s.update(DT, scene);
    for (let k = before; k < scene.spawned.length; k++) times.push((i + 1) * DT);
  }
  assert.ok(times.length >= 2 && times.length <= 3, `expected 2-3 bolts in 6s, got ${times.length}`);
  assert.ok(times[1] - times[0] > 2.0, `cycle gap > 2s (0.35 gate + 0.65 aim + 1.5 cool; got ${(times[1] - times[0]).toFixed(2)}s)`);
});

/* Placement census: exactly five sentries, all in worlds 2+, each on its
 * blueprint tile. Worlds teach the Soldier's laser in 2-1 before the first
 * sentry appears in 2-2. The fifth was planned for 3-3's Spire but the
 * combat search over that vertical tower explodes with any sentry in it
 * (baseline 53s → >200s), so it guards 3-1's exit block instead — the
 * blueprint's own rule: a placement that fails its evidence moves. */
const SENTRY_TILES = [
  ["2-2", 73, 15],
  ["3-1", 58, 13],
  ["3-1", 151, 13],
  ["4-1", 94, 12],
  ["5-2", 108, 12],
  // R5-7: one sentry per World 6 level (the epilogue reuses the taught
  // roster; the tiles are World 6's own placements, worlds 2+ holds).
  ["6-1", 88, 12],
  ["6-2", 92, 9],
  ["6-3", 65, 7],
];

test("sentries are placed exactly on the blueprint tiles, worlds 2+", () => {
  const found = [];
  for (const def of LEVELS) {
    parseLevel(def).enemies.forEach((e) => {
      if (e.type === "sentry") found.push([def.id, e.tx, e.ty]);
    });
  }
  assert.deepEqual(found, SENTRY_TILES);
  for (const [id] of found) assert.ok(getLevel(id).world >= 2, `${id}: no sentry before the laser tell is taught`);
});

test("the story roster is 62 strong after R5-7", () => {
  let total = 0;
  for (const def of LEVELS) total += parseLevel(def).enemies.length;
  assert.equal(total, 62, "47 after R5-1 + 15 World 6 spawns (R5-7); nothing else added or removed");
});

/* Killability: every placed sentry must fall to its own level's kit at a
 * survivable HP cost (the combat probe fights it alone, for real). */
for (const [id, tx, ty] of SENTRY_TILES) {
  const def = getLevel(id);
  const idx = parseLevel(def).enemies.findIndex((e) => e.type === "sentry" && e.tx === tx && e.ty === ty);
  test(`probe: the sentry in ${id} is killable with the level's kit`, () => {
    const r = combatProbe(def, idx);
    assert.ok(r.ok, `${id} sentry: ${r.error || "not killed"} after ${r.expansions} expansions`);
    assert.equal(r.type, "sentry");
    assert.ok(r.hpLeft >= 1, `${id} sentry: player survives the fight (hpLeft=${r.hpLeft})`);
    assert.equal(r.hpLeft, r.maxHp - r.damageTaken, `${id} sentry: HP accounting adds up`);
  });
}
