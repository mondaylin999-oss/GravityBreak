import test from "node:test";
import assert from "node:assert/strict";
import { SaveManager, migrate, defaultSave } from "../js/save.js";
import { modesScreen, resultsScreen } from "../js/ui/screens.js";
import { PAR_TIMES } from "../js/meta.js";
import { MEDALS, RUSH_LEVELS, RUSH_REFILL, medalThresholds, medalFor, medalRank, trialDelta, formatDelta, rushNext, todayKey, dailySeedFor } from "../js/modes.js";
import { getLevel } from "../js/levels/levelManager.js";
import { GameScene } from "../js/game/scene.js";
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

/* ------------------------------------------------------------------ medals */

test("medal thresholds derive from the par times: gold is par, bands behind it", () => {
  for (const id of Object.keys(PAR_TIMES)) {
    const t = medalThresholds(id);
    assert.equal(t.gold, PAR_TIMES[id], `${id} gold is its par`);
    assert.ok(t.silver > t.gold && t.bronze > t.silver, `${id} bands are ordered`);
    assert.equal(t.silver % 5, 0, `${id} silver rounded to a 5s step like the pars`);
    assert.equal(t.bronze % 5, 0, `${id} bronze rounded to a 5s step like the pars`);
  }
  assert.deepEqual(medalThresholds("1-1"), { gold: 45, silver: 60, bronze: 75 });
  assert.equal(medalThresholds("9-9"), null, "unknown levels have no table");
});

test("medalFor grades boundary times exactly", () => {
  assert.equal(medalFor("1-1", 45), "gold", "exactly par is gold");
  assert.equal(medalFor("1-1", 45.01), "silver");
  assert.equal(medalFor("1-1", 60), "silver");
  assert.equal(medalFor("1-1", 75), "bronze");
  assert.equal(medalFor("1-1", 75.01), null);
  assert.equal(medalFor("1-1", 0), null, "a zero time earns nothing");
  assert.equal(medalFor("9-9", 10), null);
  assert.ok(medalRank("gold") > medalRank("silver") && medalRank("silver") > medalRank("bronze") && medalRank("bronze") > medalRank(null));
  assert.deepEqual(MEDALS, ["gold", "silver", "bronze"]);
});

/* ------------------------------------------------------------------ delta math */

test("trial delta is signed against the target and formats as a race readout", () => {
  assert.equal(trialDelta(41.5, 45), -3.5, "ahead of the target is negative");
  assert.equal(trialDelta(48, 45), 3);
  assert.equal(trialDelta(45, 45), 0);
  assert.equal(formatDelta(-3.25), "-0:03.2");
  assert.equal(formatDelta(3.25), "+0:03.2");
  assert.equal(formatDelta(0), "+0:00.0");
  assert.equal(formatDelta(-65.04), "-1:05.0");
  assert.equal(formatDelta(125.99), "+2:05.9");
});

/* ------------------------------------------------------------------ boss rush data */

test("the rush sequence is the three boss levels in story order", () => {
  assert.deepEqual(RUSH_LEVELS, ["1-3", "2-3", "5-3"]);
  for (const id of RUSH_LEVELS) assert.ok(getLevel(id)?.boss, `${id} is a boss level`);
  assert.equal(rushNext("1-3"), "2-3");
  assert.equal(rushNext("2-3"), "5-3");
  assert.equal(rushNext("5-3"), null, "the Core ends the rush");
  assert.equal(rushNext("1-1"), null, "non-rush levels have no successor");
  assert.ok(RUSH_REFILL > 0 && RUSH_REFILL <= 3, "the intermission refill is small — the pool must stay tense");
});

/* ------------------------------------------------------------------ daily seed */

