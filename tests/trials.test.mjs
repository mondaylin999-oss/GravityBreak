import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SaveManager, migrate, defaultSave } from "../js/save.js";
import { TRIAL_LEVELS, trialsUnlocked, trialPar, echoMedalThresholds, echoMedalFor } from "../js/modes.js";
import { TRIAL_LEVELS as TRIAL_DEFS, TRIAL_PARS } from "../js/levels/trials.js";
import { getLevel, abilitiesForLevel } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { checkLevel } from "../js/levels/validator.js";
import { GameScene, maxHpForLevel } from "../js/game/scene.js";
import { ALL_ABILITIES } from "../js/config.js";

function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

/* ------------------------------------------------------------------ data */

test("echo trials list the three gauntlet levels, each a real level with a single theme", () => {
  assert.deepEqual(TRIAL_LEVELS, ["T-1", "T-2", "T-3"]);
  assert.equal(TRIAL_DEFS.length, 3);
  assert.deepEqual(TRIAL_DEFS.map((d) => d.id), TRIAL_LEVELS);
  assert.deepEqual(TRIAL_DEFS.map((d) => d.name), ["FLIP LINE", "CURRENT SURGE", "KILL BOX"]);
  assert.deepEqual(TRIAL_DEFS.map((d) => d.world), [2, 4, 5], "each trial borrows a different world's theme");
  for (const def of TRIAL_DEFS) {
    assert.ok(getLevel(def.id) === def, `${def.id} resolves through getLevel`);
    assert.equal(def.boss, undefined, `${def.id} is not a boss level`);
    assert.equal(def.upgrade, undefined, "trials grant no upgrades — the post-story kit is the kit");
  }
});

test("trials live outside the story levels: the story chain never sees them", async () => {
  const { LEVELS, nextLevelId } = await import("../js/levels/levelManager.js");
  assert.equal(LEVELS.some((d) => d.id.startsWith("T-")), false, "no trial id is in LEVELS");
  // Story length is data, not balance: Round 5 Slice R5-7 added the
  // World 6 epilogue (6-1..6-3), so the story has 18 levels and ends
  // at 6-3. The claim this test guards is unchanged: no trial id is in
  // the chain and no trial follows any story level.
  assert.equal(LEVELS.length, 18, "the story has its 18 levels (15 + the World 6 epilogue)");
  assert.equal(nextLevelId("5-3"), "6-1", "the epilogue chains from the Core — no trial follows it");
  assert.equal(nextLevelId("6-3"), null, "the story ends at 6-3");
  assert.equal(nextLevelId("T-3"), null, "trials have no next level in the story chain");
});

test("trial levels parse, validate, and have every crystal reachable", async () => {
  const { LEVELS } = await import("../js/levels/levelManager.js");
  assert.equal(LEVELS.some((d) => d.id.startsWith("T-")), false, "no trial id is in LEVELS");
  for (const def of TRIAL_DEFS) {
    const lvl = parseLevel(def);
    assert.ok(lvl.exit, `${def.id} has an exit gate`);
    assert.ok(lvl.spawn, `${def.id} has a spawn`);
    const r = checkLevel(lvl, abilitiesForLevel(def.id));
    assert.ok(r.ok, `${def.id}: ${r.issues.join("; ")}`);
    assert.equal(r.missedCrystals, 0, `${def.id}: every crystal is reachable`);
    assert.equal(lvl.chips.length, 0, `${def.id} carries no data chips — trials add no archive entries`);
    for (const t of lvl.terminals) assert.notEqual(t.text, "…", `${def.id} has a terminal with no text`);
  }
});

test("trials carry the full post-story kit and max HP", () => {
  for (const def of TRIAL_DEFS) {
    assert.deepEqual([...abilitiesForLevel(def.id)].sort(), [...ALL_ABILITIES].sort(), `${def.id} starts with every ability`);
    assert.equal(maxHpForLevel(def.id), 7, `${def.id} starts at the post-story max HP (5 base + 2 boss rewards)`);
  }
});

