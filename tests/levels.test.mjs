import test from "node:test";
import assert from "node:assert/strict";
import { LEVELS, WORLDS, abilitiesForLevel, nextLevelId, levelsOfWorld } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { checkLevel } from "../js/levels/validator.js";
import { EndlessGenerator, validateChunk, CHUNK_W, CHUNK_H, multiplierFor } from "../js/levels/endless.js";
import { PAR_TIMES } from "../js/meta.js";

test("there are 6 worlds, each with at least 3 levels, ending in boss stages where specified", () => {
  // World count is data, not balance: Round 5 Slice R5-7 added World 6
  // (THE SCAR, the post-story epilogue). The boss census below is
  // unchanged — 6-3 is a non-boss finale by the blueprint's gate.
  assert.equal(WORLDS.length, 6);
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

test("checkpoint spacing: the R5-2 census and the no-outlier bound (Pass 43)", () => {
  // Data pins (checkpoint positions are data, not balance): Pass 43 repaired
  // the two outliers from the Pass 42 audit — 1-1's first segment was 185
  // tiles and 2-1's was 129, against a 56–69 norm everywhere else. 1-1's new
  // checkpoint sits at the old segment's measured midpoint (blueprint ≈92;
  // tile 92 holds room D's terminal, so the K stands at 93); 2-1's stands on
  // the practice chamber's exit floor, splitting its segment 61/68.
  const cps = (id) => parseLevel(LEVELS.find((l) => l.id === id)).checkpoints.map((k) => k.tx);
  assert.deepEqual(cps("1-1"), [93, 186]);
  assert.deepEqual(cps("2-1"), [62, 130, 164]);
  // No wide horizontal level may open with a first segment over 100 tiles
  // (the repaired 1-1 split is 92). Boss rooms and the two vertical towers
  // are narrow and measure spacing vertically, so width is the selector.
  for (const def of LEVELS) {
    const lvl = parseLevel(def);
    if (lvl.w <= 100 || !lvl.checkpoints.length) continue;
    const first = lvl.checkpoints[0].tx - lvl.spawn.tx;
    assert.ok(first <= 100, `${def.id}: first checkpoint segment is ${first} tiles`);
  }
});

test("gravity zones reach Worlds 3 and 4: the R5-3 census (Pass 44)", () => {
  // Data pins (zone rects, dimensions and collectible counts are data, not
  // balance): Pass 44 (blueprint R5-3, audit #2) gave the two zone-less
  // worlds one set-piece each, built from the shipped zone kinds — 3-3's
  // Spire gains a zero-G drift chamber (a 12-row band inserted into the
  // climb; no existing row's geometry changed) and 4-1 gains the furnace
  // flue, an "up" zone shaft in a new room between F4 and F5 (F5's content
  // shifts +30 tiles; chip/enemy scan-order indices are unchanged).
  const def33 = LEVELS.find((l) => l.id === "3-3");
  assert.deepEqual(def33.zones, [{ x: 2, y: 29, w: 32, h: 12, type: "zero" }]);
  const l33 = parseLevel(def33);
  assert.equal(l33.h, 63, "the chamber band takes the Spire from 51 to 63 rows");
  assert.equal(l33.crystals.length, 12, "4 chamber crystals join the original 8");
  assert.equal(l33.anchors.length, 3, "the chamber adds the Spire's third grapple anchor");
  assert.deepEqual(l33.chips.map((c) => c.id), ["3-3:chip0", "3-3:chip1"], "3-3 chip indices unchanged");

  const def41 = LEVELS.find((l) => l.id === "4-1");
  assert.deepEqual(def41.zones, [{ x: 140, y: 2, w: 15, h: 14, type: "up" }]);
  const l41 = parseLevel(def41);
  assert.equal(l41.w, 190, "the flue room takes 4-1 from 160 to 190 tiles wide");
  assert.equal(l41.crystals.length, 18, "4 flue crystals join the original 14");
  assert.deepEqual(l41.chips.map((c) => c.id), ["4-1:chip0", "4-1:chip1", "4-1:chip2"], "4-1 chip indices unchanged by the insertion");
  assert.deepEqual(l41.checkpoints.map((k) => k.tx), [66, 162], "F5's checkpoint shifts with its room; none added or lost");

  // Pars re-derived by the documented rule (geometry-bot winning-path time
  // × 1.75, rounded up to 5 s, 20 s floor) from the Pass 44 bot runs:
  // 3-3 3.1 s → 5.8 s leaves its par at the floor; 4-1 12.4 s → 15.1 s
  // moves its par 25 → 30.
  assert.equal(PAR_TIMES["3-3"], 20, "3-3 par stays at the 20 s floor");
  assert.equal(PAR_TIMES["4-1"], 30, "4-1 par re-derived from the 15.1 s bot run");

  // The audit gap itself: every world from 2 on now fields the title
  // mechanic somewhere (World 1 teaches the base kit before the core).
  for (const w of [2, 3, 4, 5]) {
    const zoned = levelsOfWorld(w).some((d) => (d.zones || []).length > 0);
    assert.ok(zoned, `world ${w} has at least one gravity-zone level`);
  }
  // And every crystal in the two touched levels is validator-reachable —
  // the R3-6 bar, stricter than checkLevel's issue list.
  for (const def of [def33, def41]) {
    const r = checkLevel(parseLevel(def), abilitiesForLevel(def.id));
    assert.equal(r.missedCrystals, 0, `${def.id}: every crystal reachable`);
  }
});

test("mover set-pieces reach Worlds 3-5: the R5-4 census (Pass 45)", () => {
  // Data pins (mover defs, dimensions, checkpoint chains are data, not
  // balance): Pass 45 (blueprint R5-4, audit #3) — movers were nearly
  // absent (2 game-wide, both in World 2). One set-piece ride per world
  // 3-5, each the room's intended route: 3-2's collapse-bridge ferry
  // (B6 extended 36 -> 46 tiles; the static CCCCC bridge is gone and the
  // exit block's gap face is spike wreckage), 4-3's furnace lift (a new
  // room between G3 and G4; G4/G5 shift +32), 5-1's drift platform (a
  // new room between S4 and S5; S5 and its anomaly field shift +30).
  const census = new Map([
    ["2-1", [{ x: 102, y: 13, w: 3, dx: 16, dy: 0, speed: 46 }]],
    ["2-2", [{ x: 77, y: 9, w: 3, dx: 8, dy: 0, speed: 38 }]],
    ["3-2", [{ x: 165, y: 9, w: 3, dx: 20, dy: 0, speed: 60 }]],
    ["4-3", [{ x: 101, y: 13, w: 3, dx: 0, dy: -8, speed: 52 }]],
    ["5-1", [{ x: 135, y: 13, w: 3, dx: 20, dy: -5, speed: 52 }]],
  ]);
  let total = 0;
  for (const lvl of LEVELS) {
    const got = lvl.movers ?? [];
    assert.deepEqual(got, census.get(lvl.id) ?? [], `${lvl.id}: mover census`);
    total += got.length;
  }
  assert.equal(total, 5, "five movers game-wide after R5-4");
  for (const w of [3, 4, 5]) {
    const ids = levelsOfWorld(w).filter((l) => (l.movers ?? []).length > 0).map((l) => l.id);
    assert.equal(ids.length, 1, `world ${w} has exactly one mover level (${ids})`);
  }

  const l32 = parseLevel(LEVELS.find((l) => l.id === "3-2"));
  assert.equal(l32.w, 204, "3-2 widened by the ferry-room extension");
  assert.deepEqual(l32.checkpoints.map((k) => k.tx), [66, 130], "3-2 checkpoints unchanged (the ferry room is past the last)");
  assert.equal(l32.crystals.length, 13, "2 ferry-line crystals join 3-2's original 11");

  const l43 = parseLevel(LEVELS.find((l) => l.id === "4-3"));
  assert.equal(l43.w, 194, "4-3 widened by the lift room");
  assert.deepEqual(l43.checkpoints.map((k) => k.tx), [66, 100, 166], "4-3: the dock checkpoint joins between G3's and G5's");
  assert.equal(l43.crystals.length, 13, "4 lift/bridge crystals join 4-3's original 9");

  const l51 = parseLevel(LEVELS.find((l) => l.id === "5-1"));
  assert.equal(l51.w, 194, "5-1 widened by the drift room");
  assert.deepEqual(l51.checkpoints.map((k) => k.tx), [66, 134, 166], "5-1: the drift-bank checkpoint joins between S3's and S5's");
  assert.equal(l51.crystals.length, 23, "4 drift-line crystals join 5-1's original 19");
  const s5zone = LEVELS.find((l) => l.id === "5-1").zones.at(-1);
  assert.deepEqual([s5zone.x, s5zone.type], [166, "anomaly"], "S5's anomaly field shifted +34 with its room");

  // Pars re-derived by the documented rule (geometry-bot winning-path
  // time x 1.75, rounded up to 5 s, 20 s floor) from the Pass 45 bot
  // runs: 3-2 14.9 s -> 26.1 leaves its par at 30; 4-3 16.6 s -> 29.0
  // and 5-1 16.4 s -> 28.7 move their pars 25 -> 30 (both levels grew
  // by a room and the rides take real time).
  assert.equal(PAR_TIMES["3-2"], 30, "3-2 par unchanged by the ferry room");
  assert.equal(PAR_TIMES["4-3"], 30, "4-3 par re-derived from the 16.6 s bot run");
  assert.equal(PAR_TIMES["5-1"], 30, "5-1 par re-derived from the 16.4 s bot run");
});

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