test("daily seed derivation is stable per date and shared across players", () => {
  const a = dailySeedFor("2026-12-06");
  assert.equal(dailySeedFor("2026-12-06"), a, "same date, same seed, every time");
  assert.notEqual(dailySeedFor("2026-12-07"), a, "a new day is a new layout");
  assert.notEqual(dailySeedFor("2026-11-06"), a);
  assert.ok(Number.isInteger(a) && a >= 0 && a < 2 ** 32, "seed is a uint32");
  assert.match(todayKey(new Date(Date.UTC(2026, 11, 6, 23, 59))), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(todayKey(new Date(Date.UTC(2026, 11, 6, 23, 59))), "2026-12-06");
});

test("two daily Endless scenes with the same date build the same world", () => {
  const key = "2026-12-06";
  const a = new GameScene({ mode: "endless", seed: dailySeedFor(key), daily: key });
  const b = new GameScene({ mode: "endless", seed: dailySeedFor(key), daily: key });
  assert.equal(a.dailySeed, key);
  assert.equal(a.seed, b.seed);
  assert.deepEqual(
    a.crystals.map((c) => [c.x, c.y]),
    b.crystals.map((c) => [c.x, c.y]),
    "the shared seed lays out identical opening chunks"
  );
  const c = new GameScene({ mode: "endless", seed: dailySeedFor("2026-12-07"), daily: "2026-12-07" });
  assert.notDeepEqual(
    c.crystals.map((x) => [x.x, x.y]),
    a.crystals.map((x) => [x.x, x.y]),
    "tomorrow's layout differs"
  );
});

/* ------------------------------------------------------------------ save: modes block */

test("default save carries empty mode records and an empty daily board", () => {
  const d = defaultSave();
  assert.deepEqual(d.modes, { trial: {}, rush: { bestTime: 0, clears: 0 }, ngplus: { clears: {} }, practice: {}, echo: {} });
  assert.deepEqual(d.endless.daily, { date: "", leaderboard: [] });
});

test("v3 saves without a modes block migrate with defaults (Pass 6 stays v3-safe)", () => {
  const m = migrate({ version: 3, progress: { unlocked: ["1-1", "1-2"] }, stats: { crystals: 40 } });
  assert.equal(m.version, 3);
  assert.deepEqual(m.modes, { trial: {}, rush: { bestTime: 0, clears: 0 }, ngplus: { clears: {} }, practice: {}, echo: {} });
  assert.deepEqual(m.endless.daily, { date: "", leaderboard: [] });
  assert.deepEqual(m.progress.unlocked, ["1-1", "1-2"], "progress is untouched");
});

test("mode migration sanitises trial entries instead of trusting them", () => {
  const m = migrate({
    version: 3,
    modes: {
      trial: {
        "1-1": { best: 41.2, medal: "gold" },
        "1-2": { best: -5, medal: "gold" },
        "2-1": { best: 30, medal: "platinum" },
        "3-1": "fast",
      },
      rush: { bestTime: 512.5, clears: 2 },
    },
  });
  assert.deepEqual(m.modes.trial["1-1"], { best: 41.2, medal: "gold" });
  assert.equal(m.modes.trial["1-2"], undefined, "a non-positive best is dropped");
  assert.deepEqual(m.modes.trial["2-1"], { best: 30, medal: null }, "an unknown medal becomes none");
  assert.equal(m.modes.trial["3-1"], undefined, "a non-object entry is dropped");
  assert.deepEqual(m.modes.rush, { bestTime: 512.5, clears: 2 });
});

test("recordTrial keeps the best time and the best medal independently", () => {
  const s = new SaveManager(mem());
  let r = s.recordTrial("1-1", 50); // silver band (45 < t <= 60)
  assert.deepEqual([r.medal, r.isBest, r.newMedal], ["silver", true, true]);
  r = s.recordTrial("1-1", 40); // gold
  assert.deepEqual([r.medal, r.isBest, r.newMedal], ["gold", true, true]);
  r = s.recordTrial("1-1", 55); // slower, lower medal: nothing regresses
  assert.deepEqual([r.medal, r.isBest, r.newMedal], ["silver", false, false]);
  assert.deepEqual(s.data.modes.trial["1-1"], { best: 40, medal: "gold" });
  r = s.recordTrial("1-1", 90); // no medal at all still records a first best on a fresh level only
  assert.equal(r.medal, null);
  assert.deepEqual(s.data.modes.trial["1-1"], { best: 40, medal: "gold" });
});

test("recordRush counts clears and keeps the fastest total", () => {
  const s = new SaveManager(mem());
  assert.deepEqual(s.recordRush(300), { isBest: true, clears: 1 });
  assert.deepEqual(s.recordRush(420), { isBest: false, clears: 2 });
  assert.deepEqual(s.recordRush(280), { isBest: true, clears: 3 });
  assert.equal(s.data.modes.rush.bestTime, 280);
});

test("daily board: scores land on their date, stale boards reset, caps hold", () => {
  const s = new SaveManager(mem());
  assert.equal(s.addDailyScore("KAI", 100, 50, "2026-12-06"), 1);
  assert.equal(s.addDailyScore("RIN", 250, 80, "2026-12-06"), 1, "a better score takes the top");
  assert.equal(s.dailyBoard("2026-12-06").length, 2);
  assert.equal(s.dailyBoard("2026-12-06")[0].name, "RIN");
  assert.deepEqual(s.dailyBoard("2026-12-07"), [], "yesterday's board does not leak into today");
  assert.equal(s.isNewDailyBest(300, "2026-12-06"), true);
  assert.equal(s.isNewDailyBest(200, "2026-12-06"), false);
  assert.equal(s.qualifiesDaily(10, "2026-12-06"), true, "a short board accepts any positive score");
  assert.equal(s.addDailyScore("NOVA", 500, 90, "2026-12-07"), 1, "the first score of a new day resets the board");
  assert.equal(s.dailyBoard("2026-12-07").length, 1);
  assert.deepEqual(s.dailyBoard("2026-12-06"), [], "the old day is gone once the board rolls over");
});

/* ------------------------------------------------------------------ scene wiring */

test("rush scene: the carried HP pool replaces the full heal, clamped to the level's max", () => {
  const s = new GameScene({ levelId: "2-3", rush: { index: 1, carried: 60 }, hp: 3 });
  assert.equal(s.player.hp, 3);
  const rich = new GameScene({ levelId: "2-3", rush: { index: 1, carried: 60 }, hp: 999 });
  assert.equal(rich.player.hp, rich.player.maxHp, "the pool can never exceed the fight's own max HP");
  const story = new GameScene({ levelId: "2-3" });
  assert.equal(story.player.hp, story.player.maxHp, "story scenes still start full");
});

test("rush scene: death ends the run with a rushOver message instead of a respawn", () => {
  const s = new GameScene({ levelId: "1-3", rush: { index: 0, carried: 0 } });
  const input = makeInput();
  run(s, input, 0.5);
  s.killPlayer("test");
  run(s, input, 1.6);
  assert.equal(s.phase, "failed", "no respawn in a rush — the pool is the run");
  const over = s.messages.find((m) => m.type === "rushOver");
  assert.ok(over, "the shell is told the rush ended");
  assert.equal(over.beaten, 0);
  assert.ok(over.time > 0);
});

test("story scene: the same death still respawns (rush rule is opt-in)", () => {
  const s = new GameScene({ levelId: "1-3" });
  const input = makeInput();
  run(s, input, 0.5);
  s.killPlayer("test");
  run(s, input, 1.6);
  assert.equal(s.phase, "play");
  assert.ok(!s.messages.some((m) => m.type === "rushOver"));
});

test("trial scene: completion results carry the mode flags for the shell to route", () => {
  const s = new GameScene({ levelId: "1-1", trial: { target: PAR_TIMES["1-1"] } });
  assert.equal(s.trial.target, 45);
  s.complete();
  assert.equal(s.results.trial, true);
  assert.equal(s.results.rush, false);
  const story = new GameScene({ levelId: "1-1" });
  story.complete();
  assert.equal(story.results.trial, false);
  assert.equal(story.results.rush, false);
});

/* -------------------------------------------------- hub & results structure (Round 4, R4-2) */

/*
 * Minimal DOM shim — just enough of `document` for js/ui/dom.js's h()
 * to build a screen tree in Node, so the hub/results structure can be
 * asserted on the real builders instead of on source text.
 */
class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.style = {};
    this.className = "";
    this._text = "";
    this._html = "";
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener(k, fn) {
    (this.listeners[k] ||= []).push(fn);
  }
  appendChild(c) {
    this.children.push(c);
    return c;
  }
  append(...cs) {
    for (const c of cs) this.appendChild(c);
  }
  set textContent(v) {
    this._text = String(v);
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent ?? "").join("");
  }
  set innerHTML(v) {
    this._html = String(v);
    if (v === "") this.children = [];
  }
  get innerHTML() {
    return this._html;
  }
  click() {
    for (const fn of this.listeners.click || []) fn();
  }
}
globalThis.document = {
  createElement: (t) => new FakeEl(t),
  createTextNode: (t) => ({ textContent: String(t) }),
};

