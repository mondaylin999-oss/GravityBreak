import test from "node:test";
import assert from "node:assert/strict";
import { GameScene, maxHpForLevel } from "../js/game/scene.js";
import { ALL_ABILITIES, CINE } from "../js/config.js";
import { createEnemy } from "../js/game/enemies.js";
import { T } from "../js/engine/tilemap.js";
import { TILE } from "../js/config.js";
import { makeInput } from "./helpers.mjs";
import { MechBoss, WardenBoss, CoreBoss } from "../js/game/bosses.js";

const DT = 1 / 120;
function run(scene, input, seconds, each) {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    if (each) each(i);
    scene.update(DT, input);
    input.endFrame();
    scene.sfxQueue.length = 0;
  }
}

test("story scene loads every level and simulates a few seconds without errors", () => {
  for (const id of ["1-1", "1-2", "1-3", "2-1", "2-2", "2-3", "3-1", "3-2", "3-3", "4-1", "4-2", "4-3", "5-1", "5-2", "5-3"]) {
    const s = new GameScene({ levelId: id });
    const input = makeInput();
    input.hold("right");
    run(s, input, 3);
    assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.camera.x), id);
  }
});

test("player lands on the floor at spawn and walks right", () => {
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  run(s, input, 0.6);
  assert.ok(s.player.grounded);
  const x0 = s.player.x;
  input.hold("right");
  run(s, input, 0.5);
  assert.ok(s.player.x > x0 + 30);
});

test("crystals are collected on touch and add to stats", () => {
  const s = new GameScene({ levelId: "1-1" });
  const c = s.crystals[0];
  s.player.x = c.x - 2;
  s.player.y = c.y - 6;
  s.pickups();
  assert.ok(c.taken);
  assert.equal(s.stats.crystals, 1);
});

test("checkpoint activates, heals and becomes the respawn point; death respawns there", () => {
  const s = new GameScene({ levelId: "1-1" });
  const k = s.checkpoints[0];
  s.player.hp = 2;
  s.player.x = k.x + 2;
  s.player.y = k.y + 8;
  s.pickups();
  assert.ok(k.active);
  assert.equal(s.player.hp, s.player.maxHp);
  s.killPlayer("test");
  const input = makeInput();
  run(s, input, 1.6);
  assert.equal(s.phase, "play");
  assert.equal(s.stats.deaths, 1);
  assert.ok(Math.abs(s.player.x - (k.x + 3)) < 40);
});

test("spikes cost 1 HP and return the player to safe ground", () => {
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  run(s, input, 0.5);
  const safe = { ...s.safe };
  const hp = s.player.hp;
  // drop a spike tile onto the player
  const tx = Math.floor(s.player.cx / TILE);
  const ty = Math.floor(s.player.cy / TILE);
  s.map.set(tx, ty, T.SPIKE_UP);
  s.tileHazards();
  assert.equal(s.player.hp, hp - 1);
  assert.equal(s.player.x, safe.x);
  s.map.set(tx, ty, T.EMPTY);
});

test("lava kills; falling out of the world costs 1 HP", () => {
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  run(s, input, 0.3);
  s.player.y = s.map.h * TILE + 100;
  s.outOfBounds();
  assert.equal(s.player.hp, s.player.maxHp - 1);
  const tx = Math.floor(s.player.cx / TILE);
  const ty = Math.floor(s.player.cy / TILE);
  s.map.set(tx, ty, T.LAVA);
  s.tileHazards();
  assert.ok(s.player.dead);
});

