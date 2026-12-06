import test from "node:test";
import assert from "node:assert/strict";
import { SaveManager } from "../js/save.js";
import { CACHE_ITEMS, CACHE_SLOTS, CHIP_LORE, PAR_TIMES, itemById, defaultItemFor, masteryFor, masteryApplies, masteryTotal } from "../js/meta.js";
import { LEVELS } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";

function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

const run = (over = {}) => ({ levelId: "1-1", time: 30, rank: "A", crystals: 19, crystalsTotal: 19, chips: ["1-1:chip0", "1-1:chip1", "1-1:chip2", "1-1:chip3"], chipsTotal: 4, deaths: 0, damageTaken: 0, kills: 5, ...over });

/* ------------------------------------------------------------------ catalog */

test("cache catalog: unique ids, one free default per slot, sane costs", () => {
  const ids = CACHE_ITEMS.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length, "item ids are unique");
  for (const slot of CACHE_SLOTS) {
    const items = CACHE_ITEMS.filter((i) => i.slot === slot);
    assert.ok(items.length >= 2, `${slot} offers a choice`);
    assert.equal(items.filter((i) => i.cost === 0).length, 1, `${slot} has exactly one free default`);
    assert.equal(defaultItemFor(slot).slot, slot);
    for (const i of items) {
      assert.ok(i.id.startsWith(slot + ":"), "id is namespaced by slot");
      assert.ok(Number.isInteger(i.cost) && i.cost >= 0, "costs are non-negative integers");
      assert.ok(i.def && typeof i.def === "object", "every item carries a renderer def");
    }
  }
});

test("par times cover every level and are positive", () => {
  for (const def of LEVELS) {
    assert.ok(PAR_TIMES[def.id] > 0, `par time for ${def.id}`);
  }
  assert.equal(Object.keys(PAR_TIMES).length, LEVELS.length);
});

test("chip lore covers exactly the chips the levels contain", () => {
  const ids = [];
  for (const def of LEVELS) for (const c of parseLevel(def).chips) ids.push(c.id);
  assert.equal(ids.length, 33, "the game ships 33 data chips (28 route chips + 5 challenge-vault chips, Evolution Pass 8)");
  assert.deepEqual(Object.keys(CHIP_LORE).sort(), ids.sort(), "every chip decrypts a lore fragment, and no fragment is orphaned");
  for (const lore of Object.values(CHIP_LORE)) {
    assert.ok(lore.title.length > 0 && lore.text.length > 20, "fragments have a title and real text");
  }
});

/* ------------------------------------------------------------------ mastery */

test("masteryFor grades a perfect run with every goal", () => {
  assert.deepEqual(masteryFor(run()).sort(), ["chips", "crystals", "flawless", "speed", "untouched"]);
});

test("masteryFor withholds goals the run did not earn", () => {
  assert.deepEqual(masteryFor(run({ damageTaken: 2 })).includes("untouched"), false);
  assert.deepEqual(masteryFor(run({ deaths: 1 })).includes("flawless"), false);
  assert.deepEqual(masteryFor(run({ time: PAR_TIMES["1-1"] + 1 })).includes("speed"), false);
  assert.ok(masteryFor(run({ time: PAR_TIMES["1-1"] })).includes("speed"), "exactly par still counts");
  assert.deepEqual(masteryFor(run({ crystals: 18 })).includes("crystals"), false);
  assert.deepEqual(masteryFor(run({ chips: ["1-1:chip0"] })).includes("chips"), false);
  // a missing damageTaken (older results shape) must not read as "no damage"
  const legacy = run();
  delete legacy.damageTaken;
  assert.equal(masteryFor(legacy).includes("untouched"), false);
});

test("boss levels skip the collection goals entirely", () => {
  const boss = run({ levelId: "1-3", crystals: 0, crystalsTotal: 0, chips: [], chipsTotal: 0, time: 90 });
  assert.deepEqual(masteryFor(boss).sort(), ["flawless", "speed", "untouched"]);
  assert.equal(masteryApplies("crystals", boss), false);
  assert.equal(masteryTotal(0, 0), 3);
  assert.equal(masteryTotal(19, 4), 5);
});