test("trial pars cover every trial, are positive multiples of 5, and medal thresholds derive from them", () => {
  for (const id of TRIAL_LEVELS) {
    const par = trialPar(id);
    assert.ok(par > 0, `par for ${id}`);
    assert.equal(par % 5, 0, `par for ${id} is rounded to a 5 s step`);
    assert.ok(par >= 20, `par for ${id} respects the 20 s floor`);
    assert.equal(TRIAL_PARS[id], par, "the modes helper reads the trial pars");
    const th = echoMedalThresholds(id);
    assert.deepEqual(Object.keys(th).sort(), ["bronze", "gold", "silver"]);
    assert.equal(th.gold, par, "gold is par itself");
    assert.ok(th.silver > par && th.bronze > th.silver, "silver and bronze sit behind par");
    assert.equal(echoMedalFor(id, par), "gold", "exactly par still counts");
    assert.equal(echoMedalFor(id, th.silver), "silver", "exactly silver still counts");
    assert.equal(echoMedalFor(id, th.bronze), "bronze", "exactly bronze still counts");
    assert.equal(echoMedalFor(id, th.bronze + 0.1), null, "past bronze earns no medal");
  }
  assert.equal(trialPar("9-9"), null, "an unknown trial has no par");
  assert.equal(echoMedalThresholds("9-9"), null);
});

test("trials gating: locked until the story is complete, unlocked after", () => {
  assert.equal(trialsUnlocked({ unlocked: ["1-1"], completed: {}, storyComplete: false }), false, "an unfinished story locks the track");
  assert.equal(trialsUnlocked({ unlocked: ["1-1"], completed: { "5-3": {} }, storyComplete: false }), false, "even a finished 5-3 without the flag locks it");
  assert.equal(trialsUnlocked({ unlocked: ["1-1"], completed: {}, storyComplete: true }), true, "storyComplete opens the whole track at once");
  assert.equal(trialsUnlocked(null), false, "no progress object means locked, never a crash");
  assert.equal(trialsUnlocked({}), false);
});

/* ------------------------------------------------------------------ save: echo table */

test("default save carries an empty echo table; older v3 saves gain it", () => {
  assert.deepEqual(defaultSave().modes.echo, {});
  const m = migrate({ version: 3, progress: { unlocked: ["1-1", "1-2"] }, stats: { crystals: 40 } });
  assert.deepEqual(m.modes.echo, {}, "a v3 save written before trials existed gains the empty table");
  assert.deepEqual(m.modes.practice, {}, "the sibling tables are untouched");
});

test("echo migration sanitises entries instead of trusting them", () => {
  const m = migrate({
    version: 3,
    modes: {
      echo: {
        "T-1": { best: 52.4, clears: 3 },
        "T-2": { best: 61.0 },
        "T-3": { best: -5, clears: 1 },
        "1-1": { best: 30, clears: 1 },
        "9-9": { best: 30, clears: 1 },
        "T-2x": "fast",
      },
      practice: { "1-3": { best: 52.4, clears: 1 } },
    },
  });
  assert.deepEqual(m.modes.echo["T-1"], { best: 52.4, clears: 3 });
  assert.deepEqual(m.modes.echo["T-2"], { best: 61, clears: 0 }, "a missing clear count defaults to zero, not junk");
  assert.equal(m.modes.echo["T-3"], undefined, "a non-positive best is dropped");
  assert.equal(m.modes.echo["1-1"], undefined, "a story level can never hold a trial record");
  assert.equal(m.modes.echo["9-9"], undefined, "an unknown level can never hold a trial record");
  assert.equal(m.modes.echo["T-2x"], undefined, "a non-object entry is dropped");
  assert.deepEqual(m.modes.practice["1-3"], { best: 52.4, clears: 1 });
});

