import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ASSIST_SPEEDS, ASSIST_HEARTS, defaultAssist, sanitizeAssist, assistActive } from "../js/assist.js";
import { SaveManager, migrate, defaultSave } from "../js/save.js";
import { GameScene, maxHpForLevel } from "../js/game/scene.js";
import { Player } from "../js/entities/player.js";
import { ALL_ABILITIES, TILE } from "../js/config.js";
import { worldFrom, makeInput, step } from "./helpers.mjs";

function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

/* ---------------------------------------------------------- sanitising */

test("assist defaults are all-off and inactive", () => {
  assert.deepEqual(defaultAssist(), { speed: 1, hearts: 0, flips: false, invincible: false });
  assert.equal(assistActive(defaultAssist()), false);
  assert.equal(assistActive(null), false);
  assert.equal(assistActive(undefined), false);
});

test("sanitizeAssist keeps legal values and clamps everything else to the closed sets", () => {
  assert.deepEqual(sanitizeAssist({ speed: 0.85, hearts: 4, flips: true, invincible: true }), { speed: 0.85, hearts: 4, flips: true, invincible: true });
  assert.deepEqual(sanitizeAssist({ speed: 0.7, hearts: 2 }), { speed: 0.7, hearts: 2, flips: false, invincible: false });
  // Off-set values fall back per-field, never to a smuggled middle ground.
  assert.deepEqual(sanitizeAssist({ speed: 0.5, hearts: 99, flips: 1, invincible: "yes" }), defaultAssist());
  assert.deepEqual(sanitizeAssist({ speed: 2, hearts: 3, flips: "true", invincible: {} }), defaultAssist());
  assert.deepEqual(sanitizeAssist(null), defaultAssist());
  assert.deepEqual(sanitizeAssist("fast"), defaultAssist());
  for (const s of ASSIST_SPEEDS) assert.equal(sanitizeAssist({ speed: s }).speed, s);
  for (const h of ASSIST_HEARTS) assert.equal(sanitizeAssist({ hearts: h }).hearts, h);
});

test("assistActive fires on any single lever", () => {
  assert.equal(assistActive({ speed: 0.7, hearts: 0, flips: false, invincible: false }), true);
  assert.equal(assistActive({ speed: 1, hearts: 2, flips: false, invincible: false }), true);
  assert.equal(assistActive({ speed: 1, hearts: 0, flips: true, invincible: false }), true);
  assert.equal(assistActive({ speed: 1, hearts: 0, flips: false, invincible: true }), true);
});

/* ------------------------------------------------------------- save side */

test("saves carry assist settings: defaults on fresh saves, migration gains and sanitises", () => {
  assert.deepEqual(defaultSave().settings.assist, defaultAssist());
  // A v3 save written before assist existed gains the defaults.
  const old = defaultSave();
  delete old.settings.assist;
  assert.deepEqual(migrate(old).settings.assist, defaultAssist());
  // A hand-edited block is clamped to the closed sets; a legal one survives.
  const junk = defaultSave();
  junk.settings.assist = { speed: 0.25, hearts: 100, flips: 1, invincible: true };
  assert.deepEqual(migrate(junk).settings.assist, { speed: 1, hearts: 0, flips: false, invincible: true });
  const legal = defaultSave();
  legal.settings.assist = { speed: 0.85, hearts: 2, flips: true, invincible: false };
  assert.deepEqual(migrate(legal).settings.assist, legal.settings.assist);
});

const PERFECT = { levelId: "1-1", time: 10, rank: "S", crystals: 10, crystalsTotal: 10, chips: ["1-1:chip0"], chipsTotal: 1, deaths: 0, kills: 0, damageTaken: 0 };

test("completeLevel: an assisted run completes and unlocks but earns no mastery and no stamp", () => {
  const s = new SaveManager(mem());
  const rec = s.completeLevel({ ...PERFECT, assist: true }, "1-2");
  assert.deepEqual(rec.newMastery, []);
  assert.equal(rec.stampEarned, false);
  assert.deepEqual(s.data.meta.stamps, []);
  // The completion itself fully records: unlock, chips, stored entry.
  assert.ok(s.data.progress.unlocked.includes("1-2"));
  assert.ok(s.data.progress.chips.includes("1-1:chip0"));
  const entry = s.data.progress.completed["1-1"];
  assert.ok(entry, "assisted completion still writes a completed entry");
  assert.deepEqual(entry.mastery, []);
  // Nothing was burned: a later unassisted run earns everything.
  const rec2 = s.completeLevel({ ...PERFECT }, "1-2");
  assert.ok(rec2.newMastery.length >= 4, `unassisted run earns its mastery, got ${rec2.newMastery}`);
  assert.equal(rec2.stampEarned, true);
  assert.deepEqual(s.data.meta.stamps, ["1-1"]);
});

test("completeLevel: unassisted control still earns mastery and the stamp", () => {
  const s = new SaveManager(mem());
  const rec = s.completeLevel({ ...PERFECT }, "1-2");
  assert.ok(rec.newMastery.includes("untouched") && rec.newMastery.includes("flawless"));
  assert.equal(rec.stampEarned, true);
});

