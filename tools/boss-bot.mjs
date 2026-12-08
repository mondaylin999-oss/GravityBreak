// Boss, pressure & combat verification bot: `node tools/boss-bot.mjs [boss|pressure|pressure-ng|combat|combat-ng|all] [seed|levelId ...]`
//   pressure-ng — (Pass 10, §7.3) the pressure battery at NG+ tempo: full ability kit,
//              hazards scaled by NGPLUS_HAZARD_FACTOR. The per-hazard-kind evidence
//              NG+ ships on; `pressure` stays the story battery and must not move.
//   combat-ng — (Round 5, R5-5) the combat battery at NG+ tempo: full ability kit,
//              hazards AND enemies scaled by the game's own ngPlusHazards /
//              ngPlusEnemy — the killability evidence enemy scaling ships on;
//              `combat` stays the story battery and must not move.
//
// Fix Pass 8. The completability bot (tools/playtest-bot.mjs) proves level geometry with the real
// Player controller but ignores bosses, enemies and timed hazards. This tool fills the two gaps the
// author flagged in DEVELOPMENT_STATUS.md:
//
//   boss     — fights each boss level (1-3, 2-3, 5-3) inside a real GameScene with a scripted,
//              human-like strategy per boss: close during vulnerability windows, melee/shoot as the
//              game's kit intends, retreat or jump on telegraphs, flip gravity back after the Warden /
//              Core flip the room, ride the seeded RNG (GameScene opts.seed, Fix Pass 6) so every run
//              replays. Deaths are counted and the fight restarts on respawn, like a player retrying.
//   pressure — re-runs the playtest-bot search for every timed-hazard level with the REAL
//              hazards simulated per step, then replays the winning path to measure the
//              closest margin the pressure ever reached: chase wall (1-2), rising lava (4-2),
//              firestorm chase (4-3), falling debris (3-1, 3-3) and gunship + debris (3-2).
//              Electric tiles ('x', a shared 2.65 s pulse) are live in the same search on
//              the levels that have them (4-2, 4-3): a route must cross them while off.
//              Collapse tiles ('C') are live too (Fix Pass 12): the game's own Tilemap
//              timers run — 0.45 s of standing shakes the tile loose, it falls and
//              respawns 2.6 s later — so a route may cross them but not linger.
//   combat   — (Fix Pass 12) re-runs the search for every non-boss level with the REAL
//              regular enemies live: they update against a scene stub, the real
//              ProjectilePool steps every bolt/orb/shot, and combat resolution
//              replicates GameScene.combat() (melee/dash hits, contact damage, player
//              shots, orb destruction). Timed hazards and collapse tiles are live in
//              the same search. Damage is game-accurate (HP), not the pressure
//              check's no-hit bar. See combatCheck for the simplifications.
import { GameScene, maxHpForLevel } from "../js/game/scene.js";
import { Player } from "../js/entities/player.js";
import { createEnemy, ngPlusEnemy } from "../js/game/enemies.js";
import { ProjectilePool } from "../js/game/pools.js";
import { parseLevel } from "../js/levels/format.js";
import { LEVELS, abilitiesForLevel, getLevel } from "../js/levels/levelManager.js";
import { TRIAL_LEVELS } from "../js/levels/trials.js";
import { T } from "../js/engine/tilemap.js";
import { overlaps, sign } from "../js/engine/math.js";
import { TILE, VIEW_W, VIEW_H, PLAYER, ALL_ABILITIES } from "../js/config.js";
import { ChaseWall, RisingLava, Helicopter, Debris, electricState, ELECTRIC_CYCLE, NGPLUS_HAZARD_FACTOR, ngPlusHazards, scaledElectricCycle } from "../js/game/hazards.js";
import { createRng, hashString } from "../js/engine/rng.js";

const DT = 1 / 120; // the game's fixed step (js/main.js)

/* ------------------------------------------------------------------ shared helpers */
/** The horizontal melee box, for brain decisions. The brains never aim (no up/down + melee action), so the player's real meleeBox() is horizontal for them too — this copy must stay in sync with Player.meleeBox()'s "side" case. */
function meleeBoxFor(p) {
  const w = 20;
  return { x: p.facing > 0 ? p.x + p.w - 2 : p.x - w + 2, y: p.y - 2, w, h: p.h + 2 };
}
function bcx(b) {
  return b.x + b.w / 2;
}
function shotBand(p) {
  return { y0: p.cy - 5, y1: p.cy + 1 };
}
/** Standable surfaces (gravity +1) as {top, x0, x1}, merged per row. */
function surfaces(map) {
  const out = [];
  for (let ty = 1; ty < map.h; ty++) {
    let run = null;
    for (let tx = 0; tx < map.w; tx++) {
      const stand = map.isSolid(tx, ty) && !map.isSolid(tx, ty - 1);
      if (stand) {
        if (run && run.top === ty * TILE && run.x1 === tx * TILE) run.x1 = (tx + 1) * TILE;
        else {
          run = { top: ty * TILE, x0: tx * TILE, x1: (tx + 1) * TILE };
          out.push(run);
        }
      } else run = null;
    }
  }
  return out;
}

/**
 * Movement primitives shared by the boss brains. Each decide() call returns the {held, pressed}
 * sets for one simulation step. `jumpTo(feetTarget)` presses jump on the ground and spends the
 * double jump near the apex while the feet are still below the target — the way a player feathers
 * a high jump. `face(targetX)` turns the player (facing follows held direction).
 */
class Brain {
  constructor(scene) {
    this.s = scene;
    this.mem = {};
    this.lastDeaths = 0;
  }
  get p() {
    return this.s.player;
  }
  get b() {
    return this.s.boss;
  }
  move(held, tx, { sprint = true, dead = 4 } = {}) {
    const p = this.p;
    if (p.cx < tx - dead) {
      held.add("right");
      if (sprint) held.add("sprint");
    } else if (p.cx > tx + dead) {
      held.add("left");
      if (sprint) held.add("sprint");
    }
  }
  face(held, tx) {
    const p = this.p;
    const want = sign(tx - p.cx) || p.facing;
    if (p.facing !== want) held.add(want > 0 ? "right" : "left");
    return want;
  }
  jumpTo(held, pressed, feetTarget) {
    const p = this.p;
    held.add("jump");
    if (p.grounded || p.coyote > 0) pressed.add("jump");
    else if (p.jumpsLeft > 0 && p.vy * p.g > -30 && p.feetY > feetTarget) pressed.add("jump");
  }
  jumpOnce(held, pressed) {
    const p = this.p;
    held.add("jump"); // must stay held: an unheld jump is cut to a hop by the variable-jump rule
    if (p.grounded || p.coyote > 0) pressed.add("jump");
  }
  /** Press melee if the swing box (with current facing) would touch any of `bodies`. */
  meleeIf(held, pressed, bodies) {
    const p = this.p;
    if (p.meleeCooldown > 0) return false;
    const box = meleeBoxFor(p);
    if (bodies.some((bd) => overlaps(box, bd))) {
      pressed.add("melee");
      return true;
    }
    return false;
  }
  /** Press shot if a horizontal shot from here would cross `body` and energy allows. */
  shotIf(held, pressed, body) {
    const p = this.p;
    if (!p.has("shot") || p.shotCooldown > 0 || p.energy < 20) return false;
    const band = shotBand(p);
    if (body.y > band.y1 || body.y + body.h < band.y0) return false;
    const dir = sign(body.x + body.w / 2 - p.cx) || p.facing;
    if (dir !== p.facing) return false;
    if (Math.abs(body.x + body.w / 2 - p.cx) > 300) return false;
    pressed.add("shot");
    return true;
  }
  /**
   * Predictive projectile threats (Pass 9). Enemy projectiles fly straight at constant
   * velocity (orbs 110 px/s, sparks 95 px/s, no homing), so for each one compute the time
   * and distance of closest approach to the player's centre assuming the player holds
   * still. Round 1's radial repulsion only reacted inside 95 px and steered radially —
   * it walked the bot INTO orb rays while repositioning. Returns threats sorted by tca.
   */
  projectileThreats(maxT = 1.4) {
    const p = this.p;
    const out = [];
    for (const pr of this.s.projectiles.items) {
      if (!pr.active || pr.owner === "player") continue;
      const rx = pr.x + pr.w / 2 - p.cx, ry = pr.y + pr.h / 2 - p.cy;
      // Relative velocity (Pass 9): a falling/rising player moves into rays that a
      // stationary-player prediction calls safe — two traced orb hits were exactly that.
      const vx = pr.vx - p.vx, vy = pr.vy - p.vy;
      const vv = vx * vx + vy * vy;
      if (vv < 1) continue;
      let tca = -(rx * vx + ry * vy) / vv;
      if (tca < -0.05) continue; // already past and receding
      tca = Math.max(0, tca);
      if (tca > maxT) continue;
      const cxp = rx + vx * tca, cyp = ry + vy * tca;
      out.push({ pr, tca, dca: Math.hypot(cxp, cyp), dist: Math.hypot(rx, ry) });
    }
    return out.sort((a, z) => a.tca - z.tca);
  }
  /** The one threat that will actually hit a stationary player, if any. */
  incomingHit(maxT = 1.0, radius = 15) {
    return this.projectileThreats(maxT).find((t) => t.dca < radius) || null;
  }
  /**
   * Evade/deflect the worst incoming projectile. Returns true when it took the step.
   * Priority: deflect a deflectable orb that is about to arrive in front of the player
   * (melee destroys it — scene.js — it does NOT bounce back); dash through/away from a
   * point-blank threat (dash grants i-frames); otherwise move perpendicular to the
   * projectile's ray, which is the shortest exit from its path.
   */
  dodgeProjectiles(held, pressed) {
    const p = this.p;
    const hit = this.incomingHit(1.0, 17);
    if (!hit) {
      // Nothing will hit a stationary player. Still clear a deflectable orb that is
      // close and closing in front — it threatens wherever the bot moves next.
      if (p.meleeCooldown <= 0) {
        for (const t of this.projectileThreats(0.6)) {
          const pr = t.pr;
          if (pr.hp <= 0 || t.dist > 60) continue;
          const dir = sign(pr.x + pr.w / 2 - p.cx) || p.facing;
          if (dir !== p.facing) break;
          if (overlaps(meleeBoxFor(p), pr)) { pressed.add("melee"); return true; }
        }
      }
      return false;
    }
    const pr = hit.pr;
    // Deflect: orb on a collision course, arriving soon, roughly at body height.
    if (pr.hp > 0 && hit.tca < 0.6 && Math.abs(pr.y + pr.h / 2 - p.cy) < 20) {
      const dir = sign(pr.x + pr.w / 2 - p.cx) || p.facing;
      if (dir === p.facing) {
        if (overlaps(meleeBoxFor(p), pr)) { pressed.add("melee"); return true; }
        return true; // hold ground and face it; swing when it enters the box
      }
      if (hit.tca > 0.22) { held.add(dir > 0 ? "right" : "left"); return true; } // turn in time
      // Too late to turn: fall through to dash/dodge.
    }
    // Point-blank: dash away (i-frames cover the pass either way).
    if (hit.dist < 34 && hit.tca < 0.32 && p.has("dash") && p.dashCooldown <= 0) {
      const away = sign(p.cx - (pr.x + pr.w / 2)) || -p.facing;
      held.add(away > 0 ? "right" : "left");
      pressed.add("dash");
      return true;
    }
    // Perpendicular exit from the ray.
    const sp = Math.hypot(pr.vx, pr.vy) || 1;
    const px = -pr.vy / sp, py = pr.vx / sp; // unit perpendicular
    const side = (p.cx - (pr.x + pr.w / 2)) * px + (p.cy - (pr.y + pr.h / 2)) * py >= 0 ? 1 : -1;
    const hx = px * side;
    if (Math.abs(hx) > 0.4) {
      held.add(hx > 0 ? "right" : "left");
      held.add("sprint");
      return true;
    }
    // Ray is near-horizontal: leave its height band instead — jump (gravity-relative).
    // In noJumpEvade mode (Warden field safe-half) a jump would carry the player INTO
    // the field rect: slide horizontally instead.
    if (p.grounded && !this.noJumpEvade) { this.jumpOnce(held, pressed); return true; }
    if (p.grounded && this.noJumpEvade) {
      const away = sign(p.cx - (pr.x + pr.w / 2)) || 1;
      held.add(away > 0 ? "right" : "left");
      held.add("sprint");
      return true;
    }
    const away = sign(p.cx - (pr.x + pr.w / 2)) || 1;
    held.add(away > 0 ? "right" : "left");
    return true;
  }
  decide() {
    const held = new Set();
    const pressed = new Set();
    if (this.s.stats.deaths !== this.lastDeaths) {
      this.lastDeaths = this.s.stats.deaths;
      this.mem = {}; // boss was recreated on respawn: forget the old fight's plan
    }
    if (this.p.hanging) {
      pressed.add("up"); // a ledge grab mid-route: climb up and carry on (never hang idle)
      return { held, pressed };
    }
    if (!this.p.dead && this.s.phase === "play") this.think(held, pressed);
    // Any jump the brain started must stay held until the apex: releasing it early triggers the
    // variable-jump cut and turns the jump into a hop, whichever branch ran on later steps.
    if (!this.p.grounded && this.p.jumpCut) held.add("jump");
    return { held, pressed };
  }
  think() {}
}

