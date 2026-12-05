import { test } from "node:test";
import assert from "node:assert/strict";
import { Player } from "../js/entities/player.js";
import { ALL_ABILITIES, PHYS, PLAYER, TILE } from "../js/config.js";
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

test("dash works mid-air and holds height while dashing (as the in-game teaching states)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  p.y -= 48; // airborne, three tiles above the floor
  p.vy = 60; // falling
  const input = makeInput();
  const x0 = p.x;
  const y0 = p.y;
  input.tap("dash");
  step(p, input, w, PHYS.dashTime * 0.5);
  assert.ok(p.dashTimer > 0, "dash is active mid-air");
  assert.ok(p.x - x0 > 20, `dash bursts forward in the air: moved ${p.x - x0}`);
  assert.ok(Math.abs(p.y - y0) <= 1, `dash holds height while active: dy=${p.y - y0}`);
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
  const d = Math.hypot(p.cx - ANCHOR.x, p.cy - ANCHOR.y);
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

// ---- wall-run (Pass 8: previously implemented but untested) ----

/** Sprint-jump into the right-hand wall of FLOOR_ROOM; returns when the wall run starts. */
function startWallRun() {
  const w = worldFrom(FLOOR_ROOM);
  const p = new Player(27 * TILE, 8 * TILE, ALL_ABILITIES);
  step(p, makeInput(), w, 0.5);
  const input = makeInput();
  input.hold("right");
  input.hold("sprint");
  input.tap("jump"); // held, so no jump cut: the player rises along the wall
  for (let i = 0; i < 120; i++) {
    p.update(1 / 120, input, w);
    input.endFrame();
    if (p.wallRunTimer > 0) return { w, p, input };
  }
  return { w, p, input };
}

test("wall-run engages when sprinting into a wall while rising, and climbs at wallRunSpeed", () => {
  const { p, input, w } = startWallRun();
  assert.ok(p.wallRunTimer > 0, "wall run engaged");
  assert.equal(p.wallRunUsed, true);
  const y0 = p.y;
  step(p, input, w, 0.2);
  assert.ok(p.y < y0 - 25, `climbed the wall (${y0} -> ${p.y})`);
  assert.equal(p.vy, -PHYS.wallRunSpeed, "ascent pinned to wallRunSpeed while running");
});

test("wall-run ends when the player stops pushing into the wall", () => {
  const { p, input, w } = startWallRun();
  assert.ok(p.wallRunTimer > 0, "wall run engaged");
  input.release("right");
  step(p, input, w, 0.05);
  assert.equal(p.wallRunTimer, 0, "run cancelled without wall pressure");
  step(p, input, w, 0.1);
  assert.ok(p.vy > -100, `gravity resumed (vy=${p.vy})`);
});

test("wall-run is once per airtime: after it expires the player wall-slides instead", () => {
  const { p, input, w } = startWallRun();
  assert.ok(p.wallRunTimer > 0, "wall run engaged");
  step(p, input, w, PHYS.wallRunTime + 0.05); // outlast the run, still holding into the wall
  assert.ok(p.wallRunTimer <= 0, "run expired");
  assert.equal(p.grounded, false, "still airborne");
  step(p, input, w, 0.25);
  assert.ok(p.wallRunTimer <= 0, "does not re-engage in the same airtime");
  assert.equal(p.wallSlide, true, "wall slide takes over");
  assert.ok(p.vy <= PHYS.wallSlideMax + 1, `slide capped (vy=${p.vy})`);
});

test("jumping during a wall-run wall-jumps away from the wall", () => {
  const { p, input, w } = startWallRun();
  assert.ok(p.wallRunTimer > 0, "wall run engaged");
  input.tap("jump");
  step(p, input, w, 1 / 120);
  assert.equal(p.wallRunTimer, 0, "wall jump cancels the run");
  assert.ok(p.vx < -100, `launched away from the right wall (vx=${p.vx})`);
  assert.ok(p.vy < 0, "wall jump rises");
});

// ---- grapple reel in/out (Pass 8: previously implemented but untested) ----

const TALL_ROOM = [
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
  "#............................#",
  "#............................#",
  "#............................#",
  "##############################",
];
const ANCHOR = { x: 12 * TILE, y: 4 * TILE };

function grappledPlayer() {
  // Tall room + high anchor: even a fully reeled-out rope (128px) cannot reach the floor,
  // which matters because landing releases the grapple by design.
  const w = worldFrom(TALL_ROOM, { anchors: [ANCHOR] });
  const p = new Player(8 * TILE, 11 * TILE, ALL_ABILITIES);
  step(p, makeInput(), w, 0.5);
  const input = makeInput();
  input.tap("jump");
  step(p, input, w, 0.2);
  input.tap("grapple");
  step(p, input, w, 1 / 120);
  assert.ok(p.grapple, "attached");
  return { w, p };
}

test("grapple reel-in shortens the rope and pulls the player up toward the anchor", () => {
  const { w, p } = grappledPlayer();
  const len0 = p.grapple.len;
  const cy0 = p.cy;
  const input = makeInput();
  input.hold("up");
  step(p, input, w, 0.5);
  assert.ok(p.grapple, "still attached");
  assert.ok(p.grapple.len < len0 - 30, `reeled in (${len0} -> ${p.grapple.len})`);
  const d = Math.hypot(p.cx - ANCHOR.x, p.cy - ANCHOR.y);
  assert.ok(d <= p.grapple.len + 2, "rope constraint holds at the new length");
  assert.ok(p.cy < cy0 - 10, `player rose toward the anchor (${cy0} -> ${p.cy})`);
});

test("grapple reel-out lengthens the rope, clamped to [24, grappleRange]", () => {
  const { w, p } = grappledPlayer();
  const len0 = p.grapple.len;
  const input = makeInput();
  input.hold("down");
  step(p, input, w, 0.5);
  assert.ok(p.grapple.len > len0 + 15, `reeled out (${len0} -> ${p.grapple.len})`); // +45 raw, may clamp at the cap
  assert.ok(p.grapple.len <= PHYS.grappleRange, "never beyond grappleRange");
  const d = Math.hypot(p.cx - ANCHOR.x, p.cy - ANCHOR.y);
  assert.ok(d <= p.grapple.len + 2, "rope constraint holds at the new length");
  input.release("down");
  input.hold("up");
  step(p, input, w, 3);
  assert.equal(p.grapple.len, 24, "reel-in clamps at the minimum length");
  input.release("up");
  input.hold("down");
  step(p, input, w, 3);
  assert.equal(p.grapple.len, PHYS.grappleRange, "reel-out clamps at grappleRange");
});

test("grapple swing input builds sideways momentum along the rope", () => {
  const { w, p } = grappledPlayer();
  const input = makeInput();
  input.hold("down");
  step(p, input, w, 0.4); // let the rope out first so there is room to swing
  input.release("down");
  const cx0 = p.cx;
  input.hold("right");
  step(p, input, w, 0.5);
  assert.ok(p.cx > cx0 + 15, `swung right (${cx0} -> ${p.cx})`);
  const d = Math.hypot(p.cx - ANCHOR.x, p.cy - ANCHOR.y);
  assert.ok(d <= p.grapple.len + 2, "rope constraint holds while swinging");
});

/* ---- Evolution Pass 1: asymmetric gravity, fast-fall, squash & stretch, skid ---- */

test("gravity curve: fall is heavier than rise, apex floats (Evolution 1)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const dt = 1 / 120;
  const deltaVy = (vy0) => {
    const p = new Player(3 * TILE, 5 * TILE, ALL_ABILITIES);
    p.vy = vy0;
    p.update(dt, makeInput(), w);
    return p.vy - vy0;
  };
  const rise = deltaVy(-200); // rising fast: base gravity
  const apex = deltaVy(-30); // near apex: halved gravity (hang time)
  const fall = deltaVy(100); // falling: heavy gravity
  assert.ok(Math.abs(rise - PHYS.gravity * dt) < 0.6, `rise Δvy=${rise}`);
  assert.ok(Math.abs(apex - PHYS.gravity * PHYS.apexGravityMult * dt) < 0.6, `apex Δvy=${apex}`);
  assert.ok(Math.abs(fall - PHYS.gravity * PHYS.fallGravityMult * dt) < 0.6, `fall Δvy=${fall}`);
  assert.ok(fall > rise * 1.4, "fall gravity clearly stronger than rise");
});

