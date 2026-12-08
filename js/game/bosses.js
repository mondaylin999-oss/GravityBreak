import { TILE, CINE } from "../config.js";
import { clamp, sign } from "../engine/math.js";
import { electricState } from "./hazards.js";

/*
 * Bosses. Each boss exposes:
 *   hp/maxHp, phase (1..3), name, dead, defeated (true once its death sequence ends)
 *   bodies()   -> [{x,y,w,h,weak}]  hit areas (weak=true areas take damage when the boss is vulnerable)
 *   hazards    -> [{x,y,w,h,dmg,kill?}] active damage rectangles this frame
 *   warnings   -> visual telegraphs for the renderer: {kind:'beam'|'rect'|'marker'|'pulse', ...}
 *   hurt(dmg, scene) -> boolean
 * Every attack is preceded by a telegraph so it can be read and avoided.
 */

class Boss {
  constructor(name, hp, rng = null) {
    this.name = name;
    this.hp = hp;
    // Seeded gameplay RNG (Fix Pass 6, AUDIT B5): the scene passes its
    // per-attempt stream so gameplay-affecting picks replay from the seed.
    // Cosmetic rolls (death-explosion particles, step sounds, steam/spark
    // bursts, vortex motes) intentionally stay on Math.random via the
    // particle pool / direct calls — they cannot affect gameplay.
    this.rng = rng;
    this.maxHp = hp;
    this.phase = 1;
    this.dead = false;
    this.defeated = false;
    this.deathTime = 0;
    this.flash = 0;
    this.state = "intro";
    this.stateTime = 0;
    this.t = 0;
    this.hazards = [];
    this.warnings = [];
    this.invuln = 0;
    this.attackIndex = 0;
  }
  /** Next value from the seeded gameplay stream (falls back to Math.random when constructed standalone). */
  rand() {
    return this.rng ? this.rng.next() : Math.random();
  }
  setState(s) {
    this.state = s;
    this.stateTime = 0;
  }
  get vulnerable() {
    return false;
  }
  hurt(dmg, scene) {
    if (this.dead || this.invuln > 0 || !this.vulnerable) {
      scene.sfx("clang");
      return false;
    }
    this.hp = Math.max(0, this.hp - dmg);
    this.flash = 0.1;
    scene.sfx("bossHit");
    scene.shake(2, 0.1);
    const ratio = this.hp / this.maxHp;
    const newPhase = ratio <= 1 / 3 ? 3 : ratio <= 2 / 3 ? 2 : 1;
    if (this.hp <= 0) this.startDeath(scene);
    else if (newPhase > this.phase) {
      this.phase = newPhase;
      this.invuln = 1.2;
      scene.sfx("bossPhase");
      scene.sfx("bossRoar");
      scene.shake(6, 0.6);
      scene.flashScreen("#ffffff", 0.25);
      // Evolution Pass 4 (§6.1): the phase change gets a cinematic beat —
      // a brief slow-mo dip plus a letterbox banner (scene.bossCine, drawn
      // by the renderer). Purely presentational: it reuses the timeScale
      // service hitstop already dips on every weak-point hit, and there is
      // no input lock and no AI pause, so fight timing is unchanged.
      scene.slowMotion(CINE.phaseSlowScale, CINE.phaseSlowTime);
      scene.bossPhaseCine(this);
      this.onPhase(scene);
    }
    return true;
  }
  onPhase() {}
  startDeath(scene) {
    this.dead = true;
    this.setState("dying");
    this.hazards = [];
    this.warnings = [];
    scene.sfx("bossDeath");
    scene.slowMotion(0.35, 1.6);
  }
  common(dt, scene) {
    this.t += dt;
    this.stateTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    this.hazards = [];
    this.warnings = [];
    if (this.dead) {
      this.deathTime += dt;
      const c = this.center();
      if (Math.random() < dt * 14) {
        scene.particles.burst(c.x + (Math.random() - 0.5) * 50, c.y + (Math.random() - 0.5) * 50, 14, { colors: ["#fff", "#ffb347", "#ff4fd8", "#5ff"], speed: 180, life: 0.6 });
        scene.sfx("explode");
        scene.shake(4, 0.2);
      }
      if (this.deathTime > 2.4 && !this.defeated) {
        this.defeated = true;
        scene.flashScreen("#ffffff", 0.6);
        scene.shake(10, 0.8);
        scene.particles.burst(c.x, c.y, 90, { colors: ["#fff", "#ffb347", "#ff4fd8", "#5ff", "#a07cff"], speed: 320, life: 1.2, grav: 80 });
        scene.onBossDefeated(this);
      }
      return true;
    }
    return false;
  }
  center() {
    const b = this.bodies()[0];
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }
}