/* ------------------------------------------------------------------ SECURITY MECH (1-3) */
class MechBrain extends Brain {
  think(held, pressed) {
    const p = this.p;
    const b = this.b;
    const floorY = b.arena.floorY;
    // Shockwaves from a stomp landing travel along the floor — jump them in any state.
    const wave = b.hazards.find((h) => h.h <= 16 && h.y + h.h > floorY - 20 && Math.abs(h.x + h.w / 2 - p.cx) < 34);
    if (wave && p.grounded) {
      this.jumpOnce(held, pressed);
      return;
    }
    switch (b.state) {
      case "vent": {
        this.mem.stompDir = null;
        // Reactor exposed. The stomp/charge shockwave spawns AT the boss's edge and travels
        // outward, so the melee spot is inside the wave on the first frames: wait ~46px out,
        // jump the wave as it passes (handled above), then close in for the rest of the window.
        let side;
        if (b.x < 70) side = 1;
        else if (b.x + b.w > b.arena.w - 70) side = -1;
        else side = p.cx <= bcx(b) ? -1 : 1;
        const waveOut = b.hazards.some((h) => h.h <= 16 && Math.abs(h.x + h.w / 2 - p.cx) < 76);
        // Stand points are player.x targets with exact margins: far enough out that the body's
        // contact box (inset 4px) cannot touch the player, close enough that the 20px melee
        // box still reaches the reactor (weak box inset 10px, 24 wide).
        const meleeX = side < 0 ? b.x - 13 : b.x + b.w + 4;
        const waitX = side < 0 ? b.x - 58 : b.x + b.w + 48;
        const standX = b.stateTime < 0.45 || waveOut ? waitX : meleeX;
        // Approach the last stretch at run speed: a sprint-speed friction stop overshoots
        // ~10px and can settle the player inside the contact box.
        if (Math.abs(p.cx - (standX + p.w / 2)) > 2) this.move(held, standX + p.w / 2, { dead: 2, sprint: Math.abs(p.cx - (standX + p.w / 2)) > 60 });
        else if (standX === meleeX) {
          this.face(held, bcx(b));
          this.meleeIf(held, pressed, b.bodies().filter((x) => x.weak));
        }
        break;
      }
      case "stomp": {
        // The leap locks onto the player's position at 0.6s and lands at ~1.4s. Sprint one way
        // during the telegraph, then reverse once the target is locked and run back under the leap.
        if (b.stateTime < 0.1 && this.mem.stompDir == null) {
          let away = p.cx <= bcx(b) ? -1 : 1;
          if (away < 0 && p.cx < 80) away = 1;
          else if (away > 0 && p.cx > b.arena.w - 80) away = -1;
          this.mem.stompDir = away;
        }
        const dir = b.stateTime < 0.62 ? this.mem.stompDir ?? 1 : -(this.mem.stompDir ?? 1);
        held.add(dir > 0 ? "right" : "left");
        held.add("sprint");
        break;
      }
      case "laser":
        // Beam sits 25px above the floor for 0.9s (0.85-1.75): jump late, then spend the
        // double jump near the apex so the feet stay above the beam line until it cuts out.
        if (b.stateTime > 0.68 && b.stateTime < 0.9 && p.grounded) this.jumpOnce(held, pressed);
        else if (b.stateTime >= 0.9 && !p.grounded && p.jumpsLeft > 0 && p.vy * p.g > -10 && p.feetY > floorY - 44) {
          held.add("jump");
          pressed.add("jump");
        } else if (b.stateTime <= 0.68) this.move(held, bcx(b) + (p.cx <= bcx(b) ? -110 : 110));
        break;
      case "missiles": {
        // Markers are fixed once cast: stand in a gap between them.
        let tx = p.cx;
        const danger = b.missiles.filter((m) => m.t < 1.3).map((m) => [m.x - 20, m.x + 20]);
        const inside = danger.find(([a, z]) => p.cx > a && p.cx < z);
        if (inside) tx = p.cx - inside[0] < inside[1] - p.cx ? inside[0] - 8 : inside[1] + 8;
        tx = Math.max(26, Math.min(b.arena.w - 26, tx));
        this.move(held, tx);
        break;
      }
      case "charge":
        if (b.stateTime >= 0.7) {
          // Boss crosses the floor at 330px/s: double-jump over it.
          if (Math.abs(bcx(b) - p.cx) < 140 && p.feetY > floorY - 58) this.jumpTo(held, pressed, floorY - 60);
        } else this.move(held, bcx(b) + (p.cx <= bcx(b) ? -100 : 100));
        break;
      default: {
        // walk / intro: hold a standoff off the body edge (the boss walks AT the player).
        const tx = p.cx <= bcx(b) ? b.x - 78 : b.x + b.w + 78;
        this.move(held, Math.max(26, Math.min(b.arena.w - 26, tx)), { sprint: false });
      }
    }
  }
}

/* ------------------------------------------------------------------ GRAVITY WARDEN (2-3) */
class WardenBrain extends Brain {
  constructor(scene) {
    super(scene);
    this.plats = surfaces(scene.map);
  }
  /** Nearest open column (60/272/484) that does not pass within 55px of the boss:
   *  rising/falling in the boss's own column grazes its body hazard (traced, Pass 9). */
  openColumn() {
    const cols = [60, 272, 484].filter((c) => Math.abs(c - (this.b.x + 14)) >= 55);
    return cols.reduce((a, z) => (Math.abs(z - this.p.cx) < Math.abs(a - this.p.cx) ? z : a), cols[0] ?? 272);
  }
  surface() {
    const p = this.p;
    if (!p.grounded) return "air";
    if (p.g === -1) return p.y < 40 ? "ceiling" : "under"; // true ceiling vs a platform underside
    if (p.feetY >= this.b.arena.floorY - 6) return "floor";
    if (p.feetY <= 100) return "highplat";
    return "platform";
  }
  think(held, pressed) {
    const p = this.p;
    const b = this.b;
    const mid = b.arena.h / 2;
    const surf = this.surface();
    // Contact guard (Pass 9): the boss body is a hazard (inset only 4px) whenever it is
    // visible. Round-1/2 traces showed most damage was contact GRAZES — the bot creeping
    // or overshooting to within a px of the box, then a state change ticking damage
    // before a shrink-fit guard could react. Guard a 6px BUFFER around the body instead:
    // melee stand points sit exactly at the buffer edge (6-10px clearance), so legal
    // attacks never trigger it, but drift is corrected before real overlap.
    if (b.alpha > 0.5 && !p.dashing && overlaps(p, { x: b.x - 6, y: b.y - 6, w: b.w + 12, h: b.h + 12 })) {
      const away = p.cx <= b.x + 14 ? -1 : 1;
      held.add(away > 0 ? "right" : "left");
      held.add("sprint");
      return;
    }
    // Where do we need to be?
    let mode = surf === "air" ? this.mem.mode || "floor" : surf;
    if (b.state === "field") mode = b.fieldHalf === 0 ? "floor" : "ceiling"; // be in the half it does NOT fill
    else if (b.state === "exposed" || b.state === "teleportIn") {
      const cy = b.y + 14;
      mode = cy < 95 ? "ceiling" : cy > 175 ? "floor" : "platform";
    } else if (b.state === "orbs") mode = surf === "air" ? this.mem.mode || "floor" : surf;
    this.mem.mode = mode;

    // Threat check BEFORE the underside block (Pass 9): the under-block returns early
    // and an orb caught the bot there in round 2. On an underside the dodge is to flip
    // out of the lane and fall/rise clear.
    if (surf === "under" && b.state !== "field" && b.state !== "flipField" && this.incomingHit(0.9, 17)) {
      if (p.grounded && p.flipCooldown <= 0) { pressed.add("gravity"); return; }
      if (this.dodgeProjectiles(held, pressed)) return;
    }
    if (surf === "under") {
      // Centre-spot window opening (Pass 9): flip straight down off the underside —
      // the open-column/ceiling routing ate a whole 1.8s window in the step trace.
      if (mode === "platform" && (b.state === "teleportIn" || b.vulnerable)) {
        if (p.grounded && p.flipCooldown <= 0) { pressed.add("gravity"); return; }
      }
      // Stuck on a platform underside after a flip: drop if the floor is wanted, walk the
      // underside to an open column and rise if the ceiling is wanted, or drop onto the mid
      // platform below when that is the target (the two platform rows share spans).
      if (mode === "floor" || (mode === "platform" && p.y < 120)) {
        if (p.grounded && p.flipCooldown <= 0) pressed.add("gravity");
      } else {
        const open = [60, 272, 484].reduce((a, z) => (Math.abs(z - p.cx) < Math.abs(a - p.cx) ? z : a), 60);
        this.move(held, open);
      }
      return;
    }

    if (b.state === "field") {
      // Box-truth escape (Pass 9): the boss PICKS the half by the player's centre at
      // cast time, but DAMAGE is by box overlap with the rect (top: y 32..mid, bottom:
      // y mid..mid+112, x 16..arena.w-16). A mid-platform stand (box 138-160) overlaps
      // BOTH rects, and a player who was airborne at cast time can land in the rect the
      // centre-check calls safe. So: escape iff the BOX overlaps the actual rect.
      const rect = { x: 16, y: b.fieldHalf === 0 ? 32 : mid, w: b.arena.w - 32, h: mid - 32 };
      if (!overlaps(p, rect)) {
        // Safe: don't idle in an orb lane while the field burns itself out — but
        // never JUMP to dodge here: a jump from the safe half enters the rect.
        this.noJumpEvade = true;
        this.dodgeProjectiles(held, pressed);
        this.noJumpEvade = false;
        return;
      }
      const inSpan = this.plats.some((sf) => p.cx > sf.x0 - 6 && p.cx < sf.x1 + 6);
      const openCol = this.openColumn();
      if (b.fieldHalf === 0) {
        // Need the box fully below the rect: floor (234-256) or a mid underside (176-198).
        if (surf === "ceiling") {
          // Flip down IMMEDIATELY (Pass 9): walking to an open column first made the
          // fall exit the rect after activation. Falling inside a span lands on the
          // high platform, whose outer-edge drop (below) is the faster second stage.
          if (p.grounded && p.flipCooldown <= 0) pressed.add("gravity");
        } else if (surf === "highplat") {
          // Drop via the OUTER edge: it falls past the mid row (spans align) straight
          // to the floor — one stage. The inner/nearest edge lands on the mid row,
          // whose box still overlaps the rect, and the second walk-off is too slow.
          const span = this.plats.find((sf) => sf.top === p.feetY && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4);
          if (span) this.move(held, (span.x0 + span.x1) / 2 < 272 ? span.x0 - 12 : span.x1 + 12);
          else this.move(held, 272);
        } else if (surf === "platform") {
          // Mid row: nearest edge — only ~6px of fall clears the rect, then the floor.
          const span = this.plats.find((sf) => sf.top === p.feetY && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4);
          if (span) this.move(held, p.cx - span.x0 < span.x1 - p.cx ? span.x0 - 12 : span.x1 + 12);
          else this.move(held, 272);
        } else if (surf === "air") {
          // Falling with g=+1 exits downward; RISING with g=-1 goes deeper — flip out.
          if (p.g === -1 && p.flipCooldown <= 0) pressed.add("gravity");
          else this.move(held, openCol); // fall to the floor in a clear column
        }
      } else {
        // Need the box fully above the rect: ceiling (32-54), high platform (58-80)
        // or a high underside (96-118).
        if (surf === "floor") {
          // Rise in an open column: rising inside a span lands on the mid underside
          // (176-198, inside this rect). Get to a column FAST — dash if it helps,
          // walk only while there is clearly time, otherwise flip now and take the
          // underside route (the under-block walks it to a column and rises).
          const dist = Math.abs(p.cx - openCol);
          if (inSpan && dist > 28 && b.stateTime < 0.6 && p.has("dash") && p.dashCooldown <= 0 && p.grounded) {
            held.add(openCol > p.cx ? "right" : "left");
            pressed.add("dash");
          } else if (inSpan && dist >= 8 && b.stateTime < 0.35) this.move(held, openCol);
          else if (p.grounded && p.flipCooldown <= 0) pressed.add("gravity");
        } else if (surf === "platform") {
          // On a mid platform: flip up onto the high underside above (96-118, safe).
          if (p.grounded && p.flipCooldown <= 0) pressed.add("gravity");
        } else if (surf === "air") {
          // Falling with g=+1 goes deeper into the bottom rect — flip and rise out.
          if (p.g === 1 && p.flipCooldown <= 0) pressed.add("gravity");
          else this.move(held, openCol);
        }
      }
      return;
    }


    // Threat check BEFORE gravity management (Pass 9): round-2 traces showed an orb hit
    // taken mid-transition because every gravity branch returns early and the bot was
    // blind while flipping. Field state is exempt — its escape runs through the gravity
    // and field branches below, and the field branch dodges orbs in the safe half.
    if (b.state !== "field" && b.state !== "flipField" && this.incomingHit(0.9, 17)) {
      this.dodgeProjectiles(held, pressed);
      return;
    }

    // Gravity management: flip only from a stable stance, and only toward the wanted surface.
    const wantG = mode === "ceiling" ? -1 : 1;
    if (mode !== "platform" && p.grounded && p.gravDir !== wantG && p.flipCooldown <= 0) {
      pressed.add("gravity");
      return;
    }
    if (mode === "platform" && surf === "ceiling") {
      // Drop from the ceiling toward the boss's platform spot. Align on the ceiling with
      // the melee STAND POINT beside the boss (Pass 9), not a platform centre: the fall
      // then passes beside the body (through the central gap) instead of onto it.
      const tx = (p.cx <= b.x + 14 ? b.x - 20 : b.x + b.w + 10) + p.w / 2;
      if (Math.abs(p.cx - tx) > 8) this.move(held, tx);
      else if (p.grounded && Math.abs(p.vx) < 50) {
        // Settle first (Pass 9): flipping with sprint momentum carries the fall
        // ~15-20px sideways — straight into the boss's column.
        pressed.add("gravity");
        this.mem.dropping = true;
      }
      return;
    }
    if (mode === "platform" && surf === "floor") {
      // No direct climb (96px rise > jump+double-jump 93px): go via the ceiling —
      // EXCEPT during the exposed window (Pass 9): the centre spot floats low enough
      // that a jump+double-jump from the floor beside it lands melee hits, and the
      // ceiling route kept dropping the bot through the boss's column for contact hits.
      if (!b.vulnerable && b.state !== "teleportIn" && p.grounded && p.flipCooldown <= 0) {
        pressed.add("gravity");
        return;
      }
    }
    if (mode === "platform" && surf === "air" && this.mem.dropping) {
      // Fall toward the STAND POINT beside the boss, never its centre (Pass 9): the
      // round-2 trace showed this branch steering the fall straight onto the body hazard.
      const standCx = (p.cx <= b.x + 14 ? b.x - 20 : b.x + b.w + 10) + p.w / 2;
      this.move(held, standCx);
      return;
    }

    // Field attack: the rect fills the half the player was in at cast time. Escape during the
    // 1.05s warning — flip off the ceiling, walk off a platform into the central gap and drop,
    // or flip up from the floor.
    // An orb that will actually hit outranks everything except a field escape (Pass 9:
    // predictive, not the round-1 point-blank check — by 32px it is usually too late).
    if (this.incomingHit(0.9, 17)) {
      this.dodgeProjectiles(held, pressed);
      return;
    }

    // Teleport transit: the destination is picked >90px from the player, and the exposed
    // window is 1.25-1.8s. While the boss is gone, clear lingering orbs first (they are
    // the round-1 chip-damage source), then loiter near the centre.
    if (b.state === "teleportOut") {
      if (this.dodgeProjectiles(held, pressed)) return;
      if (surf === "floor" || surf === "ceiling" || surf === "platform") this.move(held, 272);
      return;
    }
    // teleportIn: the landing spot is already fixed — pre-position NOW (Pass 9): sprint
    // toward the melee stand point on the correct surface so the whole exposed window is
    // spent swinging, not travelling. Dash the last stretch when aligned.
    if (b.state === "teleportIn" && surf !== "air" && mode === surf) {
      const standX = p.cx <= b.x + 14 ? b.x - 20 : b.x + b.w + 10;
      const tx = standX + p.w / 2;
      if (Math.abs(p.cx - tx) > 100 && p.grounded && p.has("dash") && p.dashCooldown <= 0) {
        // Dash covers ~54px + momentum: only dash when it cannot overshoot the stand point.
        held.add(tx > p.cx ? "right" : "left");
        pressed.add("dash");
        return;
      }
      if (Math.abs(p.cx - tx) > 3) { this.move(held, tx, { dead: 3, sprint: Math.abs(p.cx - tx) > 55 }); return; }
      this.face(held, b.x + 14);
      return;
    }
    if ((b.state === "teleportIn" || b.state === "exposed") && p.grounded && p.has("dash") && p.dashCooldown <= 0 && Math.abs(b.x + 14 - p.cx) > 70 && surf !== "air") {
      held.add(b.x + 14 > p.cx ? "right" : "left");
      pressed.add("dash");
      return;
    }

    // Attack during the exposed window.
    if (b.vulnerable) {
      const weak = b.bodies().filter((x) => x.weak);
      const dx = b.x + 14 - p.cx;
      if (surf === "platform" || surf === "floor" || surf === "ceiling") {
        // Pin x BESIDE the body and jump straight up from there (Pass 9). Round-2 traces
        // showed the old flow — face() first, sprint approach — drifting the player a
        // few px INTO the contact hazard on most windows. Beside the boss the player box
        // (standX gives 6-10px clearance past the inset hazard) can rise through the
        // boss's band and swing with zero contact overlap.
        const standX = p.cx <= b.x + 14 ? b.x - 20 : b.x + b.w + 10;
        const standCx = standX + p.w / 2;
        if (Math.abs(p.cx - standCx) > 3) {
          // Sprint only on a continuous surface: if the stand point is off this
          // platform's span, the approach ends in an edge fall beside the boss, and
          // sprint momentum drifts the fall ~20px into the body (step-traced, Pass 9).
          const span = this.plats.find((sf) => sf.top === p.feetY && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4);
          const offSpan = (surf === "platform" || surf === "highplat") && span && (standCx < span.x0 || standCx > span.x1);
          this.move(held, standCx, { dead: 3, sprint: !offSpan && Math.abs(p.cx - standCx) > 55 });
          return;
        }
        this.face(held, b.x + 14);
        if (this.meleeIf(held, pressed, weak)) return;
        // Boss floats off the surface: jump (and double-jump) to reach its band, swing in the air.
        // Only jump once approach momentum has settled (Pass 9): jumping at run speed
        // drifts the arc ~15px toward the boss and grazes the contact hazard.
        const needJump = surf !== "ceiling" ? p.feetY - 4 > weak[0].y + weak[0].h : p.y + p.h + 4 < weak[0].y;
        if (Math.abs(dx) < 95 && needJump && Math.abs(p.vx) < 60) this.jumpTo(held, pressed, weak[0].y + weak[0].h - 6);
      } else if (surf === "air") {
        // Airborne beside/above the boss (e.g. falling past a platform spot): swing if the
        // box reaches, and steer back toward the stand side — never toward the body.
        if (this.meleeIf(held, pressed, weak)) return;
        const standCx = (p.cx <= b.x + 14 ? b.x - 20 : b.x + b.w + 10) + p.w / 2;
        if (Math.abs(p.cx - standCx) > 2) this.move(held, standCx, { dead: 2 });
      }
      return;
    }

    // Survive: orbs live 4s and linger into later states, so dodge on every survive step;
    // otherwise keep a standoff from the teleporting boss.
    if (this.dodgeProjectiles(held, pressed)) return;
    if (!held.size && (surf === "floor" || surf === "ceiling" || surf === "platform")) this.move(held, b.x + 14 + (p.cx <= b.x + 14 ? -70 : 70), { sprint: false });
  }
}

