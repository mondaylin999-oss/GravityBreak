import test from "node:test";
import assert from "node:assert/strict";
import { getLevel, LEVELS } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { T } from "../js/engine/tilemap.js";

// Evolution Pass 8 (Slice 7): set-pieces, challenge vaults, onboarding
// finishes. These tests pin the CONTENT: vault chips exist and scan last
// in their levels (chip ids are positional — a mid-order chip would
// rekey another chip's lore), set-piece tiles/zones are present, and
// terminal texts land on the physical terminals they were written for.

const tiles = (id) => {
  const def = getLevel(id);
  return { def, p: parseLevel(def) };
};
const countTile = (p, t) => {
  let n = 0;
  for (let y = 0; y < p.map.h; y++) for (let x = 0; x < p.map.w; x++) if (p.map.get(x, y) === t) n++;
  return n;
};

test("each world has a challenge-vault chip, scanning last in its level (§4.2)", () => {
  // World 6 (R5-7) joins the pattern: 6-1's only chip is its floor-crate
  // vault chip, so it scans last in its level by construction.
  const vaults = { "1-1": "1-1:chip4", "2-1": "2-1:chip3", "3-1": "3-1:chip2", "4-1": "4-1:chip2", "5-2": "5-2:chip2", "6-1": "6-1:chip0" };
  let total = 0;
  for (const def of LEVELS) total += parseLevel(def).chips.length;
  assert.equal(total, 38, "33 through Pass 8 + 5 World 6 chips (R5-7)");
  for (const [levelId, chipId] of Object.entries(vaults)) {
    const { p } = tiles(levelId);
    const ids = p.chips.map((c) => c.id);
    assert.equal(ids[ids.length - 1], chipId, `${levelId}'s vault chip is its last-scanning chip`);
  }
});

test("set-pieces are in place (§4.1)", () => {
  // W1: the collapsing bridge before 1-1's exit — a run of crumble tiles.
  assert.ok(countTile(tiles("1-1").p, T.COLLAPSE) >= 12, "1-1 bridge is built from crumble tiles");
  // W4: the same over 4-1's first lava lake.
  assert.ok(countTile(tiles("4-1").p, T.COLLAPSE) >= 11, "4-1 lava bridge is built from crumble tiles");
  // W2: 2-1's exit room carries a spike slalom (ceiling + floor spikes in the last room).
  const p21 = tiles("2-1").p;
  assert.ok(countTile(p21, T.SPIKE_DOWN) >= 6 && countTile(p21, T.SPIKE_UP) >= 9, "2-1 flip slalom spikes present");
  // W3: the Spire's mid ledge opens with crumble tiles.
  assert.ok(countTile(tiles("3-3").p, T.COLLAPSE) >= 9, "3-3 crumble ledges present (5 new + the original spans)");
  // W5: 5-1's final room sits in a second anomaly zone.
  const zones = getLevel("5-1").zones;
  assert.equal(zones.filter((z) => z.type === "anomaly").length, 2, "5-1 has anomaly zones in S2 and the S5 finale");
});

test("terminal texts land on the terminals they were written for (§9)", () => {
  const textAt = (id, tx, ty) => {
    const { def, p } = tiles(id);
    const i = p.terminals.findIndex((t) => t.tx === tx && t.ty === ty);
    assert.ok(i >= 0, `${id} has a terminal at ${tx},${ty}`);
    return def.terminals[i];
  };
  // 1-1: the wall-jump lesson is on the room-C ledge; the intro at spawn;
  // the sprint-jump lesson at the edge of room A's first gap (tile 7,
  // pinned by ui.test.mjs); the wide-gap warning before room B's gap.
  assert.match(textAt("1-1", 62, 12), /Walls are your friends/);
  assert.match(textAt("1-1", 3, 13), /You're awake/);
  assert.match(textAt("1-1", 7, 13), /roof breaks right here/);
  assert.match(textAt("1-1", 32, 13), /That gap is wide/);
  // 2-2: zero-g warning before the shaft, phase blocks before the blink
  // platforms, anomaly warning before the anomaly corridor.
  assert.match(textAt("2-2", 4, 15), /Zero-gravity chamber/);
  assert.match(textAt("2-2", 36, 14), /Phase blocks blink/);
  assert.match(textAt("2-2", 100, 14), /gravity anomaly/);
  // 3-1: the grapple lesson sits next to the capsule; all four texts show.
  assert.match(textAt("3-1", 4, 13), /magnetic grapple/);
  assert.equal(getLevel("3-1").terminals.length, tiles("3-1").p.terminals.length, "every 3-1 text has a terminal");
  // 3-2: the gunship warning at the start, "last stretch" at the end.
  assert.match(textAt("3-2", 4, 13), /gunship paints a red line/);
  assert.match(textAt("3-2", 160, 12), /Last stretch/);
  // 5-1: the reversed-well text at the vault room, an intro at spawn, and
  // the zero-g room has a terminal of its own.
  assert.match(textAt("5-1", 98, 11), /reversed well/);
  assert.match(textAt("5-1", 4, 13), /Singularity's heart/);
  assert.match(textAt("5-1", 68, 12), /Zero gravity over a spike pit/);
});

test("2-1 opens the gravity unlock with a no-hazard practice chamber (§9.1)", () => {
  const { def, p } = tiles("2-1");
  assert.equal(p.map.w, 192, "six rooms wide after the chamber insert");
  assert.equal(p.terminals.length, 5, "the chamber has its own teaching terminal");
  assert.match(def.terminals[1], /Practice chamber/);
  // The chamber (global x 32..63) contains no hazards and no enemies.
  for (let y = 0; y < p.map.h; y++)
    for (let x = 32; x < 64; x++) {
      const t = p.map.get(x, y);
      assert.ok(t !== T.SPIKE_UP && t !== T.SPIKE_DOWN && t !== T.LAVA && t !== T.ELECTRIC, `no hazard at ${x},${y}`);
    }
  assert.ok(!p.enemies.some((e) => e.tx >= 32 && e.tx < 64), "no enemies in the chamber");
});
