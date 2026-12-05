import test from "node:test";
import assert from "node:assert/strict";
import { createRng } from "../js/engine/rng.js";
import { MechBoss, WardenBoss, CoreBoss } from "../js/game/bosses.js";
import { Debris } from "../js/game/hazards.js";
import { GameScene } from "../js/game/scene.js";

/*
 * Fix Pass 6 (AUDIT B5): gameplay-affecting randomness draws from the
 * scene's seeded RNG stream, so the same seed replays the same boss /
 * hazard behaviour and a different seed changes it.
 */

function fakeScene() {
  return {
    player: { x: 230, y: 120, cx: 240, cy: 135, vx: 0, dead: false, g: 1, gravDir: 1 },
    particles: { burst() {}, spawn() {} },
    projectiles: { spawn() {} },
    sfx() {},
    shake() {},
    flashScreen() {},
    slowMotion() {},
    forcePlayerGravity() {},
    onBossDefeated() {},
    externalForce: null,
  };
}

const ARENA = { w: 480, h: 270, floorY: 240 };
const DT = 1 / 120;

function missileXs(seed) {
  const boss = new MechBoss(ARENA, createRng(seed));
  boss.phase = 2;
  boss.setState("missiles");
  boss.update(DT, fakeScene());
  return boss.missiles.map((m) => m.x);
}

function teleportSpot(seed) {
  const boss = new WardenBoss(ARENA, createRng(seed));
  boss.setState("teleportOut");
  boss.stateTime = 0.5;
  boss.update(DT, fakeScene());
  return boss.next;
}

function pillarCols(seed) {
  const boss = new CoreBoss(ARENA, createRng(seed));
  boss.setState("pillars");
  boss.update(DT, fakeScene());
  return [...boss.pillars];
}

function debrisSpawns(seed) {
  const map = { h: 20, pixelHeight: 320, isSolid: (tx, ty) => ty >= 15 };
  const scene = { ...fakeScene(), camera: { x: 0, y: 0 }, map, time: 0, sfx() {}, damagePlayer() {}, killPlayer() {} };
  scene.player = { x: 190, y: 100, cx: 200, cy: 110, vx: 30, dead: false };
  const d = new Debris({ interval: 2 }, createRng(seed));
  const out = [];
  for (let i = 0; i < 6; i++) {
    d.timer = 0;
    d.update(DT, scene);
    const item = d.items[d.items.length - 1];
    out.push({ timer: d.timer, x: item.x, spin: item.spin });
  }
  return out;
}

test("RNG state can be snapshotted and restored (Fix Pass 9)", () => {
  const rng = createRng(77);
  rng.next();
  rng.next();
  rng.next();
  const saved = rng.getState();
  const second = [rng.next(), rng.next(), rng.next()];
  rng.setState(saved);
  assert.deepEqual([rng.next(), rng.next(), rng.next()], second, "restoring replays the same draws");
  rng.setState(saved);
  assert.deepEqual([rng.next(), rng.next()], [second[0], second[1]]);
  // State 0 is normalised, not a stuck stream.
  const zero = createRng(5);
  zero.setState(0);
  assert.notEqual(zero.next(), zero.next());
});

test("boss missile placement is reproducible from a seed", () => {
  assert.deepEqual(missileXs(42), missileXs(42));
  assert.notDeepEqual(missileXs(42), missileXs(1337));
});

test("warden teleport pick is reproducible from a seed", () => {
  assert.deepEqual(teleportSpot(7), teleportSpot(7));
  const picks = new Set([7, 8, 9, 10, 11, 12].map((s) => JSON.stringify(teleportSpot(s))));
  assert.ok(picks.size > 1, "different seeds should not all pick the same teleport spot");
});

test("core pillar picks are reproducible from a seed", () => {
  assert.deepEqual(pillarCols(99), pillarCols(99));
  assert.notDeepEqual(pillarCols(99), pillarCols(100));
});

test("debris spawn timing/position is reproducible from a seed", () => {
  assert.deepEqual(debrisSpawns(5), debrisSpawns(5));
  assert.notDeepEqual(debrisSpawns(5), debrisSpawns(6));
});

test("scene exposes a per-attempt seed and a seeded RNG stream", () => {
  const a = new GameScene({ levelId: "1-1", seed: 1234 });
  const b = new GameScene({ levelId: "1-1", seed: 1234 });
  const c = new GameScene({ levelId: "1-1", seed: 987 });
  assert.equal(a.seed, 1234);
  assert.deepEqual(
    [a.rng.next(), a.rng.next(), a.rng.next()],
    [b.rng.next(), b.rng.next(), b.rng.next()],
    "two scenes with the same seed produce the same stream"
  );
  assert.notEqual(c.rng.next(), a.rng.next());
  // Enemy phase offsets come from the stream: same seed, same offsets.
  assert.deepEqual(
    a.enemies.map((e) => e.t),
    b.enemies.map((e) => e.t)
  );
});