/* ------------------------------------------------------------------ SINGULARITY CORE (5-3) */
class CoreBrain extends Brain {
  constructor(scene) {
    super(scene);
    this.plats = surfaces(scene.map).filter((sf) => sf.top < scene.boss.arena.floorY - 40);
  }
  platNear(x, top) {
    return this.plats.filter((sf) => sf.top === top).reduce((a, sf) => (Math.abs((sf.x0 + sf.x1) / 2 - x) < Math.abs((a.x0 + a.x1) / 2 - x) ? sf : a), this.plats.find((sf) => sf.top === top));
  }
  surfOf() {
    const p = this.p;
    const floorY = this.b.arena.floorY;
    return !p.grounded ? "air" : p.g === -1 ? (p.y < 40 ? "ceiling" : "under") : p.feetY >= floorY - 6 ? "floor" : p.feetY;
  }
  think(held, pressed) {
    const p = this.p;
    const b = this.b;
    const nodes = b.bodies().filter((x) => x.node && x.node.hp > 0);
    const surf = this.surfOf();
    // Heart contact guard (Pass 9): the heart's hazard (inset 6px) is live in every
    // state. Travel and survival falls kept grazing its corners by 1-2px; guard a
    // 6px buffer and step out horizontally. Exempt during exposed: the apex-melee
    // geometry there clears the real hazard by design.
    if (!b.vulnerable && overlaps(p, { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 })) {
      const away = p.cx <= b.x + 20 ? -1 : 1;
      held.add(away > 0 ? "right" : "left");
      held.add("sprint");
      return;
    }

    // Pillars are locked in at cast time and one always targets the player. Columns are 32px
    // wide on a 48px grid, so the safe gaps between adjacent pillars are ~16px: pick the
    // nearest player position that is outside EVERY column, not just the current one.
    // Pure survival for the whole state (Pass 9): no node engagement under the pillars.
    if (b.state === "pillars" && b.pillars.length) {
      const inside = (x) => b.pillars.some((px) => x > px - 2 && x < px + 34);
      // A lingering spark from the last spiral can cross the safe gap: hop it (a
      // vertical exit keeps the player inside the same safe column).
      if (!inside(p.cx) && p.grounded && this.incomingHit(0.6, 16)) { this.jumpOnce(held, pressed); return; }
      if (inside(p.cx) && typeof surf === "number" && surf !== 240) {
        // On a platform inside a column: exit by the nearest platform edge and drop —
        // walking the platform toward a floor candidate wastes the escape time.
        const span = this.plats.find((sf) => sf.top === surf && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4);
        if (span) { this.move(held, p.cx - span.x0 < span.x1 - p.cx ? span.x0 - 12 : span.x1 + 12); return; }
      }
      if (inside(p.cx)) {
        const cands = [];
        for (const px of b.pillars) cands.push(px - 8, px + 40);
        const safe = cands.filter((c) => !inside(c)).sort((a, z) => Math.abs(a - p.cx) - Math.abs(z - p.cx));
        if (safe.length) this.move(held, safe[0]);
        else {
          // Every edge candidate is covered by another pillar: go to the centre of
          // the nearest grid column that has no pillar at all.
          const gaps = [];
          for (let c = 1; c < Math.floor(b.arena.w / 48) - 1; c++) if (!inside(c * 48 + 24)) gaps.push(c * 48 + 24);
          if (gaps.length) this.move(held, gaps.sort((a, z) => Math.abs(a - p.cx) - Math.abs(z - p.cx))[0]);
        }
      }
      return; // hold the safe column until the pillars cut out (1.9s)
    }
    // Pull: during the 0.9s warning, run AWAY to the far side (Pass 9 pre-positioning);
    // once it bites, fight the drag and dash out if it is winning.
    if (b.state === "pull") {
      // On a top platform, leave by the NEAR edge first (Pass 9): running off in the
      // away direction crosses the node sitting on the platform and grazes it.
      if (typeof surf === "number" && surf === 96) {
        const span = this.plats.find((sf) => sf.top === 96 && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4);
        if (span) { this.move(held, p.cx <= (span.x0 + span.x1) / 2 ? span.x0 - 10 : span.x1 + 10); return; }
      }
      const away = p.cx <= b.x + 20 ? -1 : 1;
      if (b.stateTime < 0.9) {
        // Warning: get to the far wall-side floor (or hold it), but nodes may still be
        // engaged if we are already standing at one — the drag has not started.
        if (Math.abs(p.cx - (b.x + 20)) < 190 && p.grounded) {
          held.add(away > 0 ? "right" : "left");
          held.add("sprint");
          return;
        }
      } else {
        held.add(away > 0 ? "right" : "left");
        held.add("sprint");
        if (Math.abs(p.cx - (b.x + 20)) < 120 && p.has("dash") && p.dashCooldown <= 0) {
          held.add(away > 0 ? "right" : "left");
          pressed.add("dash");
        }
        return;
      }
    }
    // Spiral ACTIVE = pure survival (Pass 9): sparks (hp 0, undodgeable by melee) radiate
    // from the centre and reach every surface; density falls with radius, so hold a far
    // corner and sidestep individual sparks predictively. No greedy node damage.
    if (b.state === "spiral" && b.stateTime >= 0.6) {
      // Node airspace guard (Pass 9): if the spiral catches the player transiting a
      // high node's column (ceiling walk / drop), exit horizontally away from the
      // node FIRST — the corner route falls straight through the node's hazard.
      const ndAir = nodes.find((nd) => Math.abs(p.cx - (nd.x + 8)) < 26 && p.feetY < 130 && nd.y < 100);
      if (ndAir) { this.move(held, p.cx <= ndAir.x + 8 ? ndAir.x - 30 : ndAir.x + 38); return; }
      if (typeof surf === "number" && surf === 96) {
        // Exit AWAY from the node on this platform (Pass 9): exiting toward the span
        // centre's side can mean running straight through the node.
        const span = this.plats.find((sf) => sf.top === 96 && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4);
        const nd = nodes.find((n) => Math.abs(n.x + 8 - (span ? (span.x0 + span.x1) / 2 : p.cx)) < 60);
        if (span) { this.move(held, nd && p.cx > nd.x + 8 ? span.x1 + 10 : span.x0 - 10); return; }
      }
      if (this.dodgeProjectiles(held, pressed)) return;
      const cornerX = p.cx <= b.x + 20 ? 44 : b.arena.w - 44;
      const distC = Math.hypot(p.cx - (b.x + 20), p.cy - (b.y + 20));
      if (distC < 150 || Math.abs(p.cx - cornerX) > 30) this.move(held, cornerX);
      return;
    }

    if (b.state === "exposed") return this.heartPhase(held, pressed, surf);
    if (!nodes.length) {
      // Between cycles: drift toward the next node's side, stay out of the centre.
      this.dodgeProjectiles(held, pressed);
      return;
    }
    // Safe-state engagement only (rest, spiral/pull warnings, intro): lingering sparks
    // from a just-ended spiral still outrank greed.
    if (this.incomingHit(0.7, 16)) {
      this.dodgeProjectiles(held, pressed);
      return;
    }
    this.engageNode(held, pressed, nodes, surf);
  }
  engageNode(held, pressed, nodes, surf) {
    const p = this.p;
    const b = this.b;
    // Target the floor node first (no route needed), then the high node on our side.
    const node = nodes.find((n) => n.y > 180) || (nodes.length > 1 ? (Math.abs(nodes[0].x + 8 - p.cx) < Math.abs(nodes[1].x + 8 - p.cx) ? nodes[0] : nodes[1]) : nodes[0]);
    // Stand points give 5px clearance from the node's contact hazard (inset 2px);
    // round 1's -8 stand had ZERO clearance and jump drift caused contact grazes.
    const standL = node.x - 16, standR = node.x + 22;
    // Sticky stand side (Pass 9): choosing by current cx flips mid-jump when drift
    // carries the player past the node's centre line, and the new steer then pushes
    // it THROUGH the node. Commit to a side until the node dies or we reach the floor.
    if (this.mem.standNode !== node || (typeof surf === "number" && surf === 240)) {
      this.mem.standNode = node;
      this.mem.standSide = p.cx <= node.x + 8 ? -1 : 1;
    }
    const standX = this.mem.standSide < 0 ? standL : standR;
    // Crossing guard (Pass 9): if the stand point is on the far side of the node, the
    // walk there crosses the contact hazard (two traced 1px grazes on the top
    // platforms were exactly this approach walk). Jump OVER the node instead.
    if (p.grounded && p.g === 1) {
      const nodeCx = node.x + 8;
      const standCx = standX + p.w / 2;
      const crossing = (p.cx < nodeCx - 2 && standCx > nodeCx + 2) || (p.cx > nodeCx + 2 && standCx < nodeCx - 2);
      if (crossing) {
        const edgeDist = Math.abs(p.cx - (node.x + 8)) - 14;
        if (edgeDist < 40) this.jumpTo(held, pressed, node.y - 24);
        this.move(held, standCx, { sprint: false });
        return;
      }
    }
    if (node.y > 180) {
      // Low node: melee it from the floor beside it; shoot it from range while closing.
      if (surf === "floor") {
        this.face(held, node.x + 8);
        if (this.meleeIf(held, pressed, [node])) return;
        if (this.shotIf(held, pressed, node)) return;
        this.move(held, standX + p.w / 2, { dead: 2, sprint: Math.abs(p.cx - (standX + p.w / 2)) > 60 });
        return;
      }
      // Get to the floor: flip down off a ceiling/underside, or drop off a platform.
      if (surf === "ceiling" || surf === "under") {
        if (p.grounded && p.flipCooldown <= 0) pressed.add("gravity");
        return;
      }
      if (surf === "air") { this.move(held, node.x + 8, { sprint: false }); return; }
      // On a platform: walk toward the node's column and drop.
      this.move(held, node.x + 8);
      return;
    }
    // High node: its top platform (top=96) shares its span. Route via the CEILING
    // (round 1's, kept): a direct floor->mid->top jump chain is impossible — the mid
    // platform is 1 tile thick and the player bonks its underside jumping from below.
    const plat = this.platNear(node.x + 8, 96);
    const mid = this.platNear(node.x + 8, 176);
    if (typeof surf === "number" && surf === 96 && p.cx >= plat.x0 - 6 && p.cx <= plat.x1 + 6) {
      // On the node's platform: get to the stand point FIRST (Pass 9) — swinging as
      // soon as the box reaches leaves the player standing inside the hazard edge.
      // Shots are position-independent, so they may fire on the way in.
      if (Math.abs(p.cx - (standX + p.w / 2)) > 3) {
        if (this.shotIf(held, pressed, node)) return;
        this.move(held, standX + p.w / 2, { dead: 3, sprint: false });
        return;
      }
      this.face(held, node.x + 8);
      if (this.meleeIf(held, pressed, [node])) return;
      if (this.shotIf(held, pressed, node)) return;
      // Jump straight up beside the node and swing at its height — only with settled
      // momentum, or the arc drifts into the contact hazard.
      if (Math.abs(p.vx) < 60) this.jumpTo(held, pressed, node.y + node.h - 4);
      return;
    }
    if (surf === "ceiling") {
      // Walk the ceiling to above the platform centre and drop onto it (the centre is
      // 5px+ clear of the node's hazard on both spans).
      const tx = (plat.x0 + plat.x1) / 2;
      if (Math.abs(p.cx - tx) > 8) this.move(held, tx);
      else if (p.grounded && Math.abs(p.vx) < 50 && p.flipCooldown <= 0) pressed.add("gravity");
      return;
    }
    if (surf === "under") {
      // Walk the underside to the open central shaft and rise to the ceiling.
      this.move(held, 328);
      return;
    }
    if (surf === "floor" || (typeof surf === "number" && surf === 176)) {
      // Flip up: rises to the ceiling, or to a platform underside (handled above).
      if (p.grounded && p.flipCooldown <= 0) { pressed.add("gravity"); return; }
      return;
    }
    if (surf === "air") {
      // Between surfaces: if we are in the node's platform column band, steer for the
      // STAND POINT (Pass 9) — steering for the platform centre dragged rising jumps
      // sideways into the node. Otherwise steer for the platform centre column.
      const inBand = p.cx > plat.x0 - 44 && p.cx < plat.x1 + 44 && p.feetY < 200;
      this.move(held, inBand ? standX + p.w / 2 : (plat.x0 + plat.x1) / 2, { sprint: false });
      return;
    }
    this.move(held, (mid.x0 + mid.x1) / 2);
  }
  heartPhase(held, pressed, surf) {
    const p = this.p;
    const b = this.b;
    const heart = b.bodies()[0];
    if (surf === "ceiling" || surf === "under") {
      if (p.grounded && p.flipCooldown <= 0) pressed.add("gravity");
      return;
    }
    if (surf === "air") {
      // Falling/rising past the heart: shoot on the way (Pass 9). NEVER move against
      // facing here: face() + a contrary move() cancel out, facing never flips, and
      // shotIf (which requires facing the target) then never fires — that deadlock
      // wasted a whole window at 0 damage. Steer only once facing is correct, toward
      // the jump-attack column beside the heart.
      this.face(held, b.x + 20);
      if (this.shotIf(held, pressed, heart)) return;
      if (this.meleeIf(held, pressed, [heart])) return;
      const wantFace = sign(b.x + 20 - p.cx) || p.facing;
      // While falling/rising BESIDE the heart (its height band, close in x), hold the
      // current lane: steering toward a column mid-fall drags the box across the
      // heart's corner for a 1-2px graze (traced on all three seeds). Steer only
      // when clearly above or below the heart's band.
      const besideHeart = p.feetY > 130 && p.feetY < 205 && Math.abs(p.cx - (b.x + 20)) < 95;
      if (p.facing === wantFace && !besideHeart) {
        const colL = b.x - 9, colR = b.x + 49;
        this.move(held, Math.abs(p.cx - colL) < Math.abs(p.cx - colR) ? colL : colR, { sprint: false });
      }
      return;
    }
    if (typeof surf === "number") {
      if (surf === 176) {
        // On a mid platform at heart height: inner edge, shoot across. Use the platform the
        // player is actually standing on — picking the one nearest the heart sent the bot on
        // a cross-arena trip that ate the whole 5s window without a shot.
        const span = this.plats.find((sf) => sf.top === 176 && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4) || this.platNear(p.cx, 176);
        const inner = p.cx <= b.x + 20 ? span.x1 - 12 : span.x0 + 12;
        if (Math.abs(p.cx - inner) > 5) {
          this.move(held, inner, { sprint: false });
          return; // move OR face, never both: opposing holds cancel out and facing never updates
        }
        this.face(held, b.x + 20);
        this.shotIf(held, pressed, heart);
        return;
      }
      // On a high platform: walk OFF the inner edge (Pass 9 fix — the old target was
      // x0+6, INSIDE the span, so the bot parked at the edge for the whole window).
      // The fall passes heart height in the central gap: the air branch shoots on the way.
      const span = this.plats.find((sf) => sf.top === surf && p.cx >= sf.x0 - 4 && p.cx <= sf.x1 + 4);
      if (span) {
        const off = p.cx <= b.x + 20 ? span.x1 + 12 : span.x0 - 12;
        this.move(held, off, { sprint: false });
      } else this.move(held, b.x + 20);
      return;
    }
    // Floor: if under the heart, jump-shots reach it at the apex; otherwise climb the
    // mid platform on the player's side VIA ITS EDGE (jumping from directly below a
    // 1-tile platform bonks its underside) and shoot from its inner edge.
    if (Math.abs(p.cx - (b.x + 20)) < 70) {
      // The heart's contact hazard (290..318) is live during exposed too: jumping from
      // directly underneath grazes its bottom corners. Jump-attack only from the two
      // hazard-clear columns (box edge 5px clear on either side); walk out to the
      // nearest one first, without jumping.
      const colL = b.x - 9, colR = b.x + 49;
      const col = Math.abs(p.cx - colL) < Math.abs(p.cx - colR) ? colL : colR;
      if (Math.abs(p.cx - col) > 4 || Math.abs(p.vx) > 8) {
        // Brake explicitly: sliding into the jump carries the rise diagonally into
        // the heart's corner (traced 1px graze at cx 285 on every seed).
        if (Math.abs(p.cx - col) <= 4 && Math.abs(p.vx) > 8) held.add(p.vx > 0 ? "left" : "right");
        else this.move(held, col, { sprint: false });
        return;
      }
      this.jumpTo(held, pressed, heart.y + heart.h - 4);
      this.face(held, b.x + 20);
      // At the double-jump apex the swing box reaches the heart (it has no contact hazard
      // while exposed); shots connect on the way up and down.
      if (this.meleeIf(held, pressed, [heart])) return;
      this.shotIf(held, pressed, heart);
      return;
    }
    const span = this.platNear(p.cx, 176);
    const edgeX = p.cx <= b.x + 20 ? span.x1 + 12 : span.x0 - 12;
    if (Math.abs(p.cx - edgeX) > 6) { this.move(held, edgeX); return; }
    this.jumpTo(held, pressed, span.top - 2);
  }
}

