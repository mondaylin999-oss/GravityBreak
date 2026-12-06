import test from "node:test";
import assert from "node:assert/strict";
import { ALL_ABILITIES, TILE } from "../js/config.js";
import { EndlessGenerator, validateChunk, CHUNK_W, CHUNK_H } from "../js/levels/endless.js";
import { ChaseWall, Debris, Helicopter, RisingLava, ELECTRIC_CYCLE, NGPLUS_HAZARD_FACTOR, electricState, ngPlusHazards, scaledElectricCycle } from "../js/game/hazards.js";
import { GameScene } from "../js/game/scene.js";
import { abilitiesForLevel, getLevel, LEVELS } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { SaveManager, migrate, defaultSave } from "../js/save.js";

/*
 * Evolution Pass 10 — §7.3 NG+ / "Overdrive", §3.4 Endless gravity wells,
 * §4.4 chip-guard remainder. Each section pins the behaviour its item
 * shipped; the balance claims (per-hazard-kind survival at NG+ tempo)
 * rest on the bot batteries recorded in EVOLUTION_PASS_10.md, not on
 * these unit tests.
 */

/* ------------------------------------------------------------------ §7.3 NG+ hazard scaling */

test("ngPlusHazards scales every hazard kind's tempo and nothing else (§7.3)", () => {
  const F = NGPLUS_HAZARD_FACTOR;
  const before = {
    chase: { speed: 92, delay: 2.2, ramp: 0.5, kind: "flame" },
    risingLava: { speed: 11, delay: 3.5 },
    debris: { interval: 1.6 },
    helicopter: { fireInterval: 2.3 },
  };
  const snapshot = JSON.parse(JSON.stringify(before));
  const after = ngPlusHazards(before);
  // Speeds multiply, rates divide, delays (the grace before a hazard
  // starts) and flavour fields are untouched.
  assert.equal(after.chase.speed, 92 * F);
  assert.equal(after.chase.ramp, 0.5 * F);
  assert.equal(after.chase.delay, 2.2);
  assert.equal(after.chase.kind, "flame");
  assert.equal(after.risingLava.speed, 11 * F);
  assert.equal(after.risingLava.delay, 3.5);
  assert.equal(after.debris.interval, 1.6 / F);
  assert.equal(after.helicopter.fireInterval, 2.3 / F);
  // The level def is the story def: scaling never mutates it.
  assert.deepEqual(before, snapshot);
  assert.equal(ngPlusHazards(null), null);
  assert.deepEqual(ngPlusHazards({}), {});
});

test("the electric cycle scales by the same factor (§7.3)", () => {
  const scaled = scaledElectricCycle();
  assert.equal(scaled.off, ELECTRIC_CYCLE.off / NGPLUS_HAZARD_FACTOR);
  assert.equal(scaled.warn, ELECTRIC_CYCLE.warn / NGPLUS_HAZARD_FACTOR);
  assert.equal(scaled.on, ELECTRIC_CYCLE.on / NGPLUS_HAZARD_FACTOR);
  // At 1.1 s the base cycle is still off (off ends at 1.3) but the NG+
  // cycle is already warning (off ends at 1.04); at 1.5 s the base is
  // warning while NG+ is already live (warn ends at 1.40).
  assert.equal(electricState(1.1), "off");
  assert.equal(electricState(1.1, 0, scaled), "warn");
  assert.equal(electricState(1.5), "warn");
  assert.equal(electricState(1.5, 0, scaled), "on");
  // The default cycle argument keeps the story call byte-identical.
  assert.equal(electricState(2.0), electricState(2.0, 0, ELECTRIC_CYCLE));
});

test("an NG+ scene runs the full kit and scaled hazards; a story scene is untouched (§7.3)", () => {
  const story = new GameScene({ levelId: "1-2", seed: 7 });
  assert.equal(story.ngplus, false);
  assert.deepEqual([...story.player.abilities].sort(), [...abilitiesForLevel("1-2")].sort());
  const storyChase = story.hazards.find((h) => h instanceof ChaseWall);
  assert.equal(storyChase.speed, getLevel("1-2").hazards.chase.speed);
  assert.equal(story.electricCycle, ELECTRIC_CYCLE);

  const ng = new GameScene({ levelId: "1-2", seed: 7, ngplus: true });
  assert.equal(ng.ngplus, true);
  for (const a of ALL_ABILITIES) assert.ok(ng.player.abilities.has(a), `NG+ kit has ${a}`);
  const ngChase = ng.hazards.find((h) => h instanceof ChaseWall);
  assert.equal(ngChase.speed, getLevel("1-2").hazards.chase.speed * NGPLUS_HAZARD_FACTOR);
  assert.equal(ngChase.delay, getLevel("1-2").hazards.chase.delay, "the chase grace delay never shrinks");
  assert.equal(ng.electricCycle.off, ELECTRIC_CYCLE.off / NGPLUS_HAZARD_FACTOR);
  // The level def itself was not scaled in place.
  assert.equal(getLevel("1-2").hazards.chase.speed, 92);
});

test("an NG+ scene scales the gunship and debris clocks on 3-2 (§7.3)", () => {
  const ng = new GameScene({ levelId: "3-2", seed: 7, ngplus: true });
  const ship = ng.hazards.find((h) => h instanceof Helicopter);
  const debris = ng.hazards.find((h) => h instanceof Debris);
  assert.equal(ship.fireInterval, getLevel("3-2").hazards.helicopter.fireInterval / NGPLUS_HAZARD_FACTOR);
  assert.equal(debris.interval, getLevel("3-2").hazards.debris.interval / NGPLUS_HAZARD_FACTOR);
  const lava = new GameScene({ levelId: "4-2", seed: 7, ngplus: true }).hazards.find((h) => h instanceof RisingLava);
  assert.equal(lava.speed, getLevel("4-2").hazards.risingLava.speed * NGPLUS_HAZARD_FACTOR);
});