/* ------------------------------------------------------------ scene side */

test("scene without assist is the baseline scene (assist null, base HP)", () => {
  const s = new GameScene({ levelId: "1-1" });
  assert.equal(s.assist, null);
  assert.equal(s.maxHp, maxHpForLevel("1-1"));
  assert.equal(s.player.maxHp, s.maxHp);
  assert.equal(s.player.hp, s.maxHp);
  assert.equal(s.player.freeFlips, false);
  assert.equal(s.player.assistShield, false);
  // An all-default assist block collapses to the same baseline.
  const s2 = new GameScene({ levelId: "1-1", assist: defaultAssist() });
  assert.equal(s2.assist, null);
  assert.equal(s2.maxHp, maxHpForLevel("1-1"));
});

test("assist hearts raise scene and player max HP (checkpoints follow via p.maxHp)", () => {
  const s = new GameScene({ levelId: "1-1", assist: { hearts: 2 } });
  assert.equal(s.maxHp, maxHpForLevel("1-1") + 2);
  assert.equal(s.player.maxHp, s.maxHp);
  assert.equal(s.player.hp, s.maxHp);
  const s4 = new GameScene({ levelId: "1-1", assist: { hearts: 4 } });
  assert.equal(s4.player.hp, maxHpForLevel("1-1") + 4);
});

test("assist shield: damage never lands, hazard warp still rescues, lava cannot kill", () => {
  const s = new GameScene({ levelId: "1-1", assist: { invincible: true } });
  const hp0 = s.player.hp;
  assert.equal(s.damagePlayer(1, null), false);
  assert.equal(s.player.hp, hp0);
  assert.equal(s.stats.damageTaken, 0);
  s.hazardReturn("spike");
  assert.equal(s.player.dead, false);
  assert.equal(s.player.hp, hp0);
  s.killPlayer("lava");
  assert.equal(s.player.dead, false);
  assert.equal(s.phase, "play");
  // Control: the same hits land on an unassisted scene.
  const c = new GameScene({ levelId: "1-1" });
  assert.equal(c.damagePlayer(1, null), true);
  assert.equal(c.player.hp, hp0 - 1);
});

test("assist scene reports results.assist; unassisted reports false", () => {
  const a = new GameScene({ levelId: "1-1", assist: { speed: 0.85 } });
  a.complete();
  assert.equal(a.results.assist, true);
  const u = new GameScene({ levelId: "1-1" });
  u.complete();
  assert.equal(u.results.assist, false);
});

/* ----------------------------------------------------------- player side */

const TALL_ROOM = [
  "##############################",
  ...Array.from({ length: 22 }, () => "#............................#"),
  "##############################",
];

test("free flips: a second mid-air flip is allowed and the budget is never spent", () => {
  const w = worldFrom(TALL_ROOM);
  const dt = 1 / 120;
  const p = new Player(15 * TILE, 12 * TILE, ALL_ABILITIES);
  p.freeFlips = true;
  const input = makeInput();
  input.tap("gravity");
  p.update(dt, input, w);
  input.endFrame();
  assert.equal(p.gravDir, -1, "first flip lands");
  assert.equal(p.flipsLeft, 1, "budget untouched under free flips");
  step(p, makeInput(), w, 0.3); // ride out the flip cooldown, still airborne
  assert.equal(p.grounded, false);
  const input2 = makeInput();
  input2.tap("gravity");
  p.update(dt, input2, w);
  input2.endFrame();
  assert.equal(p.gravDir, 1, "second mid-air flip lands under free flips");
});

test("control: without free flips the second mid-air flip is denied", () => {
  const w = worldFrom(TALL_ROOM);
  const dt = 1 / 120;
  const p = new Player(15 * TILE, 12 * TILE, ALL_ABILITIES);
  const input = makeInput();
  input.tap("gravity");
  p.update(dt, input, w);
  input.endFrame();
  assert.equal(p.gravDir, -1);
  assert.equal(p.flipsLeft, 0);
  step(p, makeInput(), w, 0.3);
  const input2 = makeInput();
  input2.tap("gravity");
  p.update(dt, input2, w);
  input2.endFrame();
  assert.equal(p.gravDir, -1, "second flip denied: still on ceiling gravity");
  assert.ok(p.events.some((e) => e.name === "flipDenied"), "the denial is cued");
});

test("assist shield on the player blocks takeDamage outright (incl. the gravity-pulse path)", () => {
  const p = new Player(48, 20, ALL_ABILITIES);
  p.assistShield = true;
  assert.equal(p.takeDamage(1, null), false);
  assert.equal(p.hp, p.maxHp);
  assert.equal(p.dead, false);
});

/* ------------------------------------------------------------ shell wiring */

test("shell wiring: only the story scene construction passes assist", () => {
  const src = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.equal((src.match(/assist: this\.save\.data\.settings\.assist/g) || []).length, 1);
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  for (const label of ["Game speed", "Extra hearts", "Gravity flips", "NO DAMAGE", "ASSISTED RUN"]) assert.ok(screens.includes(label), `settings/results UI carries "${label}"`);
});
