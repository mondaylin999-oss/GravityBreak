import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SaveManager, migrate, defaultSave } from "../js/save.js";
import { PRACTICE_LEVELS, RUSH_LEVELS, practiceUnlocked } from "../js/modes.js";
import { getLevel, abilitiesForLevel } from "../js/levels/levelManager.js";
import { GameScene, maxHpForLevel } from "../js/game/scene.js";
import { makeInput } from "./helpers.mjs";

function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

const DT = 1 / 120;
function run(scene, input, seconds) {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    scene.update(DT, input);
    input.endFrame();
    scene.sfxQueue.length = 0;
  }
}

/* ------------------------------------------------------------------ data */

test("practice lists the three boss levels, in story order, each a real boss fight", () => {
  assert.deepEqual(PRACTICE_LEVELS, ["1-3", "2-3", "5-3"]);
  assert.deepEqual(PRACTICE_LEVELS, RUSH_LEVELS, "the practice set is the boss levels — one list, not two");
  const names = PRACTICE_LEVELS.map((id) => getLevel(id).name);
  assert.deepEqual(names, ["SECURITY MECH", "GRAVITY WARDEN", "SINGULARITY CORE"]);
  for (const id of PRACTICE_LEVELS) assert.ok(getLevel(id)?.boss, `${id} is a boss level`);
});

test("practice gating: locked until its story level is completed, unlocked after", () => {
  const fresh = { unlocked: ["1-1"], completed: {} };
  for (const id of PRACTICE_LEVELS) assert.equal(practiceUnlocked(fresh, id), false, `${id} locked with nothing completed`);
  const one = { unlocked: ["1-1", "1-2", "1-3", "2-1"], completed: { "1-3": { bestTime: 60, bestRank: "A", crystals: 0, crystalsTotal: 0, deaths: 1, mastery: [] } } };
  assert.equal(practiceUnlocked(one, "1-3"), true, "the Mech unlocks once 1-3 is completed");
  assert.equal(practiceUnlocked(one, "2-3"), false, "the Warden stays locked until 2-3 is completed");
  assert.equal(practiceUnlocked(one, "5-3"), false, "the Core stays locked until 5-3 is completed");
  assert.equal(practiceUnlocked(null, "1-3"), false, "no progress object means locked, never a crash");
  assert.equal(practiceUnlocked({}, "1-3"), false);
});

/* ------------------------------------------------------------------ save: practice table */

test("default save carries an empty practice table; older v3 saves gain it", () => {
  assert.deepEqual(defaultSave().modes.practice, {});
  const m = migrate({ version: 3, progress: { unlocked: ["1-1", "1-2"] }, stats: { crystals: 40 } });
  assert.deepEqual(m.modes.practice, {}, "a v3 save written before practice existed gains the empty table");
  assert.deepEqual(m.modes.rush, { bestTime: 0, clears: 0 }, "the sibling tables are untouched");
});

test("practice migration sanitises entries instead of trusting them", () => {
  const m = migrate({
    version: 3,
    modes: {
      practice: {
        "1-3": { best: 52.4, clears: 3 },
        "2-3": { best: 61.0 },
        "5-3": { best: -5, clears: 1 },
        "1-1": { best: 30, clears: 1 },
        "9-9": { best: 30, clears: 1 },
        "2-3x": "fast",
      },
      rush: { bestTime: 512.5, clears: 2 },
    },
  });
  assert.deepEqual(m.modes.practice["1-3"], { best: 52.4, clears: 3 });
  assert.deepEqual(m.modes.practice["2-3"], { best: 61, clears: 0 }, "a missing clear count defaults to zero, not junk");
  assert.equal(m.modes.practice["5-3"], undefined, "a non-positive best is dropped");
  assert.equal(m.modes.practice["1-1"], undefined, "a non-boss level can never hold a practice record");
  assert.equal(m.modes.practice["9-9"], undefined, "an unknown level can never hold a practice record");
  assert.equal(m.modes.practice["2-3x"], undefined, "a non-object entry is dropped");
  assert.deepEqual(m.modes.rush, { bestTime: 512.5, clears: 2 });
});

