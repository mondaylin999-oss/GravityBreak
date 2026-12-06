import { TILE, VIEW_W, VIEW_H } from "../config.js";
import { T } from "../engine/tilemap.js";

/*
 * Level-wide hazards driven by a level's `hazards` block:
 *   chase       — a wall of security drones (or fire) sweeping in from the left. Touching it is fatal.
 *   helicopter  — a gunship that tracks the player and fires bursts along a telegraphed laser line.
 *   debris      — chunks of masonry falling from the sky, each warned by a marker on the ground.
 *   risingLava  — molten rock that climbs a vertical shaft.
 *   electric    — 'x' tiles pulse on a shared timer (always present when the level has them).
 * Each hazard has update(dt, scene) and reset(scene) (called on checkpoint respawn).
 */

export class ChaseWall {
  constructor(cfg) {
    this.speed = cfg.speed || 90;
    this.delay = cfg.delay ?? 2;
    this.kind = cfg.kind || "drones";
    this.ramp = cfg.ramp || 0;
    this.x = cfg.startX ?? -80;
    this.t = 0;
  }
  reset(scene) {
    this.t = 0;
    this.x = Math.max(-80, scene.player.x - 230);
  }
  update(dt, scene) {
    this.t += dt;
    const p = scene.player;
    if (this.t < this.delay) return;
    let sp = this.speed + this.ramp * this.t;
    const gap = p.x - this.x;
    if (gap > 300) sp *= 2.2; // never fall too far behind (keeps pressure on)
    else if (gap < 60) sp *= 0.8; // slight mercy when it's right on your heels
    this.x += sp * dt;
    if (!p.dead && p.x < this.x) scene.killPlayer("chase");
  }
}

export class Helicopter {
  constructor(cfg) {
    this.fireInterval = cfg.fireInterval || 2.4;
    this.x = -60;
    this.y = 30;
    this.timer = 2.5;
    this.state = "track";
    this.stateTime = 0;
    this.aim = null;
    this.shots = 0;
    this.leaving = false;
  }
  reset(scene) {
    this.x = scene.camera.x - 60;
    this.timer = 2.5;
    this.state = "track";
    this.aim = null;
  }
  update(dt, scene) {
    const p = scene.player;
    const cam = scene.camera;
    this.stateTime += dt;
    // Stop pursuing near the exit (the gunship "can't follow between the towers").
    this.leaving = scene.level.exit && p.x > scene.level.exit.x - 260;
    const tx = this.leaving ? cam.x + VIEW_W + 120 : p.cx - 150 + Math.sin(scene.time * 0.7) * 50;
    const ty = cam.y + 28 + Math.sin(scene.time * 1.3) * 8;
    this.x += (tx - this.x) * Math.min(1, dt * (this.leaving ? 0.8 : 1.6));
    this.y += (ty - this.y) * Math.min(1, dt * 2);
    this.rotorTimer = (this.rotorTimer ?? 0) - dt;
    const onScreen = this.x > cam.x - 80 && this.x < cam.x + VIEW_W + 20;
    if (onScreen && this.rotorTimer <= 0) {
      this.rotorTimer = 0.09;
      scene.sfx("rotor");
    }
    if (this.leaving || p.dead) return;
    const gx = this.x + 24;
    const gy = this.y + 20;
    switch (this.state) {
      case "track":
        this.timer -= dt;
        if (this.timer <= 0) {
          this.state = "aim";
          this.stateTime = 0;
          scene.sfx("lockOn");
        }
        break;
      case "aim":
        // laser sight follows the player for 0.6s, then freezes for 0.35s before the burst
        if (this.stateTime < 0.6) this.aim = { x: p.cx, y: p.cy };
        if (this.stateTime > 0.95) {
          this.state = "fire";
          this.stateTime = 0;
          this.shots = 0;
        }
        break;
      case "fire":
        if (this.stateTime > this.shots * 0.07 && this.shots < 5) {
          const dx = this.aim.x - gx;
          const dy = this.aim.y - gy;
          const d = Math.hypot(dx, dy) || 1;
          scene.projectiles.spawn({ x: gx, y: gy, vx: (dx / d) * 330, vy: (dy / d) * 330, w: 5, h: 5, owner: "enemy", kind: "bullet", life: 2 });
          scene.sfx("gun");
          this.shots++;
        }
        if (this.shots >= 5) {
          this.state = "track";
          this.timer = this.fireInterval;
          this.aim = null;
        }
        break;
    }
  }
  get gun() {
    return { x: this.x + 24, y: this.y + 20 };
  }
}