test("walking the map's outer shell is out of bounds, whatever gravity says (Evolution 2)", () => {
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  run(s, input, 0.3);
  const H = s.map.h * TILE;
  const p = s.player;
  const safeBefore = { ...s.safe };

  // Under-slab walk: flipped, grounded, feet plane on the map's bottom edge.
  p.g = -1;
  p.gravDir = -1;
  p.grounded = true;
  p.y = H;
  assert.equal(s.onExteriorFace(), true, "under-slab stand is exterior");
  // The shell must never be recorded as safe ground (the warp target).
  s.trackSafeGround();
  assert.deepEqual({ x: s.safe.x, y: s.safe.y, g: s.safe.g }, safeBefore, "exterior not recorded as safe");
  s.outOfBounds();
  assert.equal(p.hp, p.maxHp - 1, "under-slab walk costs 1 HP");
  assert.ok(p.y < H, "warped back inside the map");

  // Same for standing on top of the map's top row from outside.
  const hp = p.hp;
  p.g = 1;
  p.gravDir = 1;
  p.grounded = true;
  p.y = -p.h; // feet plane at y=0, the top face of row 0
  s.outOfBounds();
  assert.equal(p.hp, hp - 1, "top-shell stand costs 1 HP");

  // Controls: legitimate in-map ceiling/floor stands near the edges are fine.
  p.g = -1;
  p.grounded = true;
  p.y = H - TILE; // hanging from a ceiling one tile above the bottom edge
  assert.equal(s.onExteriorFace(), false, "in-map ceiling stand is interior");
  s.outOfBounds();
  assert.equal(p.hp, hp - 1, "in-map ceiling stand untouched");
  p.g = 1;
  p.y = TILE - p.h; // standing on a floor whose top face is one tile down
  s.outOfBounds();
  assert.equal(p.hp, hp - 1, "in-map floor stand untouched");
});

test("melee kills enemies and breaks crates", () => {
  const s = new GameScene({ levelId: "1-1" });
  const e = s.enemies[0];
  const input = makeInput();
  for (let i = 0; i < 6 && !e.dead; i++) {
    s.player.x = e.x - 12;
    s.player.y = e.y - 4;
    s.player.facing = 1;
    s.player.meleeCooldown = 0;
    input.tap("melee");
    run(s, input, 0.3);
  }
  assert.ok(e.dead);
  assert.ok(s.stats.kills >= 1);
  // breakable tile
  s.map.set(5, 5, T.BREAKABLE);
  assert.ok(s.breakTileAt(5, 5));
  assert.equal(s.map.get(5, 5), T.EMPTY);
});

test("upgrade capsule grants its ability", () => {
  const s = new GameScene({ levelId: "1-1" });
  const u = s.upgrades[0];
  assert.ok(!s.player.has("doubleJump"));
  s.player.x = u.x;
  s.player.y = u.y - 4;
  s.pickups();
  assert.ok(s.player.has("doubleJump"));
  assert.ok(s.messages.some((m) => m.type === "upgrade"));
});

test("exit completes the level with results and a rank", () => {
  const s = new GameScene({ levelId: "1-1" });
  const ex = s.level.exit;
  s.player.x = ex.x + 2;
  s.player.y = ex.y + 8;
  s.pickups();
  assert.equal(s.phase, "complete");
  assert.ok(["S", "A", "B", "C"].includes(s.results.rank));
});

test("boss exits stay locked until the boss is defeated", () => {
  const s = new GameScene({ levelId: "1-3" });
  const ex = s.level.exit;
  s.player.x = ex.x + 2;
  s.player.y = ex.y + 8;
  s.pickups();
  assert.equal(s.phase, "play");
  assert.ok(s.exitLocked);
});

for (const [id, Cls] of [["1-3", MechBoss], ["2-3", WardenBoss], ["5-3", CoreBoss]]) {
  test(`boss ${id}: phases advance with damage and the boss can be defeated`, () => {
    const s = new GameScene({ levelId: id });
    const b = s.boss;
    assert.ok(b instanceof Cls);
    const input = makeInput();
    run(s, input, 1.6);
    // force vulnerability windows and deal damage
    let guard = 0;
    while (!b.dead && guard++ < 200) {
      b.state = b instanceof CoreBoss ? "exposed" : b instanceof MechBoss ? "vent" : "exposed";
      b.invuln = 0;
      b.hurt(1, s);
    }
    assert.ok(b.dead);
    assert.equal(b.phase, 3);
    s.player.iframes = 999;
    run(s, input, 5);
    assert.ok(b.defeated);
    assert.ok(!s.exitLocked);
  });
}