test("recordPractice keeps the best time per boss and counts clears", () => {
  const s = new SaveManager(mem());
  assert.deepEqual(s.recordPractice("1-3", 52.4), { isBest: true, best: 52.4, clears: 1 });
  assert.deepEqual(s.recordPractice("1-3", 60.1), { isBest: false, best: 52.4, clears: 2 }, "a slower clear counts but never regresses the best");
  assert.deepEqual(s.recordPractice("1-3", 48.0), { isBest: true, best: 48, clears: 3 });
  assert.deepEqual(s.recordPractice("2-3", 70), { isBest: true, best: 70, clears: 1 }, "each boss keeps its own table");
  assert.deepEqual(s.data.modes.practice["1-3"], { best: 48, clears: 3 });
  assert.deepEqual(s.data.modes.practice["2-3"], { best: 70, clears: 1 });
});

test("recordPractice records nothing for a junk time", () => {
  const s = new SaveManager(mem());
  for (const junk of [0, -5, NaN, Infinity, "fast", undefined]) {
    assert.deepEqual(s.recordPractice("1-3", junk), { isBest: false, best: 0, clears: 0 }, `time ${String(junk)} records nothing`);
  }
  assert.deepEqual(s.data.modes.practice, {}, "no junk entry was written");
});

test("a practice clear never touches story bookkeeping", () => {
  const s = new SaveManager(mem());
  s.recordPractice("1-3", 52.4);
  assert.deepEqual(s.data.progress.completed, {}, "no completed entry appears");
  assert.deepEqual(s.data.progress.chips, [], "no chips banked");
  assert.deepEqual(s.data.meta.stamps, [], "no stamp earned");
  assert.equal(s.data.stats.playTime, 0, "no play time added");
  assert.equal(s.data.stats.kills, 0, "no kills added");
});

/* ------------------------------------------------------------------ scene wiring */

test("practice scene: the level's own fight, full kit for that point, fresh HP, no assist", () => {
  const s = new GameScene({ levelId: "1-3", practice: { levelId: "1-3", best: 0 } });
  assert.equal(s.practice.levelId, "1-3");
  assert.ok(s.boss, "the Mech is live in the practice scene");
  assert.equal(s.player.hp, s.player.maxHp, "a practice fight starts with a fresh, full HP pool");
  assert.equal(s.player.maxHp, maxHpForLevel("1-3"), "no carry, no refill — the level's own max HP");
  assert.deepEqual([...s.player.abilities].sort(), [...abilitiesForLevel("1-3")].sort(), "the kit is the one the player had at that point in the story");
  assert.equal(s.assist, null, "a practice scene built the shell way carries no assist");
  assert.equal(s.player.freeFlips, false);
  assert.equal(s.player.assistShield, false);
  const core = new GameScene({ levelId: "5-3", practice: { levelId: "5-3", best: 90 } });
  assert.equal(core.practice.best, 90, "the saved best rides along for the HUD line");
  assert.deepEqual([...core.player.abilities].sort(), [...abilitiesForLevel("5-3")].sort(), "the Core fight keeps its late-game kit");
});

test("practice scene: completion results carry the practice flag for the shell to route", () => {
  const s = new GameScene({ levelId: "1-3", practice: { levelId: "1-3", best: 0 } });
  s.complete();
  assert.equal(s.results.practice, true);
  assert.equal(s.results.trial, false);
  assert.equal(s.results.rush, false);
  assert.equal(s.results.ngplus, false);
  assert.equal(s.results.assist, false, "a practice completion is never an assisted one");
  const story = new GameScene({ levelId: "1-3" });
  story.complete();
  assert.equal(story.results.practice, false, "the story path is untouched");
});

test("practice scene: death ends the attempt with a practiceOver message instead of a respawn", () => {
  const s = new GameScene({ levelId: "1-3", practice: { levelId: "1-3", best: 0 } });
  const input = makeInput();
  run(s, input, 0.5);
  s.killPlayer("test");
  run(s, input, 1.6);
  assert.equal(s.phase, "failed", "no respawn in practice — one fight, one life");
  const over = s.messages.find((m) => m.type === "practiceOver");
  assert.ok(over, "the shell is told the training fight ended");
  assert.equal(over.levelId, "1-3");
  assert.ok(over.time > 0);
  assert.ok(!s.messages.some((m) => m.type === "rushOver"), "a practice death is not a rush death");
});

/* ------------------------------------------------------------------ shell wiring (source guards) */