/* ------------------------------------------------------------------ SECURITY MECH (World 1) */
export class MechBoss extends Boss {
  constructor(arena, rng = null) {
    super("SECURITY MECH", 24, rng);
    this.arena = arena; // {w,h,floorY}
    this.w = 44;
    this.h = 52;
    this.x = arena.w - 110;
    this.y = arena.floorY - this.h;
    this.vy = 0;
    this.facing = -1;
    this.waves = [];
    this.missiles = [];
    this.jump = null;
    this.laserTimer = 0; // phase-3 side-laser cycle clock (R5-6)
  }
  onPhase() {
    // The side-laser cycle restarts when phase 3 begins, so its first
    // live window is a full off+warn away — never a beam out of nowhere.
    if (this.phase === 3) this.laserTimer = 0;
  }
  get vulnerable() {
    return this.state === "vent";
  }
  bodies() {
    return [
      { x: this.x, y: this.y, w: this.w, h: this.h, weak: false },
      // the vented reactor glows from chest to hips — reachable by a standing strike or a shot
      { x: this.x + 10, y: this.y + 12, w: 24, h: 32, weak: true },
    ];
  }
  pickAttack() {
    const list = this.phase === 1 ? ["stomp", "laser"] : this.phase === 2 ? ["stomp", "laser", "missiles"] : ["laser", "missiles", "stomp", "charge"];
    return list[this.attackIndex++ % list.length];
  }
  update(dt, scene) {
    const p = scene.player;
    if (this.common(dt, scene)) return;
    const speedUp = this.phase === 3 ? 1.3 : this.phase === 2 ? 1.12 : 1;
    const floorY = this.arena.floorY;
    // Evolution Pass 47 (R5-6) — phase-3 arena twist: side-lasers on the
    // shipped electric-trap cycle (off 1.3s, flicker-warn 0.45s, live
    // 0.9s; hazards.js ELECTRIC_CYCLE, shared with the 'x' tiles). Two
    // vertical beams inset from the arena walls squeeze the safe floor
    // in phase 3 only; the cycle runs in every attack state, and the
    // warn flicker precedes every live window, like every trap in the
    // game. The cycle is never tempo-scaled (telegraphs are fairness).
    if (this.phase === 3) {
      this.laserTimer += dt;
      const st = electricState(this.laserTimer);
      for (const lx of [20, this.arena.w - 30]) {
        if (st === "warn") this.warnings.push({ kind: "vbeam", x: lx, y: 24, w: 10, h: floorY - 24, color: "#ff3355" });
        else if (st === "on") {
          this.hazards.push({ x: lx, y: 24, w: 10, h: floorY - 24, dmg: 1 });
          this.warnings.push({ kind: "vbeam", x: lx, y: 24, w: 10, h: floorY - 24, color: "#ff5577", active: true });
        }
      }
    }
    switch (this.state) {
      case "intro":
        if (this.stateTime > 1.2) this.setState("walk");
        break;
      case "walk": {
        this.facing = sign(p.cx - (this.x + this.w / 2)) || this.facing;
        const target = clamp(p.cx - this.w / 2 - this.facing * 80, 24, this.arena.w - this.w - 24);
        this.x += clamp(target - this.x, -50 * speedUp * dt, 50 * speedUp * dt);
        if (Math.random() < dt * 6) scene.sfx("mechStep");
        if (this.stateTime > 1.4 / speedUp) this.setState(this.pickAttack());
        break;
      }
      case "stomp":
        // crouch telegraph, then leap to the player
        if (this.stateTime < 0.6) {
          this.warnings.push({ kind: "marker", x: p.cx, y: floorY, color: "#ff3355" });
          if (this.stateTime + dt >= 0.6) {
            this.jump = { x0: this.x, x1: clamp(p.cx - this.w / 2, 16, this.arena.w - this.w - 16), t: 0 };
            scene.sfx("mechJump");
          }
        } else if (this.jump) {
          this.jump.t += dt / 0.8;
          const k = Math.min(1, this.jump.t);
          this.x = this.jump.x0 + (this.jump.x1 - this.jump.x0) * k;
          this.y = floorY - this.h - Math.sin(k * Math.PI) * 110;
          if (k >= 1) {
            this.y = floorY - this.h;
            this.jump = null;
            scene.shake(8, 0.35);
            scene.sfx("slam");
            scene.particles.burst(this.x + this.w / 2, floorY, 30, { colors: ["#ffb347", "#fff", "#777"], speed: 200, life: 0.5, angle: -Math.PI / 2, spread: 2.6, grav: 300 });
            const sp = 170 * speedUp;
            this.waves.push({ x: this.x - 8, dir: -1, sp, life: 3 }, { x: this.x + this.w, dir: 1, sp, life: 3 });
            this.setState("vent");
          }
        }
        break;
      case "laser": {
        // arm raises, thin red sight (0.8s) at standing height — slide under or jump over
        const by = floorY - 25;
        const x0 = this.facing > 0 ? this.x + this.w : 0;
        const x1 = this.facing > 0 ? this.arena.w : this.x;
        if (this.stateTime < 0.85) {
          this.facing = this.stateTime < 0.3 ? sign(p.cx - (this.x + this.w / 2)) || this.facing : this.facing;
          this.warnings.push({ kind: "beam", x0, x1, y: by + 5, h: 1, color: "#ff3355" });
          if (this.stateTime + dt >= 0.85) scene.sfx("laser");
        } else if (this.stateTime < 1.75) {
          this.hazards.push({ x: x0, y: by, w: x1 - x0, h: 10, dmg: 1 });
          this.warnings.push({ kind: "beam", x0, x1, y: by, h: 10, color: "#ff5577", active: true });
          if (Math.random() < 0.5) scene.particles.burst(this.facing > 0 ? x1 - 2 : x0 + 2, by + 5, 2, { colors: ["#ff5577", "#fff"], speed: 80, life: 0.2 });
        } else this.setState("vent");
        break;
      }
      case "missiles":
        if (this.stateTime < 0.05 && !this.missiles.length) {
          const n = this.phase === 3 ? 6 : 4;
          this.missiles = [{ x: p.cx, t: 0 }];
          for (let i = 1; i < n; i++) this.missiles.push({ x: 30 + this.rand() * (this.arena.w - 60), t: -i * 0.15 });
          scene.sfx("alarm");
        }
        for (const m of this.missiles) {
          m.t += dt;
          if (m.t < 0.9) this.warnings.push({ kind: "marker", x: m.x, y: floorY, color: "#ffcc33" });
          else if (m.t < 1.25) {
            const my = floorY - 280 * (1.25 - m.t) / 0.35 - 14;
            this.hazards.push({ x: m.x - 6, y: my, w: 12, h: 16, dmg: 1 });
            this.warnings.push({ kind: "missile", x: m.x, y: my });
          } else if (!m.boom) {
            m.boom = true;
            scene.sfx("explode");
            scene.shake(3, 0.15);
            scene.particles.burst(m.x, floorY - 4, 16, { colors: ["#ffcc33", "#ff6a00", "#fff"], speed: 160, life: 0.4, angle: -Math.PI / 2, spread: 2.2 });
            this.hazards.push({ x: m.x - 14, y: floorY - 22, w: 28, h: 22, dmg: 1 });
          }
        }
        if (this.missiles.every((m) => m.boom)) {
          this.missiles = [];
          this.setState("vent");
        }
        break;
      case "charge":
        if (this.stateTime < 0.7) {
          this.facing = sign(p.cx - (this.x + this.w / 2)) || this.facing;
          this.warnings.push({ kind: "rect", x: this.facing > 0 ? this.x + this.w : 0, y: this.y + 20, w: this.facing > 0 ? this.arena.w - this.x - this.w : this.x, h: this.h - 20, color: "#ff3355" });
        } else {
          this.x += this.facing * 330 * dt;
          if (this.x < 16 || this.x > this.arena.w - this.w - 16) {
            this.x = clamp(this.x, 16, this.arena.w - this.w - 16);
            scene.shake(6, 0.3);
            scene.sfx("slam");
            this.setState("vent");
          }
        }
        break;
      case "vent":
        // reactor exposed: the weak spot glows
        if (Math.random() < dt * 20) scene.particles.burst(this.x + 22, this.y + 8, 1, { colors: ["#ddd", "#aaa"], speed: 40, life: 0.8, angle: -Math.PI / 2, spread: 0.6 });
        if (this.stateTime > [1.9, 1.5, 1.2][this.phase - 1]) this.setState("walk");
        break;
    }
    // travelling shockwaves
    for (const w of this.waves) {
      w.x += w.dir * w.sp * dt;
      w.life -= dt;
      this.hazards.push({ x: w.x, y: floorY - 14, w: 10, h: 14, dmg: 1 });
      this.warnings.push({ kind: "wave", x: w.x, y: floorY });
    }
    this.waves = this.waves.filter((w) => w.life > 0 && w.x > -20 && w.x < this.arena.w + 20);
    // body contact
    this.hazards.push({ x: this.x + 4, y: this.y + 4, w: this.w - 8, h: this.h - 4, dmg: 1 });
  }
}

