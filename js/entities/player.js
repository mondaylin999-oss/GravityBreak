import { PHYS, PLAYER, TILE } from "../config.js";
import { approach, clamp, sign } from "../engine/math.js";
import { moveAndCollide, rectBlocked, solidBelow } from "../engine/collision.js";

/*
 * Player controller — pure simulation (no rendering), driven at a fixed timestep.
 * Gravity direction `g` is +1 (down) or -1 (up). Every vertical rule is written relative to `g`,
 * so walking on the ceiling, wall jumps, ledge grabs and slides all work in reversed gravity.
 *
 * World interface: { map, solids, anchors, zoneAt(x,y), anomalyDir() }
 * Input interface: { held(a), pressed(a), released(a) } for actions:
 *   left right up down jump sprint dash gravity grapple melee shot
 */
export class Player {
  constructor(x, y, abilities = []) {
    this.x = x;
    this.y = y;
    this.w = PLAYER.w;
    this.h = PLAYER.h;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.gravDir = 1; // the player's own chosen gravity
    this.g = 1; // effective gravity this step (zones may override)
    this.zeroG = false;
    this.well = null; // the gravity-well zone (§3.4) the player is inside, if any
    this.abilities = new Set(abilities);

    this.hp = PLAYER.maxHp;
    this.maxHp = PLAYER.maxHp;
    this.energy = PLAYER.maxEnergy;
    this.maxEnergy = PLAYER.maxEnergy;

    this.grounded = false;
    this.wasGrounded = false;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.jumpsLeft = 0;
    this.jumpCut = false;
    this.wallDir = 0; // -1 wall on left, +1 on right
    this.wallSlide = false;
    this.wallLock = 0;
    this.wallRunTimer = 0;
    this.wallRunUsed = false;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.dashDir = 1;
    this.dashHits = new Set();
    this.sliding = false;
    this.slideTimer = 0;
    this.hanging = false;
    this.hangDir = 0;
    this.hangCooldown = 0;
    this.grapple = null; // {x, y, len}
    this.flipCooldown = 0;
    this.flipsLeft = 1; // Evolution Pass 2: one gravity flip per airtime (refreshed on surface contact)
    // Assist levers (Round 3, Slice R3-1): set by the scene from the
    // player's assist settings; both default off, and every bot builds
    // its scenes without assist, so the measured game never sees them.
    this.freeFlips = false; // infinite flips: the budget is never spent
    this.assistShield = false; // no damage: takeDamage never lands
    this.iframes = 0;
    this.hurtTimer = 0;
    this.dead = false;
    this.deathTimer = 0;
    this.meleeTimer = 0;
    this.meleeCooldown = 0;
    this.meleeHits = new Set();
    // Evolution Pass 3 — combat depth (§2.1–2.3): aim of the current swing
    // ("side" | "up" | "down"), whether it is the combo finisher, the
    // landed-hit chain, and the charged-shot state.
    this.meleeAim = "side";
    this.meleeFinisher = false;
    this.meleeCombo = 0; // landed melee hits in the current chain (0–2)
    this.meleeComboTimer = 0;
    this.chargeTimer = 0; // seconds the shot button has been held this press
    this.charging = false; // a charge is building (cleared on release / fire)
    this.chargeHalfSignalled = false;
    this.afterglow = 0; // flip trail timer (Evolution Pass 3, §3.3)
    this.shotCooldown = 0;
    this.landTimer = 0;
    this.squash = 1; // visual only: >1 stretched (jump), <1 squashed (land); renderer reads it
    this.skidTimer = 0;
    this.fastFalling = false;
    this.platform = null;
    this.anim = "idle";
    this.animTime = 0;
    this.events = [];
    this.trail = []; // recent positions for motion trails
    this.airTime = 0;
    this.lastSafe = { x, y, g: 1 };
  }

  has(a) {
    return this.abilities.has(a);
  }

  get cx() {
    return this.x + this.w / 2;
  }
  get cy() {
    return this.y + this.h / 2;
  }
  get dashing() {
    return this.dashTimer > 0;
  }
  get invulnerable() {
    return this.iframes > 0 || this.dashTimer > 0 || this.dead;
  }

  emit(name, data) {
    this.events.push(data ? { name, ...data } : { name });
  }

  /** Feet are at the bottom in normal gravity and at the top when reversed. */
  get feetY() {
    return this.g > 0 ? this.y + this.h : this.y;
  }

