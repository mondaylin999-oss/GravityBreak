import test from "node:test";
import assert from "node:assert/strict";
import { createEnemy, Soldier, BurstSoldier, Hunter, SwiftHunter } from "../js/game/enemies.js";
import { LEVELS } from "../js/levels/levelManager.js";
import { parseLevel } from "../js/levels/format.js";
import { worldFrom } from "./helpers.mjs";

/*
 * Evolution Pass 7 (§2.5): enemy variants. The burst soldier and the rapid
 * hunter are behaviour remixes of their base types — same bodies and HP,
 * one behaviour flag each — placed only in later worlds. These tests pin
 * the remix numbers, the volley/chase behaviour against a stub scene, the
 * roster placement, and the renderer's variant frame selection.
 */

const DT = 1 / 120;

function stubScene(player, world) {
  const spawned = [];
  return {
    player,
    world,
    spawned,
    projectiles: { spawn: (p) => spawned.push({ ...p }) },
    particles: { burst() {} },
    sfx() {},
    shake() {},
    lineOfSight: () => true,
    gravityPulse() {},
    onEnemyKilled() {},
  };
}

const FLOOR = () =>
  worldFrom([
    "..............................",
    "..............................",
    "..............................",
    "..............................",
    "..............................",
    "##############################",
  ]);

const LONG_FLOOR = () =>
  worldFrom([
    "................................................................",
    "................................................................",
    "................................................................",
    "################################################################",
  ]);

/** Steps an enemy, recording the sim time of each projectile spawn. */
function runRecording(e, scene, seconds) {
  const times = [];
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    const before = scene.spawned.length;
    e.update(DT, scene);
    for (let k = before; k < scene.spawned.length; k++) times.push((i + 1) * DT);
  }
  return times;
}

test("createEnemy builds the variants as subclasses of their base types", () => {
  const b = createEnemy("soldier-burst", 0, 0);
  assert.ok(b instanceof BurstSoldier && b instanceof Soldier);
  assert.equal(b.variant, "burst");
  assert.equal(b.hp, 3, "burst soldier keeps the base soldier's HP");
  assert.equal(b.score, 75);
  const s = createEnemy("hunter-swift", 0, 0);
  assert.ok(s instanceof SwiftHunter && s instanceof Hunter);
  assert.equal(s.variant, "swift");
  assert.equal(s.hp, 4, "rapid hunter keeps the base hunter's HP");
  assert.equal(s.contactDamage, 1);
  assert.equal(s.score, 100);
  assert.equal(createEnemy("soldier", 0, 0).variant, null);
  assert.equal(createEnemy("hunter", 0, 0).variant, null);
});

test("burst soldier fires a 3-bolt volley; the base soldier fires one bolt", () => {
  const mk = (type) => {
    const e = createEnemy(type, 80, 64);
    const scene = stubScene({ cx: e.cx + 100, cy: e.cy, dead: false }, FLOOR());
    return { e, scene };
  };
  const base = mk("soldier");
  const baseTimes = runRecording(base.e, base.scene, 2.5);
  assert.equal(baseTimes.length, 1, "base soldier fires a single bolt per cycle");
  const burst = mk("soldier-burst");
  const burstTimes = runRecording(burst.e, burst.scene, 2.5);
  assert.equal(burstTimes.length, 3, "burst soldier fires exactly three bolts per cycle");
  assert.ok(burstTimes[0] > baseTimes[0], "the longer aim (0.7s vs 0.6s) delays the volley");
  const gap1 = burstTimes[1] - burstTimes[0];
  const gap2 = burstTimes[2] - burstTimes[1];
  assert.ok(Math.abs(gap1 - 0.13) < DT * 2 && Math.abs(gap2 - 0.13) < DT * 2, `volley spacing ~0.13s (got ${gap1.toFixed(3)}, ${gap2.toFixed(3)})`);
  assert.ok(burst.scene.spawned.every((p) => p.owner === "enemy" && p.kind === "bolt" && Math.abs(p.vx) === 200), "volley bolts are the standard bolt");
  // The volley hands straight over to the (longer) cooldown: catch a fresh
  // burst soldier at the exact step its third bolt leaves the barrel.
  const fresh = mk("soldier-burst");
  let steps = 0;
  while (fresh.scene.spawned.length < 3 && steps < 3 / DT) {
    fresh.e.update(DT, fresh.scene);
    steps++;
  }
  assert.equal(fresh.scene.spawned.length, 3);
  assert.equal(fresh.e.state, "cool", "the volley ends in the cooldown state");
});

test("rapid hunter chases ~1.45x faster and pounces harder than the base hunter", () => {
  const mk = (type, gap) => {
    const e = createEnemy(type, 32, 32);
    const scene = stubScene({ cx: e.cx + gap, cy: e.cy, dead: false }, LONG_FLOOR());
    return { e, scene };
  };
  // Chase: 0.5 s with the player 150 px away (outside the 90 px pounce trigger).
  const base = mk("hunter", 150);
  const swift = mk("hunter-swift", 150);
  runRecording(base.e, base.scene, 0.5);
  runRecording(swift.e, swift.scene, 0.5);
  assert.equal(base.e.vx, 95, "base hunter tops out at its chase speed");
  assert.equal(swift.e.vx, 138, "rapid hunter tops out at 138 (95 x 1.45)");
  assert.ok(swift.e.x - 33 > (base.e.x - 33) * 1.2, "rapid hunter covers clearly more ground");
  // Pounce: player 60 px away — crouch, then leap. The rapid hunter commits
  // sooner (0.27 s crouch vs 0.35 s) and leaps at 250 instead of 190.
  const pounce = (type) => {
    const { e, scene } = mk(type, 60);
    let crouchAt = -1;
    let prev = e.state;
    for (let i = 0; i < 3 / DT; i++) {
      e.update(DT, scene);
      if (e.state === "crouch" && prev !== "crouch") crouchAt = (i + 1) * DT;
      if (e.state === "pounce") return { vx: e.vx, crouchTime: (i + 1) * DT - crouchAt };
      prev = e.state;
    }
    throw new Error(`${type} never pounced`);
  };
  const pb = pounce("hunter");
  const ps = pounce("hunter-swift");
  assert.equal(pb.vx, 190);
  assert.equal(ps.vx, 250);
  assert.ok(ps.crouchTime < pb.crouchTime - 0.04, `rapid crouch is shorter (${ps.crouchTime.toFixed(2)}s vs ${pb.crouchTime.toFixed(2)}s)`);
});

