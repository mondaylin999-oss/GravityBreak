import test from "node:test";
import assert from "node:assert/strict";
import { LEVELS, WORLDS, abilitiesForLevel, nextLevelId, levelsOfWorld, getLevel } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { checkLevel } from "../js/levels/validator.js";
import { PAR_TIMES } from "../js/meta.js";
import { SaveManager, SAVE_VERSION, migrate, defaultSave } from "../js/save.js";
import { maxHpForLevel } from "../js/game/scene.js";
import { MAP_NODES, REGIONS } from "../js/render/worldmap.js";

/*
 * Round 5, Slice R5-7 — World 6 (THE SCAR), the gated capstone.
 * Data pins (zone rects, dimensions, collectible/enemy counts are
 * data, not balance) plus the integration claims the slice stands on:
 * the save-schema precondition (progress is id-keyed, schema stays
 * v3), the positional unlock chain, the full post-story kit, and the
 * R3-6 evidence bar per level (validator with every crystal
 * reachable; the bot batteries run in tools/, logged in Pass 48).
 */

test("World 6 census: three levels, shipped zone kinds, no new tiles or boss", () => {
  assert.deepEqual(levelsOfWorld(6).map((d) => d.id), ["6-1", "6-2", "6-3"]);
  assert.deepEqual(WORLDS.find((w) => w.id === 6), { id: 6, name: "THE SCAR", subtitle: "Where gravity came back wrong", theme: "scar" });
  // The finale is a non-boss gauntlet (the 3-3/4-3 pattern, decided by
  // Pass 47's evidence): the boss census stays exactly the three
  // shipped bosses, and Boss Rush / Boss Training are untouched.
  assert.equal(getLevel("6-3").boss, undefined, "6-3 is a non-boss finale");
  assert.deepEqual(LEVELS.filter((l) => l.boss).map((l) => l.id), ["1-3", "2-3", "5-3"]);

  const census = {
    "6-1": { w: 120, zones: [{ x: 15, y: 5, w: 11, h: 9, type: "well" }, { x: 32, y: 2, w: 26, h: 12, type: "zero" }, { x: 72, y: 2, w: 6, h: 14, type: "up" }], enemies: ["soldier", "hunter", "drone", "sentry"], chips: 1, crystals: 13, checkpoints: [32, 62] },
    "6-2": { w: 128, zones: [{ x: 38, y: 6, w: 20, h: 10, type: "anomaly" }], enemies: ["sentry", "drone", "drone", "soldier", "hunter-swift", "soldier-burst"], chips: 2, crystals: 9, checkpoints: [34, 66] },
    "6-3": { w: 150, zones: [{ x: 34, y: 5, w: 9, h: 9, type: "well" }, { x: 44, y: 2, w: 14, h: 12, type: "zero" }, { x: 94, y: 6, w: 22, h: 10, type: "anomaly" }], enemies: ["sentry", "drone", "guardian", "hunter-swift", "soldier-burst"], chips: 2, crystals: 13, checkpoints: [32, 62, 92] },
  };
  for (const [id, want] of Object.entries(census)) {
    const def = getLevel(id);
    const lvl = parseLevel(def);
    assert.equal(lvl.w, want.w, `${id} width`);
    assert.equal(lvl.h, 18, `${id} height`);
    assert.deepEqual(def.zones, want.zones, `${id} zones (shipped kinds only)`);
    assert.deepEqual(lvl.enemies.map((e) => e.type), want.enemies, `${id} enemy census (scan order)`);
    assert.deepEqual(lvl.chips.map((c) => c.id), want.chips === 1 ? [`${id}:chip0`] : [`${id}:chip0`, `${id}:chip1`], `${id} chip ids`);
    assert.equal(lvl.crystals.length, want.crystals, `${id} crystals`);
    assert.deepEqual(lvl.checkpoints.map((k) => k.tx), want.checkpoints, `${id} checkpoint chain`);
  }
  assert.deepEqual(getLevel("6-2").hazards, { debris: { interval: 2.0 } }, "6-2 carries the debris timed hazard (its pressure bar)");
  // Story totals after the capstone: 62 enemies, 38 chips (was 47 / 33).
  assert.equal(LEVELS.reduce((n, d) => n + parseLevel(d).enemies.length, 0), 62, "story enemy census");
  assert.equal(LEVELS.reduce((n, d) => n + parseLevel(d).chips.length, 0), 38, "story chip census");
});