  setHeight(nh) {
    if (nh === this.h) return;
    // Keep the feet anchored when crouching/standing.
    if (this.g > 0) this.y += this.h - nh;
    this.h = nh;
  }

  canStand(world) {
    const nh = PLAYER.h;
    const y = this.g > 0 ? this.y + this.h - nh : this.y;
    return !rectBlocked(world, this.x, y, this.w, nh);
  }

  takeDamage(amount, fromX = null, knock = 1) {
    if (this.assistShield || this.invulnerable || amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.iframes = PLAYER.iframes;
    this.hurtTimer = PLAYER.hurtLock;
    this.grapple = null;
    this.hanging = false;
    // Evolution Pass 3: taking damage breaks the melee combo chain —
    // the finisher has to be earned without getting hit.
    this.meleeCombo = 0;
    this.meleeComboTimer = 0;
    const dir = fromX === null ? -this.facing : sign(this.cx - fromX) || -this.facing;
    this.vx = dir * 170 * knock;
    this.vy = -170 * this.g * knock;
    this.emit("hurt");
    if (this.hp <= 0) this.die();
    return true;
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.hp = 0;
    this.deathTimer = 0;
    this.grapple = null;
    this.vx *= 0.3;
    this.emit("death");
  }

  /** Attack hitbox while the melee swing is active (aimed: see aimDir). */
  meleeBox() {
    if (this.meleeTimer <= 0) return null;
    const reach = this.meleeFinisher ? 26 : 20;
    if (this.meleeAim === "up" || this.meleeAim === "down") {
      // "Up" is away from the floor (against gravity); "down" is toward it.
      const toward = this.meleeAim === "up" ? -this.g : this.g;
      const y = toward > 0 ? this.y + this.h - 2 : this.y - reach + 2;
      return { x: this.cx - 10, y, w: 20, h: reach };
    }
    const w = reach;
    return { x: this.facing > 0 ? this.x + this.w - 2 : this.x - w + 2, y: this.y - 2, w, h: this.h + 2 };
  }

  /**
   * Aim for the next attack, gravity-relative: holding UP aims away from
   * the floor (against gravity — the "sky" from the player's perspective,
   * whichever way the world is flipped); holding DOWN while airborne aims
   * at the floor for pogo-style down-stabs. On the ground DOWN stays
   * horizontal so it never fights the slide.
   */
  aimDir(input) {
    if (input.held("up")) return "up";
    if (input.held("down") && !this.grounded) return "down";
    return "side";
  }

  /** Aim unit vector + muzzle point for the next bolt. */
  shotEvent(input) {
    const aim = this.aimDir(input);
    if (aim === "up") return { x: this.cx, y: this.g > 0 ? this.y : this.y + this.h, dx: 0, dy: -this.g, aim };
    if (aim === "down") return { x: this.cx, y: this.g > 0 ? this.y + this.h : this.y, dx: 0, dy: this.g, aim };
    return { x: this.facing > 0 ? this.x + this.w : this.x, y: this.cy - 2, dx: this.facing, dy: 0, aim };
  }

  /** Unit vector of the current swing's direction, gravity-relative like the aim itself. The scene uses it to spray hit sparks along the hit (Evolution Pass 4, §8.3). */
  meleeDir() {
    if (this.meleeAim === "up") return { x: 0, y: -this.g };
    if (this.meleeAim === "down") return { x: 0, y: this.g };
    return { x: this.facing, y: 0 };
  }

  /** Damage the current melee swing deals: the 3rd chained hit is the finisher. Pure read — the scene calls noteMeleeHit() only once the hit actually lands (a shielded enemy doesn't advance the chain). */
  meleeDamage() {
    return this.meleeFinisher ? PLAYER.comboFinisherDmg : 1;
  }

  /** Record a landed melee hit. Returns true when it was the finisher (chain resets; the scene plays the finisher juice directly — this is called from combat(), after the event drain, so it must not emit an event). */
  noteMeleeHit() {
    // Pogo (Evolution Pass 3, §2.1): a down-stab that connects while
    // airborne bounces the player back up — the down-aim's whole point.
    if (this.meleeAim === "down" && !this.grounded) {
      this.vy = -PHYS.pogoVel * this.g;
      this.jumpCut = false;
    }
    if (this.meleeFinisher) {
      this.meleeCombo = 0;
      this.meleeComboTimer = 0;
      this.meleeFinisher = false;
      return true;
    }
    this.meleeCombo = Math.min(2, this.meleeCombo + 1);
    this.meleeComboTimer = PLAYER.comboWindow;
    return false;
  }

  update(dt, input, world) {
    this.events.length = 0;
    this.animTime += dt;
    if (this.dead) {
      this.deathTimer += dt;
      this.vy += PHYS.gravity * this.g * dt * 0.6;
      this.vx = approach(this.vx, 0, 300 * dt);
      moveAndCollide(this, this.vx * dt, this.vy * dt, world);
      if (this.hitD || this.hitU) this.vy = 0;
      this.anim = "death";
      return;
    }

    // ---- timers
    this.iframes = Math.max(0, this.iframes - dt);
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    this.coyote = Math.max(0, this.coyote - dt);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.wallLock = Math.max(0, this.wallLock - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.flipCooldown = Math.max(0, this.flipCooldown - dt);
    this.hangCooldown = Math.max(0, this.hangCooldown - dt);
    this.meleeCooldown = Math.max(0, this.meleeCooldown - dt);
    this.meleeTimer = Math.max(0, this.meleeTimer - dt);
    // The combo chain lapses if no hit lands inside the window.
    this.meleeComboTimer = Math.max(0, this.meleeComboTimer - dt);
    if (this.meleeComboTimer <= 0) this.meleeCombo = 0;
    this.afterglow = Math.max(0, this.afterglow - dt);
    this.shotCooldown = Math.max(0, this.shotCooldown - dt);
    this.landTimer = Math.max(0, this.landTimer - dt);
    this.skidTimer = Math.max(0, this.skidTimer - dt);
    // Squash & stretch springs back to neutral (~0.1 s).
    this.squash += (1 - this.squash) * Math.min(1, dt * 11);
    this.energy = Math.min(this.maxEnergy, this.energy + PLAYER.energyRegen * dt);

    // ---- ride moving platforms
    if (this.platform && (this.platform.dx || this.platform.dy)) {
      moveAndCollide(this, this.platform.dx, this.platform.dy, { map: world.map, solids: (world.solids || []).filter((s) => s !== this.platform) });
    }

    // ---- gravity zones
    const zone = world.zoneAt ? world.zoneAt(this.cx, this.cy) : null;
    const prevG = this.g;
    this.zeroG = false;
    this.well = zone && zone.type === "well" ? zone : null;
    if (zone) {
      if (zone.type === "up") this.g = -1;
      else if (zone.type === "down") this.g = 1;
      else if (zone.type === "anomaly") this.g = world.anomalyDir ? world.anomalyDir() : this.gravDir;
      else if (zone.type === "zero") {
        this.zeroG = true;
        this.g = this.gravDir;
      }
    } else this.g = this.gravDir;
    if (this.g !== prevG) this.onGravityChanged(world, prevG);

    const locked = this.hurtTimer > 0;
    const mx = locked ? 0 : (input.held("right") ? 1 : 0) - (input.held("left") ? 1 : 0);
    const my = locked ? 0 : (input.held("down") ? 1 : 0) - (input.held("up") ? 1 : 0);
    if (input.pressed("jump")) this.jumpBuffer = PHYS.jumpBuffer;

    // ---- gravity switch (player's own gravity; zones that force a direction take priority)
    // Evolution Pass 2: one flip per airtime — flipsLeft is spent here and
    // refreshed by surface contact (finishStep grounded / ledge hang). Zone-
    // and boss-forced gravity changes never spend it: they call
    // onGravityChanged directly, not this input path.
    if (!locked && input.pressed("gravity") && this.has("gravity")) {
      const forced = zone && (zone.type === "up" || zone.type === "down" || zone.type === "anomaly");
      if (forced) this.emit("flipDenied");
      else if (this.flipsLeft <= 0 && !this.freeFlips) this.emit("flipDenied");
      else if (this.flipCooldown <= 0) {
        if (!this.freeFlips) this.flipsLeft = 0;
        this.gravDir *= -1;
        this.flipCooldown = PHYS.flipCooldown;
        const old = this.g;
        this.g = this.gravDir;
        this.onGravityChanged(world, old);
      }
    }

    // ---- combat inputs
    if (!locked && input.pressed("melee") && this.has("melee") && this.meleeCooldown <= 0 && !this.hanging) {
      this.meleeAim = this.aimDir(input);
      this.meleeFinisher = this.meleeCombo >= 2;
      this.meleeTimer = PLAYER.meleeTime;
      this.meleeCooldown = PLAYER.meleeCooldown;
      this.meleeHits.clear();
      this.emit("melee");
    }
    if (!locked && input.pressed("shot") && this.has("shot") && this.shotCooldown <= 0) {
      if (this.energy >= PLAYER.shotCost) {
        this.energy -= PLAYER.shotCost;
        this.shotCooldown = PLAYER.shotCooldown;
        this.emit("shot", this.shotEvent(input));
        // Holding the button charges a piercing bolt, fired automatically
        // at full charge (Evolution Pass 3, §2.3). The tap shot above
        // already fired, so a tap costs nothing extra; the charge is the
        // hold's reward, and it auto-fires so tap-to-fire input (bots,
        // gamepad, touch) keeps working unchanged — no release is needed.
        this.charging = true;
        this.chargeTimer = 0;
        this.chargeHalfSignalled = false;
      } else this.emit("noEnergy");
    }
    // ---- charged shot: hold to charge, bolt fires automatically at full
    if (this.charging) {
      if (!input.held("shot")) {
        this.charging = false;
        this.chargeTimer = 0;
      } else {
        this.chargeTimer += dt;
        if (!this.chargeHalfSignalled && this.chargeTimer >= PLAYER.chargeTime / 2) {
          this.chargeHalfSignalled = true;
          this.emit("chargeHalf");
        }
        if (this.chargeTimer >= PLAYER.chargeTime) {
          this.charging = false;
          this.chargeTimer = 0;
          if (this.energy >= PLAYER.chargedShotCost) {
            this.energy -= PLAYER.chargedShotCost;
            this.shotCooldown = PLAYER.shotCooldown;
            this.emit("chargedShot", this.shotEvent(input));
          } else this.emit("noEnergy");
        }
      }
    }

    // ---- grappling hook
    if (!locked && input.pressed("grapple") && this.has("grapple")) {
      if (this.grapple) this.releaseGrapple(false);
      else this.tryGrapple(world);
    }

    if (this.hanging) {
      this.updateHang(dt, input, world, mx);
      this.finishStep(dt, world, mx);
      return;
    }

    // ---- dash
    if (!locked && input.pressed("dash") && this.has("dash") && this.dashCooldown <= 0 && !this.grapple) {
      this.dashTimer = PHYS.dashTime;
      this.dashCooldown = PHYS.dashCooldown;
      this.dashDir = mx !== 0 ? mx : this.facing;
      this.facing = this.dashDir;
      this.dashHits.clear();
      this.vy = 0;
      this.endSlide(world, true);
      this.emit("dash");
    }

    if (this.grapple) {
      this.updateGrapple(dt, input, world, mx);
      this.finishStep(dt, world, mx);
      return;
    }

    if (this.dashTimer > 0) {
      this.dashTimer = Math.max(0, this.dashTimer - dt);
      this.vx = this.dashDir * PHYS.dashSpeed;
      this.vy = 0;
      if (this.dashTimer <= 0) this.vx = this.dashDir * PHYS.sprintSpeed;
    } else if (this.zeroG) {
      // Zero gravity: free 2D drift with gentle control.
      this.vx = approach(this.vx, mx * PHYS.zeroGMax, PHYS.zeroGAccel * dt);
      this.vy = approach(this.vy, my * PHYS.zeroGMax, PHYS.zeroGAccel * dt);
      if (this.jumpBuffer > 0) {
        this.vy = -PHYS.zeroGMax * this.g * 1.2;
        this.jumpBuffer = 0;
        this.emit("jump");
      }
    } else {
      this.updateRunAndJump(dt, input, world, mx);
    }

    this.finishStep(dt, world, mx);
  }

  updateRunAndJump(dt, input, world, mx) {
    const g = this.g;
    // ---- slide
    if (this.sliding) {
      this.slideTimer -= dt;
      const ceilingLow = !this.canStand(world);
      if (ceilingLow && this.slideTimer <= 0.06) {
        // Crawl under low ceilings at a steady speed (player steers).
        if (mx !== 0) this.facing = mx;
        this.vx = this.facing * 70;
        this.slideTimer = 0.05;
      } else this.vx = approach(this.vx, 0, PHYS.slideFriction * dt);
      const wantsUp = this.slideTimer <= 0 || Math.abs(this.vx) < 30 || !this.grounded;
      if (wantsUp) this.endSlide(world);
    } else if (this.grounded && input.pressed("down") && this.has("slide") && Math.abs(this.vx) >= PHYS.slideMinSpeed) {
      this.sliding = true;
      this.slideTimer = PHYS.slideTime;
      this.vx = sign(this.vx) * Math.max(Math.abs(this.vx), PHYS.sprintSpeed * 1.05);
      this.setHeight(PLAYER.slideH);
      this.emit("slide");
    }

    // ---- horizontal run
    if (!this.sliding) {
      const sprinting = input.held("sprint") && this.has("sprint");
      const max = sprinting ? PHYS.sprintSpeed : PHYS.runSpeed;
      const target = this.wallLock > 0 ? this.vx : mx * max;
      let accel;
      if (this.grounded) accel = mx !== 0 && sign(mx) === sign(this.vx || mx) ? PHYS.groundAccel : PHYS.groundDecel;
      else accel = mx !== 0 ? PHYS.airAccel : PHYS.airDecel; // air control + air resistance
      // Keep momentum above max speed in the air (from dashes/wall jumps), bleeding it off slowly.
      if (!this.grounded && Math.abs(this.vx) > max && sign(mx) === sign(this.vx)) accel = PHYS.airDecel;
      // Skid: reversing hard against ground momentum (visual/audio juice only).
      if (this.grounded && mx !== 0 && sign(mx) !== sign(this.vx) && Math.abs(this.vx) > 120 && this.skidTimer <= 0) {
        this.skidTimer = 0.14;
        this.emit("skid");
      }
      this.vx = approach(this.vx, target, accel * dt);
      if (mx !== 0 && this.wallLock <= 0) this.facing = mx;
    }

    // ---- wall contact
    this.wallDir = 0;
    if (!this.grounded) {
      if (rectBlocked(world, this.x + this.w, this.y + 2, 1, this.h - 4)) this.wallDir = 1;
      else if (rectBlocked(world, this.x - 1, this.y + 2, 1, this.h - 4)) this.wallDir = -1;
    }
    const pushingWall = this.wallDir !== 0 && mx === this.wallDir;
    const falling = this.vy * g > 0;

    // ---- wall run (sprint into a wall while rising)
    if (this.has("wall") && this.has("sprint") && pushingWall && input.held("sprint") && !this.wallRunUsed && this.vy * g < 40) {
      this.wallRunUsed = true;
      this.wallRunTimer = PHYS.wallRunTime;
      this.emit("wallRun");
    }
    if (this.wallRunTimer > 0) {
      this.wallRunTimer -= dt;
      if (!pushingWall) this.wallRunTimer = 0;
      else this.vy = -PHYS.wallRunSpeed * g;
    }

    // ---- jump (buffered, with coyote time, wall jump and double jump)
    if (this.jumpBuffer > 0) {
      if (this.grounded || this.coyote > 0) {
        if (this.sliding && !this.canStand(world)) {
          // can't jump out of a slide under a low ceiling
        } else {
          this.endSlide(world, true);
          this.vy = -PHYS.jumpVel * g;
          this.jumpBuffer = 0;
          this.coyote = 0;
          this.grounded = false;
          this.jumpCut = true;
          this.platform = null;
          this.squash = 1.16;
          this.emit("jump");
        }
      } else if (this.wallDir !== 0 && this.has("wall")) {
        this.vx = -this.wallDir * PHYS.wallJumpX;
        this.vy = -PHYS.wallJumpY * g;
        this.facing = -this.wallDir;
        this.wallLock = PHYS.wallJumpLock;
        this.wallRunTimer = 0;
        this.jumpBuffer = 0;
        this.jumpCut = true;
        this.squash = 1.16;
        if (this.has("doubleJump")) this.jumpsLeft = 1;
        this.emit("wallJump", { dir: -this.wallDir });
      } else if (this.jumpsLeft > 0 && this.has("doubleJump")) {
        this.vy = -PHYS.doubleJumpVel * g;
        this.jumpsLeft--;
        this.jumpBuffer = 0;
        this.jumpCut = true;
        this.wallRunTimer = 0;
        this.squash = 1.16;
        this.emit("doubleJump");
      }
    }

    // Variable jump height: releasing jump while rising cuts the ascent.
    if (this.jumpCut && !input.held("jump") && this.vy * g < 0 && this.wallRunTimer <= 0) {
      this.vy *= PHYS.jumpCutFactor;
      this.jumpCut = false;
    }
    if (this.vy * g >= 0) this.jumpCut = false;

    // ---- gravity (Evolution Pass 1: asymmetric curve)
    // The apex band is a SPEED band: whenever |vy| < apexBand (jump apex,
    // turn-arounds, the first beat of a ledge walk-off) gravity is halved —
    // that float is what makes ledge grabs and apex control feel right.
    // Above the band, rising keeps base gravity and falling is heavier so
    // committed descents snap. Holding DOWN once clearly falling fast-falls.
    if (this.wallRunTimer <= 0) {
      const vyG = this.vy * g;
      let mult = 1;
      if (Math.abs(this.vy) < PHYS.apexBand) mult = PHYS.apexGravityMult;
      else if (vyG > 0) mult = PHYS.fallGravityMult;
      let maxFall = PHYS.maxFall;
      this.fastFalling = false;
      if (!this.grounded && vyG > 60 && input.held("down") && !this.wallSlide) {
        mult = Math.max(mult, PHYS.fastFallMult);
        maxFall = PHYS.fastFallMax;
        this.fastFalling = true;
      }
      this.vy += PHYS.gravity * mult * g * dt;
      if (this.vy * g > maxFall) this.vy = maxFall * g;
    }

    // ---- gravity well (Evolution Pass 9, §3.4): inside a "well" zone
    // the airborne player is pulled toward the well's centre, bending
    // jump arcs and flip lines. Grounded players are untouched (the run
    // controller owns the ground), the dash and grapple paths never
    // reach this code, and the pull softens near the centre so there is
    // no singularity jitter. The well never forces a direction — the
    // player's own flip stays legal inside it (see the flip input path).
    if (!this.grounded && this.well) {
      const w = this.well;
      const cxp = w.px !== undefined ? w.px + w.pw / 2 : (w.x + w.w / 2) * TILE;
      const cyp = w.py !== undefined ? w.py + w.ph / 2 : (w.y + w.h / 2) * TILE;
      const dx = cxp - this.cx;
      const dy = cyp - this.cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 6) {
        const pull = (w.pull ?? PHYS.wellPull) * Math.min(1, dist / 24);
        this.vx += (dx / dist) * pull * dt;
        this.vy += (dy / dist) * pull * dt;
      }
    }

    // ---- wall slide + ledge grab
    this.wallSlide = false;
    if (this.has("wall") && pushingWall && falling && this.wallRunTimer <= 0) {
      if (this.vy * g > PHYS.wallSlideMax) this.vy = PHYS.wallSlideMax * g;
      this.wallSlide = true;
      this.tryLedgeGrab(world);
    } else if (this.has("wall") && this.wallDir !== 0 && falling && mx === this.wallDir) {
      this.tryLedgeGrab(world);
    }
  }

  endSlide(world, force = false) {
    if (!this.sliding) return;
    if (!force && !this.canStand(world)) {
      this.slideTimer = 0.05; // stay crouched under low ceilings
      return;
    }
    if (force && !this.canStand(world)) return;
    this.sliding = false;
    this.setHeight(PLAYER.h);
  }

  tryLedgeGrab(world) {
    if (this.hangCooldown > 0 || this.sliding || this.grapple) return;
    const d = this.wallDir;
    const g = this.g;
    const wx = d > 0 ? Math.floor((this.x + this.w + 1) / TILE) : Math.floor((this.x - 1) / TILE);
    const handY = g > 0 ? this.y + 3 : this.y + this.h - 3;
    // The ledge edge nearest the hands: top edge of a tile (normal gravity) or bottom edge (reversed).
    // Grab window: hands from 6px above to 10px below the edge (mirrored when reversed).
    const ly = g > 0 ? Math.floor((handY + 6) / TILE) : Math.ceil((handY - 6) / TILE) - 1;
    const edge = g > 0 ? ly * TILE : (ly + 1) * TILE;
    const above = ly - g;
    const map = world.map;
    if (!map.isSolid(wx, ly) || map.isSolid(wx, above) || map.isSolid(wx, above - g)) return;
    if (g > 0 ? handY < edge - 6 || handY > edge + 10 : handY > edge + 6 || handY < edge - 10) return;
    this.hanging = true;
    this.hangDir = d;
    this.hangTileX = wx;
    this.hangEdge = edge;
    this.vx = 0;
    this.vy = 0;
    this.y = g > 0 ? edge - 3 : edge + 3 - this.h;
    this.wallSlide = false;
    this.emit("ledgeGrab");
  }

  updateHang(dt, input, world, mx) {
    const g = this.g;
    this.vx = 0;
    this.vy = 0;
    this.jumpsLeft = this.has("doubleJump") ? 1 : 0;
    // A ledge hang is surface contact: it refreshes the flip budget too,
    // exactly like the double jump above (Evolution Pass 2).
    if (this.flipsLeft <= 0) this.emit("flipReady");
    this.flipsLeft = 1;
    this.wallRunUsed = false;
    if (this.jumpBuffer > 0 || input.pressed("up")) {
      // Climb onto the ledge.
      const wx = this.hangTileX;
      const nx = this.hangDir > 0 ? wx * TILE + 1 : (wx + 1) * TILE - this.w - 1;
      const edge = this.hangEdge;
      const ny = g > 0 ? edge - this.h : edge;
      if (!rectBlocked(world, nx, ny, this.w, this.h)) {
        this.x = nx;
        this.y = ny;
        this.hanging = false;
        this.jumpBuffer = 0;
        this.grounded = true;
        this.emit("climb");
      } else {
        // No room to stand: jump off instead.
        this.hanging = false;
        this.vy = -PHYS.jumpVel * g * 0.9;
        this.jumpBuffer = 0;
        this.emit("jump");
      }
    } else if (input.pressed("down") || mx === -this.hangDir) {
      this.hanging = false;
      this.hangCooldown = 0.3;
    }
  }

  tryGrapple(world) {
    const anchors = world.anchors || [];
    let best = null;
    let bestD = PHYS.grappleRange * PHYS.grappleRange;
    for (const a of anchors) {
      const dx = a.x - this.cx;
      const dy = a.y - this.cy;
      // Anchor must be "above" (relative to gravity) and not behind us by much.
      if (dy * this.g > -8) continue;
      if (dx * this.facing < -24) continue;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    if (!best) {
      this.emit("grappleMiss");
      return false;
    }
    this.grapple = { x: best.x, y: best.y, len: Math.max(28, Math.sqrt(bestD)) };
    this.dashTimer = 0;
    this.endSlide(world, true);
    this.jumpsLeft = this.has("doubleJump") ? 1 : 0;
    this.emit("grapple", { x: best.x, y: best.y });
    return true;
  }

  releaseGrapple(boost) {
    if (!this.grapple) return;
    this.grapple = null;
    if (boost) {
      this.vy = Math.min(this.vy * this.g, 0) * this.g - 150 * this.g;
      this.vx *= 1.15;
    }
    this.jumpCut = false;
    this.emit("grappleRelease");
  }

  updateGrapple(dt, input, world, mx) {
    const gr = this.grapple;
    const g = this.g;
    // Pendulum: gravity + swing input, then constrain to the rope length.
    this.vy += PHYS.gravity * g * dt;
    this.vx += mx * PHYS.grappleSwingAccel * dt;
    if (mx) this.facing = mx;
    // Reel in/out
    if (input.held("up")) gr.len = Math.max(24, gr.len - 90 * dt);
    if (input.held("down")) gr.len = Math.min(PHYS.grappleRange, gr.len + 90 * dt);
    this.vx *= 1 - 0.15 * dt;
    if (this.jumpBuffer > 0) {
      this.jumpBuffer = 0;
      this.releaseGrapple(true);
    }
  }

  onGravityChanged(world, oldG) {
    this.grounded = false;
    this.platform = null;
    this.hanging = false;
    this.wallRunTimer = 0;
    this.coyote = 0;
    // Evolution Pass 2: flips preserve most of vy (PHYS.flipMomentum,
    // tuned from the old 0.35) — a fast fall flipped becomes a fast rise.
    this.vy *= PHYS.flipMomentum;
    // Evolution Pass 3 (§3.3): the flip leaves an afterglow trail — the
    // renderer draws the sampled trail, so flip moments read at a glance.
    this.afterglow = 0.3;
    if (this.sliding) this.endSlide(world, true);
    if (this.has("doubleJump")) this.jumpsLeft = 1;
    this.emit("gravity", { g: this.g, from: oldG });
  }

  finishStep(dt, world, mx) {
    const g = this.g;
    const prevVy = this.vy;
    const wasGrounded = this.grounded;
    if (!this.hanging) moveAndCollide(this, this.vx * dt, this.vy * dt, world);

    // Rope constraint after movement.
    if (this.grapple) {
      const gr = this.grapple;
      const dx = this.cx - gr.x;
      const dy = this.cy - gr.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d > gr.len) {
        const nx = dx / d;
        const ny = dy / d;
        const tx = gr.x + nx * gr.len - this.w / 2;
        const ty = gr.y + ny * gr.len - this.h / 2;
        moveAndCollide(this, tx - this.x, ty - this.y, world);
        const radial = this.vx * nx + this.vy * ny;
        if (radial > 0) {
          this.vx -= radial * nx;
          this.vy -= radial * ny;
        }
      }
    }

    if (this.hitL || this.hitR) {
      if (this.dashTimer > 0) this.emit("dashWall");
      this.vx = 0;
    }
    const hitFloor = g > 0 ? this.hitD : this.hitU;
    const hitCeil = g > 0 ? this.hitU : this.hitD;
    if (hitCeil && this.vy * g < 0) {
      this.vy = 0;
      this.wallRunTimer = 0;
    }

    if (this.hanging) this.grounded = false;
    else if (this.zeroG) this.grounded = false;
    else {
      const probeY = g > 0 ? this.y + this.h : this.y - 1;
      this.grounded = (hitFloor && this.vy * g >= 0) || (this.vy * g >= 0 && rectBlocked(world, this.x, probeY, this.w, 1));
    }

    if (this.grounded) {
      if (this.vy * g > 0) this.vy = 0;
      this.coyote = PHYS.coyoteTime;
      this.jumpsLeft = this.has("doubleJump") ? 1 : 0;
      // Surface contact refreshes the flip budget (Evolution Pass 2);
      // "flipReady" fires once, on the step the spent flip comes back.
      if (this.flipsLeft <= 0) this.emit("flipReady");
      this.flipsLeft = 1;
      this.wallRunUsed = false;
      this.wallRunTimer = 0;
      this.platform = solidBelow(this, world, g);
      if (this.grapple) this.releaseGrapple(false);
      // Touch collapsing tiles underfoot.
      const fy = g > 0 ? Math.floor((this.y + this.h + 1) / TILE) : Math.floor((this.y - 1) / TILE);
      world.map.touchCollapse(Math.floor((this.x + 1) / TILE), fy);
      world.map.touchCollapse(Math.floor((this.x + this.w - 1) / TILE), fy);
      if (!this.platform) this.lastSafe = { x: this.x, y: this.y, g };
      if (!wasGrounded) {
        const impact = Math.abs(prevVy);
        if (this.airTime > 0.12) {
          this.landTimer = impact > 260 ? 0.16 : 0.09;
          this.squash = impact > 260 ? 0.74 : 0.86;
          this.emit("land", { impact });
        }
      }
      this.airTime = 0;
    } else {
      this.platform = null;
      this.airTime += dt;
    }
    this.wasGrounded = wasGrounded;

    // Motion trail samples
    if (this.dashTimer > 0 || Math.abs(this.vx) > PHYS.sprintSpeed * 0.95 || this.grapple || this.afterglow > 0) {
      this.trail.push({ x: this.x, y: this.y, a: 1, anim: this.anim, f: this.facing, g });
      if (this.trail.length > 6) this.trail.shift();
    } else if (this.trail.length) this.trail.shift();

    this.pickAnim(mx);
  }

  pickAnim(mx) {
    const g = this.g;
    let a;
    if (this.hurtTimer > 0) a = "hurt";
    else if (this.dashTimer > 0) a = "dash";
    else if (this.grapple) a = "grapple";
    else if (this.hanging) a = "hang";
    else if (this.sliding) a = "slide";
    else if (this.wallRunTimer > 0) a = "wallRun";
    else if (this.wallSlide) a = "wallSlide";
    else if (!this.grounded) {
      if (this.wallLock > 0) a = "wallJump";
      else if (this.vy * g < 0) a = this.jumpsLeft === 0 && this.has("doubleJump") && this.anim === "doubleJump" ? "doubleJump" : this.anim === "doubleJump" ? "doubleJump" : "jump";
      else a = "fall";
    } else if (this.landTimer > 0) a = "land";
    else if (this.meleeTimer > 0) a = "attack";
    else {
      const s = Math.abs(this.vx);
      if (s < 8) a = "idle";
      else if (s < 70) a = "walk";
      else if (s < PHYS.runSpeed + 10) a = "run";
      else a = "sprint";
    }
    if (this.events.some((e) => e.name === "doubleJump")) a = "doubleJump";
    if (a !== this.anim) {
      this.anim = a;
      this.animTime = 0;
    }
  }
}