test("boss phase change plays the cinematic beat: slow-mo, roar, letterbox state (Evolution 4)", () => {
  const s = new GameScene({ levelId: "1-3" });
  const input = makeInput();
  run(s, input, 1.6); // boss intro
  const b = s.boss;
  b.state = "vent";
  b.invuln = 0;
  s.sfxQueue.length = 0;
  b.hurt(Math.ceil(b.maxHp / 3) + 1, s); // cross the 2/3 threshold -> phase 2
  assert.equal(b.phase, 2);
  assert.ok(s.sfxQueue.includes("bossRoar"), "roar sfx queued");
  assert.equal(s.timeScale, CINE.phaseSlowScale, "slow-mo dip engaged");
  assert.ok(s.bossCine, "letterbox state armed");
  assert.equal(s.bossCine.name, b.name);
  assert.equal(s.bossCine.phase, 2);
  run(s, input, CINE.phaseShowTime + 0.2);
  assert.equal(s.bossCine, null, "banner expires on its own");
  assert.equal(s.timeScale, 1, "slow-mo restored");
});

test("hard landings kick the camera impulse; soft ones and muted effects do not (Evolution 4)", () => {
  const s = new GameScene({ levelId: "1-1" });
  const land = (scene, impact) => {
    scene.player.events.push({ name: "land", impact });
    scene.handlePlayerEvents();
    scene.player.events.length = 0; // Player.update normally drains these
  };
  land(s, 200); // below the kick threshold
  assert.equal(s.camImpulse, 0);
  land(s, 500); // hard fall: (500-260)/(540-260)*3 ≈ 2.57 px toward the floor (g = +1)
  assert.ok(s.camImpulse > 2 && s.camImpulse <= 3, `impulse ${s.camImpulse}`);
  const input = makeInput();
  run(s, input, 1);
  assert.equal(s.camImpulse, 0, "impulse decayed away");
  // Suppressed when the shake/effects setting is off (the reduced-motion default).
  const s2 = new GameScene({ levelId: "1-1", settings: { screenShake: false } });
  land(s2, 500);
  assert.equal(s2.camImpulse, 0);
});

test("enemy hit sparks follow the hit direction when one is given (Evolution 4)", () => {
  const bursts = [];
  const stub = {
    sfx() {},
    shake() {},
    particles: { burst: (x, y, n, opt) => bursts.push(opt) },
    onEnemyKilled() {},
  };
  const e = createEnemy("drone", 100, 100);
  e.hurt(1, 0, stub, 1, { x: 0, y: -1 }); // struck upward
  assert.equal(bursts.length, 1);
  assert.ok(Math.abs(bursts[0].angle - -Math.PI / 2) < 1e-9, "sparks spray along the hit");
  assert.equal(bursts[0].spread, 1.1);
  bursts.length = 0;
  const e2 = createEnemy("drone", 100, 100);
  e2.hurt(1, 0, stub); // no direction known -> the old radial burst
  assert.equal(bursts.length, 1);
  assert.equal(bursts[0].angle, undefined);
});

test("bosses are invulnerable outside their vulnerability windows", () => {
  const s = new GameScene({ levelId: "1-3" });
  const b = s.boss;
  b.state = "walk";
  assert.equal(b.hurt(1, s), false);
  assert.equal(b.hp, b.maxHp);
  b.state = "vent";
  assert.equal(b.hurt(1, s), true);
});

test("core boss heart opens only after all three nodes are destroyed", () => {
  const s = new GameScene({ levelId: "5-3" });
  const b = s.boss;
  b.state = "rest";
  for (const n of b.nodes) while (n.hp > 0) b.hitNode(n, 1, s);
  assert.equal(b.state, "exposed");
  assert.ok(b.vulnerable);
});