test("variants appear only in later worlds and the roster census is pinned", () => {
  let total = 0;
  const seen = [];
  for (const def of LEVELS) {
    const lv = parseLevel(def);
    total += lv.enemies.length;
    lv.enemies.forEach((e, i) => {
      if (e.type === "soldier-burst" || e.type === "hunter-swift") {
        seen.push(`${def.id}#${i}:${e.type}`);
        assert.ok(def.world >= 3, `${def.id} is too early for a variant — the base types teach first`);
      }
    });
  }
  // Census history: 42 through Pass 7 (variants replaced base spawns, net
  // zero). Round 5 R5-1 deliberately added a new base type — 5 sentries —
  // for 47; the sentry tiles themselves are pinned in sentry.test.mjs.
  // R5-7 (World 6) added 15 epilogue spawns for 62, four of them variants.
  assert.equal(total, 62, "47 through R5-1 + 15 World 6 spawns (R5-7); no other spawn added or removed");
  assert.deepEqual(seen.sort(), [
    "3-2#1:soldier-burst",
    "3-3#1:soldier-burst",
    "4-1#3:soldier-burst",
    "4-2#1:hunter-swift",
    "4-3#2:hunter-swift",
    "4-3#3:soldier-burst",
    "5-2#10:hunter-swift",
    "5-2#1:soldier-burst",
    "5-2#8:hunter-swift",
    "6-2#4:hunter-swift",
    "6-2#5:soldier-burst",
    "6-3#3:hunter-swift",
    "6-3#4:soldier-burst",
  ]);
});

/* The renderer picks sprite sets by the variant tag. These use the same
 * headless-canvas shim as renderer.test.mjs: draws are recorded, and the
 * assertion is on WHICH frameset an enemy was drawn from. */
class FakeCtx {
  constructor(canvas) {
    this.canvas = canvas;
    this.globalAlpha = 1;
    this.globalCompositeOperation = "source-over";
    this.fillStyle = "#000";
    this.strokeStyle = "#000";
    this.lineWidth = 1;
    this.imageSmoothingEnabled = true;
    this.draws = [];
    this.rects = [];
    this._stack = [];
  }
  save() { this._stack.push([this.globalAlpha, this.globalCompositeOperation]); }
  restore() { const s = this._stack.pop(); if (s) [this.globalAlpha, this.globalCompositeOperation] = s; }
  drawImage(img, ...rest) { this.draws.push({ img, alpha: this.globalAlpha, op: this.globalCompositeOperation, rest }); }
  fillRect(x, y, w, h) { this.rects.push({ x, y, w, h, fillStyle: this.fillStyle }); }
  strokeRect() {}
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  arc() {}
  ellipse() {}
  stroke() {}
  fill() {}
  translate() {}
  scale() {}
  rotate() {}
  setLineDash() {}
  getImageData(x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; }
  createLinearGradient() { return { addColorStop() {} }; }
}
class FakeCanvas {
  constructor(w = 0, h = 0) {
    this.width = w;
    this.height = h;
    this._ctx = new FakeCtx(this);
  }
  getContext() { return this._ctx; }
}
globalThis.OffscreenCanvas = FakeCanvas;
const { Renderer } = await import("../js/render/renderer.js");

test("renderer draws variants from their own palettes, with an amber burst laser", () => {
  const r = new Renderer(new FakeCanvas());
  r.cam = { x: 0, y: 0 };
  const burst = createEnemy("soldier-burst", 100, 100);
  const swift = createEnemy("hunter-swift", 200, 100);
  const scene = { enemies: [burst, swift] };
  r.drawEnemies(r.g, scene, 0);
  const imgs = r.g.draws.map((d) => d.img);
  const burstFrames = new Set([...r.sprites.soldierBurst.idle, ...r.sprites.soldierBurst.walk, ...r.sprites.soldierBurst.attack]);
  const baseFrames = new Set([...r.sprites.soldier.idle, ...r.sprites.soldier.walk, ...r.sprites.soldier.attack]);
  assert.ok(imgs.some((i) => burstFrames.has(i)), "burst soldier drawn from the burst frameset");
  assert.ok(!imgs.some((i) => baseFrames.has(i)), "burst soldier never drawn from the base frameset");
  assert.ok(imgs.some((i) => r.sprites.hunterSwift.includes(i)), "rapid hunter drawn from the swift frameset");
  assert.ok(!imgs.some((i) => r.sprites.hunter.includes(i)), "rapid hunter never drawn from the base frameset");
  // The aim laser is the pre-shot tell: amber and 2px for the burst variant.
  r.g.rects.length = 0;
  burst.state = "aim";
  burst.stateTime = 0.35;
  r.drawEnemies(r.g, scene, 0);
  const laser = r.g.rects.filter((rc) => rc.fillStyle === "#ffcc33" && rc.h === 2);
  assert.equal(laser.length, 1, "burst aim laser is amber and thick");
});
