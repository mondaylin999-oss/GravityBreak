import test from "node:test";
import assert from "node:assert/strict";
import { getLevel } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { TILE } from "../js/config.js";
import { pressureCheck, makeHazards, makeCollapse } from "../tools/boss-bot.mjs";

/*
 * Fix Pass 9: every level with a timed hazard is verified end-to-end with the real
 * hazards live — the search must find a *no-hit* route from spawn to exit (a hit is
 * 1 damage in the game, fatal here), and the winning path is re-verified by replay.
 * Margins are centre distances to the nearest live hazard; chase/lava margins are
 * the gap to the wall / lava surface instead.
 * Fix Pass 10: electric tiles ('x', shared 2.65 s pulse) are live in the same search
 * on the levels that have them (4-1, 4-2, 4-3, 5-2), so the route must cross them
 * while they are off. 4-1 and 5-2 have no other timed hazard and are verified here
 * on the electric tiles alone.
 * Round 5 Slice R5-7: World 6's hazard levels join the battery — 6-2
 * (debris) and 6-3 (electric tiles, its only timed hazard, like 4-1).
 */
const ELECTRIC_LEVELS = new Set(["4-1", "4-2", "4-3", "5-2", "6-3"]);
for (const id of ["1-2", "4-2", "4-3", "3-1", "3-2", "3-3", "4-1", "5-2", "6-2", "6-3"]) {
  test(`pressure check finds a no-hit route through ${id} with the real hazards live`, () => {
    const r = pressureCheck(getLevel(id));
    assert.ok(r.ok, `${id}: ${r.error || "no surviving path"} after ${r.expansions} expansions`);
    assert.ok(r.minMargin === null || r.minMargin > 0, `${id}: margin should be positive, got ${r.minMargin}`);
    if (ELECTRIC_LEVELS.has(id)) {
      assert.ok("electric" in r.perHazard, `${id}: electric tiles should be modelled in the check`);
      assert.ok(
        r.perHazard.electric === null || r.perHazard.electric > 0,
        `${id}: electric margin should be positive or absent, got ${r.perHazard.electric}`
      );
    }
  });
}

test("electric tiles are live in the pressure search: standing on one while it is on kills the segment", () => {
  const def = getLevel("4-3");
  const level = parseLevel(def);
  const hz = makeHazards(def, level.map, 101);
  assert.ok(hz.kind.includes("electric"), "4-3 adapter set should include electric");
  // Tile (139,12) is electric: stand the player on it. (Was (107,12)
  // until Pass 45 inserted the furnace-lift room ahead of G4, shifting
  // G4's conduit tiles +32 — the tile is data, not balance.)
  const tileX = 139 * TILE, tileY = 12 * TILE;
  let dead = false;
  const stub = {
    player: { x: tileX, y: tileY, w: 10, h: 20, cx: tileX + 5, cy: tileY + 10 },
    map: level.map,
    level,
    time: 0,
    camera: { x: 0, y: 0 },
    sfx() {},
    shake() {},
    particles: { spawn() {}, burst() {} },
    projectiles: hz.projectiles,
    killPlayer: () => {
      dead = true;
    },
    damagePlayer: () => {
      dead = true;
      return true;
    },
  };
  stub.time = 0.5; // off phase (1.3 s off)
  hz.update(1 / 60, stub);
  assert.equal(dead, false, "off-phase tile must not hurt");
  stub.time = 2.0; // on phase (1.75–2.65 s of the 2.65 s cycle)
  hz.update(1 / 60, stub);
  assert.equal(dead, true, "live tile must kill the segment");
});

test("pressure check models the electric tiles on 4-3 and 4-2 (Fix Pass 10)", () => {
  // 'x' tiles pulse on the shared 2.65 s timer (1.3 s off, 0.45 s warn,
  // 0.9 s live) and deal 1 damage while live in the game, so a no-hit
  // route must cross them while off/warning. The check only proves that
  // if the electric adapter is actually live: its kind must be listed
  // and a finite, positive closest-live-approach margin reported.
  for (const id of ["4-3", "4-2"]) {
    const r = pressureCheck(getLevel(id));
    assert.ok(r.ok, `${id}: ${r.error || "no surviving path"} after ${r.expansions} expansions`);
    assert.ok(r.kind.split("+").includes("electric"), `${id}: electric tiles are modelled (kind=${r.kind})`);
    assert.ok(typeof r.perHazard.electric === "number" && r.perHazard.electric > 0, `${id}: electric margin should be a positive number, got ${r.perHazard.electric}`);
  }
});