test("boss hazards damage the player (with invulnerability frames)", () => {
  const s = new GameScene({ levelId: "1-3" });
  const input = makeInput();
  run(s, input, 0.2);
  const b = s.boss;
  s.player.x = b.x + 10;
  s.player.y = b.y + 10;
  const hp = s.player.hp;
  run(s, input, 0.05);
  assert.equal(s.player.hp, hp - 1);
  run(s, input, 0.2);
  assert.equal(s.player.hp, hp - 1, "i-frames prevent immediate re-hit");
});

test("chase wall kills a player who stops", () => {
  const s = new GameScene({ levelId: "1-2" });
  const input = makeInput();
  run(s, input, 9);
  assert.ok(s.stats.deaths >= 1);
});

test("rising lava rises and kills a stationary player", () => {
  const s = new GameScene({ levelId: "4-2" });
  const lava = s.hazards[0];
  const y0 = lava.y;
  const input = makeInput();
  run(s, input, 12);
  assert.ok(lava.y < y0 || s.stats.deaths >= 1);
  assert.ok(s.stats.deaths >= 1);
});

test("max HP grows with boss rewards", () => {
  assert.equal(maxHpForLevel("1-1"), 5);
  assert.equal(maxHpForLevel("2-1"), 6);
  assert.equal(maxHpForLevel("3-1"), 7);
});

test("endless run streams chunks in and out and scores distance", () => {
  const s = new GameScene({ mode: "endless", seed: 77 });
  const input = makeInput();
  run(s, input, 0.5);
  const w0 = s.map.originX + s.map.w;
  // teleport along the floor to simulate progress
  for (let i = 0; i < 12; i++) {
    s.player.x += 16 * 20;
    s.player.y = 13 * TILE + TILE - 22 - 200;
    s.player.vy = 0;
    s.hazards[0].x = s.player.x - 200;
    s.updateEndless();
  }
  assert.ok(s.map.originX + s.map.w > w0);
  assert.ok(s.map.originX > 0, "old columns dropped");
  assert.ok(s.endless.score > 0 && s.endless.best > 100);
});

test("endless: death ends the run with a game-over message", () => {
  const s = new GameScene({ mode: "endless", seed: 3 });
  const input = makeInput();
  run(s, input, 0.2);
  s.killPlayer("test");
  run(s, input, 1.6);
  assert.equal(s.phase, "failed");
  assert.ok(s.messages.some((m) => m.type === "gameOver"));
});

test("taking damage resets the endless multiplier", () => {
  const s = new GameScene({ mode: "endless", seed: 3 });
  s.endless.distance = 200;
  s.endless.best = 200;
  s.endless.cleanFrom = 0;
  s.updateEndless();
  assert.equal(s.endless.multiplier, 5);
  s.damagePlayer(1, 0);
  s.updateEndless();
  assert.equal(s.endless.multiplier, 1);
});

test("screen shake can be disabled in settings", () => {
  const s = new GameScene({ levelId: "1-1", settings: { screenShake: false } });
  s.shake(10, 1);
  assert.deepEqual(s.shakeOffset, { x: 0, y: 0 });
});

test("boss weak points are reachable: mech reactor by a standing strike, core heart by a jump", () => {
  const s = new GameScene({ levelId: "1-3" });
  const b = s.boss;
  b.state = "vent";
  const weak = b.bodies().find((x) => x.weak);
  const floorY = b.arena.floorY;
  const standingMelee = { x: b.x - 10, y: floorY - 22 - 2, w: b.w + 20, h: 24 };
  assert.ok(weak.y < standingMelee.y + standingMelee.h && weak.y + weak.h > standingMelee.y, "standing melee overlaps reactor");
  const shotY = floorY - 11 - 2;
  assert.ok(shotY > weak.y && shotY < weak.y + weak.h, "a standing shot hits the reactor");
  const c = new GameScene({ levelId: "5-3" }).boss;
  const heart = c.bodies()[0];
  const jumpTop = c.arena.floorY - 22 - 52; // single jump apex of the player's head
  assert.ok(heart.y + heart.h > jumpTop, "heart reachable with a jump");
});