test("World 6 pars follow the documented rule (geometry-bot time x1.75, ceil 5s, 20s floor)", () => {
  // Pass 48 bot runs: 6-1 9.0 s -> 20 (floor), 6-2 10.5 s -> 20
  // (floor), 6-3 11.8 s -> 25.
  assert.equal(PAR_TIMES["6-1"], 20);
  assert.equal(PAR_TIMES["6-2"], 20);
  assert.equal(PAR_TIMES["6-3"], 25);
});

test("World 6 meets the R3-6 validator bar: completable, every crystal reachable", () => {
  for (const id of ["6-1", "6-2", "6-3"]) {
    const lvl = parseLevel(getLevel(id));
    const r = checkLevel(lvl, abilitiesForLevel(id));
    assert.ok(r.ok, `${id}: ${r.issues.join("; ")}`);
    assert.equal(r.missedCrystals, 0, `${id}: every crystal reachable`);
  }
});

test("World 6 starts with the full post-story kit (positional accumulation)", () => {
  const kit = abilitiesForLevel("6-1");
  for (const a of ["doubleJump", "dash", "gravity", "shot", "grapple"]) assert.ok(kit.includes(a), `6-1 kit includes ${a}`);
  assert.deepEqual(kit, abilitiesForLevel("5-3"), "the epilogue kit is the post-story kit");
  assert.equal(maxHpForLevel("6-1"), 7, "the epilogue runs at the full 7 HP pool");
});

test("the unlock chain runs through World 6 and the story ends at 6-3", () => {
  assert.equal(nextLevelId("5-3"), "6-1");
  assert.equal(nextLevelId("6-1"), "6-2");
  assert.equal(nextLevelId("6-2"), "6-3");
  assert.equal(nextLevelId("6-3"), null);
});

function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

test("save-schema precondition: progress is id-keyed and the schema stays v3", () => {
  assert.equal(SAVE_VERSION, 3, "World 6 needs no schema bump");
  const d = defaultSave();
  assert.ok(Array.isArray(d.progress.unlocked) && d.progress.unlocked.every((x) => typeof x === "string"), "unlocked is an id list");
  assert.equal(typeof d.progress.completed, "object", "completed is an id-keyed table");
  // Completing 5-3 on a fresh chain unlocks 6-1 through the ordinary
  // completeLevel path; completing 6-3 is what sets storyComplete now.
  const s = new SaveManager(mem());
  const res = { time: 100, rank: "A", crystals: 0, crystalsTotal: 0, chips: [], deaths: 0, kills: 0 };
  s.completeLevel({ ...res, levelId: "5-3" }, nextLevelId("5-3"));
  assert.ok(s.data.progress.unlocked.includes("6-1"), "beating the Core unlocks the epilogue");
  assert.equal(s.data.progress.storyComplete, false, "storyComplete waits for the true finale");
  s.completeLevel({ ...res, levelId: "6-3" }, nextLevelId("6-3"));
  assert.equal(s.data.progress.storyComplete, true, "6-3 completion completes the story");
});

test("a story-complete save from before World 6 gains 6-1 in migrate(), schema untouched", () => {
  const before = defaultSave();
  before.progress.storyComplete = true;
  before.progress.completed = { "5-3": { bestTime: 200, bestRank: "A", crystals: 0, crystalsTotal: 0, deaths: 1, mastery: [] } };
  before.progress.unlocked = ["1-1", "5-3"];
  const after = migrate(before);
  assert.equal(after.version, 3, "migration does not bump the schema");
  assert.ok(after.progress.unlocked.includes("6-1"), "the epilogue is unlocked for returning finishers");
  // A save that has NOT finished the story gains nothing.
  const mid = defaultSave();
  mid.progress.unlocked = ["1-1", "3-2"];
  assert.ok(!migrate(mid).progress.unlocked.includes("6-1"), "no epilogue unlock mid-story");
});

test("the world map covers all 18 levels in 6 contiguous regions", () => {
  assert.deepEqual(Object.keys(MAP_NODES).sort(), LEVELS.map((d) => d.id).sort(), "every story level has a map node");
  assert.equal(REGIONS.length, 6);
  assert.equal(REGIONS[0].x0, 0);
  assert.equal(REGIONS.at(-1).x1, 480);
  for (let i = 1; i < REGIONS.length; i++) assert.equal(REGIONS[i].x0, REGIONS[i - 1].x1, `region ${i + 1} starts where region ${i} ends`);
  for (const def of LEVELS) {
    const n = MAP_NODES[def.id];
    const r = REGIONS[def.world - 1];
    assert.ok(n.x > r.x0 && n.x < r.x1, `${def.id} node sits inside its region`);
  }
});