const BRAINS = { "1-3": MechBrain, "2-3": WardenBrain, "5-3": CoreBrain };
export { MechBrain, WardenBrain, CoreBrain };

export function fightBoss(levelId, seed, { maxTime = 900, maxDeaths = 6 } = {}) {
  const s = new GameScene({ levelId, seed });
  const brain = new BRAINS[levelId](s);
  const phases = new Set([1]);
  let t = 0;
  let minHp = s.boss.hp;
  let lastHpDrop = 0;
  let seenDeaths = 0;
  let win = false;
  while (t < maxTime) {
    const { held, pressed } = brain.decide();
    s.update(DT, { held: (a) => held.has(a), pressed: (a) => pressed.has(a), released: () => false });
    t += DT;
    const b = s.boss;
    if (s.stats.deaths !== seenDeaths) {
      seenDeaths = s.stats.deaths;
      minHp = b ? b.hp : minHp; // boss resets on respawn: stuck-tracking is per attempt
      lastHpDrop = t;
    }
    if (b) {
      phases.add(b.phase);
      if (b.hp < minHp) {
        minHp = b.hp;
        lastHpDrop = t;
      }
      if (b.defeated) {
        win = true;
        break;
      }
    }
    if (s.stats.deaths >= maxDeaths) break;
  }
  const b = s.boss;
  return {
    levelId,
    name: b ? b.name : "?",
    seed,
    win,
    time: +t.toFixed(1),
    phases: [...phases].sort(),
    deaths: s.stats.deaths,
    damageTaken: s.stats.damageTaken,
    bossHpLeft: b ? b.hp : null,
    bossMaxHp: b ? b.maxHp : null,
    stuck: win ? null : `boss at ${minHp}/${b ? b.maxHp : "?"} HP, no damage in the last ${(t - lastHpDrop).toFixed(0)}s, final state "${b ? b.state : "?"}"`,
  };
}

/* ------------------------------------------------------------------ pressure systems */
// The playtest-bot search, re-run with the real timed hazards live. Same action set, snapshots and
// best-first search as tools/playtest-bot.mjs; the differences are that each node also carries the
// hazard state (deterministic given the path: chase speed depends on the gap history, lava catch-up
// on the height history, debris spawns on the seeded RNG, gunship aim on the player's position)
// and that nodes keep a parent pointer so the winning path can be replayed for margin measurement.
// Covers every level with a timed hazard: 1-2 chase, 4-2 lava, 4-3 firestorm chase, 3-1/3-3
// debris, 3-2 gunship + debris — plus the electric tiles on 4-2 and 4-3, which pulse on
// the shared 2.65 s timer and are live in the same search (Fix Pass 10).
const SEG = 12;
const PDT = 1 / 60;
const HAZ = new Set([T.SPIKE_UP, T.SPIKE_DOWN, T.SPIKE_LEFT, T.SPIKE_RIGHT, T.LAVA]);
const ACTIONS = [];
for (const dir of [-1, 0, 1]) {
  ACTIONS.push({ dir });
  ACTIONS.push({ dir, jump: true });
  if (dir) {
    ACTIONS.push({ dir, sprint: true });
    ACTIONS.push({ dir, sprint: true, jump: true });
    ACTIONS.push({ dir, dash: true });
    ACTIONS.push({ dir, gravity: true });
    ACTIONS.push({ dir, grapple: true });
    ACTIONS.push({ dir, sprint: true, down: true });
    ACTIONS.push({ dir, jump: true, tap: true });
    ACTIONS.push({ dir, up: true });
  }
}
ACTIONS.push({ dir: 0, gravity: true }, { dir: 0, grapple: true }, { dir: 0, down: true }, { dir: 0, up: true });
function makeInput(a, first, step) {
  return {
    held: (k) =>
      (k === "right" && a.dir > 0) ||
      (k === "left" && a.dir < 0) ||
      (k === "sprint" && a.sprint) ||
      (k === "jump" && a.jump && (!a.tap || step < 3)) ||
      (k === "down" && a.down) ||
      (k === "up" && a.up),
    pressed: (k) => first && ((k === "jump" && a.jump) || (k === "dash" && a.dash) || (k === "gravity" && a.gravity) || (k === "grapple" && a.grapple) || (k === "down" && a.down) || (k === "up" && a.up)),
    released: () => false,
  };
}
const SNAP_KEYS = ["x", "y", "w", "h", "vx", "vy", "facing", "gravDir", "g", "zeroG", "grounded", "wasGrounded", "coyote", "jumpBuffer", "jumpsLeft", "jumpCut", "wallDir", "wallSlide", "wallLock", "wallRunTimer", "wallRunUsed", "dashTimer", "dashCooldown", "dashDir", "sliding", "slideTimer", "hanging", "hangDir", "hangTileX", "hangEdge", "hangCooldown", "flipCooldown", "flipsLeft", "airTime", "landTimer", "meleeAim", "meleeFinisher", "meleeCombo", "meleeComboTimer", "chargeTimer", "charging", "chargeHalfSignalled", "afterglow"];
function snap(p) {
  const s = {};
  for (const k of SNAP_KEYS) s[k] = p[k];
  s.grapple = p.grapple ? { ...p.grapple } : null;
  s.abilities = [...p.abilities];
  return s;
}
function restore(s) {
  const p = new Player(s.x, s.y, s.abilities);
  for (const k of SNAP_KEYS) p[k] = s[k];
  p.grapple = s.grapple ? { ...s.grapple } : null;
  return p;
}

/* Collapse tiles (Fix Pass 12): 'C' tiles are solid until stood on, then shake for
 * 0.45 s, fall, and respawn 2.6 s later — if the respawn spot is occupied the tile
 * stays down and retries (js/engine/tilemap.js). Both searches used to stub
 * map.touchCollapse out, treating the tiles as permanent ground. This model is the
 * game's own machinery instead: the real touchCollapse runs from Player.update,
 * map.update advances the timers with the scene's occupancy rule (player box vs
 * tile rect, as in GameScene._tileOccupied), and the per-tile state is carried in
 * each search node like hazard state, so a route may cross a collapse bridge but
 * cannot wait on it. */