test("recordEchoTrial keeps the best time per trial and counts clears", () => {
  const s = new SaveManager(mem());
  assert.deepEqual(s.recordEchoTrial("T-1", 52.4), { isBest: true, best: 52.4, clears: 1 });
  assert.deepEqual(s.recordEchoTrial("T-1", 60.1), { isBest: false, best: 52.4, clears: 2 }, "a slower clear counts but never regresses the best");
  assert.deepEqual(s.recordEchoTrial("T-1", 48.0), { isBest: true, best: 48, clears: 3 });
  assert.deepEqual(s.recordEchoTrial("T-2", 70), { isBest: true, best: 70, clears: 1 }, "each trial keeps its own table");
  assert.deepEqual(s.data.modes.echo["T-1"], { best: 48, clears: 3 });
  assert.deepEqual(s.data.modes.echo["T-2"], { best: 70, clears: 1 });
});

test("recordEchoTrial records nothing for a junk time", () => {
  const s = new SaveManager(mem());
  for (const junk of [0, -5, NaN, Infinity, "fast", undefined]) {
    assert.deepEqual(s.recordEchoTrial("T-1", junk), { isBest: false, best: 0, clears: 0 }, `time ${String(junk)} records nothing`);
  }
  assert.deepEqual(s.data.modes.echo, {}, "no junk entry was written");
});

test("a trial clear never touches story bookkeeping", () => {
  const s = new SaveManager(mem());
  s.recordEchoTrial("T-1", 52.4);
  assert.deepEqual(s.data.progress.completed, {}, "no completed entry appears");
  assert.deepEqual(s.data.progress.unlocked, ["1-1"], "no level unlocked");
  assert.equal(s.data.progress.lastLevel, "1-1", "lastLevel never moves");
  assert.equal(s.data.progress.storyComplete, false, "storyComplete never flips");
  assert.deepEqual(s.data.progress.chips, [], "no chips banked");
  assert.deepEqual(s.data.meta.stamps, [], "no stamp earned");
  assert.equal(s.data.stats.playTime, 0, "no play time added");
  assert.equal(s.data.stats.kills, 0, "no kills added");
});

/* ------------------------------------------------------------------ scene wiring */

test("echo scene: the level's own gauntlet, full kit, full HP, no assist", () => {
  for (const def of TRIAL_DEFS) {
    const s = new GameScene({ levelId: def.id, echo: { levelId: def.id, best: 0 } });
    assert.equal(s.echo.levelId, def.id);
    assert.equal(s.player.hp, s.player.maxHp, "a trial starts with a fresh, full HP pool");
    assert.equal(s.player.maxHp, maxHpForLevel(def.id), "no carry, no refill — the post-story max HP");
    assert.deepEqual([...s.player.abilities].sort(), [...ALL_ABILITIES].sort(), "the kit is the full post-story kit");
    assert.equal(s.assist, null, "a trial scene built the shell way carries no assist");
    assert.equal(s.player.freeFlips, false);
    assert.equal(s.player.assistShield, false);
  }
  const t3 = new GameScene({ levelId: "T-3", echo: { levelId: "T-3", best: 90 } });
  assert.equal(t3.echo.best, 90, "the saved best rides along for the HUD line");
  assert.equal(t3.enemies.length, 6, "the arena's six hostiles are live in the trial scene");
});

test("echo scene: completion results carry the echo flag for the shell to route", () => {
  const s = new GameScene({ levelId: "T-1", echo: { levelId: "T-1", best: 0 } });
  s.complete();
  assert.equal(s.results.echo, true);
  assert.equal(s.results.trial, false);
  assert.equal(s.results.rush, false);
  assert.equal(s.results.ngplus, false);
  assert.equal(s.results.practice, false);
  assert.equal(s.results.assist, false, "a trial completion is never an assisted one");
  const story = new GameScene({ levelId: "1-1" });
  story.complete();
  assert.equal(story.results.echo, false, "the story path is untouched");
});

