import test from "node:test";
import assert from "node:assert/strict";
import { LEVELS, getLevel } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { combatCheck, combatProbe } from "../tools/boss-bot.mjs";

/*
 * Fix Pass 12: regular enemies are verified live. Two claims per non-boss level:
 *  1. Completion — the level is beatable with the real enemies, the real
 *     ProjectilePool and GameScene.combat() resolution live in the search,
 *     alongside the level's timed hazards and collapse tiles, taking only
 *     game-accurate HP damage (never a death).
 *  2. Killability — every individual enemy can be killed with the level's kit
 *     from a standable start at full HP (combatProbe), at a measured HP cost,
 *     so no enemy is unkillable or degenerate even if the completion route
 *     happens to slip past it.
 */
for (const def of LEVELS.filter((d) => !d.boss)) {
  test(`combat check completes ${def.id} ${def.name} with the real enemies live`, () => {
    const r = combatCheck(def);
    assert.ok(r.ok, `${def.id}: ${r.error || "no surviving route"} after ${r.expansions} expansions`);
    assert.equal(r.enemiesTotal, parseLevel(def).enemies.length, `${def.id}: enemy count matches the level data`);
    assert.ok(r.hpLeft >= 1, `${def.id}: player survives (hpLeft=${r.hpLeft})`);
    assert.equal(r.damageTaken, r.damageFromEnemies + r.damageFromHazards, `${def.id}: damage accounting adds up`);
    assert.equal(r.hpLeft, r.maxHp - r.damageTaken, `${def.id}: HP left is max HP minus damage taken`);
    assert.ok(r.kills <= r.enemiesTotal, `${def.id}: kills cannot exceed the enemies present`);
  });
}

test("combat check is deterministic (same seed, same fight)", () => {
  const def = getLevel("1-2");
  const a = combatCheck(def);
  const b = combatCheck(def);
  assert.deepEqual(
    { ok: a.ok, expansions: a.expansions, kills: a.kills, damageTaken: a.damageTaken, time: a.time },
    { ok: b.ok, expansions: b.expansions, kills: b.kills, damageTaken: b.damageTaken, time: b.time },
    "the seeded enemy stream and deterministic search must replay identically"
  );
});

// Killability probes for a representative roster: melee-only world 1 drones,
// world 2's drone + soldier, one shielded guardian (2-2 #0 — the shield cycle
// is the one fight a route can never improvise, and the probe search is the
// expensive one, so the suite keeps a single guardian), world 4's hunter
// pack, and the Pass 7 variants (burst soldiers in 3-2/3-3, a rapid hunter
// in 4-3). The full 47-enemy probe matrix runs via
// `node tools/boss-bot.mjs combat` (see FIX_PASS_12.md). Round 5 R5-1: the
// sentry probes live in sentry.test.mjs; indices below follow the R5-1
// census (4-1's burst soldier is #3 after the sentry placed ahead of it
// in scan order; 3-3's stays #1 — no sentry ships in the Spire).
const PROBES = [
  ["1-1", 0], ["1-1", 1],
  ["1-2", 0], ["1-2", 1], ["1-2", 2], ["1-2", 3],
  ["2-1", 0], ["2-1", 2],
  ["2-2", 0],
  ["3-2", 1], ["3-3", 1],
  ["4-1", 0], ["4-1", 1], ["4-1", 3],
  ["4-3", 2],
];
for (const [id, i] of PROBES) {
  const def = getLevel(id);
  const e = parseLevel(def).enemies[i];
  test(`probe: the ${e.type} #${i} in ${id} is killable with the level's kit`, () => {
    const r = combatProbe(def, i);
    assert.ok(r.ok, `${id} ${e.type} #${i}: ${r.error || "not killed"} after ${r.expansions} expansions`);
    assert.equal(r.type, e.type);
    assert.ok(r.hpLeft >= 1, `${id} ${e.type} #${i}: player survives the fight`);
    assert.equal(r.hpLeft, r.maxHp - r.damageTaken, `${id} ${e.type} #${i}: HP accounting adds up`);
  });
}