function walk(el, out = []) {
  out.push(el);
  for (const c of el.children || []) if (c instanceof FakeEl) walk(c, out);
  return out;
}
const buttonsOf = (root) => walk(root).filter((e) => e.tagName === "BUTTON");
const buttonByLabel = (root, label) => buttonsOf(root).find((b) => b.textContent === label);

function hubGame(storyComplete) {
  const data = defaultSave();
  data.progress.storyComplete = storyComplete;
  const shown = [];
  return {
    shown,
    save: { data },
    show: (n) => shown.push(n),
    startBossRush: () => shown.push("rush"),
  };
}

test("modes hub (story unfinished): Echo Trials and Overdrive are visible but locked, with their conditions", () => {
  const game = hubGame(false);
  const { el } = modesScreen(game);
  const echo = buttonByLabel(el, "ECHO TRIALS — LOCKED");
  assert.ok(echo, "the hub lists an Echo Trials entry before unlock");
  assert.equal(echo.attrs.disabled, "", "the locked Echo entry is disabled");
  assert.equal(echo.listeners.click, undefined, "the locked Echo entry has no click handler — it cannot launch");
  const ng = buttonByLabel(el, "OVERDRIVE — NG+ — LOCKED");
  assert.ok(ng, "the hub lists an Overdrive entry before unlock");
  assert.equal(ng.attrs.disabled, "", "the locked Overdrive entry is disabled");
  assert.equal(ng.listeners.click, undefined, "the locked Overdrive entry has no click handler — it cannot launch");
  assert.equal(buttonByLabel(el, "ECHO TRIALS"), undefined, "no enabled Echo entry exists before unlock");
  assert.equal(buttonByLabel(el, "OVERDRIVE — NG+"), undefined, "no enabled Overdrive entry exists before unlock");
  const text = el.textContent;
  assert.ok(text.includes("Echo Trials unlock when the story is complete."), "the Echo unlock condition is stated on the hub");
  assert.ok(text.includes("Overdrive (NG+) unlocks when the story is complete."), "the Overdrive unlock condition is stated on the hub");
  // Clicking every enabled hub entry never reaches the gated screens.
  for (const b of buttonsOf(el)) if (b.attrs.disabled === undefined) b.click();
  assert.ok(!game.shown.includes("echo") && !game.shown.includes("ngplus"), "no enabled hub entry opens a gated screen");
});

