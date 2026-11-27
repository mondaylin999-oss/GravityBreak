import test from "node:test";
import assert from "node:assert/strict";
import { LEVELS, WORLDS, abilitiesForLevel, nextLevelId, levelsOfWorld } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { checkLevel } from "../js/levels/validator.js";
import { EndlessGenerator, validateChunk, CHUNK_W, CHUNK_H, multiplierFor } from "../js/levels/endless.js";

test("there are 5 worlds, each with at least 3 levels, ending in boss stages where specified", () => {
  assert.equal(WORLDS.length, 5);
  for (const w of WORLDS) assert.ok(levelsOfWorld(w.id).length >= 3, `world ${w.id}`);
  const bosses = LEVELS.filter((l) => l.boss).map((l) => l.boss);
  assert.deepEqual(bosses, ["mech", "warden", "core"]);
});

for (const def of LEVELS) {
  test(`level ${def.id} parses and is completable (exit, checkpoints, upgrades, data chips reachable)`, () => {
    const lvl = parseLevel(def);
    const r = checkLevel(lvl, abilitiesForLevel(def.id));
    assert.ok(r.ok, r.issues.join("; "));
    assert.ok(lvl.exit, "has exit gate");
    assert.ok(def.intro?.length && def.outro?.length, "has story dialogue");
  });
}

test("level order links every level to the next one", () => {
  for (let i = 0; i < LEVELS.length - 1; i++) assert.equal(nextLevelId(LEVELS[i].id), LEVELS[i + 1].id);
  assert.equal(nextLevelId(LEVELS.at(-1).id), null);
});

test("abilities accumulate through the story", () => {
  assert.ok(!abilitiesForLevel("1-1").includes("doubleJump"));
  assert.ok(abilitiesForLevel("1-2").includes("doubleJump"));
  assert.ok(abilitiesForLevel("2-1").includes("dash"));
  assert.ok(abilitiesForLevel("2-2").includes("gravity"));
  assert.ok(abilitiesForLevel("3-1").includes("shot"));
  assert.ok(abilitiesForLevel("3-2").includes("grapple"));
});

test("terminal count matches terminal text", () => {
  for (const def of LEVELS) {
    const lvl = parseLevel(def);
    for (const t of lvl.terminals) assert.notEqual(t.text, "…", `level ${def.id} has a terminal with no text`);
  }
});

test("endless generator is deterministic per seed", () => {
  const a = new EndlessGenerator(42);
  const b = new EndlessGenerator(42);
  for (let i = 0; i < 30; i++) assert.deepEqual(a.next().rows, b.next().rows);
});

test("endless chunks are always the right size, join seamlessly, and are validated as passable", () => {
  for (const seed of [1, 7, 99, 2024, 31337]) {
    const g = new EndlessGenerator(seed);
    for (let i = 0; i < 120; i++) {
      const c = g.next();
      assert.equal(c.rows.length, CHUNK_H);
      for (const r of c.rows) assert.equal(r.length, CHUNK_W);
      // entry/exit pads are solid floor at the same height
      for (const x of [0, 1, 2, CHUNK_W - 3, CHUNK_W - 2, CHUNK_W - 1]) assert.equal(c.rows[14][x], "#");
      assert.ok(validateChunk(c.rows), `seed ${seed} chunk ${i} (${c.pattern})`);
    }
  }
});

test("endless difficulty ramps and the score multiplier is capped", () => {
  const g = new EndlessGenerator(5);
  assert.equal(g.difficultyFor(0), 0);
  assert.ok(g.difficultyFor(20) > g.difficultyFor(5));
  assert.equal(g.difficultyFor(1000), 1);
  assert.equal(multiplierFor(0), 1);
  assert.equal(multiplierFor(85), 3);
  assert.equal(multiplierFor(10000), 5);
});
