import test from "node:test";
import assert from "node:assert/strict";
import { SaveManager, SAVE_KEY, SAVE_VERSION, migrate, defaultSave } from "../js/save.js";

function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

test("fresh save has defaults and only the first level unlocked", () => {
  const s = new SaveManager(mem());
  assert.equal(s.data.version, SAVE_VERSION);
  assert.deepEqual(s.data.progress.unlocked, ["1-1"]);
});

test("corrupted JSON falls back to defaults and is backed up", () => {
  const st = mem({ [SAVE_KEY]: "{not json" });
  const s = new SaveManager(st);
  assert.ok(s.recovered);
  assert.deepEqual(s.data.progress.unlocked, ["1-1"]);
  assert.equal(st.getItem(SAVE_KEY + ".corrupt"), "{not json");
});

test("v1 saves migrate forward", () => {
  const v1 = { version: 1, settings: { volume: 0.3, shake: false }, unlocked: ["1-1", "1-2"] };
  const m = migrate(v1);
  assert.equal(m.version, SAVE_VERSION);
  assert.equal(m.settings.master, 0.3);
  assert.equal(m.settings.screenShake, false);
  assert.deepEqual(m.progress.unlocked, ["1-1", "1-2"]);
});

test("invalid values are clamped or defaulted", () => {
  const m = migrate({ version: 2, settings: { music: 7, sfx: "loud", graphics: "ultra" } });
  assert.equal(m.settings.music, 1);
  assert.equal(m.settings.sfx, defaultSave().settings.sfx);
  assert.equal(m.settings.graphics, "high");
});

test("completing a level unlocks the next, keeps best time and rank, records chips", () => {
  const st = mem();
  const s = new SaveManager(st);
  s.completeLevel({ levelId: "1-1", time: 100, rank: "B", crystals: 5, crystalsTotal: 10, chips: ["1-1:chip0"], deaths: 2, kills: 3 }, "1-2");
  s.completeLevel({ levelId: "1-1", time: 120, rank: "A", crystals: 3, crystalsTotal: 10, chips: ["1-1:chip0", "1-1:chip1"], deaths: 0, kills: 1 }, "1-2");
  const c = s.data.progress.completed["1-1"];
  assert.equal(c.bestTime, 100);
  assert.equal(c.bestRank, "A");
  assert.equal(c.crystals, 5);
  assert.deepEqual(s.data.progress.unlocked, ["1-1", "1-2"]);
  assert.equal(s.data.progress.chips.length, 2);
  // persisted
  const again = new SaveManager(st);
  assert.deepEqual(again.data.progress.unlocked, ["1-1", "1-2"]);
});

test("finishing the last level marks the story complete", () => {
  const s = new SaveManager(mem());
  s.completeLevel({ levelId: "5-3", time: 1, rank: "S", crystals: 0, crystalsTotal: 0, chips: [], deaths: 0 }, null);
  assert.ok(s.data.progress.storyComplete);
});

test("reset clears progress but keeps settings", () => {
  const s = new SaveManager(mem());
  s.data.settings.music = 0.1;
  s.completeLevel({ levelId: "1-1", time: 1, rank: "S", crystals: 0, crystalsTotal: 0, chips: [], deaths: 0 }, "1-2");
  s.reset();
  assert.deepEqual(s.data.progress.unlocked, ["1-1"]);
  assert.equal(s.data.settings.music, 0.1);
});

test("endless leaderboard keeps the top 10, sorted, with sanitized names", () => {
  const s = new SaveManager(mem());
  for (let i = 0; i < 12; i++) s.addEndlessScore("p<" + i, i * 100, i);
  const L = s.data.endless.leaderboard;
  assert.equal(L.length, 10);
  assert.equal(L[0].score, 1100);
  assert.ok(L.every((r, i) => i === 0 || L[i - 1].score >= r.score));
  assert.ok(!L[0].name.includes("<"));
  assert.ok(s.qualifies(5000));
  assert.ok(!s.qualifies(50));
  assert.equal(s.data.endless.bestScore, 1100);
});

test("storage that throws doesn't crash the save manager", () => {
  const bad = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() {} };
  const s = new SaveManager(bad);
  assert.deepEqual(s.data.progress.unlocked, ["1-1"]);
  assert.equal(s.save(), false);
});

test("isNewHighScore is true only when a run beats the previously saved best", () => {
  const s = new SaveManager(mem());
  assert.ok(s.isNewHighScore(100), "any positive score is a high on a fresh save");
  s.addEndlessScore("KAI", 1135, 75);
  assert.equal(s.data.endless.bestScore, 1135);
  assert.ok(!s.isNewHighScore(780), "780 does not beat a saved best of 1135");
  assert.ok(!s.isNewHighScore(1135), "equalling the best is not a new high");
  assert.ok(s.isNewHighScore(1136));
  assert.ok(!s.isNewHighScore(0));
});