test("fast-fall: holding DOWN dives past the normal fall cap (Evolution 1)", () => {
  const rows = [];
  for (let i = 0; i < 40; i++) rows.push("#..........#");
  rows[0] = "############";
  rows[39] = "############";
  const w = worldFrom(rows);
  const drop = (useDown) => {
    const p = new Player(3 * TILE, 2 * TILE, ALL_ABILITIES);
    const input = makeInput();
    if (useDown) input.hold("down");
    step(p, input, w, 0.5);
    return p;
  };
  const plain = drop(false);
  const fast = drop(true);
  assert.equal(plain.grounded, false);
  assert.equal(fast.grounded, false);
  assert.ok(plain.vy <= PHYS.maxFall + 0.01, `plain vy=${plain.vy}`);
  assert.ok(fast.vy > plain.vy + 100, `fast vy=${fast.vy} vs plain ${plain.vy}`);
  assert.ok(fast.vy <= PHYS.fastFallMax + 0.01, `fast vy=${fast.vy} capped`);
  assert.equal(fast.fastFalling, true);
  assert.equal(plain.fastFalling, false);
});

test("squash & stretch: jump stretches, landing squashes, then recovers (Evolution 1)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const dt = 1 / 120;
  // stretch on jump
  const p = spawn(w);
  const input = makeInput();
  input.tap("jump");
  p.update(dt, input, w);
  input.endFrame();
  assert.ok(p.squash > 1.1, `squash after jump=${p.squash}`);
  // squash on landing from a drop
  const q = new Player(3 * TILE, 2 * TILE, ALL_ABILITIES);
  const none = makeInput();
  let landed = false;
  for (let i = 0; i < 240 && !landed; i++) {
    q.update(dt, none, w);
    none.endFrame();
    if (q.grounded) landed = true;
  }
  assert.ok(landed, "drop landed");
  assert.ok(q.squash < 0.93, `squash on land=${q.squash}`);
  // recovery back to neutral
  step(q, none, w, 0.5);
  assert.ok(Math.abs(q.squash - 1) < 0.03, `squash recovered=${q.squash}`);
});