/* ------------------------------------------------------------------ GRAVITY WARDEN (World 2) */
export class WardenBoss extends Boss {
  constructor(arena, rng = null) {
    super("GRAVITY WARDEN", 30, rng);
    this.arena = arena;
    this.w = 28;
    this.h = 28;
    this.spots = [
      { x: arena.w / 2 - 14, y: 120 },
      { x: 60, y: 48 },
      { x: arena.w - 88, y: 48 },
      { x: 60, y: 196 },
      { x: arena.w - 88, y: 196 },
    ];
    this.x = this.spots[0].x;
    this.y = this.spots[0].y;
    this.alpha = 1;
    this.next = null;
    this.fieldHalf = 0;
  }
  // Evolution Pass 47 (R5-6): a phase-3 gravity well at the arena
  // centre (the shipped §3.4 well physics, projected as a boss zone)
  // was tried at three tunings — 192×160 @ full 440 pull, 160×128 @
  // 440, 192×160 @ 308 — and REVERTED in full on boss-bot evidence:
  // the pinned seeds still won, but the well's effect on the bot's
  // flip-transit lines was chaotic per seed, and on seed 606 it cost
  // a clean 81.6s/0-death WIN outright (FAIL, boss left at 1/30).
  // The Warden's phase 3 is a flip-mastery test; a centre pull bends
  // exactly the transits it tests. Do not retry without new evidence
  // (see EVOLUTION_PASS_47.md).
  get vulnerable() {
    return this.state === "exposed";
  }
  bodies() {
    return [{ x: this.x, y: this.y, w: this.w, h: this.h, weak: true }];
  }
  pickAttack() {
    const list = this.phase === 1 ? ["orbs", "flip", "orbs", "field"] : this.phase === 2 ? ["field", "orbs", "flip", "field"] : ["flipField", "orbs", "field", "flip"];
    return list[this.attackIndex++ % list.length];
  }
  update(dt, scene) {
    const p = scene.player;
    if (this.common(dt, scene)) return;
    const hover = Math.sin(this.t * 2) * 3;
    switch (this.state) {
      case "intro":
        if (this.stateTime > 1.2) this.setState(this.pickAttack());
        break;
      case "orbs": {
        const n = [3, 5, 7][this.phase - 1];
        if (this.stateTime < 0.6) this.warnings.push({ kind: "pulse", x: this.x + 14, y: this.y + 14, r: 18 + this.stateTime * 20, color: "#5ff" });
        else if (!this.fired) {
          this.fired = true;
          const base = Math.atan2(p.cy - (this.y + 14), p.cx - (this.x + 14));
          for (let i = 0; i < n; i++) {
            const a = base + (i - (n - 1) / 2) * 0.32;
            scene.projectiles.spawn({ x: this.x + 11, y: this.y + 11, vx: Math.cos(a) * 110, vy: Math.sin(a) * 110, w: 7, h: 7, owner: "enemy", kind: "orb", life: 4, hp: 1 });
          }
          scene.sfx("orb");
        }
        if (this.stateTime > 1.1) {
          this.fired = false;
          this.setState("teleportOut");
        }
        break;
      }
      case "flip":
      case "flipField":
        // purple screen-edge warning, then the whole chamber's gravity reverses
        this.warnings.push({ kind: "screen", color: "#a07cff", strength: Math.min(1, this.stateTime / 1.0) });
        if (this.stateTime > 1.0) {
          scene.forcePlayerGravity(-p.gravDir);
          scene.sfx("gravity");
          scene.shake(4, 0.3);
          if (this.state === "flipField") this.setState("field");
          else this.setState("teleportOut");
        }
        break;
      case "field": {
        // energy field fills the half of the room the player is in; flip to the other half
        // Evolution Pass 9 (§6.3): a phase-3 DOUBLE field (re-reading
        // the player's half for a second firing) was tried twice —
        // short fuse and same fuse — and reverted both times on
        // boss-bot evidence: the re-read turned phase 3 into attrition
        // and cost the bot its clean lines (see EVOLUTION_PASS_9.md).
        // The single field stays: with momentum flips it is already
        // the flip-mastery test the plan asked for.
        const mid = this.arena.h / 2;
        if (this.stateTime < 0.02) this.fieldHalf = p.cy < mid ? 0 : 1;
        const y0 = this.fieldHalf === 0 ? 32 : mid;
        const rect = { x: 16, y: y0, w: this.arena.w - 32, h: mid - 32 };
        if (this.stateTime < 1.05) this.warnings.push({ kind: "rect", ...rect, color: "#a07cff" });
        else if (this.stateTime < 2.5) {
          this.hazards.push({ ...rect, dmg: 1 });
          this.warnings.push({ kind: "field", ...rect, color: "#c9a7ff", active: true });
          if (this.stateTime - dt < 1.05) scene.sfx("zap");
        } else this.setState("teleportOut");
        break;
      }
      case "teleportOut":
        this.alpha = 1 - this.stateTime / 0.45;
        if (this.stateTime > 0.45) {
          const opts = this.spots.filter((s) => Math.hypot(s.x - p.x, s.y - p.y) > 90);
          this.next = opts[Math.floor(this.rand() * opts.length)] || this.spots[0];
          this.setState("teleportIn");
          scene.sfx("teleport");
        }
        break;
      case "teleportIn":
        this.x = this.next.x;
        this.y = this.next.y;
        this.alpha = this.stateTime / 0.5;
        this.warnings.push({ kind: "pulse", x: this.x + 14, y: this.y + 14, r: 30 - this.stateTime * 40, color: "#fff" });
        if (this.stateTime > 0.5) {
          this.alpha = 1;
          this.setState("exposed");
        }
        break;
      case "exposed":
        if (this.stateTime > [1.8, 1.5, 1.25][this.phase - 1]) this.setState(this.pickAttack());
        break;
    }
    this.renderY = this.y + hover;
    if (this.alpha > 0.5) this.hazards.push({ x: this.x + 4, y: this.y + 4, w: this.w - 8, h: this.h - 8, dmg: 1 });
  }
}

