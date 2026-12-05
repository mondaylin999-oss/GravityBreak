import { TILE } from "../config.js";
import { moveAndCollide } from "../engine/collision.js";
import { approach, sign } from "../engine/math.js";

/*
 * Regular enemies. Each has a telegraph before attacking so the player can react:
 *   Drone    — hovers, then dives at the player after a short wind-up (red eye flare).
 *   Soldier  — patrols ledges; stops, aims (laser sight) and fires a bolt.
 *   Hunter   — fast ground robot; crouches before pouncing at the player.
 *   Guardian — floats behind a shield; pulses a gravity wave that flips the player's gravity, then is exposed.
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
        if (this.stateTime > 0.6) {
          scene.projectiles.spawn({ x: this.cx + this.facing * 8, y: this.y + 8, vx: this.facing * 200, vy: 0, w: 7, h: 3, owner: "enemy", kind: "bolt", life: 1.6 });
          scene.sfx("enemyShot");
          this.setState("cool");
        }
        break;
      case "cool":
        this.vx = 0;
        if (this.stateTime > 0.9) this.setState("patrol");
        break;
    }
    this.walk(dt, scene);
  }
}

export class Hunter extends Enemy {
  constructor(x, y, rng = null) {
    super(x + 1, y - 2, 14, 18, 4, rng);
    this.score = 80;
    this.contactDamage = 1;
  }
  update(dt, scene) {
    this.baseUpdate(dt);
    const p = scene.player;
    const dx = p.cx - this.cx;
    const near = Math.abs(dx) < 220 && Math.abs(p.cy - this.cy) < 80 && !p.dead;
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
        if (this.groundAhead(scene, this.facing)) this.vx = approach(this.vx, this.facing * 95, 500 * dt);
        else this.vx = approach(this.vx, 0, 600 * dt);
        if (!near) this.setState("idle");
        else if (Math.abs(dx) < 90 && this.onGround && this.stateTime > 0.5) this.setState("crouch");
        break;
      case "crouch":
        this.vx = approach(this.vx, 0, 900 * dt);
        if (this.stateTime > 0.35) {
          this.vx = this.facing * 190;
          this.vy = -260;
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
        if (this.stateTime > 0.7) this.setState("chase");
        break;
    }
    this.walk(dt, scene);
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

export function createEnemy(type, x, y, rng = null) {
  switch (type) {
    case "drone":
      return new Drone(x, y, rng);
    case "soldier":
      return new Soldier(x, y, rng);
    case "hunter":
      return new Hunter(x, y, rng);
    case "guardian":
      return new Guardian(x, y, rng);
  }
  throw new Error(`unknown enemy ${type}`);
}