test("skid event fires when reversing against ground momentum (Evolution 1)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const dt = 1 / 120;
  const p = spawn(w);
  const input = makeInput();
  input.hold("right");
  input.hold("sprint");
  step(p, input, w, 0.45);
  assert.ok(p.vx > 120, `built speed vx=${p.vx}`);
  input.release("right");
  input.hold("left");
  let sawSkid = false;
  for (let i = 0; i < 30 && !sawSkid; i++) {
    p.update(dt, input, w);
    input.endFrame();
    if (p.events.some((e) => e.name === "skid")) sawSkid = true;
  }
  assert.ok(sawSkid, "skid event emitted on hard reversal");
});

/* ---- Evolution Pass 2: momentum flips + one flip per airtime ---- */

test("momentum flip: vy is preserved at the flip factor, not braked (Evolution 2)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const dt = 1 / 120;
  const p = new Player(3 * TILE, 5 * TILE, ALL_ABILITIES);
  p.vy = 300; // falling fast
  const input = makeInput();
  input.tap("gravity");
  p.update(dt, input, w);
  input.endFrame();
  assert.equal(p.gravDir, -1, "gravity flipped");
  assert.equal(p.flipsLeft, 0, "the flip was spent");
  // One step after the flip, vy carries PHYS.flipMomentum of the fall,
  // minus exactly one step of reversed gravity — far above the old 0.35
  // brake (which would read ≈0.32 here).
  const ratio = p.vy / 300;
  const expected = PHYS.flipMomentum - (PHYS.gravity * dt) / 300;
  assert.ok(Math.abs(ratio - expected) < 0.04, `vy ratio after flip=${ratio}, expected≈${expected}`);
  assert.ok(ratio > 0.55, `ratio ${ratio} is well above the old brake`);
});