export class Debris {
  constructor(cfg, rng = null) {
    this.interval = cfg.interval || 2;
    this.timer = 1.5;
    this.items = [];
    // Seeded gameplay RNG (Fix Pass 6, AUDIT B5): spawn timing, aim offset
    // and initial spin decide where/when a chunk falls — gameplay-affecting,
    // so they draw from the scene's per-attempt stream when one is passed.
    this.rng = rng;
  }
  rand() {
    return this.rng ? this.rng.next() : Math.random();
  }
  reset() {
    this.items = [];
    this.timer = 2;
  }
  update(dt, scene) {
    const p = scene.player;
    const map = scene.map;
    this.timer -= dt;
    if (this.timer <= 0 && !p.dead) {
      this.timer = this.interval * (0.7 + this.rand() * 0.6);
      // aim slightly ahead of the player's motion
      const x = p.cx + p.vx * 0.9 + (this.rand() - 0.5) * 80;
      const tx = Math.floor(x / TILE);
      // find the landing surface below the camera top
      let ty = Math.max(0, Math.floor(scene.camera.y / TILE));
      while (ty < map.h && !map.isSolid(tx, ty)) ty++;
      const groundY = ty * TILE;
      this.items.push({ x: x - 7, y: scene.camera.y - 30, w: 14, h: 14, vy: 0, warn: 0.8, groundY, spin: this.rand() * 6 });
    }
    for (const d of this.items) {
      if (d.warn > 0) {
        d.warn -= dt;
        continue;
      }
      d.vy = Math.min(d.vy + 900 * dt, 420);
      d.y += d.vy * dt;
      d.spin += dt * 5;
      const tx = Math.floor((d.x + 7) / TILE);
      const ty = Math.floor((d.y + 14) / TILE);
      if (map.isSolid(tx, ty) || d.y > map.pixelHeight + 40) {
        d.dead = true;
        scene.sfx("crash");
        scene.particles.burst(d.x + 7, d.y + 12, 12, { colors: ["#6b6f82", "#9aa0b5", "#ffb347"], speed: 140, life: 0.5, grav: 500, angle: -Math.PI / 2, spread: 2.5, kind: "chunk", size: 2 });
        if (Math.abs(d.x - p.x) < 200) scene.shake(2, 0.12);
      } else if (!p.dead && d.x < p.x + p.w && d.x + d.w > p.x && d.y < p.y + p.h && d.y + d.h > p.y) {
        scene.damagePlayer(1, d.x + 7);
        d.dead = true;
      }
    }
    this.items = this.items.filter((d) => !d.dead);
  }
}

export class RisingLava {
  constructor(cfg, scene) {
    this.speed = cfg.speed || 12;
    this.delay = cfg.delay ?? 3;
    this.bottom = scene.map.pixelHeight;
    this.y = this.bottom - 8;
    this.t = 0;
  }
  reset(scene) {
    this.t = 0;
    this.y = Math.min(this.bottom - 8, scene.player.y + 150);
  }
  update(dt, scene) {
    this.t += dt;
    if (this.t < this.delay) return;
    const p = scene.player;
    let sp = this.speed;
    if (this.y - p.y > 220) sp *= 3; // catch up so the pressure stays on
    this.y -= sp * dt;
    this.y = Math.max(this.y, 24);
    if (!p.dead && p.y + p.h > this.y + 4) scene.killPlayer("lava");
    if (Math.random() < dt * 12) scene.particles.spawn({ x: scene.camera.x + Math.random() * VIEW_W, y: this.y, vx: 0, vy: -40 - Math.random() * 40, life: 0.8, color: Math.random() < 0.5 ? "#ffb347" : "#ff4400", size: 2 });
  }
}

/** Shared timer for electric conduits: 1.3s off, 0.45s flickering warning, 0.9s live. */
export const ELECTRIC_CYCLE = { off: 1.3, warn: 0.45, on: 0.9 };
export function electricState(time, column = 0, cycle = ELECTRIC_CYCLE) {
  const period = cycle.off + cycle.warn + cycle.on;
  const t = (time + (column % 2) * 0.0) % period;
  if (t < cycle.off) return "off";
  if (t < cycle.off + cycle.warn) return "warn";
  return "on";
}

/* ------------------------------------------------------------------ NG+ / "Overdrive" (§7.3)
 * NG+ replays the story with the full ability kit and faster hazards.
 * Hazard speed is not one parameter — each kind carries its own constants —
 * so the scaling lives here, next to the classes it feeds, as one pure
 * function the scene and the verification bots share: speeds multiply by
 * the factor, rates (spawn/fire intervals, the electric cycle) divide by
 * it, and delays — the grace before a hazard starts — never shrink. The
 * input block is never mutated, so a level def stays the story def.
 */
export const NGPLUS_HAZARD_FACTOR = 1.25;

export function ngPlusHazards(h) {
  if (!h) return h;
  const F = NGPLUS_HAZARD_FACTOR;
  const out = { ...h };
  if (h.chase) out.chase = { ...h.chase, speed: (h.chase.speed || 90) * F, ramp: (h.chase.ramp || 0) * F };
  if (h.risingLava) out.risingLava = { ...h.risingLava, speed: (h.risingLava.speed || 12) * F };
  if (h.debris) out.debris = { ...h.debris, interval: (h.debris.interval || 2) / F };
  if (h.helicopter) out.helicopter = { ...h.helicopter, fireInterval: (h.helicopter.fireInterval || 2.4) / F };
  return out;
}

/** The electric cycle at NG+ tempo: every phase divides by the factor. */
export function scaledElectricCycle(f = NGPLUS_HAZARD_FACTOR) {
  return { off: ELECTRIC_CYCLE.off / f, warn: ELECTRIC_CYCLE.warn / f, on: ELECTRIC_CYCLE.on / f };
}

export function createHazards(def, scene) {
  const out = [];
  const h = def.hazards || {};
  if (h.chase) out.push(new ChaseWall(h.chase));
  if (h.helicopter) out.push(new Helicopter(h.helicopter));
  if (h.debris) out.push(new Debris(h.debris, scene && scene.rng));
  if (h.risingLava) out.push(new RisingLava(h.risingLava, scene));
  return out;
}

export { T, VIEW_H };