export function makeCollapse(map) {
  const tiles = [];
  for (let ty = 0; ty < map.h; ty++)
    for (let tx = 0; tx < map.w; tx++)
      if (map.get(tx, ty) === T.COLLAPSE) tiles.push({ i: map.idx(tx, ty), tx, ty });
  const idxOf = new Map(tiles.map((t, k) => [t.i, k]));
  const scratch = { x: 0, y: 0, w: TILE, h: TILE };
  return {
    tiles,
    has: tiles.length > 0,
    save: () => tiles.map((t) => map.state[t.i]),
    load: (s) => tiles.forEach((t, k) => (map.state[t.i] = s[k])),
    reset: () => tiles.forEach((t) => (map.state[t.i] = 0)),
    // Scene order: GameScene steps the tilemap (timers, respawn occupancy) before
    // the player moves, so callers do the same.
    update: (dt, p) =>
      map.update(dt, (tx, ty) => {
        scratch.x = tx * TILE;
        scratch.y = ty * TILE;
        return overlaps(p, scratch);
      }),
    // Dedup key part: only tiles near the player can matter before they reset or
    // respawn; bucket the countdown (0.15 s while shaking, 0.5 s while fallen) so
    // the key stays coarse. Like the debris key, this only prunes — every kept
    // node is simulated with its true tile state and wins are replay-verified.
    keyPart: (saved, p) => {
      const ptx = Math.floor(p.cx / TILE);
      const pty = Math.floor(p.cy / TILE);
      let out = "";
      for (let k = 0; k < tiles.length; k++) {
        const s = saved[k];
        if (s === 0 || Math.abs(tiles[k].tx - ptx) > 5 || Math.abs(tiles[k].ty - pty) > 3) continue;
        out += `,${k}:${s > 0 ? "s" + Math.ceil(s / 0.15) : "f" + Math.ceil(-s / 0.5)}`;
      }
      return out;
    },
    // Replay bookkeeping: which tiles were triggered, which actually fell, and the
    // tightest exit margin — the shake time left on a tile at the moment the player
    // stops standing on it (≈0 means the tile fell out from under the player).
    tracker: () => {
      const remain = new Map();
      const acc = { triggered: new Set(), fell: new Set(), margins: [] };
      return {
        step: (p) => {
          for (let k = 0; k < tiles.length; k++) {
            const s = map.state[tiles[k].i];
            if (s > 0) acc.triggered.add(k);
            else if (s < 0) acc.fell.add(k);
          }
          if (!p.grounded) return;
          const fy = p.g > 0 ? Math.floor((p.y + p.h + 1) / TILE) : Math.floor((p.y - 1) / TILE);
          const feet = new Set();
          for (const fx of [Math.floor((p.x + 1) / TILE), Math.floor((p.x + p.w - 1) / TILE)]) {
            const k = idxOf.get(map.idx(fx, fy));
            if (k === undefined) continue;
            feet.add(k);
            const s = map.state[tiles[k].i];
            if (s > 0) remain.set(k, s);
          }
          for (const [k, v] of remain)
            if (!feet.has(k)) {
              acc.margins.push(v);
              remain.delete(k);
            }
        },
        finish: () => {
          for (const v of remain.values()) acc.margins.push(v);
          remain.clear();
          return {
            tiles: tiles.length,
            triggered: acc.triggered.size,
            fell: acc.fell.size,
            minMargin: acc.margins.length ? +Math.min(...acc.margins).toFixed(2) : null,
          };
        },
      };
    },
  };
}

// One adapter per live hazard system in the level. A level can run several at once
// (3-2: gunship + debris), so the adapters compose: each saves/loads its own state,
// updates against the same scene stub, and reports its own closest approach.
// A hit is fatal for the search — stricter than the game, where debris, bullets,
// electric tiles and spikes deal 1 damage: a route found here is a *no-hit* route,
// not merely survivable.
export function makeHazards(def, map, seed, opts = {}) {
  const list = [];
  // NG+ evidence mode (Pass 10, §7.3): the same adapters over the scaled
  // hazard block the scene builds for an NG+ run — one shared scaling
  // function (ngPlusHazards), so the bot measures the game, not a copy.
  // opts.hazards overrides the block outright (factor-scan diagnostics).
  const h = opts.hazards || (opts.ngplus ? ngPlusHazards(def.hazards) || {} : def.hazards || {});
  if (h.chase) {
    const obj = new ChaseWall(h.chase);
    list.push({
      kind: "chase",
      save: () => ({ x: obj.x, t: obj.t }),
      load: (s) => {
        obj.x = s.x;
        obj.t = s.t;
      },
      update: (dt, stub) => obj.update(dt, stub),
      margin: (p) => p.x - obj.x,
      keyPart: (s) => `c${Math.floor(s.x / 20)}`,
    });
  }
  if (h.risingLava) {
    const obj = new RisingLava(h.risingLava, { map });
    list.push({
      kind: "lava",
      save: () => ({ y: obj.y, t: obj.t }),
      load: (s) => {
        obj.y = s.y;
        obj.t = s.t;
      },
      update: (dt, stub) => obj.update(dt, stub),
      margin: (p) => obj.y - (p.y + p.h),
      keyPart: (s) => `l${Math.floor(s.y / 12)}`,
    });
  }
  if (h.helicopter) {
    const obj = new Helicopter(h.helicopter);
    // Bullets the gunship fires, stepped here (the real scene steps projectiles
    // separately; the stub's projectiles.spawn feeds this list).
    let bullets = [];
    const spawnBullet = (pr) => bullets.push({ x: pr.x, y: pr.y, vx: pr.vx, vy: pr.vy, w: pr.w, h: pr.h, life: pr.life ?? 2 });
    list.push({
      kind: "gunship",
      spawnBullet,
      save: () => ({ x: obj.x, y: obj.y, timer: obj.timer, state: obj.state, stateTime: obj.stateTime, aim: obj.aim && { ...obj.aim }, shots: obj.shots, leaving: obj.leaving, bullets: bullets.map((b) => ({ ...b })) }),
      load: (s) => {
        obj.x = s.x;
        obj.y = s.y;
        obj.timer = s.timer;
        obj.state = s.state;
        obj.stateTime = s.stateTime;
        obj.aim = s.aim && { ...s.aim };
        obj.shots = s.shots;
        obj.leaving = s.leaving;
        bullets = s.bullets.map((b) => ({ ...b }));
      },
      update: (dt, stub) => {
        obj.update(dt, stub);
        for (const b of bullets) {
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.life -= dt;
        }
        bullets = bullets.filter((b) => b.life > 0);
        const p = stub.player;
        // A bullet hit is 1 damage in the real game; report it through the stub like
        // Debris does, so the search treats it as fatal (no-hit route).
        if (bullets.some((b) => b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y)) stub.damagePlayer(1, p.cx);
      },
      margin: (p) => {
        let m = Infinity;
        for (const b of bullets) m = Math.min(m, Math.hypot(b.x + b.w / 2 - p.cx, b.y + b.h / 2 - p.cy));
        return m;
      },
      keyPart: (s, p) =>
        `g${s.state}:${Math.floor(s.timer * 4)}:${Math.floor(s.stateTime * 5)}:${s.aim ? `${Math.floor(s.aim.x / 32)},${Math.floor(s.aim.y / 32)}` : "-"}:` +
        s.bullets.map((b) => `${Math.floor((b.x - p.x) / 48)},${Math.floor((b.y - p.y) / 48)}`).sort().join(";"),
    });
  }
  if (h.debris) {
    // Seeded stream (Fix Pass 6): spawn timing/aim/spin replay from the seed, so the
    // search can carry the RNG as ordinary hazard state.
    const rng = createRng(seed);
    const obj = new Debris(h.debris, rng);
    list.push({
      kind: "debris",
      save: () => ({ timer: obj.timer, items: obj.items.map((d) => ({ ...d })), rng: rng.getState() }),
      load: (s) => {
        obj.timer = s.timer;
        obj.items = s.items.map((d) => ({ ...d }));
        rng.setState(s.rng);
      },
      update: (dt, stub) => obj.update(dt, stub),
      margin: (p) => {
        let m = Infinity;
        for (const d of obj.items) m = Math.min(m, Math.hypot(d.x + d.w / 2 - p.cx, d.y + d.h / 2 - p.cy));
        return m;
      },
      // Dedup key: the spawn timer (coarsely — it decides when the next chunk comes) and
      // how many chunks are live. Item positions are NOT in the key: a chunk is aimed at
      // the player's position when it spawns, so its position is largely determined by the
      // player's recent path (already in the key), and including it fragmented the 3-3
      // climb search beyond 20k expansions without finding the route the constant-key
      // search finds in ~3.3k. The key only prunes — every kept node is still simulated
      // with its true debris state, and the winning path is re-verified by replay.
      keyPart: (s) => `d${Math.floor(s.timer * 2)}:${s.items.length}`,
    });
  }
  // Electric tiles (Fix Pass 10): 'x' tiles pulse on a shared timer — 1.3 s off,
  // 0.45 s flickering warning, 0.9 s live — and a live tile deals 1 damage in the
  // real game (GameScene.tileHazards, same shrunk hitbox replicated here). Before
  // this pass the pressure search ignored them, so the 4-3 route was never checked
  // against their live windows. The phase is a pure function of scene time, so the
  // adapter carries no mutable state; the dedup key buckets the phase (0.25 s) so
  // nodes that arrive at the same spot in different phases don't collapse.
  const electricTiles = [];
  for (let ty = 0; ty < map.h; ty++)
    for (let tx = 0; tx < map.w; tx++)
      if (map.get(tx, ty) === T.ELECTRIC) electricTiles.push({ x: tx * TILE, y: ty * TILE });
  if (electricTiles.length) {
    const cycle = opts.ngplus ? scaledElectricCycle(NGPLUS_HAZARD_FACTOR) : ELECTRIC_CYCLE;
    const period = cycle.off + cycle.warn + cycle.on;
    let lastTime = 0;
    list.push({
      kind: "electric",
      save: () => null,
      load: () => {},
      update: (dt, stub) => {
        lastTime = stub.time;
        if (electricState(stub.time, 0, cycle) !== "on") return;
        const p = stub.player;
        const x0 = Math.floor((p.x + 2) / TILE), x1 = Math.floor((p.x + p.w - 3) / TILE);
        const y0 = Math.floor((p.y + 3) / TILE), y1 = Math.floor((p.y + p.h - 3) / TILE);
        for (let ty = y0; ty <= y1; ty++)
          for (let tx = x0; tx <= x1; tx++)
            if (map.get(tx, ty) === T.ELECTRIC) {
              stub.damagePlayer(1, p.cx);
              return;
            }
      },
      margin: (p) => {
        if (electricState(lastTime, 0, cycle) !== "on") return Infinity;
        let m = Infinity;
        for (const t of electricTiles) m = Math.min(m, Math.hypot(t.x + TILE / 2 - p.cx, t.y + TILE / 2 - p.cy));
        return m;
      },
      keyPart: (s, p, t) => {
        const phase = (((t ?? 0) % period) + period) % period;
        return `e${Math.floor(phase / 0.25)}`;
      },
    });
  }
  if (!list.length) return null;
  return {
    kind: list.map((a) => a.kind).join("+"),
    // The stub's projectiles feed the gunship adapter when the level has one.
    projectiles: {
      spawn: (pr) => {
        const g = list.find((a) => a.spawnBullet);
        if (g) g.spawnBullet(pr);
      },
    },
    save: () => list.map((a) => a.save()),
    load: (states) => list.forEach((a, i) => a.load(states[i])),
    // Runs every adapter for one step. Damage reaches the search through the stub's
    // killPlayer / damagePlayer callbacks, which set the segment's `dead` flag.
    update(dt, stub) {
      for (const a of list) a.update(dt, stub);
    },
    margin: (p) => Math.min(...list.map((a) => a.margin(p))),
    margins: (p) => Object.fromEntries(list.map((a) => [a.kind, a.margin(p)])),
    // `t` is the node's scene time: the electric adapter's phase is a pure function
    // of it, so it needs the time to bucket the phase in its key part.
    keyPart: (states, p, t) => list.map((a, i) => a.keyPart(states[i], p, t)).join("|"),
  };
}