test("movement sounds: footsteps while running, scrape while wall sliding", () => {
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  for (let i = 0; i < 60; i++) { s.update(DT, input); input.endFrame(); }
  s.sfxQueue.length = 0;
  input.hold("right");
  const heard = new Set();
  for (let i = 0; i < 120; i++) { s.update(DT, input); input.endFrame(); s.sfxQueue.forEach((n) => heard.add(n)); s.sfxQueue.length = 0; }
  assert.ok(heard.has("step"), "footsteps while running");
  s.player.wallSlide = true;
  s.player.grounded = false;
  s.scrapeTimer = 0;
  s.movementSounds(DT);
  assert.ok(s.sfxQueue.includes("wallSlide"));
});

test("standing still makes no footstep sounds", () => {
  const s = new GameScene({ levelId: "1-1" });
  const input = makeInput();
  for (let i = 0; i < 60; i++) { s.update(DT, input); input.endFrame(); }
  s.sfxQueue.length = 0;
  for (let i = 0; i < 120; i++) { s.update(DT, input); input.endFrame(); }
  assert.ok(!s.sfxQueue.includes("step"));
});

test("the gunship's rotor is audible while it is on screen", () => {
  const s = new GameScene({ levelId: "3-2" });
  const input = makeInput();
  const heard = new Set();
  for (let i = 0; i < 240; i++) { s.update(DT, input); input.endFrame(); s.sfxQueue.forEach((n) => heard.add(n)); s.sfxQueue.length = 0; }
  assert.ok(heard.has("rotor"));
});

test("endless collapse wall honours the opening grace period", () => {
  const s = new GameScene({ mode: "endless", seed: 5 });
  const input = makeInput();
  const wall = s.hazards[0];
  const x0 = wall.x;
  // The wall starts well behind the spawn, not right on the player's heels.
  assert.ok(s.player.x - x0 >= 200, `wall starts ${s.player.x - x0}px behind spawn`);
  // Banner (2.5s) + ~2.5s more: the wall must not have advanced and an idle
  // player who is still reading the card must still be alive.
  run(s, input, 5);
  assert.equal(wall.x, x0);
  assert.ok(!s.player.dead);
  // Once the grace period ends the wall advances (mid-run pressure unchanged).
  run(s, input, 2);
  assert.ok(wall.x > x0);
});

// ---- combat depth (Evolution Pass 3) ----

test("up-aimed shot hits a drone hovering above the player (Evolution 3)", () => {
  const s = new GameScene({ levelId: "1-1", abilities: ALL_ABILITIES });
  const input = makeInput();
  run(s, input, 0.5); // settle on the floor
  const drone = s.enemies[0];
  assert.equal(drone.constructor.name, "Drone");
  // Hoist the drone into the open air above the spawn (columns 1-2 are
  // clear from the ceiling to the row-14 floor) and freeze it mid-hover.
  drone.x = 18;
  drone.y = 140;
  drone.setState("windup"); // holds still for 0.45 s
  input.hold("up");
  input.tap("shot");
  run(s, input, 0.3);
  assert.equal(drone.hp, 1, "the vertical bolt damaged the drone above");
  const bolt = s.projectiles.items.find((pr) => pr.owner === "player");
  assert.ok(bolt && bolt.vy === -340 && bolt.vx === 0, "the bolt flew straight up");
});

