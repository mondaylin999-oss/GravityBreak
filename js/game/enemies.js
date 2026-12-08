import { TILE } from "../config.js";
import { moveAndCollide } from "../engine/collision.js";
import { approach, sign } from "../engine/math.js";
import { NGPLUS_HAZARD_FACTOR } from "./hazards.js";

/*
 * Regular enemies. Each has a telegraph before attacking so the player can react:
 *   Drone    — hovers, then dives at the player after a short wind-up (red eye flare).
 *   Soldier  — patrols ledges; stops, aims (laser sight) and fires a bolt.
 *   Hunter   — fast ground robot; crouches before pouncing at the player.
 *   Guardian — floats behind a shield; pulses a gravity wave that flips the player's gravity, then is exposed.
 *   Sentry   — stationary gun-pod (Round 5, R5-1): tracks the player with a laser sight, locks the
 *     player's position, then fires one aimed bolt at the locked point — the counterplay is moving
 *     after the lock (a flip, dash or drop dodges it). It never patrols; gravity settles it in place.
 * Variants (Evolution Pass 7, plan §2.5) remix one behaviour of a base type and
 * appear only in later worlds, after the base type has been taught:
 *   BurstSoldier ("soldier-burst", 'S') — fires a 3-bolt volley instead of one
 *     bolt; longer aim (0.7 s) and longer cooldown (1.1 s) pay for it.
 *   SwiftHunter ("hunter-swift", 'R') — ~1.45× chase speed, ~1.3× pounce,
 *     shorter crouch/recover; same HP and contact damage as the base hunter.
 * Scene interface used here: player, world, projectiles, particles, sfx(name), shake(a,t), lineOfSight().
 */

class Enemy {
  constructor(x, y, w, h, hp, rng = null) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.hp = hp;
    this.maxHp = hp;
    this.vx = 0;
    this.vy = 0;
    this.facing = -1;
    this.dead = false;
    this.flash = 0;
    this.stun = 0;
    // Phase offset: t drives hover/patrol motion, so it is gameplay-affecting
    // and comes from the scene's seeded stream when one is passed (Fix Pass 6,
    // AUDIT B5); standalone construction falls back to Math.random.
    this.t = (rng ? rng.next() : Math.random()) * 10;
    this.state = "idle";
    this.stateTime = 0;
    this.contactDamage = 1;
    this.score = 50;
    this.shielded = false;
    // Variant tag (Pass 7): null for base types; "burst" / "swift" on the
    // remixed subclasses. The renderer picks palettes from it.
    this.variant = null;
  }
  get cx() {
    return this.x + this.w / 2;
  }
  get cy() {
    return this.y + this.h / 2;
  }
  setState(s) {
    this.state = s;
    this.stateTime = 0;
  }
  /**
   * Returns true if the hit landed. `dir` (optional) is the hit's travel
   * direction — melee aim, dash heading, projectile velocity — and only
   * steers the cosmetic spark burst (Evolution Pass 4, §8.3): sparks spray
   * along the hit instead of radially. Callers that don't know a direction
   * (the bots' combat replica) omit it and get the old radial burst.
   */
  hurt(dmg, fromX, scene, knock = 1, dir = null) {
    const spark = dir ? { angle: Math.atan2(dir.y, dir.x), spread: 1.1 } : {};
    if (this.dead) return false;
    if (this.shielded) {
      this.flash = 0.06;
      scene.sfx("clang");
      scene.particles.burst(this.cx, this.cy, 5, { colors: ["#9cf", "#fff"], speed: 90, life: 0.25, ...spark });
      return false;
    }
    this.hp -= dmg;
    this.flash = 0.12;
    this.stun = 0.18;
    this.vx = sign(this.cx - fromX || 1) * 150 * knock;
    this.vy = -60 * knock;
    scene.sfx("hit");
    scene.particles.burst(this.cx, this.cy, 8, { colors: ["#fff", "#ff4fd8", "#5ff"], speed: 140, life: 0.3, ...spark });
    if (this.hp <= 0) this.kill(scene);
    return true;
  }
  kill(scene) {
    this.dead = true;
    scene.sfx("explode");
    scene.shake(3, 0.15);
    scene.particles.burst(this.cx, this.cy, 22, { colors: ["#ffb347", "#ff4fd8", "#fff", "#5ff"], speed: 200, life: 0.6, grav: 200 });
    scene.particles.burst(this.cx, this.cy, 6, { colors: ["#444a5e", "#2a2e3d"], speed: 120, life: 0.9, grav: 400, size: 3, kind: "chunk" });
    scene.onEnemyKilled(this);
  }
  baseUpdate(dt) {
    this.t += dt;
    this.stateTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    this.stun = Math.max(0, this.stun - dt);
  }
  /** Walker physics: gravity, collisions. */
  walk(dt, scene) {
    this.vy = Math.min(this.vy + 900 * dt, 400);
    moveAndCollide(this, this.vx * dt, this.vy * dt, scene.world);
    if (this.hitD) this.vy = 0;
    this.onGround = this.hitD || scene.world.map.isSolid(Math.floor(this.cx / TILE), Math.floor((this.y + this.h + 1) / TILE));
  }
  groundAhead(scene, dir) {
    const tx = Math.floor((dir > 0 ? this.x + this.w + 2 : this.x - 2) / TILE);
    const ty = Math.floor((this.y + this.h + 2) / TILE);
    const wallTy = Math.floor((this.y + this.h - 4) / TILE);
    return scene.world.map.isSolid(tx, ty) && !scene.world.map.isSolid(tx, wallTy);
  }
}

