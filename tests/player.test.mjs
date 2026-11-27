import { test } from "node:test";
import assert from "node:assert/strict";
import { Player } from "../js/entities/player.js";
import { ALL_ABILITIES, PHYS, TILE } from "../js/config.js";
import { worldFrom, makeInput, step } from "./helpers.mjs";

const FLOOR_ROOM = [
  "##############################",
  "#............................#",
  "#............................#",
  "#............................#",
  "#............................#",
  "#............................#",
  "#............................#",
  "#............................#",
  "#............................#",
  "#............................#",
  "##############################",
];

function spawn(world, x = 3, abilities = ALL_ABILITIES) {
  const p = new Player(x * TILE, 8 * TILE, abilities);
  step(p, makeInput(), world, 0.5);
  return p;
}

test("player falls and lands on the floor (no tunneling)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = new Player(48, 20, ALL_ABILITIES);
  step(p, makeInput(), w, 2);
  assert.equal(p.grounded, true);
  assert.equal(p.y + p.h, 10 * TILE);
});

test("no tunneling through a 1-tile floor even at extreme speed", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = new Player(48, 40, ALL_ABILITIES);
  p.vy = 5000; // far above max fall, one big step
  p.update(1 / 20, makeInput(), w);
  assert.ok(p.y + p.h <= 10 * TILE, "stopped by floor");
});

test("walking accelerates to run speed; sprint is faster; friction stops", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.hold("right");
  step(p, input, w, 0.6);
  assert.ok(Math.abs(p.vx - PHYS.runSpeed) < 1, `vx=${p.vx}`);
  input.hold("sprint");
  step(p, input, w, 0.3);
  assert.ok(p.vx > PHYS.runSpeed + 30);
  input.release("right");
  input.release("sprint");
  step(p, input, w, 0.4);
  assert.equal(p.vx, 0);
  assert.ok(["idle", "land"].includes(p.anim));
});

test("jump height matches tuning and variable jump cuts height", () => {
  const w = worldFrom(FLOOR_ROOM);
  const measure = (holdTime) => {
    const p = spawn(w);
    const input = makeInput();
    const startY = p.y;
    input.tap("jump");
    let minY = p.y;
    const n = Math.round(1 / (1 / 120));
    for (let i = 0; i < n; i++) {
      if (i * (1 / 120) > holdTime) input.release("jump");
      p.update(1 / 120, input, w);
      input.endFrame();
      minY = Math.min(minY, p.y);
    }
    return startY - minY;
  };
  const full = measure(1);
  const short = measure(0.05);
  assert.ok(full > 3 * TILE && full < 3.6 * TILE, `full jump ${full}`);
  assert.ok(short < full * 0.6, `short ${short} vs full ${full}`);
});

test("double jump only once per airtime, refreshed on landing", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("jump");
  step(p, input, w, 0.2);
  input.tap("jump");
  step(p, input, w, 0.05);
  assert.ok(p.vy < 0, "double jump applied");
  assert.equal(p.jumpsLeft, 0);
  step(p, input, w, 0.2);
  const vyBefore = p.vy;
  input.tap("jump");
  step(p, input, w, 1 / 120);
  assert.ok(p.vy >= vyBefore, "third jump ignored");
  step(p, makeInput(), w, 1.5);
  assert.equal(p.grounded, true);
  assert.equal(p.jumpsLeft, 1);
});

test("abilities gate actions (no double jump/dash/gravity before unlock)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w, 3, ["move", "jump"]);
  const input = makeInput();
  input.tap("jump");
  step(p, input, w, 0.25);
  const vy = p.vy;
  input.tap("jump");
  input.tap("dash");
  input.tap("gravity");
  step(p, input, w, 1 / 120);
  assert.ok(p.vy >= vy);
  assert.equal(p.dashTimer, 0);
  assert.equal(p.gravDir, 1);
});

test("coyote time allows jumping just after leaving a ledge", () => {
  const w = worldFrom([
    "####################",
    "#..................#",
    "#..................#",
    "#..................#",
    "#..................#",
    "#..................#",
    "#######............#",
    "#..................#",
    "#..................#",
    "####################",
  ]);
  const p = new Player(5 * TILE, 3 * TILE, ["move", "jump"]);
  step(p, makeInput(), w, 0.5);
  assert.equal(p.grounded, true);
  const input = makeInput();
  input.hold("right");
  let t = 0;
  while (p.grounded && t < 2) {
    p.update(1 / 120, input, w);
    t += 1 / 120;
  }
  step(p, input, w, 0.05); // 50ms after leaving the ledge
  input.tap("jump");
  step(p, input, w, 1 / 120);
  assert.ok(p.vy < -PHYS.jumpVel * 0.9, "coyote jump worked");
});

test("wall slide caps fall speed and wall jump pushes away", () => {
  const w = worldFrom([
    "##########",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "##########",
  ]);
  const p = new Player(7 * TILE, 2 * TILE, ALL_ABILITIES);
  const input = makeInput();
  input.hold("right");
  step(p, input, w, 0.4);
  assert.equal(p.wallDir, 1);
  assert.equal(p.wallSlide, true);
  assert.ok(p.vy <= PHYS.wallSlideMax + 0.01);
  input.tap("jump");
  step(p, input, w, 1 / 120);
  assert.ok(p.vx < -PHYS.wallJumpX * 0.9, `vx=${p.vx}`);
  assert.ok(p.vy < 0);
  assert.equal(p.facing, -1);
});