test("charged bolt pierces two lined-up drones (Evolution 3)", () => {
  const s = new GameScene({ levelId: "1-1", abilities: ALL_ABILITIES });
  const input = makeInput();
  run(s, input, 0.5); // settle on the floor
  const [a, b] = s.enemies;
  const cy = s.player.cy;
  // Line both drones up at the player's chest height, in open air.
  for (const [d, dx] of [[a, 40], [b, 80]]) {
    d.x = s.player.x + dx;
    d.y = cy - 5;
    d.setState("windup");
  }
  input.hold("shot"); // tap shot fires at once; the hold charges the bolt
  input.tap("shot");
  // Re-freeze the drones before their wind-up ends so they stay in line.
  run(s, input, 1.2, (i) => {
    if (i === 48) for (const d of [a, b]) d.setState("windup");
  });
  assert.ok(a.dead, "first drone died to the charged bolt");
  assert.ok(b.dead, "second drone died to the same bolt — it pierced");
  assert.ok(s.projectiles.items.some((pr) => pr.owner === "player" && pr.pierce), "a piercing bolt was spawned");
});

test("melee combo finisher kills a soldier in three hits and refunds energy (Evolution 3)", () => {
  const s = new GameScene({ levelId: "2-1", abilities: ALL_ABILITIES });
  const input = makeInput();
  run(s, input, 0.5); // settle on the floor
  const soldier = s.enemies[2];
  assert.equal(soldier.constructor.name, "Soldier");
  assert.equal(soldier.hp, 3);
  // Pin the soldier in melee reach and keep it from aiming (resetting its
  // state timer every step), so the test measures the combo, not its AI.
  const pin = () => {
    soldier.x = s.player.x + 12;
    soldier.y = s.player.y - 2;
    soldier.state = "patrol";
    soldier.stateTime = 0;
  };
  run(s, input, 1.0, (i) => {
    pin();
    if (i === 0 || i === 42 || i === 84) input.tap("melee"); // 0.35 s apart
  });
  assert.ok(soldier.dead, "three chained hits killed the 3-HP soldier — the third dealt 2");
  assert.equal(s.stats.kills, 1);
  assert.equal(s.player.meleeCombo, 0, "chain resets after the finisher");
  assert.ok(s.energyRefund && s.energyRefund.amount === 10, "kill refund surfaced for the HUD");
});

test("gravity flip dips time and arms the afterglow trail (Evolution 3)", () => {
  const s = new GameScene({ levelId: "2-1", abilities: ALL_ABILITIES });
  const input = makeInput();
  run(s, input, 0.5);
  input.tap("gravity");
  s.update(DT, input);
  assert.ok(s.timeScale < 1, "flip dips time briefly");
  assert.ok(s.player.afterglow > 0, "afterglow trail armed");
});

test("death-cause recap names the lesson once per cause (Evolution Pass 8, §9.3)", () => {
  const s = new GameScene({ levelId: "1-1", seed: 7 });
  const input = makeInput();
  const recaps = () => s.messages.filter((m) => m.type === "toast" && m.text.startsWith("ECHO: ")).map((m) => m.text);
  // Lava death: the recap fires on respawn, naming the cause.
  s.killPlayer("lava");
  run(s, input, 1.6);
  assert.equal(s.phase, "play", "respawned");
  assert.equal(recaps().length, 1);
  assert.match(recaps()[0], /LAVA/);
  // A second lava death in the same attempt: no repeat.
  s.messages.length = 0;
  s.killPlayer("lava");
  run(s, input, 1.6);
  assert.equal(recaps().length, 0, "recap is once per cause per attempt");
  // A different cause gets its own recap.
  s.killPlayer("spike");
  run(s, input, 1.6);
  assert.equal(recaps().length, 1);
  assert.match(recaps()[0], /SPIKES/);
  // A plain damage death is labelled combat.
  s.messages.length = 0;
  s.player.iframes = 0;
  s.player.hp = 1;
  s.damagePlayer(1, s.player.x + 60);
  run(s, input, 1.6);
  assert.equal(recaps().length, 1);
  assert.match(recaps()[0], /COMBAT/);
});