export class Drone extends Enemy {
  constructor(x, y, rng = null) {
    super(x + 2, y + 2, 12, 10, 2, rng);
    this.homeX = this.x;
    this.homeY = this.y;
    this.score = 40;
  }
  update(dt, scene) {
    this.baseUpdate(dt);
    const p = scene.player;
    const dx = p.cx - this.cx;
    const dy = p.cy - this.cy;
    const dist = Math.hypot(dx, dy);
    this.facing = sign(dx) || this.facing;
    if (this.stun > 0) {
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.vx *= 0.9;
      this.vy *= 0.9;
      return;
    }
    switch (this.state) {
      case "idle": {
        const tx = this.homeX + Math.sin(this.t * 1.3) * 18;
        const ty = this.homeY + Math.sin(this.t * 2.1) * 6;
        this.x += (tx - this.x) * Math.min(1, dt * 2);
        this.y += (ty - this.y) * Math.min(1, dt * 2);
        if (dist < 130 && !p.dead && scene.lineOfSight(this.cx, this.cy, p.cx, p.cy) && this.stateTime > 0.8) this.setState("windup");
        break;
      }
      case "windup":
        // hold still, eye flares red (renderer reads state) — 0.45s warning
        if (this.stateTime > 0.45) {
          const d = dist || 1;
          this.vx = (dx / d) * 210;
          this.vy = (dy / d) * 210;
          this.setState("dive");
          scene.sfx("droneDive");
        }
        break;
      case "dive":
        moveAndCollide(this, this.vx * dt, this.vy * dt, scene.world);
        if (this.hitL || this.hitR || this.hitU || this.hitD || this.stateTime > 0.6) this.setState("return");
        break;
      case "return": {
        const rx = this.homeX - this.x;
        const ry = this.homeY - this.y;
        const rd = Math.hypot(rx, ry);
        if (rd < 4 || this.stateTime > 2.5) {
          this.setState("idle");
          break;
        }
        this.x += (rx / rd) * 70 * dt;
        this.y += (ry / rd) * 70 * dt;
        break;
      }
    }
  }
}