test("NG+ unlock is storyComplete, and clears persist inside schema v3 (§7.3)", () => {
  // Defaults carry the (empty) NG+ table; an older v3 save without the
  // block gains it through migrate, and junk entries are dropped.
  assert.deepEqual(defaultSave().modes.ngplus, { clears: {} });
  const old = defaultSave();
  delete old.modes.ngplus;
  assert.deepEqual(migrate(old).modes.ngplus, { clears: {} });
  const junk = defaultSave();
  junk.modes.ngplus = { clears: { "1-2": 2, "9-9": -1, "2-1": "many", "3-1": 1.9 } };
  assert.deepEqual(migrate(junk).modes.ngplus.clears, { "1-2": 2, "3-1": 1 });

  const m = new Map();
  const store = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  const s = new SaveManager(store);
  const first = s.recordNgPlus("1-2");
  assert.deepEqual(first, { clears: 1, total: 1, firstClear: true });
  const again = s.recordNgPlus("1-2");
  assert.deepEqual(again, { clears: 2, total: 2, firstClear: false });
  s.recordNgPlus("5-3");
  // A fresh manager over the same storage reads the clears back.
  const reread = new SaveManager(store);
  assert.deepEqual(reread.data.modes.ngplus.clears, { "1-2": 2, "5-3": 1 });
  // NG+ records never touch story bookkeeping.
  assert.deepEqual(reread.data.progress.completed, {});
});

/* ------------------------------------------------------------------ §3.4 Endless gravity wells */

test("the Endless generator deals gravity wells into late chunks (§3.4)", () => {
  for (const seed of [42, 7, 1234]) {
    const g = new EndlessGenerator(seed);
    let wellfields = 0;
    for (let i = 0; i < 120; i++) {
      const c = g.next();
      assert.ok(validateChunk(c.rows), `seed ${seed} chunk ${i} (${c.pattern}) validates`);
      if (c.pattern !== "wellfield") {
        assert.deepEqual(c.zones, [], `seed ${seed} chunk ${i}: only wellfields carry zones`);
        continue;
      }
      wellfields++;
      assert.ok(i >= 18, "wells are late-run content (difficulty gate 0.45)");
      assert.equal(c.zones.length, 1);
      const z = c.zones[0];
      assert.equal(z.type, "well");
      assert.ok(z.x >= 0 && z.x + z.w <= CHUNK_W && z.y >= 0 && z.y + z.h <= CHUNK_H, "well zone sits inside the chunk");
    }
    assert.ok(wellfields > 0, `seed ${seed} dealt at least one wellfield in 120 chunks`);
  }
  // Zones are part of the seeded stream: same seed, same wells.
  const a = new EndlessGenerator(99);
  const b = new EndlessGenerator(99);
  for (let i = 0; i < 60; i++) assert.deepEqual(a.next().zones, b.next().zones);
});

test("an Endless scene threads chunk wells into its zone list in world pixels (§3.4)", () => {
  const s = new GameScene({ mode: "endless", seed: 42 });
  assert.deepEqual(s.level.zones, [], "the opening chunks carry no wells");
  for (let i = 0; i < 200 && !s.level.zones.length; i++) s.appendChunk();
  assert.equal(s.level.zones.length, 1, "a wellfield chunk landed within 200 chunks");
  const z = s.level.zones[0];
  assert.equal(z.type, "well");
  assert.equal(z.px, z.x * TILE);
  assert.equal(z.py, z.y * TILE);
  assert.equal(z.pw, z.w * TILE);
  assert.equal(z.ph, z.h * TILE);
  // The world the player simulates against resolves the well at its centre.
  assert.equal(s.world.zoneAt(z.px + z.pw / 2, z.py + z.ph / 2), z);
});

/* ------------------------------------------------------------------ §4.4 chip guards */

test("every platform chip that can hold guards has them; the census is unchanged (§4.4)", () => {
  // Chips whose platform is at least 5 wide get the B.*.B guard pattern
  // (Pass 8's three + Pass 10's four). The rest are floating, on 3-wide
  // platforms, inside vaults, or over hazards — EVOLUTION_PASS_10.md
  // documents each one; guards there would need new geometry, not crates.
  const GUARDED = ["1-1:chip3", "4-1:chip1", "5-2:chip0", "2-2:chip0", "4-3:chip0", "4-3:chip1", "5-2:chip1"];
  let total = 0;
  for (const def of LEVELS) {
    const lvl = parseLevel(def);
    total += lvl.chips.length;
    for (const c of lvl.chips) {
      if (!GUARDED.includes(c.id)) continue;
      assert.equal(def.rows[c.ty][c.tx], "*", `${c.id} is the chip`);
      assert.equal(def.rows[c.ty][c.tx - 2], "B", `${c.id} left guard crate`);
      assert.equal(def.rows[c.ty][c.tx + 2], "B", `${c.id} right guard crate`);
      assert.equal(def.rows[c.ty + 1][c.tx - 2], "#", `${c.id} left crate stands on the platform`);
      assert.equal(def.rows[c.ty + 1][c.tx + 2], "#", `${c.id} right crate stands on the platform`);
    }
  }
  assert.equal(total, 33, "chip census unchanged (guards are crates, not chips)");
});