export function pressureCheck(def, { maxExpansions = 250000, seed = hashString(def.id), ngplus = false, hazards = null } = {}) {
  // NG+ mode (Pass 10, §7.3): the NG+ kit (all abilities from level 1) and
  // the NG+ hazard tempo — the per-hazard-kind survival evidence NG+ ships
  // on. Off (the default) the search is the story search, byte-identical.
  const kit = ngplus ? ALL_ABILITIES : abilitiesForLevel(def.id);
  const level = parseLevel(def);
  const map = level.map;
  const zones = level.zones;
  const movers = level.movers.map((m) => ({ x0: m.x * TILE, y0: m.y * TILE, ex: m.dx * TILE, ey: m.dy * TILE, w: m.w * TILE, h: 8, speed: m.speed || 40, len: Math.hypot(m.dx, m.dy) * TILE || 1, x: 0, y: 0, dx: 0, dy: 0 }));
  let anomalyTime = 0;
  const world = {
    map,
    solids: movers,
    anchors: level.anchors,
    zoneAt: (x, y) => zones.find((z) => x >= z.px && x < z.px + z.pw && y >= z.py && y < z.py + z.ph) || null,
    anomalyDir: () => (Math.floor(anomalyTime / 3.2) % 2 ? -1 : 1),
  };
  const setTime = (t) => {
    map.blinkTime = t;
    anomalyTime = t;
    for (const m of movers) {
      const k = 0.5 - Math.cos(((t * m.speed) / m.len) * Math.PI) * 0.5;
      const nx = m.x0 + m.ex * k;
      const ny = m.y0 + m.ey * k;
      m.dx = nx - m.x;
      m.dy = ny - m.y;
      m.x = nx;
      m.y = ny;
    }
  };
  const exit = level.exit;
  const goal = { x: exit.x + 8, y: exit.y + 16 };
  const H = map.h * TILE;
  const hazardHit = (p) => {
    const x0 = Math.floor((p.x + 2) / TILE), x1 = Math.floor((p.x + p.w - 3) / TILE);
    const y0 = Math.floor((p.y + 3) / TILE), y1 = Math.floor((p.y + p.h - 3) / TILE);
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) if (HAZ.has(map.get(tx, ty))) return true;
    // Under-slab trap (Evolution Pass 1): with gravity reversed below the
    // floor line, the player is walking the underside of the world's bottom
    // slab — a dead end the best-first heuristic loves (metres from the exit
    // in Euclidean distance, unreachable: flipping drops them out of the
    // world). The heavier fall gravity made this state cheap to reach, so
    // unpruned searches drown in it (2-1: 200k expansions without finding
    // the mover route; pruned: 326). The intended routes never go there.
    if (p.g === -1 && p.y > H - 16) return true;
    return p.y > H + 40 || p.y + p.h < -60;
  };
  const hz = makeHazards(def, map, seed, { ngplus, hazards });
  if (!hz) return { ok: false, error: "level has no timed hazard" };
  // Collapse tiles are live (Fix Pass 12): no touchCollapse stub — the tilemap's
  // own timers run and their state rides in each node (see makeCollapse).
  const col = makeCollapse(map);
  const upgrades = level.upgrades.map((u) => ({ ...u }));
  const start = new Player(level.spawn.x, level.spawn.y, kit);
  const seen = new Set();
  const keyOf = (p, t, hstate, cstate) =>
    `${Math.floor(p.x / 6)},${Math.floor(p.y / 6)},${p.g},${p.grounded ? 1 : 0},${p.jumpsLeft},${p.flipsLeft},${p.dashCooldown > 0 ? 1 : 0},${Math.sign(Math.round(p.vx / 60))},${p.vy * p.g < -50 ? -1 : p.vy * p.g > 50 ? 1 : 0},${p.grapple ? 1 : 0},${p.abilities.size},${p.hanging ? 1 : 0},${level.zones.some((z) => z.type === "anomaly") || movers.length ? Math.floor(t / 0.8) % 8 : 0},${hz.keyPart(hstate, p, t)}${col.keyPart(cstate, p)}`;
  const open = [{ s: snap(start), t: 0, hz: hz.save(), col: col.save(), d: 0, parent: null, action: null, f: 0 }];
  let expansions = 0;
  const pop = () => {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const n = open[bi];
    open[bi] = open[open.length - 1];
    open.pop();
    return n;
  };
  // One segment of simulation with the hazard live; returns {dead, reachedExit}.
  // The stub is the hazards' whole world: the camera follows the player (debris spawns
  // from its top edge, the gunship hovers off it), and damage/kill callbacks report hits.
  const simSegment = (p, a, t0, hstate, cstate) => {
    hz.load(hstate);
    col.load(cstate);
    let dead = false;
    const stub = {
      player: p,
      map,
      level,
      time: t0,
      camera: { x: p.x - 240, y: p.y - 135 },
      sfx() {},
      shake() {},
      particles: { spawn() {}, burst() {} },
      projectiles: hz.projectiles,
      killPlayer: () => (dead = true),
      damagePlayer: () => {
        dead = true;
        return true;
      },
    };
    let t = t0;
    for (let i = 0; i < SEG; i++) {
      setTime(t);
      col.update(PDT, p); // scene order: tilemap timers step before the player moves
      p.update(PDT, makeInput(a, i === 0, i), world);
      t += PDT;
      stub.time = t;
      stub.camera.x = p.x - 240;
      stub.camera.y = p.y - 135;
      hz.update(PDT, stub);
      for (const u of upgrades) if (!p.abilities.has(u.ability) && p.x < u.x + u.w && p.x + p.w > u.x && p.y < u.y + u.h && p.y + p.h > u.y) p.abilities.add(u.ability);
      if (dead || hazardHit(p)) return { dead: true, t };
      if (p.x < exit.x + exit.w && p.x + p.w > exit.x && p.y < exit.y + exit.h && p.y + p.h > exit.y) return { dead: false, reached: true, t };
    }
    return { dead: false, t };
  };
  while (open.length && expansions < maxExpansions) {
    const node = pop();
    expansions++;
    for (const a of ACTIONS) {
      const p = restore(node.s);
      if ((a.gravity && !p.has("gravity")) || (a.grapple && !p.has("grapple")) || (a.dash && !p.has("dash"))) continue;
      const r = simSegment(p, a, node.t, node.hz, node.col);
      if (r.dead) continue;
      const hstate = hz.save();
      const cstate = col.save();
      if (r.reached) {
        // Reconstruct and replay the winning path to measure pressure margins. The replay
        // rebuilds the hazards with the same seed, so the debris stream matches the search.
        const path = [a];
        for (let n = node; n && n.action; n = n.parent) path.unshift(n.action);
        const rp = new Player(level.spawn.x, level.spawn.y, kit);
        const rhz = makeHazards(def, map, seed, { ngplus, hazards });
        col.reset(); // the search left tile timers all over the map; the replay starts clean
        const colTrack = col.tracker();
        let minMargin = Infinity;
        const perHazard = {};
        let t = 0;
        let dead = false;
        const stub = {
          player: rp,
          map,
          level,
          time: 0,
          camera: { x: 0, y: 0 },
          sfx() {},
          shake() {},
          particles: { spawn() {}, burst() {} },
          projectiles: rhz.projectiles,
          killPlayer: () => (dead = true),
          damagePlayer: () => {
            dead = true;
            return true;
          },
        };
        for (const act of path) {
          for (let i = 0; i < SEG; i++) {
            setTime(t);
            col.update(PDT, rp);
            rp.update(PDT, makeInput(act, i === 0, i), world);
            t += PDT;
            stub.time = t;
            stub.camera.x = rp.x - 240;
            stub.camera.y = rp.y - 135;
            rhz.update(PDT, stub);
            colTrack.step(rp);
            minMargin = Math.min(minMargin, rhz.margin(rp));
            for (const [k, v] of Object.entries(rhz.margins(rp))) perHazard[k] = Math.min(perHazard[k] ?? Infinity, v);
            if (dead) break;
          }
          if (dead) break;
        }
        // The replay must agree with the search: same actions, same seed, same hazards.
        // If it dies, the two diverged (a bug), and the "win" is not real.
        if (dead) return { ok: false, kind: hz.kind, seed, expansions, error: "replay of the winning path died (search/replay diverged)" };
        for (const k of Object.keys(perHazard)) perHazard[k] = Number.isFinite(perHazard[k]) ? Math.round(perHazard[k]) : null;
        const fin = (v) => (Number.isFinite(v) ? Math.round(v) : null); // no live hazard item: no margin to report
        return { ok: true, kind: hz.kind, seed, expansions, time: +t.toFixed(1), minMargin: fin(minMargin), endMargin: fin(rhz.margin(rp)), perHazard, collapse: col.has ? colTrack.finish() : null };
      }
      const k = keyOf(p, r.t, hstate, cstate);
      if (seen.has(k)) continue;
      seen.add(k);
      const dist = Math.hypot(p.cx - goal.x, (p.cy - goal.y) * 1.2);
      open.push({ s: snap(p), t: r.t, hz: hstate, col: cstate, d: node.d + 1, parent: node, action: a, f: dist + node.d * 2 });
    }
  }
  return { ok: false, kind: hz.kind, seed, expansions };
}

/* ------------------------------------------------------------------ combat */
// Fix Pass 12: the searches above prove geometry, timed hazards and (now) collapse
// timing, but regular enemies were never in any of them — the route bot flew past
// where they would be. combatCheck re-runs the pressure-style search for a non-boss
// level with the REAL enemies live: they update against a scene stub exposing the
// exact interface GameScene gives them (player, world, projectiles, particles,
// sfx, shake, lineOfSight, gravityPulse, onEnemyKilled), the real ProjectilePool
// steps every bolt, orb and player shot, and combat resolution replicates
// GameScene.combat(). Timed hazards (makeHazards) and collapse tiles
// (makeCollapse) are live in the same search, so the level is verified the way it
// is actually played, minus the boss (boss mode covers those levels).
//
// The bar is game-accurate damage, not the pressure check's no-hit rule: contact,
// bolts, orbs, debris, gravity pulses and electric tiles cost HP (the player has
// maxHpForLevel HP and the game's 1 s i-frames/knockback via Player.takeDamage),
// while the chase wall, rising lava, spike/lava tiles and pits kill, as in the
// other searches. Combat actions (melee / shot variants of the movement actions)
// are only offered while an enemy or an enemy projectile is near, which keeps the
// branching factor at the geometry level everywhere else; a small kill bonus in
// the heuristic makes the bot finish fights it starts instead of kiting a live
// enemy across the map. The winning path is replayed through the same machinery
// to produce the reported stats, and a replay death fails the check.
//
// Deliberate simplifications, none of which can manufacture a win:
//   - hit-stop slow motion is not modelled (it only stretches real time);
//   - melee and shots do not break crates (the geometry bot already proves no
//     level needs a broken crate to complete);
//   - the enemy activation camera follows the player directly instead of the
//     game's clamped lookahead camera — an enemy may wake a few frames early or
//     late, never act while far off-screen;
//   - spike tiles kill the segment instead of the game's return-to-safe-ground
//     at 1 HP, the same stricter rule the other searches use.
const COMBAT_ACTIONS = [...ACTIONS];
for (const dir of [-1, 0, 1]) {
  COMBAT_ACTIONS.push({ dir, melee: true });
  COMBAT_ACTIONS.push({ dir, shot: true });
  COMBAT_ACTIONS.push({ dir, jump: true, melee: true });
  if (dir) COMBAT_ACTIONS.push({ dir, sprint: true, melee: true });
}
function makeCombatInput(a, first, step) {
  const base = makeInput(a, first, step);
  return {
    held: base.held,
    pressed: (k) => base.pressed(k) || (first && ((k === "melee" && !!a.melee) || (k === "shot" && !!a.shot))),
    released: () => false,
  };
}
const COMBAT_EXTRA_KEYS = ["hp", "energy", "iframes", "hurtTimer", "meleeTimer", "meleeCooldown", "shotCooldown", "dead"];
function snapCombat(p) {
  const s = snap(p);
  for (const k of COMBAT_EXTRA_KEYS) s[k] = p[k];
  // The hit sets hold enemy indices in this search (the real player holds enemy
  // objects; Player itself only ever clears them, never reads the contents).
  s.meleeHits = [...p.meleeHits];
  s.dashHits = [...p.dashHits];
  return s;
}
function restoreCombat(s, maxHp) {
  const p = restore(s);
  for (const k of COMBAT_EXTRA_KEYS) p[k] = s[k];
  p.maxHp = maxHp;
  p.meleeHits = new Set(s.meleeHits);
  p.dashHits = new Set(s.dashHits);
  return p;
}
// Enemy state is all primitives (position, velocity, hp, state machine, timers),
// so a shallow own-property copy is a complete snapshot.
const snapEnemy = (e) => {
  const s = {};
  for (const k of Object.keys(e)) {
    const v = e[k];
    if (v === null || typeof v !== "object") s[k] = v;
  }
  return s;
};
const snapPool = (pool) =>
  pool.items
    .filter((it) => it.active)
    .map((it) => {
      const c = { ...it };
      // A piercing bolt's hit set is per-projectile state: clone it, or two
      // search nodes would share (and corrupt) each other's hit memory.
      if (it.hits) c.hits = new Set(it.hits);
      return c;
    });
function loadPool(pool, arr) {
  for (const it of pool.items) it.active = false;
  arr.forEach((s, i) => Object.assign(pool.items[i], s));
}

/** One step of GameScene.combat() (boss parts omitted), against the stub scene. Mirrors the game's melee combo (3rd chained hit = finisher) and piercing bolts — if the game changes, this replica must change with it. */
function combatStep(p, enemies, pool, stub, rec, damageFromCombat) {
  const melee = p.meleeBox();
  enemies.forEach((e, i) => {
    if (e.dead) return;
    if (melee && !p.meleeHits.has(i) && overlaps(melee, e)) {
      p.meleeHits.add(i);
      rec.engaged.add(i);
      if (e.hurt(p.meleeDamage(), p.cx, stub)) p.noteMeleeHit();
    }
    if (p.dashing && !p.dashHits.has(i) && overlaps(p, e)) {
      p.dashHits.add(i);
      rec.engaged.add(i);
      e.hurt(2, p.cx, stub, 1.4);
    } else if (!p.dead && !e.dead && overlaps(p, e) && e.contactDamage) {
      if (damageFromCombat(e.contactDamage, e.cx)) rec.engaged.add(i);
    }
  });
  for (const pr of pool.items) {
    if (!pr.active) continue;
    if (pr.owner === "enemy") {
      if (melee && pr.hp > 0 && overlaps(melee, pr)) {
        pr.active = false; // melee destroys orbs, as in the game
        continue;
      }
      if (!p.dead && overlaps(p, pr)) {
        if (damageFromCombat(pr.dmg, pr.x)) pr.active = false;
        else if (p.dashing) continue;
        else pr.active = false;
      }
    } else {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e.dead && overlaps(pr, e)) {
          // Piercing bolts pass through enemies they damage (hit indices
          // tracked per projectile); a shielded enemy stops the bolt.
          if (pr.pierce && pr.hits?.has(i)) continue;
          rec.engaged.add(i);
          const landed = e.hurt(pr.dmg, pr.x, stub, 0.6);
          if (!landed) {
            pr.active = false;
            break;
          }
          if (pr.pierce) {
            pr.hits?.add(i);
            continue;
          }
          pr.active = false;
          break;
        }
      }
      if (!pr.active) continue;
      for (const q of pool.items) {
        if (q.active && q.owner === "enemy" && q.hp > 0 && overlaps(pr, q)) {
          q.active = false;
          if (!pr.pierce) pr.active = false;
          break;
        }
      }
    }
  }
}