/* ------------------------------------------------------------------ shell wiring (source guards) */

test("shell wiring: startEchoTrial builds an echo scene and passes no assist", () => {
  const src = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const start = src.indexOf("startEchoTrial(id)");
  assert.ok(start > 0, "startEchoTrial exists in the shell");
  const body = src.slice(start, src.indexOf("beginPlay(fresh", start));
  assert.ok(body.includes("echo: { levelId: id"), "the scene carries the echo flag");
  assert.ok(body.includes("progress.storyComplete"), "launch is gated on the story being complete");
  const construction = body.slice(body.indexOf("new GameScene"), body.indexOf("});", body.indexOf("new GameScene")));
  assert.ok(!construction.includes("assist"), "the trial scene construction passes no assist");
  assert.equal((src.match(/assist: this\.save\.data\.settings\.assist/g) || []).length, 1, "only the story construction passes assist — the R3-1 guard still holds");
  assert.ok(src.includes("this.sceneKind = \"echo\""), "the shell tracks the echo kind for restart/quit");
  assert.ok(src.includes("else if (this.sceneKind === \"echo\") this.startEchoTrial(this.levelId)"), "pause-restart re-enters the same trial");
  assert.ok(src.includes("else if (this.sceneKind === \"echo\") this.show(\"echo\")"), "quitting a trial returns to the Trials hub");
});

test("shell wiring: trial completions route to recordEchoTrial, never to completeLevel", () => {
  const src = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const at = src.indexOf("if (results.echo)");
  assert.ok(at > 0, "onComplete handles trial completions");
  const branch = src.slice(at, src.indexOf("const next = nextLevelId", at));
  assert.ok(branch.includes("this.save.recordEchoTrial(results.levelId, results.time)"), "the clear banks its trial record");
  assert.ok(branch.includes("this.show(\"echoResults\""), "the results screen reports the clear time");
  assert.ok(branch.includes("echoMedalFor(results.levelId, results.time)"), "the medal is judged against the trial par");
  assert.ok(!branch.includes("completeLevel"), "no story bookkeeping anywhere in the trial branch");
  assert.ok(branch.includes("return;"), "the trial branch returns before the story path");
});

test("hub wiring: the Modes hub lists Echo Trials behind the story gate, and the hub gates the track", () => {
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  assert.ok(screens.includes("ECHO TRIALS"), "the Modes hub carries an Echo Trials entry");
  assert.ok(screens.includes("game.show(\"echo\")"), "the hub entry opens the Trials hub");
  assert.ok(screens.includes("trialsUnlocked(game.save.data.progress)"), "the hub entry is gated on the story being complete");
  assert.ok(screens.includes("export function echoScreen"), "the Trials hub exists");
  assert.ok(screens.includes("game.startEchoTrial(def.id)"), "hub rows launch the trial");
  assert.ok(screens.includes("export function echoResultsScreen"), "the clear-time results screen exists");
  assert.ok(screens.includes("Boss Training, Echo Trials, Overdrive and Endless are never assisted"), "the settings explainer names trials as unassisted");
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  for (const name of ["echo", "echoResults"]) assert.ok(main.includes(`${name}: Screens.`), `the "${name}" screen is registered in the shell`);
  assert.ok(main.includes("\"echoResults\""), "the echoResults screen is a results screen");
});

test("renderer wiring: a trial shows its HUD line", () => {
  const src = readFileSync(new URL("../js/render/renderer.js", import.meta.url), "utf8");
  assert.ok(src.includes("scene.echo"), "the renderer knows about trial scenes");
  assert.ok(src.includes("ECHO TRIAL"), "the trial HUD line is drawn");
  assert.ok(src.includes("BEST ${formatTime(scene.echo.best)}"), "the line races the saved best time");
});

test("sw wiring: the trials module is precached for offline play", () => {
  const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  assert.ok(sw.includes('"js/levels/trials.js"'), "trials.js is in the sw.js precache list");
});