test("shell wiring: startPractice builds a practice scene and passes no assist", () => {
  const src = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const start = src.indexOf("startPractice(id)");
  assert.ok(start > 0, "startPractice exists in the shell");
  const body = src.slice(start, src.indexOf("beginPlay(fresh", start));
  assert.ok(body.includes("practice: { levelId: id"), "the scene carries the practice flag");
  assert.ok(body.includes("progress.completed[id]"), "launch is gated on the story level being completed");
  const construction = body.slice(body.indexOf("new GameScene"), body.indexOf("});", body.indexOf("new GameScene")));
  assert.ok(!construction.includes("assist"), "the practice scene construction passes no assist");
  assert.equal((src.match(/assist: this\.save\.data\.settings\.assist/g) || []).length, 1, "only the story construction passes assist — the R3-1 guard still holds");
  assert.ok(src.includes("this.sceneKind = \"practice\""), "the shell tracks the practice kind for restart/quit");
  assert.ok(src.includes("else if (this.sceneKind === \"practice\") this.startPractice(this.levelId)"), "pause-restart re-enters the same practice fight");
  assert.ok(src.includes("else if (this.sceneKind === \"practice\") this.show(\"practice\")"), "quitting a practice fight returns to the Training hub");
});

test("shell wiring: practice completions route to recordPractice, never to completeLevel", () => {
  const src = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const at = src.indexOf("if (results.practice)");
  assert.ok(at > 0, "onComplete handles practice completions");
  const branch = src.slice(at, src.indexOf("const next = nextLevelId", at));
  assert.ok(branch.includes("this.save.recordPractice(results.levelId, results.time)"), "the clear banks its practice record");
  assert.ok(branch.includes("this.show(\"practiceResults\""), "the results screen reports the clear time");
  assert.ok(!branch.includes("completeLevel"), "no story bookkeeping anywhere in the practice branch");
  assert.ok(branch.includes("return;"), "the practice branch returns before the story path");
});

test("shell wiring: a practice death shows the training-failed screen and records nothing", () => {
  const src = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.ok(src.includes("m.type === \"practiceOver\""), "drainScene handles the practice death message");
  const at = src.indexOf("m.type === \"practiceOver\"");
  const block = src.slice(at, src.indexOf("m.type === \"gameOver\"", at));
  assert.ok(block.includes("this.show(\"practiceOver\""), "the failed screen is shown");
  assert.ok(!block.includes("recordPractice"), "a lost fight records nothing");
});

test("hub wiring: the Modes hub lists Boss Training and the hub gates each boss", () => {
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  assert.ok(screens.includes("BOSS TRAINING"), "the Modes hub carries a Boss Training entry");
  assert.ok(screens.includes("game.show(\"practice\")"), "the hub entry opens the Training hub");
  assert.ok(screens.includes("export function practiceScreen"), "the Training hub exists");
  assert.ok(screens.includes("practiceUnlocked(P, id)"), "each row is gated on its story completion");
  assert.ok(screens.includes("LOCKED — CLEAR"), "locked rows say they are locked");
  assert.ok(screens.includes("{ disabled: true }, \"LOCKED\""), "locked rows cannot be launched");
  assert.ok(screens.includes("game.startPractice(id)"), "unlocked rows launch the fight");
  assert.ok(screens.includes("export function practiceResultsScreen"), "the clear-time results screen exists");
  assert.ok(screens.includes("export function practiceOverScreen"), "the training-failed screen exists");
  assert.ok(screens.includes("Boss Training, Echo Trials, Overdrive and Endless are never assisted"), "the settings explainer names practice as unassisted");
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  for (const name of ["practice", "practiceResults", "practiceOver"]) assert.ok(main.includes(`${name}: Screens.`), `the "${name}" screen is registered in the shell`);
  for (const name of ["practiceResults", "practiceOver"]) assert.ok(main.includes(`"${name}"`), `the "${name}" screen is a results screen`);
});

test("renderer wiring: a practice fight shows its HUD line", () => {
  const src = readFileSync(new URL("../js/render/renderer.js", import.meta.url), "utf8");
  assert.ok(src.includes("scene.practice"), "the renderer knows about practice scenes");
  assert.ok(src.includes("BOSS TRAINING"), "the practice HUD line is drawn");
  assert.ok(src.includes("BEST ${formatTime(scene.practice.best)}"), "the line races the saved best time");
});