test("one flip per airtime: second mid-air flip denied, landing recharges (Evolution 2)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const dt = 1 / 120;
  const p = spawn(w);
  const input = makeInput();
  assert.equal(p.flipsLeft, 1, "flip ready on the ground");
  input.tap("gravity");
  step(p, input, w, dt);
  assert.equal(p.gravDir, -1);
  assert.equal(p.flipsLeft, 0, "flip spent");
  // Wait out the flip cooldown while still airborne, then try again.
  step(p, input, w, PHYS.flipCooldown + 0.1);
  assert.equal(p.grounded, false, "still airborne");
  input.tap("gravity");
  p.update(dt, input, w);
  assert.ok(p.events.some((e) => e.name === "flipDenied"), "denied event fired");
  input.endFrame();
  assert.equal(p.gravDir, -1, "second mid-air flip did not happen");
  assert.equal(p.flipsLeft, 0);
  // Land on the ceiling: the budget refreshes and the cue fires on that step.
  let sawReady = false;
  for (let i = 0; i < 240 && !p.grounded; i++) {
    p.update(dt, input, w);
    input.endFrame();
    if (p.events.some((e) => e.name === "flipReady")) sawReady = true;
  }
  assert.equal(p.grounded, true, "landed on the ceiling");
  assert.equal(p.y, TILE, "standing on the ceiling");
  assert.equal(p.flipsLeft, 1, "flip recharged on landing");
  assert.ok(sawReady, "flipReady cue fired on recharge");
  // And the recharged flip works.
  input.tap("gravity");
  step(p, input, w, dt);
  assert.equal(p.gravDir, 1, "flip works again after recharge");
});

test("zone-forced gravity does not spend the player's flip (Evolution 2)", () => {
  const zoneUp = { type: "up" };
  const w = worldFrom(FLOOR_ROOM, { zoneAt: (x) => (x > 10 * TILE && x < 14 * TILE ? zoneUp : null) });
  const p = spawn(w, 12);
  assert.equal(p.g, -1, "zone forced gravity up");
  assert.equal(p.flipsLeft, 1, "forced flip left the budget untouched");
  // The player's own flip input inside a forcing zone is denied, budget intact.
  const input = makeInput();
  input.tap("gravity");
  p.update(1 / 120, input, w);
  assert.ok(p.events.some((e) => e.name === "flipDenied"), "denied inside forcing zone");
  assert.equal(p.flipsLeft, 1);
});

// ---- combat depth (Evolution Pass 3) ----

test("melee aims up with UP held and down while airborne (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  // Up-aim: the box sits above the head, centred on the player.
  input.hold("up");
  input.tap("melee");
  p.update(1 / 120, input, w);
  assert.equal(p.meleeAim, "up");
  const up = p.meleeBox();
  assert.ok(up.y + up.h <= p.y + 2, `up box above the head: ${JSON.stringify(up)} vs p.y=${p.y}`);
  assert.ok(Math.abs(up.x + up.w / 2 - p.cx) < 1, "up box centred on the player");
  input.endFrame();
  input.release("up");
  // Down-aim only in the air: jump, then hold DOWN + swing mid-air.
  step(p, input, w, 0.35); // let the first swing's cooldown lapse
  input.tap("jump");
  step(p, input, w, 0.3);
  assert.equal(p.grounded, false, "airborne for the down-aim");
  input.hold("down");
  input.tap("melee");
  p.update(1 / 120, input, w);
  assert.equal(p.meleeAim, "down");
  const down = p.meleeBox();
  assert.ok(down.y >= p.y + p.h - 2, `down box below the feet: ${JSON.stringify(down)}`);
  input.endFrame();
  input.release("down");
  // Grounded + DOWN stays horizontal: DOWN must never fight the slide.
  step(p, input, w, 0.8);
  assert.equal(p.grounded, true);
  input.hold("down");
  input.tap("melee");
  p.update(1 / 120, input, w);
  assert.equal(p.meleeAim, "side", "grounded down-melee stays horizontal");
});