test("dash moves fast, respects cooldown", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  const x0 = p.x;
  input.tap("dash");
  step(p, input, w, PHYS.dashTime);
  assert.ok(p.x - x0 > PHYS.dashSpeed * PHYS.dashTime * 0.85, `moved ${p.x - x0}`);
  input.tap("dash");
  step(p, input, w, 1 / 120);
  assert.equal(p.dashTimer, 0, "cooldown blocks a second dash");
  step(p, makeInput(), w, PHYS.dashCooldown);
  input.tap("dash");
  step(p, input, w, 1 / 120);
  assert.ok(p.dashTimer > 0, "dash available after cooldown");
});

test("gravity switch: player falls to the ceiling and walks on it", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("gravity");
  step(p, input, w, 1.2);
  assert.equal(p.gravDir, -1);
  assert.equal(p.grounded, true);
  assert.equal(p.y, 1 * TILE, "standing on ceiling");
  input.hold("right");
  const x0 = p.x;
  step(p, input, w, 0.5);
  assert.ok(p.x > x0 + 30);
  assert.equal(p.grounded, true);
  // Jumping while inverted goes downward.
  input.tap("jump");
  step(p, input, w, 0.05);
  assert.ok(p.vy > 0);
});

test("gravity can switch mid-jump", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("jump");
  step(p, input, w, 0.15);
  input.tap("gravity");
  step(p, input, w, 1.0);
  assert.equal(p.g, -1);
  assert.equal(p.y, TILE);
});

test("gravity zones override direction; zero-g allows free drift", () => {
  const zoneUp = { type: "up" };
  const w = worldFrom(FLOOR_ROOM, { zoneAt: (x) => (x > 10 * TILE && x < 14 * TILE ? zoneUp : null) });
  const p = spawn(w, 12);
  assert.equal(p.g, -1, "inside up-zone");
  const w2 = worldFrom(FLOOR_ROOM, { zoneAt: () => ({ type: "zero" }) });
  const q = new Player(5 * TILE, 5 * TILE, ALL_ABILITIES);
  const input = makeInput();
  input.hold("up");
  step(q, input, w2, 0.4);
  assert.ok(q.vy < -50, "drifts upward in zero-g");
});

test("slide lowers the hitbox and passes under a 1-tile gap", () => {
  const w = worldFrom([
    "####################",
    "#..................#",
    "#..................#",
    "#..................#",
    "#........######....#",
    "#..................#",
    "####################",
  ]);
  const p = new Player(2 * TILE, 4 * TILE, ALL_ABILITIES);
  step(p, makeInput(), w, 0.3);
  const input = makeInput();
  input.hold("right");
  input.hold("sprint");
  while (p.x < 6 * TILE) step(p, input, w, 1 / 120); // slide from close to the tunnel
  input.tap("down");
  step(p, input, w, 0.05);
  assert.equal(p.sliding, true);
  assert.equal(p.h, 12);
  step(p, input, w, 2);
  assert.ok(p.x > 15 * TILE, `got through the tunnel x=${p.x}`);
  assert.equal(p.sliding, false, "stood up after the tunnel");
});

test("grapple attaches to an anchor and swings with momentum", () => {
  const w = worldFrom(FLOOR_ROOM, { anchors: [{ x: 12 * TILE, y: 3 * TILE }] });
  const p = spawn(w, 8);
  const input = makeInput();
  input.tap("jump");
  step(p, input, w, 0.2);
  input.tap("grapple");
  step(p, input, w, 1 / 120);
  assert.ok(p.grapple, "attached");
  const len = p.grapple.len;
  step(p, input, w, 0.5);
  const d = Math.hypot(p.cx - 12 * TILE, p.cy - 3 * TILE);
  assert.ok(d <= len + 2, "rope keeps distance");
  input.tap("jump");
  step(p, input, w, 1 / 120);
  assert.equal(p.grapple, null, "jump releases");
});

test("ledge grab and climb", () => {
  const w = worldFrom([
    "##########",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "#.....####",
    "#.....####",
    "#.....####",
    "#.....####",
    "##########",
  ]);
  const p = new Player(4 * TILE, 3 * TILE + 6, ALL_ABILITIES);
  const input = makeInput();
  input.hold("right");
  let grabbed = false;
  for (let i = 0; i < 120 && !grabbed; i++) {
    p.update(1 / 120, input, w);
    grabbed = p.hanging;
  }
  assert.ok(grabbed, "grabbed the ledge");
  input.tap("jump");
  step(p, input, w, 1 / 120);
  assert.equal(p.hanging, false);
  assert.ok(p.y + p.h <= 5 * TILE + 0.01, "standing on top");
});

test("damage, invulnerability frames and death", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  assert.equal(p.takeDamage(1, p.cx + 10), true);
  assert.equal(p.hp, 4);
  assert.equal(p.takeDamage(1), false, "iframes block damage");
  step(p, makeInput(), w, 1.1);
  p.takeDamage(10);
  assert.equal(p.dead, true);
  assert.equal(p.hp, 0);
});

test("energy shot costs energy and is gated by cooldown", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("shot");
  p.update(1 / 120, input, w);
  assert.ok(p.events.some((e) => e.name === "shot"));
  assert.ok(p.energy < 100);
});

test("ledge grab works with reversed gravity", () => {
  const w = worldFrom([
    "##########",
    "#.....####",
    "#.....####",
    "#.....####",
    "#.....####",
    "#........#",
    "#........#",
    "#........#",
    "#........#",
    "##########",
  ]);
  const p = new Player(4 * TILE, 6 * TILE, ALL_ABILITIES);
  p.gravDir = -1;
  const input = makeInput();
  input.hold("right");
  let grabbed = false;
  for (let i = 0; i < 160 && !grabbed; i++) {
    p.update(1 / 120, input, w);
    grabbed = p.hanging;
  }
  assert.ok(grabbed, "grabbed the ceiling ledge");
  input.tap("jump");
  step(p, input, w, 1 / 120);
  assert.ok(p.y >= 5 * TILE - 0.01, "standing on the underside");
});