export function combatCheck(def, { maxExpansions = 300000, seed = hashString(def.id), probe = -1, ngplus = false } = {}) {
  // NG+ mode (Pass 10 §7.3 hazards; Round 5 R5-5 enemies): the NG+ kit
  // (all abilities from level 1), hazards built from the scaled block and
  // every enemy passed through the game's own ngPlusEnemy — the bot
  // measures the shipped NG+ scene, not a copy. Off (the default) the
  // search is the story search, byte-identical.
  const kit = ngplus ? ALL_ABILITIES : abilitiesForLevel(def.id);
  const level = parseLevel(def);
  const map = level.map;
  const zones = level.zones;
  const movers = level.movers.map((m) => ({ x0: m.x * TILE, y0: m.y * TILE, ex: m.dx * TILE, ey: m.dy * TILE, w: m.w * TILE, h: 8, speed: m.speed || 40, len: Math.hypot(m.dx, m.dy) * TILE || 1, x: 0, y: 0, dx: 0, dy: 0 }));
  let anomalyTime = 0;
  const world = {
    map,
    solids: movers,
    anchors: level.anchors,
    zoneAt: (x, y) => zones.find((z) => x >= z.px && x < z.px + z.pw && y >= z.py && y < z.py + z.ph) || null,
    anomalyDir: () => (Math.floor(anomalyTime / 3.2) % 2 ? -1 : 1),
  };
  const setTime = (t) => {
    map.blinkTime = t;
    anomalyTime = t;
    for (const m of movers) {
      const k = 0.5 - Math.cos(((t * m.speed) / m.len) * Math.PI) * 0.5;
      const nx = m.x0 + m.ex * k;
      const ny = m.y0 + m.ey * k;
      m.dx = nx - m.x;
      m.dy = ny - m.y;
      m.x = nx;
      m.y = ny;
    }
  };
  const exit = level.exit;
  const goal = { x: exit.x + 8, y: exit.y + 16 };
  const H = map.h * TILE;
  const hazardHit = (p) => {
    const x0 = Math.floor((p.x + 2) / TILE), x1 = Math.floor((p.x + p.w - 3) / TILE);
    const y0 = Math.floor((p.y + 3) / TILE), y1 = Math.floor((p.y + p.h - 3) / TILE);
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) if (HAZ.has(map.get(tx, ty))) return true;
    // Under-slab trap (Evolution Pass 1): with gravity reversed below the
    // floor line, the player is walking the underside of the world's bottom
    // slab — a dead end the best-first heuristic loves (metres from the exit
    // in Euclidean distance, unreachable: flipping drops them out of the
    // world). The heavier fall gravity made this state cheap to reach, so
    // unpruned searches drown in it (2-1: 200k expansions without finding
    // the mover route; pruned: 326). The intended routes never go there.
    if (p.g === -1 && p.y > H - 16) return true;
    return p.y > H + 40 || p.y + p.h < -60;
  };
  // Probe mode (one enemy, see combatProbe): timed hazards are left out so the
  // result measures the fight itself; collapse tiles stay live (terrain truth).
  const hz = probe >= 0 ? null : makeHazards(def, map, seed, ngplus ? { ngplus: true } : {});
  const col = makeCollapse(map);
  const maxHp = maxHpForLevel(def.id);
  const enemyRng = createRng(seed);
  const enemies = level.enemies.map((e) => {
    const en = createEnemy(e.type, e.x, e.y, enemyRng);
    return ngplus ? ngPlusEnemy(en) : en;
  });
  const pool = new ProjectilePool();
  const upgrades = level.upgrades.map((u) => ({ ...u }));
  const captureState = () => ({ hz: hz ? hz.save() : null, col: col.save(), en: enemies.map(snapEnemy), pr: snapPool(pool) });
  const initialState = captureState();

  // One segment of simulation with everything live. Returns {dead, reached, t, rec}.
  // `confine` (probe mode) kills the segment if the player strays too far from the
  // target enemy, keeping the probe a local fight instead of a level run.
  const simSegment = (p, a, t0, state, onStep = null, confine = null) => {
    if (hz) hz.load(state.hz);
    col.load(state.col);
    enemies.forEach((e, i) => Object.assign(e, state.en[i]));
    loadPool(pool, state.pr);
    const rec = { kills: 0, killsByType: {}, dmgEnemies: 0, dmgHazards: 0, shots: 0, swings: 0, engaged: new Set() };
    let killed = false;
    const damage = (source) => (amount, fromX) => {
      if (p.dead) return false;
      const hit = p.takeDamage(amount, fromX);
      if (hit) rec[source] += amount;
      return hit;
    };
    const stub = {
      player: p,
      world,
      map,
      level,
      time: t0,
      camera: { x: p.x - VIEW_W / 2, y: p.y - VIEW_H / 2 },
      sfx() {},
      shake() {},
      particles: { spawn() {}, burst() {} },
      projectiles: { spawn: (pr) => pool.spawn(pr) },
      // GameScene.lineOfSight, verbatim logic.
      lineOfSight: (x0, y0, x1, y1) => {
        const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 8);
        for (let i = 1; i < n; i++) {
          const x = x0 + ((x1 - x0) * i) / n;
          const y = y0 + ((y1 - y0) * i) / n;
          if (map.isSolid(Math.floor(x / TILE), Math.floor(y / TILE))) return false;
        }
        return true;
      },
      // GameScene.gravityPulse: flips a gravity-capable player, hurts anyone else.
      gravityPulse: (x, y, r) => {
        if (Math.hypot(p.cx - x, p.cy - y) < r && !p.dead) {
          if (p.has("gravity")) p.gravDir = -p.gravDir;
          else damage("dmgHazards")(1, x);
        }
      },
      onEnemyKilled: (e) => {
        rec.kills++;
        // Enemy instances don't carry their type; recover it from the level data.
        const et = level.enemies[enemies.indexOf(e)]?.type || "unknown";
        rec.killsByType[et] = (rec.killsByType[et] || 0) + 1;
        p.energy = Math.min(p.maxEnergy, p.energy + 10); // kill energy drop, as in the game
      },
      killPlayer: () => {
        killed = true;
        p.dead = true;
      },
      damagePlayer: damage("dmgHazards"),
    };
    // The hazard adapters get the same stub, except their projectile spawns route
    // to the gunship adapter's own bullet list (see makeHazards).
    const hzStub = hz ? { ...stub, projectiles: hz.projectiles } : stub;
    let t = t0;
    for (let i = 0; i < SEG; i++) {
      setTime(t);
      col.update(PDT, p);
      p.update(PDT, makeCombatInput(a, i === 0, i), world);
      for (const ev of p.events) {
        if (ev.name === "shot") {
          // Aimed bolts mirror GameScene.handlePlayerEvents (Evolution Pass 3).
          const horiz = ev.dy === 0;
          pool.spawn({ x: horiz ? ev.x - 4 : ev.x - 3, y: horiz ? ev.y - 3 : ev.y - 4, vx: ev.dx * 340, vy: ev.dy * 340, w: horiz ? 9 : 6, h: horiz ? 6 : 9, owner: "player", kind: "energy", dmg: 1, life: 0.9 });
          rec.shots++;
        } else if (ev.name === "chargedShot") {
          const horiz = ev.dy === 0;
          pool.spawn({ x: horiz ? ev.x - 6 : ev.x - 4, y: horiz ? ev.y - 4 : ev.y - 6, vx: ev.dx * 420, vy: ev.dy * 420, w: horiz ? 13 : 8, h: horiz ? 8 : 13, owner: "player", kind: "energy", dmg: PLAYER.chargedShotDmg, life: 1.2, pierce: true, hits: new Set() });
          rec.shots++;
        } else if (ev.name === "melee") rec.swings++;
      }
      t += PDT;
      stub.time = t;
      stub.camera.x = p.x - VIEW_W / 2;
      stub.camera.y = p.y - VIEW_H / 2;
      for (const e of enemies) {
        if (e.dead) continue;
        const c = stub.camera;
        if (e.x > c.x - 260 && e.x < c.x + VIEW_W + 260 && e.y > c.y - 260 && e.y < c.y + VIEW_H + 260) e.update(PDT, stub);
      }
      if (hz) hz.update(PDT, hzStub);
      pool.update(PDT, map, () => {}, { x: p.cx, y: p.cy });
      combatStep(p, enemies, pool, stub, rec, damage("dmgEnemies"));
      for (const u of upgrades) if (!p.abilities.has(u.ability) && p.x < u.x + u.w && p.x + p.w > u.x && p.y < u.y + u.h && p.y + p.h > u.y) p.abilities.add(u.ability);
      if (onStep) onStep(p);
      if (confine && Math.hypot(p.cx - confine.x, p.cy - confine.y) > confine.r) return { dead: true, t, rec };
      if (killed || p.dead || hazardHit(p)) return { dead: true, t, rec };
      if (p.x < exit.x + exit.w && p.x + p.w > exit.x && p.y < exit.y + exit.h && p.y + p.h > exit.y) return { dead: false, reached: true, t, rec };
    }
    return { dead: false, t, rec };
  };

  // Probe mode starts the player on the standable surface nearest the target
  // enemy (full HP/energy, the level's kit) instead of at the level spawn.
  let startPos = { x: level.spawn.x, y: level.spawn.y };
  let confine = null;
  if (probe >= 0) {
    const target = level.enemies[probe];
    if (!target) return { ok: false, levelId: def.id, probe, error: `no enemy #${probe} in ${def.id}` };
    const tcx = target.x + 8;
    const tcy = target.y + 8;
    let bestSurf = null;
    let bestD = Infinity;
    for (const s of surfaces(map)) {
      const nx = Math.max(s.x0, Math.min(tcx, s.x1));
      const d = Math.hypot(nx - tcx, s.top - tcy);
      if (d < bestD) {
        bestD = d;
        bestSurf = s;
      }
    }
    if (!bestSurf || bestD > 190) return { ok: false, levelId: def.id, probe, type: target.type, error: `no standable start near enemy (${bestSurf ? `nearest surface ${Math.round(bestD)}px away` : "no surfaces"})` };
    startPos = { x: Math.max(bestSurf.x0, Math.min(tcx - 5, bestSurf.x1 - 10)), y: bestSurf.top - 22 };
    confine = { x: tcx, y: tcy, r: 330 };
  }
  const start = new Player(startPos.x, startPos.y, kit);
  start.hp = start.maxHp = maxHp;
  const seen = new Set();
  const keyOf = (p, t, state) => {
    let ek = "";
    state.en.forEach((e, i) => {
      if (Math.abs(e.x + e.w / 2 - p.cx) > 280 || Math.abs(e.y + e.h / 2 - p.cy) > 200) return;
      // Position + attack state + cycle phase (0.3 s buckets): the phase decides
      // when a soldier fires or a guardian's shield drops, so nodes that differ
      // only by it are genuinely different fights.
      ek += `|${i}:${e.dead ? "X" : `${Math.floor(e.x / 14)},${Math.floor(e.y / 14)},${e.state}${Math.floor((e.stateTime || 0) / 0.3)},${e.hp}`}`;
    });
    // Enemy projectiles enter the key as a count only: their exact positions are
    // a fingerprint of the whole path prefix (the debris-key lesson from Pass 9)
    // and fragmented the guardian probes into an out-of-memory flood (Pass 12).
    const pk = state.pr.filter((pr) => pr.owner === "enemy" && Math.abs(pr.x - p.x) < 220 && Math.abs(pr.y - p.y) < 160).length;
    return `${Math.floor(p.x / 6)},${Math.floor(p.y / 6)},${p.g},${p.grounded ? 1 : 0},${p.jumpsLeft},${p.flipsLeft},${p.dashCooldown > 0 ? 1 : 0},${Math.sign(Math.round(p.vx / 60))},${p.vy * p.g < -50 ? -1 : p.vy * p.g > 50 ? 1 : 0},${p.grapple ? 1 : 0},${p.abilities.size},${p.hanging ? 1 : 0},${level.zones.some((z) => z.type === "anomaly") || movers.length ? Math.floor(t / 0.8) % 8 : 0},hp${p.hp},en${Math.floor(p.energy / 20)},cb${p.meleeCombo},${p.iframes > 0 ? 1 : 0}${hz ? `,${hz.keyPart(state.hz, p, t)}` : ""}${col.keyPart(state.col, p)}${ek}|pr${pk}`;
  };
  const targetMaxHp = probe >= 0 ? initialState.en[probe].hp : 0;
  const open = [{ s: snapCombat(start), t: 0, st: initialState, d: 0, parent: null, action: null, kills: 0, thp: targetMaxHp, f: 0 }];
  let expansions = 0;
  const pop = () => {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const n = open[bi];
    open[bi] = open[open.length - 1];
    open.pop();
    return n;
  };
  while (open.length && expansions < maxExpansions) {
    // Bound the frontier: with enemies live, dedup is weaker than in the geometry
    // search and an unguarded open list grew past the heap on the long guardian
    // probes (Pass 12). Dropping the worst-f tail can only lose completeness —
    // wins are still replay-verified, never manufactured.
    if (open.length > 60000) {
      open.sort((a, b) => a.f - b.f);
      open.length = 40000;
    }
    const node = pop();
    expansions++;
    // Combat actions only make sense with something to fight: a live enemy within
    // 300 px or an enemy projectile within 200 px (checked on the node's state).
    const threatNear =
      node.st.en.some((e) => !e.dead && Math.hypot(e.x + e.w / 2 - (node.s.x + node.s.w / 2), e.y + e.h / 2 - (node.s.y + node.s.h / 2)) < 300) ||
      node.st.pr.some((pr) => pr.owner === "enemy" && Math.hypot(pr.x - node.s.x, pr.y - node.s.y) < 200);
    for (const a of COMBAT_ACTIONS) {
      const p = restoreCombat(node.s, maxHp);
      if ((a.gravity && !p.has("gravity")) || (a.grapple && !p.has("grapple")) || (a.dash && !p.has("dash"))) continue;
      if (a.shot && !p.has("shot")) continue;
      if ((a.melee || a.shot) && !threatNear) continue;
      const r = simSegment(p, a, node.t, node.st, null, confine);
      if (r.dead) continue;
      const state = captureState();
      const kills = node.kills + r.rec.kills;
      if (probe >= 0 && state.en[probe].dead) {
        // Probe won: replay the path for the reported fight stats.
        const path = [a];
        for (let n = node; n && n.action; n = n.parent) path.unshift(n.action);
        const rp = new Player(startPos.x, startPos.y, kit);
        rp.hp = rp.maxHp = maxHp;
        const tot = { kills: 0, dmgEnemies: 0, dmgHazards: 0, shots: 0, swings: 0 };
        let rt = 0;
        let rstate = initialState;
        let rdead = false;
        let rwon = false;
        for (const act of path) {
          const rr = simSegment(rp, act, rt, rstate, null, confine);
          rt = rr.t;
          tot.kills += rr.rec.kills;
          tot.dmgEnemies += rr.rec.dmgEnemies;
          tot.dmgHazards += rr.rec.dmgHazards;
          tot.shots += rr.rec.shots;
          tot.swings += rr.rec.swings;
          if (rr.dead) {
            rdead = true;
            break;
          }
          rstate = captureState();
          if (rstate.en[probe].dead) {
            rwon = true;
            break;
          }
        }
        if (rdead || !rwon) return { ok: false, levelId: def.id, probe, type: level.enemies[probe].type, seed, expansions, error: "replay of the winning probe path diverged" };
        return {
          ok: true,
          levelId: def.id,
          probe,
          type: level.enemies[probe].type,
          seed,
          expansions,
          time: +rt.toFixed(1),
          damageTaken: tot.dmgEnemies + tot.dmgHazards,
          damageFromEnemies: tot.dmgEnemies,
          damageFromHazards: tot.dmgHazards,
          hpLeft: rp.hp,
          maxHp,
          kills: tot.kills,
          shotsFired: tot.shots,
          meleeSwings: tot.swings,
        };
      }
      if (r.reached && probe < 0) {
        // Replay the winning path through the same machinery for the report stats.
        const path = [a];
        for (let n = node; n && n.action; n = n.parent) path.unshift(n.action);
        const rp = new Player(level.spawn.x, level.spawn.y, kit);
        rp.hp = rp.maxHp = maxHp;
        const colTrack = col.tracker();
        const tot = { kills: 0, killsByType: {}, dmgEnemies: 0, dmgHazards: 0, shots: 0, swings: 0, engaged: new Set() };
        let rt = 0;
        let rstate = initialState;
        let rdead = false;
        let rreached = false;
        for (const act of path) {
          const rr = simSegment(rp, act, rt, rstate, (pp) => colTrack.step(pp));
          rt = rr.t;
          tot.kills += rr.rec.kills;
          for (const [k, v] of Object.entries(rr.rec.killsByType)) tot.killsByType[k] = (tot.killsByType[k] || 0) + v;
          tot.dmgEnemies += rr.rec.dmgEnemies;
          tot.dmgHazards += rr.rec.dmgHazards;
          tot.shots += rr.rec.shots;
          tot.swings += rr.rec.swings;
          for (const i of rr.rec.engaged) tot.engaged.add(i);
          if (rr.dead) {
            rdead = true;
            break;
          }
          if (rr.reached) rreached = true;
          rstate = captureState();
        }
        if (rdead || !rreached) return { ok: false, levelId: def.id, seed, expansions, error: "replay of the winning path diverged (died or lost the exit)" };
        return {
          ok: true,
          levelId: def.id,
          name: def.name,
          seed,
          expansions,
          time: +rt.toFixed(1),
          enemiesTotal: enemies.length,
          kills: tot.kills,
          killsByType: tot.killsByType,
          engaged: tot.engaged.size,
          damageTaken: tot.dmgEnemies + tot.dmgHazards,
          damageFromEnemies: tot.dmgEnemies,
          damageFromHazards: tot.dmgHazards,
          hpLeft: rp.hp,
          maxHp,
          shotsFired: tot.shots,
          meleeSwings: tot.swings,
          collapse: col.has ? colTrack.finish() : null,
        };
      }
      const k = keyOf(p, r.t, state);
      if (seen.has(k)) continue;
      seen.add(k);
      const dist =
        probe >= 0
          ? Math.hypot(p.cx - (enemies[probe].x + enemies[probe].w / 2), (p.cy - (enemies[probe].y + enemies[probe].h / 2)) * 1.2)
          : Math.hypot(p.cx - goal.x, (p.cy - goal.y) * 1.2);
      // Probe gradient: partial damage on the target counts, not just the kill.
      // Without it a shielded guardian's long invulnerable phase gives the search
      // no signal at all and the frontier floods (Pass 12, 2-2 probes).
      const thp = probe >= 0 ? state.en[probe].hp : targetMaxHp;
      open.push({ s: snapCombat(p), t: r.t, st: state, d: node.d + 1, parent: node, action: a, kills, thp, f: dist + node.d * 2 - kills * 25 - (targetMaxHp - thp) * 20 });
    }
  }
  if (probe >= 0) return { ok: false, levelId: def.id, probe, type: level.enemies[probe].type, seed, expansions, error: `enemy not killed in ${expansions} expansions` };
  return { ok: false, levelId: def.id, seed, expansions, error: `no surviving route found in ${expansions} expansions` };
}