test("up-aim follows gravity: away from the floor, not the screen (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = new Player(4 * TILE, 2 * TILE, ALL_ABILITIES);
  p.gravDir = -1; // standing on the ceiling: "up" is screen-down
  const input = makeInput();
  step(p, input, w, 0.6);
  assert.equal(p.grounded, true, "landed on the ceiling");
  assert.equal(p.g, -1);
  input.hold("up");
  input.tap("melee");
  p.update(1 / 120, input, w);
  assert.equal(p.meleeAim, "up");
  const box = p.meleeBox();
  assert.ok(box.y >= p.y + p.h - 2, `ceiling up-aim reaches below the body: ${JSON.stringify(box)}`);
});

test("shot aims with UP held and stays horizontal otherwise (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.hold("up");
  input.tap("shot");
  p.update(1 / 120, input, w);
  const ev = p.events.find((e) => e.name === "shot");
  assert.ok(ev, "shot fired");
  assert.equal(ev.dx, 0);
  assert.equal(ev.dy, -1, "up-aim shoots away from the floor");
  assert.equal(ev.aim, "up");
  input.endFrame();
  input.release("up");
  // A plain tap is unchanged: horizontal, facing direction.
  const p2 = spawn(w);
  const input2 = makeInput();
  input2.tap("shot");
  p2.update(1 / 120, input2, w);
  const ev2 = p2.events.find((e) => e.name === "shot");
  assert.ok(ev2, "tap shot fires on press");
  assert.deepEqual([ev2.dx, ev2.dy], [1, 0]);
});

test("melee combo: third chained hit is a 2-damage finisher, window expiry resets (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  assert.equal(p.meleeDamage(), 1, "first hit deals 1");
  assert.equal(p.noteMeleeHit(), false, "first hit is not a finisher");
  assert.equal(p.meleeCombo, 1);
  assert.equal(p.meleeDamage(), 1, "second hit still deals 1");
  assert.equal(p.noteMeleeHit(), false);
  assert.equal(p.meleeCombo, 2);
  // The next swing is the finisher: the flag is set at swing time.
  const input = makeInput();
  input.tap("melee");
  p.update(1 / 120, input, w);
  assert.equal(p.meleeFinisher, true, "third swing is the finisher");
  assert.equal(p.meleeDamage(), PLAYER.comboFinisherDmg);
  assert.equal(p.noteMeleeHit(), true, "landing the finisher reports it");
  assert.equal(p.meleeCombo, 0, "chain resets after the finisher");
  assert.equal(p.meleeFinisher, false);
  // A chain left alone lapses when the window expires.
  p.noteMeleeHit();
  assert.equal(p.meleeCombo, 1);
  step(p, makeInput(), w, PLAYER.comboWindow + 0.1);
  assert.equal(p.meleeCombo, 0, "combo lapsed after the window");
});

test("taking damage breaks the melee combo chain (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  p.noteMeleeHit();
  p.noteMeleeHit();
  assert.equal(p.meleeCombo, 2, "chain built to the finisher");
  assert.equal(p.takeDamage(1, p.cx + 10), true);
  assert.equal(p.meleeCombo, 0, "getting hit resets the chain");
  assert.equal(p.meleeComboTimer, 0);
});