test("pressure check on 4-3 is deterministic with the electric tiles live", () => {
  const def = getLevel("4-3");
  const a = pressureCheck(def);
  const b = pressureCheck(def);
  assert.deepEqual(
    { ok: a.ok, time: a.time, perHazard: a.perHazard, expansions: a.expansions },
    { ok: b.ok, time: b.time, perHazard: b.perHazard, expansions: b.expansions },
    "the electric phase is a pure function of scene time, so the check must replay identically"
  );
});

test("pressure check is deterministic for a debris level (same seed, same route)", () => {
  const def = getLevel("3-1");
  const a = pressureCheck(def);
  const b = pressureCheck(def);
  assert.deepEqual(
    { ok: a.ok, time: a.time, minMargin: a.minMargin, expansions: a.expansions },
    { ok: b.ok, time: b.time, minMargin: b.minMargin, expansions: b.expansions },
    "the seeded debris stream must replay identically"
  );
});

test("pressure check on a debris level also passes on a second seed", () => {
  for (const id of ["3-1", "3-2", "4-3"]) {
    const r = pressureCheck(getLevel(id), { seed: 202 });
    assert.ok(r.ok, `${id} seed 202: ${r.error || "no surviving path"}`);
  }
});

/*
 * Fix Pass 12: collapse tiles are modelled in the pressure search. The model is
 * the game's own Tilemap timing — a touched tile shakes for 0.45 s (still solid),
 * falls, and respawns 2.6 s later — carried per search node (makeCollapse).
 */
test("collapse model: a touched tile shakes 0.45s, falls, and respawns 2.6s later", () => {
  const level = parseLevel(getLevel("3-1"));
  const map = level.map;
  const col = makeCollapse(map);
  assert.ok(col.has, "3-1 has collapse tiles");
  assert.equal(col.tiles.length, 19, "3-1 has 19 collapse tiles");
  const t0 = col.tiles[0];
  const far = { x: 0, y: 0, w: 10, h: 22, cx: 5, cy: 11, g: 1, grounded: false };
  assert.ok(map.isSolid(t0.tx, t0.ty), "untouched tile is solid");
  map.touchCollapse(t0.tx, t0.ty);
  for (let i = 0; i < 18; i++) col.update(1 / 60, far); // 0.30 s of shaking
  assert.ok(map.isSolid(t0.tx, t0.ty), "still solid during the 0.45s shake");
  for (let i = 0; i < 12; i++) col.update(1 / 60, far); // 0.50 s total
  assert.ok(!map.isSolid(t0.tx, t0.ty), "fallen once the shake elapses");
  for (let i = 0; i < 170; i++) col.update(1 / 60, far); // ~2.83 s fallen
  assert.ok(map.isSolid(t0.tx, t0.ty), "respawned after 2.6s unoccupied");
});

test("collapse tiles are live in the pressure search on 1-2 and 3-1 (Fix Pass 12)", () => {
  // The verified route must actually step on collapse tiles (triggered > 0),
  // those tiles must fall behind the player, and the player must leave each
  // stood-on tile before its 0.45 s shake runs out (0 < minMargin <= 0.45).
  for (const [id, tiles] of [["1-2", 11], ["3-1", 19]]) {
    const r = pressureCheck(getLevel(id));
    assert.ok(r.ok, `${id}: ${r.error || "no surviving path"} after ${r.expansions} expansions`);
    assert.ok(r.collapse, `${id}: collapse summary reported`);
    assert.equal(r.collapse.tiles, tiles, `${id}: collapse tile count`);
    assert.ok(r.collapse.triggered > 0, `${id}: route triggers collapse tiles (got ${r.collapse.triggered})`);
    assert.ok(r.collapse.fell > 0, `${id}: tiles fall during the route (got ${r.collapse.fell})`);
    assert.ok(r.collapse.minMargin > 0 && r.collapse.minMargin <= 0.45, `${id}: exit margin within the shake window, got ${r.collapse.minMargin}`);
  }
});
