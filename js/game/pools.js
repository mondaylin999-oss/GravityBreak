import { TILE } from "../config.js";
import { T } from "../engine/tilemap.js";

/*
 * Object pools for projectiles and particles. Fixed-size arrays that are reused, so a busy boss fight
 * doesn't allocate garbage every frame.
 */

export class ProjectilePool {
  constructor(size = 160) {
    this.items = Array.from({ length: size }, () => ({ active: false }));
  }

  spawn(p) {
    const slot = this.items.find((it) => !it.active);
    if (!slot) return null;
    Object.assign(slot, {
      active: true,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      w: 6,
      h: 4,
      dmg: 1,
      life: 2,
      owner: "enemy",
      kind: "bolt",
      gravity: 0,
      pierce: false,
      hits: null, // piercing bolts track the enemies they already hit (Set)
      ignoreTiles: false,
      homing: 0,
      hp: 0,
      age: 0,
      ...p,
    });
    return slot;
  }

  /** Moves projectiles in small sub-steps; returns hits against tiles via onTile(projectile, tx, ty). */
  update(dt, map, onTile, target) {
    for (const p of this.items) {
      if (!p.active) continue;
      p.age += dt;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      if (p.homing && target) {
        const dx = target.x - p.x;
        const dy = target.y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        const sp = Math.hypot(p.vx, p.vy);
        p.vx += ((dx / d) * sp - p.vx) * Math.min(1, p.homing * dt);
        p.vy += ((dy / d) * sp - p.vy) * Math.min(1, p.homing * dt);
      }
      p.vy += p.gravity * dt;
      const steps = Math.max(1, Math.ceil((Math.max(Math.abs(p.vx), Math.abs(p.vy)) * dt) / 4));
      for (let s = 0; s < steps && p.active; s++) {
        p.x += (p.vx * dt) / steps;
        p.y += (p.vy * dt) / steps;
        if (p.ignoreTiles) continue;
        const tx = Math.floor((p.x + p.w / 2) / TILE);
        const ty = Math.floor((p.y + p.h / 2) / TILE);
        if (map.isSolid(tx, ty)) {
          onTile && onTile(p, tx, ty, map.get(tx, ty));
          p.active = false;
        }
      }
    }
  }

  clear() {
    for (const p of this.items) p.active = false;
  }

  get activeCount() {
    let n = 0;
    for (const p of this.items) if (p.active) n++;
    return n;
  }
}

export class ParticlePool {
  constructor(size = 700) {
    this.items = Array.from({ length: size }, () => ({ life: 0 }));
    this.cursor = 0;
    this.scale = 1; // graphics quality multiplier
  }

  spawn(p) {
    // Ring buffer: the oldest particle is overwritten when full.
    const slot = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % this.items.length;
    Object.assign(slot, { x: 0, y: 0, vx: 0, vy: 0, life: 0.5, max: 0.5, size: 2, color: "#fff", grav: 0, drag: 0, kind: "dot", glow: false }, p);
    slot.max = slot.life;
    return slot;
  }

  burst(x, y, n, opt = {}) {
    const count = Math.max(1, Math.round(n * this.scale));
    const { speed = 120, colors = ["#fff"], life = 0.5, size = 2, grav = 0, spread = Math.PI * 2, angle = 0, drag = 2, glow = false, kind = "dot" } = opt;
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const s = speed * (0.35 + Math.random() * 0.65);
      this.spawn({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: life * (0.6 + Math.random() * 0.6),
        size: size * (Math.random() < 0.3 ? 1.5 : 1),
        color: colors[(Math.random() * colors.length) | 0],
        grav,
        drag,
        glow,
        kind,
      });
    }
  }

  update(dt) {
    for (const p of this.items) {
      if (p.life <= 0) continue;
      p.life -= dt;
      p.vy += p.grav * dt;
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  clear() {
    for (const p of this.items) p.life = 0;
  }
}

export const BREAKS_ON_SHOT = new Set([T.BREAKABLE]);