export class Soldier extends Enemy {
  constructor(x, y, rng = null) {
    super(x + 2, y - 8, 12, 24, 3, rng);
    this.score = 60;
    this.aimDir = -1;
    // Telegraph/recovery timings are fields so variants can re-tune them
    // (Pass 7) without duplicating the state machine.
    this.aimTime = 0.6;
    this.coolTime = 0.9;
  }
  fireBolt(scene) {
    scene.projectiles.spawn({ x: this.cx + this.facing * 8, y: this.y + 8, vx: this.facing * 200, vy: 0, w: 7, h: 3, owner: "enemy", kind: "bolt", life: 1.6 });
    scene.sfx("enemyShot");
  }
  /** What happens when the aim telegraph completes. The burst variant
   *  overrides this to open a volley instead of firing a single bolt. */
  onAimComplete(scene) {
    this.fireBolt(scene);
    this.setState("cool");
  }
  update(dt, scene) {
    this.baseUpdate(dt);
    const p = scene.player;
    const dx = p.cx - this.cx;
    const sees = Math.abs(dx) < 190 && Math.abs(p.cy - this.cy) < 40 && !p.dead && scene.lineOfSight(this.cx, this.y + 8, p.cx, p.cy);
    if (this.stun > 0) {
      this.vx = approach(this.vx, 0, 500 * dt);
      this.walk(dt, scene);
      return;
    }
    switch (this.state) {
      case "idle":
      case "patrol":
        this.vx = this.facing * 32;
        if (!this.groundAhead(scene, this.facing) || this.hitL || this.hitR) {
          this.facing *= -1;
          this.vx = 0;
        }
        if (sees && this.stateTime > 0.4) {
          this.facing = sign(dx) || this.facing;
          this.setState("aim");
        }
        break;
      case "aim":
        this.vx = 0;
        this.facing = sign(dx) || this.facing;
        if (this.stateTime > this.aimTime) this.onAimComplete(scene);
        break;
      case "cool":
        this.vx = 0;
        if (this.stateTime > this.coolTime) this.setState("patrol");
        break;
    }
    this.walk(dt, scene);
  }
}

/** Burst-fire soldier (Pass 7, §2.5): the aim pays off in a 3-bolt volley
 *  (one bolt every 0.13 s) instead of a single shot. The longer aim (0.7 s)
 *  and cooldown (1.1 s) are the price — the volley is more dangerous while
 *  it lasts and more punishable after it. Same body, HP and bolt as base. */
export class BurstSoldier extends Soldier {
  constructor(x, y, rng = null) {
    super(x, y, rng);
    this.variant = "burst";
    this.score = 75;
    this.aimTime = 0.7;
    this.coolTime = 1.1;
    this.burstLeft = 0;
    this.burstTimer = 0;
  }
  onAimComplete(scene) {
    this.fireBolt(scene);
    this.burstLeft = 2;
    this.burstTimer = 0.13;
    this.setState("burst");
  }
  update(dt, scene) {
    if (this.state !== "burst" || this.stun > 0) return super.update(dt, scene);
    this.baseUpdate(dt);
    this.vx = 0;
    this.burstTimer -= dt;
    if (this.burstTimer <= 0 && this.burstLeft > 0) {
      this.fireBolt(scene);
      this.burstLeft--;
      this.burstTimer = 0.13;
      if (this.burstLeft <= 0) this.setState("cool");
    }
    this.walk(dt, scene);
  }
}

export class Hunter extends Enemy {
  constructor(x, y, rng = null) {
    super(x + 1, y - 2, 14, 18, 4, rng);
    this.score = 80;
    this.contactDamage = 1;
    // Speed/timing fields so the swift variant can re-tune them (Pass 7)
    // without duplicating the state machine.
    this.chaseSpeed = 95;
    this.pounceSpeed = 190;
    this.pounceVy = -260;
    this.crouchTime = 0.35;
    this.recoverTime = 0.7;
    this.aggroRange = 220;
  }
  update(dt, scene) {
    this.baseUpdate(dt);
    const p = scene.player;
    const dx = p.cx - this.cx;
    const near = Math.abs(dx) < this.aggroRange && Math.abs(p.cy - this.cy) < 80 && !p.dead;
    if (this.stun > 0) {
      this.vx = approach(this.vx, 0, 500 * dt);
      this.walk(dt, scene);
      return;
    }
    switch (this.state) {
      case "idle":
        this.vx = approach(this.vx, 0, 400 * dt);
        if (near) this.setState("chase");
        break;
      case "chase":
        this.facing = sign(dx) || this.facing;
        if (this.groundAhead(scene, this.facing)) this.vx = approach(this.vx, this.facing * this.chaseSpeed, 500 * dt);
        else this.vx = approach(this.vx, 0, 600 * dt);
        if (!near) this.setState("idle");
        else if (Math.abs(dx) < 90 && this.onGround && this.stateTime > 0.5) this.setState("crouch");
        break;
      case "crouch":
        this.vx = approach(this.vx, 0, 900 * dt);
        if (this.stateTime > this.crouchTime) {
          this.vx = this.facing * this.pounceSpeed;
          this.vy = this.pounceVy;
          this.setState("pounce");
          scene.sfx("pounce");
        }
        break;
      case "pounce":
        if (this.onGround && this.stateTime > 0.1) {
          this.setState("recover");
          scene.particles.burst(this.cx, this.y + this.h, 6, { colors: ["#888", "#bbb"], speed: 60, life: 0.3, angle: -Math.PI / 2, spread: 2 });
        }
        break;
      case "recover":
        this.vx = approach(this.vx, 0, 700 * dt);
        if (this.stateTime > this.recoverTime) this.setState("chase");
        break;
    }
    this.walk(dt, scene);
  }
}