/* ------------------------------------------------------------------ economy */

function richSave(crystals = 200) {
  const s = new SaveManager(mem());
  s.completeLevel(run({ crystals, rank: "B" }), "1-2");
  return s;
}

test("crystal balance is lifetime earnings minus Cache spending", () => {
  const s = richSave(200);
  assert.equal(s.crystalBalance(), 200);
  assert.deepEqual(s.buyItem("palette:solar"), { ok: true });
  assert.equal(s.crystalBalance(), 200 - itemById("palette:solar").cost);
  assert.equal(s.data.stats.crystals, 200, "lifetime earnings are never rewritten by spending");
});

test("buying equips the item; defaults are owned for free", () => {
  const s = richSave();
  assert.ok(s.owns("palette:default"));
  s.buyItem("trail:ember");
  assert.equal(s.data.meta.equipped.trail, "trail:ember", "a purchase equips itself");
  assert.ok(s.equipItem("trail:default"), "re-equipping the free default works");
  assert.equal(s.data.meta.equipped.trail, "trail:default");
});

test("the Cache refuses unknown, owned and unaffordable items", () => {
  const s = new SaveManager(mem());
  assert.deepEqual(s.buyItem("palette:nope"), { ok: false, reason: "unknown" });
  assert.deepEqual(s.buyItem("palette:solar"), { ok: false, reason: "funds" });
  assert.equal(s.equipItem("palette:solar"), false, "cannot equip what you do not own");
  const rich = richSave();
  rich.buyItem("hud:amber");
  assert.deepEqual(rich.buyItem("hud:amber"), { ok: false, reason: "owned" });
  assert.equal(rich.data.meta.spent, itemById("hud:amber").cost, "a refused re-buy does not charge twice");
});

test("purchases and equipment persist across save/load", () => {
  const st = mem();
  const s = new SaveManager(st);
  s.completeLevel(run({ crystals: 100, rank: "B" }), "1-2");
  s.buyItem("palette:venom");
  const again = new SaveManager(st);
  assert.ok(again.owns("palette:venom"));
  assert.equal(again.equippedItem("palette").id, "palette:venom");
  assert.equal(again.crystalBalance(), 100 - itemById("palette:venom").cost);
});

/* ------------------------------------------------------- mastery + stamps */

test("completeLevel unions mastery across runs and reports only the new goals", () => {
  const s = new SaveManager(mem());
  const first = s.completeLevel(run({ crystals: 3, chips: [] }), "1-2"); // clean + fast, poor collection
  assert.deepEqual(first.newMastery.sort(), ["flawless", "speed", "untouched"]);
  const second = s.completeLevel(run({ deaths: 2, damageTaken: 4, time: 999 }), "1-2"); // sloppy but complete collection
  assert.deepEqual(second.newMastery.sort(), ["chips", "crystals"]);
  assert.deepEqual(s.data.progress.completed["1-1"].mastery.sort(), ["chips", "crystals", "flawless", "speed", "untouched"]);
  const third = s.completeLevel(run(), "1-2");
  assert.deepEqual(third.newMastery, [], "nothing is reported new twice");
});

test("the first S on a level earns its stamp exactly once (Pass 5, §5.2)", () => {
  const s = new SaveManager(mem());
  assert.equal(s.completeLevel(run({ rank: "A" }), "1-2").stampEarned, false);
  assert.equal(s.completeLevel(run({ rank: "S" }), "1-2").stampEarned, true);
  assert.deepEqual(s.data.meta.stamps, ["1-1"]);
  assert.equal(s.completeLevel(run({ rank: "S" }), "1-2").stampEarned, false, "the stamp is a one-time reward");
  assert.equal(s.completeLevel(run({ rank: "C" }), "1-2").stampEarned, false, "a later low rank never removes it");
  assert.deepEqual(s.data.meta.stamps, ["1-1"]);
});

test("reset clears the Cache along with the progress it was bought from", () => {
  const s = richSave();
  s.buyItem("palette:solar");
  s.reset();
  assert.deepEqual(s.data.meta.owned, []);
  assert.equal(s.data.meta.spent, 0);
  assert.equal(s.crystalBalance(), 0);
});
