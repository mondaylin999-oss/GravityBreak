import test from "node:test";
import assert from "node:assert/strict";
import { MechBoss } from "../js/game/bosses.js";
import { ELECTRIC_CYCLE } from "../js/game/hazards.js";
import { GameScene } from "../js/game/scene.js";
import { makeInput } from "./helpers.mjs";

/*
 * Evolution Pass 47 (R5-6) — boss depth.
 *
 * Shipped: the Mech's phase-3 side-lasers, on the shipped electric
 * cycle. Reverted in the same pass (documented in bosses.js, not
 * tested here because it does not exist): the Warden's phase-3
 * centre well — it cost a clean boss-bot win on seed 606.
 *
 * The Core was re-audited, not changed (EVOLUTION_PASS_47.md).
 */

const DT = 1 / 120;
const ARENA = { w: 544, h: 288, floorY: 256 };
const LASER_H = ARENA.floorY - 24;

function mechStubScene() {
  return {
    player: { cx: 272, cy: 240, x: 267, y: 229, gravDir: 1 },
    sfx() {}, shake() {}, flashScreen() {}, slowMotion() {}, bossPhaseCine() {},
    forcePlayerGravity() {},
    projectiles: { spawn() {} },
    particles: { burst() {}, spawn() {} },
  };
}

const laserHazards = (b) => b.hazards.filter((h) => h.w === 10 && h.h === LASER_H && (h.x === 20 || h.x === ARENA.w - 30));
const vbeams = (b) => b.warnings.filter((w) => w.kind === "vbeam");

function drive(boss, scene, seconds, sample) {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    boss.update(DT, scene);
    if (sample) sample(boss, (i + 1) * DT);
  }
}

test("Mech side-lasers do not exist before phase 3", () => {
  const boss = new MechBoss(ARENA);
  const scene = mechStubScene();
  boss.phase = 2;
  boss.setState("walk");
  let seen = 0;
  drive(boss, scene, 6, (b) => { seen += laserHazards(b).length + vbeams(b).length; });
  assert.equal(seen, 0, "no laser hazards or telegraphs in phase 2");
});

test("Mech phase-3 side-lasers follow the electric cycle: off, warn, live", () => {
  const boss = new MechBoss(ARENA);
  const scene = mechStubScene();
  boss.phase = 3;
  boss.onPhase(); // entering phase 3 restarts the cycle at "off"
  boss.setState("walk");
  const { off, warn, on } = ELECTRIC_CYCLE;
  const seen = { hazardBeforeWarn: 0, warnWindow: 0, liveWindow: 0, hazardInSecondOff: 0 };
  // Window checks read the boss's own accumulated cycle clock: the
  // test's multiplied frame time drifts a frame against it at the
  // boundaries, and the clock is what electricState consumes.
  drive(boss, scene, off + warn + on + off, (b) => {
    const t = b.laserTimer;
    const hz = laserHazards(b);
    const vb = vbeams(b);
    if (t < off + warn && hz.length) seen.hazardBeforeWarn++;
    if (t >= off && t < off + warn && vb.length && !vb[0].active) seen.warnWindow++;
    if (t >= off + warn && t < off + warn + on) {
      if (hz.length === 2 && hz.every((h) => h.dmg === 1)) seen.liveWindow++;
      assert.ok(vb.some((w) => w.active), "live beams draw their active telegraph");
    }
    if (t >= off + warn + on && hz.length) seen.hazardInSecondOff++;
  });
  assert.equal(seen.hazardBeforeWarn, 0, "no beam damage before the warn window ends");
  assert.ok(seen.warnWindow > 0, "the flicker-warn telegraph shows before every live window");
  assert.ok(seen.liveWindow > 0, "both side columns go live on cycle");
  assert.equal(seen.hazardInSecondOff, 0, "beams cut out when the cycle returns to off");
});

test("Mech side-laser columns are inset from both arena walls", () => {
  const boss = new MechBoss(ARENA);
  const scene = mechStubScene();
  boss.phase = 3;
  boss.onPhase();
  boss.setState("walk");
  let cols = null;
  drive(boss, scene, ELECTRIC_CYCLE.off + ELECTRIC_CYCLE.warn + 0.2, (b) => {
    const hz = laserHazards(b);
    if (hz.length === 2) cols = hz.map((h) => h.x).sort((a, z) => a - z);
  });
  assert.deepEqual(cols, [20, ARENA.w - 30]);
});

test("Mech phase-3 entry restarts the laser cycle (no beam out of nowhere)", () => {
  const boss = new MechBoss(ARENA);
  const scene = mechStubScene();
  boss.phase = 3;
  boss.setState("walk");
  drive(boss, scene, 4); // run past a live window so the timer is mid-cycle
  assert.ok(boss.laserTimer > 3.9);
  boss.phase = 2;
  boss.phase = 3;
  boss.onPhase();
  assert.equal(boss.laserTimer, 0, "onPhase restarts the cycle clock");
  let early = 0;
  drive(boss, scene, ELECTRIC_CYCLE.off + ELECTRIC_CYCLE.warn - 0.1, (b) => { early += laserHazards(b).length; });
  assert.equal(early, 0, "a full off+warn elapses before the first live beam after entry");
});

test("Mech side-lasers are live in the real 1-3 scene during phase 3", () => {
  const s = new GameScene({ levelId: "1-3", seed: 47 });
  const input = makeInput();
  s.boss.phase = 3;
  s.boss.onPhase();
  let liveFrames = 0;
  let earlyHazards = 0;
  for (let i = 0; i < Math.round(3 / DT); i++) {
    s.update(DT, input);
    input.endFrame();
    const hz = laserHazards(s.boss);
    if ((i + 1) * DT < ELECTRIC_CYCLE.off + ELECTRIC_CYCLE.warn && hz.length) earlyHazards++;
    if (hz.length === 2) liveFrames++;
    s.sfxQueue.length = 0;
  }
  assert.equal(earlyHazards, 0);
  assert.ok(liveFrames > 0, "both laser columns appear as real scene hazards in phase 3");
});