/** Rapid hunter (Pass 7, §2.5): the same hunter with every speed turned up —
 *  chase 95 → 138 (≈×1.45), pounce 190 → 250 (≈×1.3) with a higher leap,
 *  crouch 0.35 → 0.27 s, recover 0.7 → 0.5 s, slightly wider aggro. HP and
 *  contact damage are unchanged; the shorter crouch is still a readable
 *  telegraph, and the fight is won the same way — dodge the leap, punish
 *  the recover (which is now shorter, so punish faster). */
export class SwiftHunter extends Hunter {
  constructor(x, y, rng = null) {
    super(x, y, rng);
    this.variant = "swift";
    this.score = 100;
    this.chaseSpeed = 138;
    this.pounceSpeed = 250;
    this.pounceVy = -285;
    this.crouchTime = 0.27;
    this.recoverTime = 0.5;
    this.aggroRange = 240;
  }
}

export class Guardian extends Enemy {
  constructor(x, y, rng = null) {
    super(x, y - 8, 16, 22, 6, rng);
    this.homeX = this.x;
    this.homeY = this.y;
    this.score = 120;
    this.shielded = true;
    this.state = "shield";
  }
  update(dt, scene) {
    this.baseUpdate(dt);
    const p = scene.player;
    const dx = p.cx - this.cx;
    const dist = Math.hypot(dx, p.cy - this.cy);
    this.facing = sign(dx) || this.facing;
    this.x = this.homeX + Math.sin(this.t * 0.9) * 10;
    this.y = this.homeY + Math.sin(this.t * 1.7) * 4;
    switch (this.state) {
      case "shield":
        this.shielded = true;
        if (dist < 170 && !p.dead && this.stateTime > 2.2) {
          this.setState("charge");
          scene.sfx("charge");
        }
        if (this.stateTime > 1.2 && Math.floor(this.stateTime * 2) !== Math.floor((this.stateTime - dt) * 2) && dist < 200) {
          const d = dist || 1;
          scene.projectiles.spawn({ x: this.cx - 3, y: this.cy - 3, vx: (dx / d) * 90, vy: ((p.cy - this.cy) / d) * 90, w: 6, h: 6, owner: "enemy", kind: "orb", life: 3, homing: 0.8, hp: 1 });
        }
        break;
      case "charge":
        // 0.8s glowing ring warning, then the pulse
        if (this.stateTime > 0.8) {
          scene.gravityPulse(this.cx, this.cy, 90);
          this.setState("open");
        }
        break;
      case "open":
        this.shielded = false;
        if (this.stateTime > 2.2) this.setState("shield");
        break;
    }
  }
}