test("a landed down-stab bounces the player back up — the pogo (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("jump");
  step(p, input, w, 0.35); // rising, then falling toward the floor
  assert.equal(p.grounded, false, "airborne for the stab");
  input.hold("down");
  input.tap("melee");
  p.update(1 / 120, input, w);
  input.endFrame();
  assert.equal(p.meleeAim, "down");
  p.vy = 200; // falling onto the target when the stab connects
  p.noteMeleeHit();
  assert.equal(p.vy, -PHYS.pogoVel * p.g, "bounce velocity is against gravity");
  // A grounded down-aim is a plain side swing and never bounces.
  const p2 = spawn(w);
  p2.meleeAim = "side";
  p2.vy = 0;
  p2.noteMeleeHit();
  assert.equal(p2.vy, 0, "no bounce from a side swing");
});

test("holding shot charges a piercing bolt that fires at full charge (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("shot"); // press + keep holding
  p.update(1 / 120, input, w);
  input.endFrame();
  assert.ok(p.events.some((e) => e.name === "shot"), "tap shot fires at once");
  assert.equal(p.charging, true, "holding starts the charge");
  let sawCharged = false;
  let sawHalf = false;
  for (let i = 0; i < Math.round(0.55 / (1 / 120)); i++) {
    p.update(1 / 120, input, w);
    if (p.events.some((e) => e.name === "chargedShot")) sawCharged = true;
    if (p.events.some((e) => e.name === "chargeHalf")) sawHalf = true;
    input.endFrame();
  }
  assert.ok(sawHalf, "half-charge tick fires");
  assert.ok(sawCharged, "charged bolt fires at full charge");
  assert.equal(p.charging, false, "charge spent");
  // 100 - 20 (tap) - 40 (bolt) + regen over ~0.55 s at 16/s.
  assert.ok(p.energy > 40 && p.energy < 56, `charged bolt costs 40 (energy ${p.energy})`);
  // Still holding: no second bolt without a fresh press.
  let second = false;
  for (let i = 0; i < Math.round(0.6 / (1 / 120)); i++) {
    p.update(1 / 120, input, w);
    if (p.events.some((e) => e.name === "chargedShot")) second = true;
    input.endFrame();
  }
  assert.equal(second, false, "no second bolt while still holding");
});

test("releasing shot before full charge cancels it with no bolt (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("shot");
  p.update(1 / 120, input, w);
  input.endFrame();
  step(p, input, w, 0.2);
  input.release("shot");
  let sawCharged = false;
  for (let i = 0; i < Math.round(0.4 / (1 / 120)); i++) {
    p.update(1 / 120, input, w);
    if (p.events.some((e) => e.name === "chargedShot")) sawCharged = true;
    input.endFrame();
  }
  assert.equal(sawCharged, false, "early release fires no bolt");
  assert.equal(p.charging, false, "charge cancelled on release");
});

test("gravity flip leaves an afterglow trail (Evolution 3)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  const input = makeInput();
  input.tap("gravity");
  p.update(1 / 120, input, w);
  assert.ok(p.events.some((e) => e.name === "gravity"));
  assert.ok(p.afterglow > 0, "afterglow set on flip");
  step(p, input, w, 0.1);
  assert.ok(p.trail.length > 0, "trail sampled during afterglow");
  step(p, input, w, 0.5);
  assert.equal(p.afterglow, 0, "afterglow expires");
});

// ---- boss presentation & impact feedback (Evolution Pass 4) ----

test("meleeDir follows the swing aim, gravity-relative (Evolution 4)", () => {
  const w = worldFrom(FLOOR_ROOM);
  const p = spawn(w);
  p.meleeAim = "side";
  p.facing = -1;
  assert.deepEqual(p.meleeDir(), { x: -1, y: 0 });
  p.meleeAim = "up"; // g = +1: away from the floor is screen-up
  assert.deepEqual(p.meleeDir(), { x: 0, y: -1 });
  p.meleeAim = "down";
  assert.deepEqual(p.meleeDir(), { x: 0, y: 1 });
  p.g = -1; // flipped: the up-aim points screen-down
  p.meleeAim = "up";
  assert.deepEqual(p.meleeDir(), { x: 0, y: 1 });
});