test("modes hub (story complete): Echo Trials and Overdrive are enabled and open their screens", () => {
  const game = hubGame(true);
  const { el } = modesScreen(game);
  const echo = buttonByLabel(el, "ECHO TRIALS");
  assert.ok(echo, "the unlocked hub lists Echo Trials");
  assert.equal(echo.attrs.disabled, undefined, "the unlocked Echo entry is enabled");
  echo.click();
  assert.deepEqual(game.shown, ["echo"], "the Echo entry opens the Trials hub");
  const ng = buttonByLabel(el, "OVERDRIVE — NG+");
  assert.ok(ng, "the unlocked hub lists Overdrive");
  assert.equal(ng.attrs.disabled, undefined, "the unlocked Overdrive entry is enabled");
  ng.click();
  assert.deepEqual(game.shown, ["echo", "ngplus"], "the Overdrive entry opens the NG+ screen");
  assert.equal(buttonByLabel(el, "ECHO TRIALS — LOCKED"), undefined, "no locked Echo entry remains once unlocked");
  assert.equal(buttonByLabel(el, "OVERDRIVE — NG+ — LOCKED"), undefined, "no locked Overdrive entry remains once unlocked");
});

test("modes hub: one Endless door, labelled ENDLESS — the hub no longer promises the daily run", () => {
  const game = hubGame(false);
  const { el } = modesScreen(game);
  const endless = buttonByLabel(el, "ENDLESS");
  assert.ok(endless, "the hub carries an ENDLESS entry");
  assert.equal(endless.attrs.disabled, undefined, "the Endless entry is enabled");
  endless.click();
  assert.deepEqual(game.shown, ["endless"], "the hub entry opens the same endless screen as the main menu");
  assert.ok(!buttonsOf(el).some((b) => b.textContent.includes("DAILY")), "no hub entry is labelled with the daily run");
});

function resultsGame(nextLevelId) {
  const data = defaultSave();
  const calls = [];
  return {
    calls,
    nextLevelId,
    save: { data },
    show: (n) => calls.push(["show", n]),
    startLevel: (id) => calls.push(["startLevel", id]),
  };
}
const RESULTS_R = { levelId: "1-1", rank: "A", time: 50, deaths: 0, kills: 3, crystals: 5, crystalsTotal: 26, chips: [], chipsTotal: 2, damageTaken: 4 };

test("story results: MAIN MENU exit alongside RETRY / STORY MENU / NEXT LEVEL", () => {
  const game = resultsGame("1-2");
  const { el } = resultsScreen(game, RESULTS_R);
  for (const label of ["NEXT LEVEL", "RETRY", "STORY MENU", "MAIN MENU"]) assert.ok(buttonByLabel(el, label), `story results offer ${label}`);
  buttonByLabel(el, "MAIN MENU").click();
  assert.deepEqual(game.calls, [["show", "main"]], "MAIN MENU returns to the main menu");
  buttonByLabel(el, "STORY MENU").click();
  assert.deepEqual(game.calls.at(-1), ["show", "story"], "STORY MENU still returns to the world map");
  buttonByLabel(el, "RETRY").click();
  assert.deepEqual(game.calls.at(-1), ["startLevel", "1-1"], "RETRY still restarts the level");
});

test("story results: MAIN MENU exit is present even on the final level (no NEXT LEVEL)", () => {
  const game = resultsGame(null);
  const { el } = resultsScreen(game, { ...RESULTS_R, levelId: "5-3" });
  assert.equal(buttonByLabel(el, "NEXT LEVEL"), undefined, "the final level has no next");
  assert.ok(buttonByLabel(el, "MAIN MENU"), "MAIN MENU is still offered");
  assert.ok(buttonByLabel(el, "RETRY") && buttonByLabel(el, "STORY MENU"), "the other exits are unchanged");
});