/** Per-enemy killability probe: can the player, starting on the nearest standable
 * surface with the level's kit and full HP, kill enemy #index without dying?
 * Runs combatCheck in probe mode (timed hazards off, collapse live, the fight
 * confined to the enemy's neighbourhood). Proves no enemy is unkillable or
 * degenerate for the kit its level provides, and prices each fight in HP. */
export function combatProbe(def, index, opts = {}) {
  // Evolution Pass 2: the cap was 30k, but under momentum-flip physics the
  // 5-2 gravity-guardian probe (#5) needs 43,717 expansions to find its
  // kill (verified at a raised cap — the enemy was always killable, the
  // search was starved). 60k gives headroom without changing the assertion.
  return combatCheck(def, { maxExpansions: 60000, ...opts, probe: index });
}

/* ------------------------------------------------------------------ CLI */
if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2] || "all";
  const seeds = process.argv.slice(3).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  const SEEDS = seeds.length ? seeds : [101, 202, 303];
  if (mode === "boss" || mode === "all") {
    for (const id of ["1-3", "2-3", "5-3"]) {
      for (const seed of SEEDS) {
        const t0 = Date.now();
        const r = fightBoss(id, seed);
        console.log(`${r.win ? "✓ WIN " : "✗ FAIL"} ${r.levelId} ${r.name} seed=${seed} time=${r.time}s phases=${r.phases.join("→")} deaths=${r.deaths} damageTaken=${r.damageTaken}${r.win ? "" : ` hpLeft=${r.bossHpLeft}/${r.bossMaxHp} stuck: ${r.stuck}`} (${((Date.now() - t0) / 1000).toFixed(1)}s wall)`);
      }
    }
  }
  if (mode === "pressure-ng") {
    for (const id of ["1-2", "4-2", "4-3", "3-1", "3-2", "3-3", "4-1", "5-2"]) {
      const t0 = Date.now();
      const r = pressureCheck(getLevel(id), { ngplus: true });
      const margins = r.perHazard ? ` per-hazard min: ${Object.entries(r.perHazard).map(([k, v]) => `${k}=${v === null ? "—" : `${v}px`}`).join(", ")}` : "";
      const mm = (v) => (v === null ? "—" : `${v}px`);
      const col = r.collapse ? ` collapse: triggered ${r.collapse.triggered}/${r.collapse.tiles}, fell ${r.collapse.fell}, min exit margin=${r.collapse.minMargin === null ? "—" : `${r.collapse.minMargin}s`}` : "";
      console.log(`${r.ok ? "✓" : "✗"} ${id} pressure NG+ (${r.kind}) seed=${r.seed} expansions=${r.expansions} ${r.ok ? `run≈${r.time}s minMargin=${mm(r.minMargin)} endMargin=${mm(r.endMargin)}${margins}${col}` : `no surviving path found${r.error ? ` (${r.error})` : ""}`} (${((Date.now() - t0) / 1000).toFixed(1)}s wall)`);
    }
  }
  if (mode === "pressure" || mode === "all") {
    // Explicit `pressure <id...>` runs just those levels (ECHO TRIALS
    // evidence runs pass T-1/T-2/T-3 here); bare `pressure`/`all` keep
    // the story battery. Seeds in argv are numbers, so getLevel() can
    // never mistake one for a level id.
    const wanted = mode === "pressure" ? process.argv.slice(3).filter((a) => getLevel(a)) : [];
    const list = wanted.length ? wanted : ["1-2", "4-2", "4-3", "3-1", "3-2", "3-3", "4-1", "5-2"];
    for (const id of list) {
      const t0 = Date.now();
      const r = pressureCheck(getLevel(id));
      const margins = r.perHazard ? ` per-hazard min: ${Object.entries(r.perHazard).map(([k, v]) => `${k}=${v === null ? "—" : `${v}px`}`).join(", ")}` : "";
      const mm = (v) => (v === null ? "—" : `${v}px`);
      const col = r.collapse ? ` collapse: triggered ${r.collapse.triggered}/${r.collapse.tiles}, fell ${r.collapse.fell}, min exit margin=${r.collapse.minMargin === null ? "—" : `${r.collapse.minMargin}s`}` : "";
      console.log(`${r.ok ? "✓" : "✗"} ${id} pressure (${r.kind}) seed=${r.seed} expansions=${r.expansions} ${r.ok ? `run≈${r.time}s minMargin=${mm(r.minMargin)} endMargin=${mm(r.endMargin)}${margins}${col}` : `no surviving path found${r.error ? ` (${r.error})` : ""}`} (${((Date.now() - t0) / 1000).toFixed(1)}s wall)`);
    }
  }
  if (mode === "combat" || mode === "all") {
    const ids = process.argv.slice(3).filter((a) => getLevel(a) && !getLevel(a).boss);
    const defs = ids.length ? ids.map(getLevel) : [...LEVELS.filter((d) => !d.boss), ...TRIAL_LEVELS];
    for (const def of defs) {
      const t0 = Date.now();
      const r = combatCheck(def);
      const col = r.collapse ? ` collapse: triggered ${r.collapse.triggered}/${r.collapse.tiles}, fell ${r.collapse.fell}, min exit margin=${r.collapse.minMargin === null ? "—" : `${r.collapse.minMargin}s`}` : "";
      const killsByType = r.killsByType ? ` [${Object.entries(r.killsByType).map(([k, v]) => `${k}×${v}`).join(", ") || "none"}]` : "";
      console.log(`${r.ok ? "✓" : "✗"} ${def.id} combat ${def.name} expansions=${r.expansions} ${r.ok ? `run≈${r.time}s kills=${r.kills}/${r.enemiesTotal}${killsByType} engaged=${r.engaged} damageTaken=${r.damageTaken} (enemies ${r.damageFromEnemies}, hazards ${r.damageFromHazards}) hpLeft=${r.hpLeft}/${r.maxHp} shots=${r.shotsFired} swings=${r.meleeSwings}${col}` : r.error} (${((Date.now() - t0) / 1000).toFixed(1)}s wall)`);
      // Per-enemy killability probes (the completion route may slip past some
      // enemies; the probes prove each one can actually be fought and killed).
      const lv = parseLevel(def);
      lv.enemies.forEach((e, i) => {
        const t1 = Date.now();
        const pr = combatProbe(def, i);
        console.log(`  ${pr.ok ? "✓" : "✗"} probe ${e.type} #${i} (${def.id}) expansions=${pr.expansions} ${pr.ok ? `kill≈${pr.time}s damageTaken=${pr.damageTaken} (enemies ${pr.damageFromEnemies}, hazards ${pr.damageFromHazards}) hpLeft=${pr.hpLeft}/${pr.maxHp} shots=${pr.shotsFired} swings=${pr.meleeSwings}` : pr.error} (${((Date.now() - t1) / 1000).toFixed(1)}s wall)`);
      });
    }
  }
  if (mode === "combat-ng") {
    // NG+ combat battery (R5-5): story levels only — NG+ is a story
    // replay, so the trials are not part of it. Same routes + probes as
    // `combat`, at NG+ tempo (full kit, scaled hazards, scaled enemies).
    const ids = process.argv.slice(3).filter((a) => getLevel(a) && !getLevel(a).boss);
    const defs = ids.length ? ids.map(getLevel) : LEVELS.filter((d) => !d.boss);
    for (const def of defs) {
      const t0 = Date.now();
      const r = combatCheck(def, { ngplus: true });
      const col = r.collapse ? ` collapse: triggered ${r.collapse.triggered}/${r.collapse.tiles}, fell ${r.collapse.fell}, min exit margin=${r.collapse.minMargin === null ? "—" : `${r.collapse.minMargin}s`}` : "";
      const killsByType = r.killsByType ? ` [${Object.entries(r.killsByType).map(([k, v]) => `${k}×${v}`).join(", ") || "none"}]` : "";
      console.log(`${r.ok ? "✓" : "✗"} ${def.id} combat NG+ ${def.name} expansions=${r.expansions} ${r.ok ? `run≈${r.time}s kills=${r.kills}/${r.enemiesTotal}${killsByType} engaged=${r.engaged} damageTaken=${r.damageTaken} (enemies ${r.damageFromEnemies}, hazards ${r.damageFromHazards}) hpLeft=${r.hpLeft}/${r.maxHp} shots=${r.shotsFired} swings=${r.meleeSwings}${col}` : r.error} (${((Date.now() - t0) / 1000).toFixed(1)}s wall)`);
      const lv = parseLevel(def);
      lv.enemies.forEach((e, i) => {
        const t1 = Date.now();
        const pr = combatProbe(def, i, { ngplus: true });
        console.log(`  ${pr.ok ? "✓" : "✗"} probe NG+ ${e.type} #${i} (${def.id}) expansions=${pr.expansions} ${pr.ok ? `kill≈${pr.time}s damageTaken=${pr.damageTaken} (enemies ${pr.damageFromEnemies}, hazards ${pr.damageFromHazards}) hpLeft=${pr.hpLeft}/${pr.maxHp} shots=${pr.shotsFired} swings=${pr.meleeSwings}` : pr.error} (${((Date.now() - t1) / 1000).toFixed(1)}s wall)`);
      });
    }
  }
}