export class Sentry extends Enemy {
  constructor(x, y, rng = null) {
    super(x + 1, y - 2, 14, 18, 3, rng);
    this.score = 70;
    // Telegraph/recovery timings as fields, Pass 7 style, so a future
    // variant can re-tune them without duplicating the state machine.
    this.aimTime = 0.65;
    this.coolTime = 1.5;
    this.range = 210;
    this.boltSpeed = 175;
    // The locked firing solution (player centre at the lock beat) and the
    // live tracking point the renderer draws the sight line to.
    this.aimX = 0;
    this.aimY = 0;
    this.trackX = 0;
    this.trackY = 0;
  }
  sees(scene) {
    const p = scene.player;
    if (!p || p.dead) return false;
    const dx = p.cx - this.cx;
    const dy = p.cy - this.cy;
    return Math.hypot(dx, dy) < this.range && scene.lineOfSight(this.cx, this.cy, p.cx, p.cy);
  }
  fireBolt(scene) {
    const dx = this.aimX - this.cx;
    const dy = this.aimY - this.cy;
    const d = Math.hypot(dx, dy) || 1;
    scene.projectiles.spawn({ x: this.cx - 2, y: this.cy - 2, vx: (dx / d) * this.boltSpeed, vy: (dy / d) * this.boltSpeed, w: 5, h: 5, owner: "enemy", kind: "bolt", life: 2.4 });
    scene.sfx("enemyShot");
  }
  update(dt, scene) {
    this.baseUpdate(dt);
    const p = scene.player;
    // Stationary: horizontal velocity always bleeds off (knockback can
    // still shove it), gravity settles it onto its floor via walk().
    this.vx = approach(this.vx, 0, 800 * dt);
    if (this.stun <= 0) {
      switch (this.state) {
        case "idle":
          // Cap the idle clock just past the re-engage gate: an idle sentry
          // has no time-dependent behaviour beyond it, and an unbounded clock
          // would make every search node near a dormant sentry distinct.
          if (this.stateTime > 0.4) this.stateTime = 0.4;
          if (this.stateTime > 0.35 && this.sees(scene)) {
            this.trackX = p.cx;
            this.trackY = p.cy;
            this.setState("aim");
          }
          break;
        case "aim": {
          this.facing = sign(p.cx - this.cx) || this.facing;
          this.trackX = p.cx;
          this.trackY = p.cy;
          if (this.stateTime > this.aimTime) {
            // LOCK: the shot goes to where the player is *now*. Any move
            // after this beat — flip, dash, drop — dodges it cleanly.
            this.aimX = p.cx;
            this.aimY = p.cy;
            this.trackX = this.aimX;
            this.trackY = this.aimY;
            this.fireBolt(scene);
            this.setState("cool");
          }
          break;
        }
        case "cool":
          if (this.stateTime > this.coolTime) this.setState("idle");
          break;
      }
    }
    this.walk(dt, scene);
  }
}

/* ------------------------------------------------------------------ NG+ / "Overdrive" (§7.3, R5-5)
 * The enemy half of the NG+ tempo. Pass 10 scaled the hazard block only
 * (ngPlusHazards), leaving NG+ enemies byte-identical to the story run;
 * this is the matching scaling for a freshly created enemy, under the
 * same one-function discipline and the same fairness rule: speeds
 * multiply by NGPLUS_HAZARD_FACTOR, rates divide by it, and warning
 * telegraphs never shrink — aim/freeze/telegraph times are fairness,
 * not difficulty (the Pass 10 doctrine). Concretely:
 *   - chaseSpeed / pounceSpeed ×F — the Hunter family moves faster.
 *   - coolTime ÷F — Soldiers, BurstSoldiers and Sentries cycle back
 *     onto the player sooner (the debris-interval ÷F analogue).
 *   - aimTime is NOT scaled: it is the laser-sight telegraph itself, so
 *     it keeps its story duration exactly, as do HP, contact damage,
 *     score, and the Hunter's crouch/recover windows.
 *   - Drone and Guardian expose none of the Pass-7 tuning fields —
 *     their behaviours are single hardcoded telegraphs (the 0.45 s dive
 *     wind-up, the 0.8 s pulse charge) — so they pass through unchanged.
 * Pure like ngPlusHazards: the input instance is never mutated (a scaled
 * clone is returned), and the scene and the verification bots share this
 * one function, so the evidence measures the shipped scaling.
 */
export function ngPlusEnemy(e) {
  if (!e) return e;
  const F = NGPLUS_HAZARD_FACTOR;
  const out = Object.create(Object.getPrototypeOf(e));
  Object.assign(out, e);
  if (typeof out.chaseSpeed === "number") out.chaseSpeed = e.chaseSpeed * F;
  if (typeof out.pounceSpeed === "number") out.pounceSpeed = e.pounceSpeed * F;
  if (typeof out.coolTime === "number") out.coolTime = e.coolTime / F;
  return out;
}

export function createEnemy(type, x, y, rng = null) {
  switch (type) {
    case "drone":
      return new Drone(x, y, rng);
    case "sentry":
      return new Sentry(x, y, rng);
    case "soldier":
      return new Soldier(x, y, rng);
    case "soldier-burst":
      return new BurstSoldier(x, y, rng);
    case "hunter":
      return new Hunter(x, y, rng);
    case "hunter-swift":
      return new SwiftHunter(x, y, rng);
    case "guardian":
      return new Guardian(x, y, rng);
  }
  throw new Error(`unknown enemy ${type}`);
}