/* ------------------------------------------------------------------ SINGULARITY CORE (World 5) */
export class CoreBoss extends Boss {
  constructor(arena, rng = null) {
    super("SINGULARITY CORE", 30, rng);
    this.arena = arena;
    this.w = 40;
    this.h = 40;
    this.x = arena.w / 2 - 20;
    this.y = 148;
    this.nodes = [];
    this.spawnNodes();
    this.spiralA = 0;
    this.pillars = [];
    this.flipTimer = 0;
  }
  spawnNodes() {
    const W = this.arena.w;
    this.nodes = [
      { x: 168, y: 64, hp: 4, max: 4, a: 0 },
      { x: W - 184, y: 64, hp: 4, max: 4, a: 2 },
      { x: W / 2 - 8, y: 210, hp: 4, max: 4, a: 4 },
    ];
  }
  get vulnerable() {
    return this.state === "exposed";
  }
  get nodesAlive() {
    return this.nodes.filter((n) => n.hp > 0).length;
  }
  bodies() {
    const out = [{ x: this.x, y: this.y, w: this.w, h: this.h, weak: true }];
    for (const n of this.nodes) if (n.hp > 0) out.push({ x: n.x, y: n.y + Math.sin(this.t * 2 + n.a) * 6, w: 16, h: 16, node: n });
    return out;
  }
  hitNode(node, dmg, scene) {
    if (node.hp <= 0) return false;
    node.hp -= dmg;
    scene.sfx("hit");
    scene.particles.burst(node.x + 8, node.y + 8, 10, { colors: ["#5ff", "#fff"], speed: 140, life: 0.3 });
    if (node.hp <= 0) {
      scene.sfx("explode");
      scene.shake(4, 0.2);
      scene.particles.burst(node.x + 8, node.y + 8, 26, { colors: ["#5ff", "#a07cff", "#fff"], speed: 220, life: 0.6 });
      if (this.nodesAlive === 0) {
        this.setState("exposed");
        scene.sfx("bossPhase");
      }
    }
    return true;
  }
  pickAttack() {
    const list = this.phase === 1 ? ["spiral", "pillars", "pull"] : this.phase === 2 ? ["spiral", "pull", "pillars", "spiral"] : ["pillars", "spiral", "pull"];
    return list[this.attackIndex++ % list.length];
  }
  onPhase() {
    if (this.phase === 3) this.flipTimer = 4;
  }
  update(dt, scene) {
    const p = scene.player;
    if (this.common(dt, scene)) return;
    scene.externalForce = null;
    const cx = this.x + 20;
    const cy = this.y + 20;
    // Phase 3: the core destabilises the room's gravity on a warned timer.
    if (this.phase === 3) {
      this.flipTimer -= dt;
      if (this.flipTimer < 0.9) this.warnings.push({ kind: "screen", color: "#a07cff", strength: 1 - this.flipTimer / 0.9 });
      if (this.flipTimer <= 0) {
        this.flipTimer = 5.5;
        scene.forcePlayerGravity(-p.gravDir);
        scene.sfx("gravity");
      }
    }
    switch (this.state) {
      case "intro":
        if (this.stateTime > 1.5) this.setState(this.pickAttack());
        break;
      case "spiral": {
        const arms = this.phase + 1;
        if (this.stateTime < 0.6) this.warnings.push({ kind: "pulse", x: cx, y: cy, r: 30 + this.stateTime * 30, color: "#ff4fd8" });
        else {
          this.spiralA += dt * (1.6 + this.phase * 0.3);
          this.cool = (this.cool || 0) - dt;
          if (this.cool <= 0) {
            this.cool = 0.16;
            for (let i = 0; i < arms; i++) {
              const a = this.spiralA + (i * Math.PI * 2) / arms;
              scene.projectiles.spawn({ x: cx + Math.cos(a) * 20 - 3, y: cy + Math.sin(a) * 20 - 3, vx: Math.cos(a) * 95, vy: Math.sin(a) * 95, w: 6, h: 6, owner: "enemy", kind: "spark", life: 3.5 });
            }
            scene.sfx("tick");
          }
        }
        if (this.stateTime > 3.4) this.setState("rest");
        break;
      }
      case "pull": {
        if (this.stateTime < 0.9) this.warnings.push({ kind: "pulse", x: cx, y: cy, r: 160 - this.stateTime * 140, color: "#a07cff" });
        else if (this.stateTime < 3.4) {
          const dx = cx - p.cx;
          const dy = cy - p.cy;
          const d = Math.hypot(dx, dy) || 1;
          const f = 330 + this.phase * 40;
          scene.externalForce = { x: (dx / d) * f, y: (dy / d) * f * 0.35 };
          this.warnings.push({ kind: "vortex", x: cx, y: cy, t: this.stateTime });
          if (Math.random() < dt * 30) {
            const a = Math.random() * Math.PI * 2;
            scene.particles.spawn({ x: cx + Math.cos(a) * 140, y: cy + Math.sin(a) * 140, vx: -Math.cos(a) * 160, vy: -Math.sin(a) * 160, life: 0.8, color: "#a07cff", size: 2 });
          }
          if (this.stateTime - dt < 0.9) scene.sfx("charge");
        } else this.setState("rest");
        break;
      }
      case "pillars": {
        if (this.stateTime < 0.02) {
          const n = 3 + this.phase;
          this.pillars = [];
          const safe = Math.floor(p.cx / 48);
          const cols = [];
          for (let i = 1; i < Math.floor(this.arena.w / 48) - 1; i++) if (i !== safe) cols.push(i);
          for (let i = 0; i < n && cols.length; i++) {
            const c = cols.splice(Math.floor(this.rand() * cols.length), 1)[0];
            this.pillars.push(c * 48 + 8);
          }
          // one pillar always on the player so standing still isn't safe
          this.pillars.push(clamp(p.cx - 16, 16, this.arena.w - 48));
        }
        for (const x of this.pillars) {
          const rect = { x, y: 32, w: 32, h: this.arena.h - 64 };
          if (this.stateTime < 1.0) this.warnings.push({ kind: "rect", ...rect, color: "#ff4fd8" });
          else if (this.stateTime < 1.8) {
            this.hazards.push({ ...rect, dmg: 1 });
            this.warnings.push({ kind: "pillar", ...rect, active: true });
          }
        }
        if (this.stateTime - dt < 1.0 && this.stateTime >= 1.0) scene.sfx("zap");
        if (this.stateTime > 1.9) this.setState("rest");
        break;
      }
      case "rest":
        if (this.stateTime > [1.2, 0.9, 0.7][this.phase - 1]) this.setState(this.pickAttack());
        break;
      case "exposed":
        // shield down — heart is vulnerable; nodes rebuild when the window ends
        if (this.stateTime > 5) {
          this.spawnNodes();
          scene.sfx("shieldUp");
          this.setState(this.pickAttack());
        }
        break;
    }
    for (const n of this.nodes) if (n.hp > 0) this.hazards.push({ x: n.x + 2, y: n.y + 2 + Math.sin(this.t * 2 + n.a) * 6, w: 12, h: 12, dmg: 1 });
    this.hazards.push({ x: this.x + 6, y: this.y + 6, w: 28, h: 28, dmg: 1 });
  }
  startDeath(scene) {
    super.startDeath(scene);
    scene.externalForce = null;
  }
}

export function createBoss(kind, arena, rng = null) {
  if (kind === "mech") return new MechBoss(arena, rng);
  if (kind === "warden") return new WardenBoss(arena, rng);
  if (kind === "core") return new CoreBoss(arena, rng);
  throw new Error(`unknown boss ${kind}`);
}

export { TILE };
