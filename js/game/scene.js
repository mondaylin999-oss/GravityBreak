import { TILE, VIEW_W, VIEW_H, PLAYER, ALL_ABILITIES, CINE, CAMERA } from "../config.js";
import { Tilemap, T } from "../engine/tilemap.js";
import { clamp, overlaps, sign } from "../engine/math.js";
import { Player } from "../entities/player.js";
import { parseLevel } from "../levels/format.js";
import { getLevel, abilitiesForLevel, LEVELS } from "../levels/levelManager.js";
import { EndlessGenerator, CHUNK_W, CHUNK_H, multiplierFor } from "../levels/endless.js";
import { ProjectilePool, ParticlePool } from "./pools.js";
import { createEnemy, ngPlusEnemy } from "./enemies.js";
import { createBoss } from "./bosses.js";
import { createHazards, ChaseWall, electricState, ELECTRIC_CYCLE, NGPLUS_HAZARD_FACTOR, ngPlusHazards, scaledElectricCycle } from "./hazards.js";
import { createRng } from "../engine/rng.js";
import { sanitizeAssist, assistActive } from "../assist.js";

/*
 * GameScene — all gameplay simulation for one story level or an Endless run.
 * Pure logic: no DOM, no canvas. The renderer reads its state; the audio layer drains `sfxQueue`;
 * the UI layer drains `messages` (toasts, upgrades, completion) and reads `terminal`, `boss`, `phase`.
 */

const SPIKES = new Set([T.SPIKE_UP, T.SPIKE_DOWN, T.SPIKE_LEFT, T.SPIKE_RIGHT]);

/**
 * Death-cause recaps (Evolution Pass 8, plan §9.3): the first time each
 * cause kills the player in a level attempt, ECHO names the lesson on
 * respawn. Causes are the strings killPlayer/hazardReturn already record
 * in scene.deathCause; deaths by plain damage (enemy contact, bolts,
 * debris) fall under "combat". Once per cause per scene — a player who
 * has seen the spike lesson doesn't need it on every death.
 */
export const DEATH_RECAPS = {
  spike: "ECHO: SPIKES — they cost a heart and throw you back to safe ground. Look before you land.",
  lava: "ECHO: LAVA — one touch is fatal. Stay on solid ground, and keep moving.",
  fall: "ECHO: THE DROP — a fall costs a heart and warps you back to safe ground. Mind the edges; use the walls.",
  chase: "ECHO: THE WALL — it never stops, so neither can you. Sprint the straights; don't double back.",
  combat: "ECHO: COMBAT — strike first, dash through shots, and break off to recover at a checkpoint.",
};

/**
 * Remove elements failing `keep` by compacting the array in place (order
 * preserved, no new array allocated). Used on per-step paths where a
 * `.filter()` would allocate a fresh array every simulation step.
 */
export function compactInPlace(arr, keep) {
  let w = 0;
  for (let i = 0; i < arr.length; i++) if (keep(arr[i])) arr[w++] = arr[i];
  arr.length = w;
  return arr;
}

export function maxHpForLevel(id) {
  let hp = PLAYER.maxHp;
  for (const def of LEVELS) {
    if (def.id === id) break;
    if (def.reward?.maxHp) hp += def.reward.maxHp;
  }
  return hp;
}

export class GameScene {
  constructor(opts = {}) {
    this.mode = opts.mode || "story";
    // Mode wrappers (Evolution Pass 6, §7): Time Trial carries the target
    // the HUD delta races; Boss Rush carries the fight index and the time
    // banked by earlier bosses; a Daily Endless run carries its date key.
    // All three are presentation/flow flags only — the simulation below is
    // the story simulation untouched, which is why the baseline battery
    // must come back identical.
    this.trial = opts.trial || null; // { target } seconds
    this.rush = opts.rush || null; // { index, carried } — carried = seconds banked
    this.practice = opts.practice || null; // { levelId, best } — Boss Training single-fight refight (Round 3, Slice R3-3); best is the saved best time, shown by the HUD
    this.echo = opts.echo || null; // { levelId, best } — ECHO TRIALS gauntlet run (Round 3, Slice R3-6); best is the saved best time, shown by the HUD. Death respawns at checkpoints like Story: a trial is a level, not a one-life fight.
    this.dailySeed = opts.daily || null; // "YYYY-MM-DD" for a daily Endless run
    // NG+ / "Overdrive" (Evolution Pass 10, §7.3): a story replay with the
    // full ability kit and hazards scaled by NGPLUS_HAZARD_FACTOR — and,
    // since Round 5 (R5-5), the enemies too (ngPlusEnemy, same rules:
    // speeds up, telegraphs never shrink). Like the wrappers above it is
    // a flag on the same simulation — the story path (ngplus off) is
    // untouched, and the bots' NG+ pressure/combat batteries are the
    // evidence that everything stays survivable at the new tempo.
    this.ngplus = !!opts.ngplus;
    this.electricCycle = this.ngplus ? scaledElectricCycle(NGPLUS_HAZARD_FACTOR) : ELECTRIC_CYCLE;
    // Assist options (Round 3, Slice R3-1): opt-in accessibility levers,
    // passed ONLY by the shell's story construction (main.js startLevel).
    // Sanitised here so any caller gets the closed value sets; an
    // all-default block collapses to null, and every other construction
    // (trial / rush / NG+ / endless / all bots) passes nothing, so the
    // unassisted simulation is untouched by construction.
    const assistRaw = sanitizeAssist(opts.assist);
    this.assist = assistActive(assistRaw) ? assistRaw : null;
    this.settings = opts.settings || {};
    this.time = 0;
    this.phase = "play"; // play | dying | complete | failed
    this.phaseTime = 0;
    this.sfxQueue = [];
    this.messages = [];
    this.projectiles = new ProjectilePool();
    this.particles = new ParticlePool();
    this.particles.scale = this.settings.particles ?? 1;
    this.camera = { x: 0, y: 0 };
    this.shakeAmt = 0;
    this.shakeTime = 0;
    this.flash = null;
    this.timeScale = 1;
    this.slowTimer = 0;
    this.bossCine = null; // {name, phase, time, max} — boss phase-change letterbox beat (Evolution Pass 4, §6.1)
    this.camImpulse = 0; // render-only landing camera nudge in px, signed along gravity (Evolution Pass 4, §8.2)
    this.energyRefund = null; // {amount, time} — kill-refund float shown by the HUD (Evolution Pass 3, §2.4)
    this.heartbeatTimer = 0; // low-HP heartbeat SFX pacing (Evolution Pass 9, §8.4)
    this.externalForce = null;
    this.terminal = null;
    this.deathCause = null; // set by killPlayer/hazardReturn; "combat" is the damage-death default
    this.recapsShown = new Set(); // death causes whose §9.3 recap toast already fired this attempt
    this.stats = { time: 0, deaths: 0, crystals: 0, crystalsTotal: 0, chips: [], kills: 0, damageTaken: 0 };
    this.anomaly = { dir: 1, timer: 3.2 };
    this.boss = null;
    this.hazards = [];
    this.enemies = [];
    // Scratch rect + bound callback for the tilemap occupancy check, reused
    // every step so the 120 Hz loop allocates neither a closure nor a rect
    // per call. The tilemap invokes the callback synchronously, and
    // `overlaps` reads the rect immediately, so sharing one rect is safe.
    this._tileRect = { x: 0, y: 0, w: TILE, h: TILE };
    this._tileOccupied = (tx, ty) => {
      const r = this._tileRect;
      r.x = tx * TILE;
      r.y = ty * TILE;
      return overlaps(this.player, r);
    };
    // Per-attempt gameplay seed (Fix Pass 6, AUDIT B5): every level attempt
    // gets a seed — random by default, or opts.seed for reproducible runs.
    // The scene owns the seeded RNG stream and passes it to the boss,
    // hazards and enemies, so gameplay-affecting randomness (missile
    // placement, teleport picks, pillar picks, debris timing/position,
    // enemy phase offsets) replays exactly from the same seed. The seed is
    // readable for debugging via the ?debug handle (window.__gb.scene.seed).
    // Purely cosmetic randomness (particles, screen shake) stays Math.random.
    this.seed = (opts.seed ?? ((Math.random() * 2 ** 32) >>> 0)) >>> 0;
    this.rng = createRng(this.seed);
    if (this.mode === "endless") this.initEndless(this.seed);
    else this.initStory(opts.levelId || "1-1", opts);
    this.snapCamera();
  }

  /* ------------------------------------------------------------------ setup */
  initStory(id, opts) {
    const def = getLevel(id);
    if (!def) throw new Error(`no level ${id}`);
    this.def = def;
    this.level = parseLevel(def);
    this.map = this.level.map;
    this.theme = def.world;
    const abilities = opts.abilities || (this.ngplus ? ALL_ABILITIES : abilitiesForLevel(id));
    this.maxHp = (opts.maxHp || maxHpForLevel(id)) + (this.assist ? this.assist.hearts : 0);
    this.respawn = { x: this.level.spawn.x, y: this.level.spawn.y, g: 1, index: -1 };
    this.spawnPlayer(abilities);
    // Boss Rush life pool (Pass 6): the HP carried in from the previous
    // fight (plus the intermission refill, added by the shell) replaces
    // the full heal a fresh scene would start with.
    if (opts.hp != null) this.player.hp = Math.max(1, Math.min(this.maxHp, Math.round(opts.hp)));
    // NG+ (R5-5): enemies take the same tempo scaling as the hazards
    // (ngPlusEnemy, §7.3 rules — speeds up, telegraphs never shrink).
    // Story scenes never call it, so the story roster is untouched.
    this.enemies = this.level.enemies.map((e) => {
      const en = createEnemy(e.type, e.x, e.y, this.rng);
      return this.ngplus ? ngPlusEnemy(en) : en;
    });
    this.crystals = this.level.crystals.map((c) => ({ ...c, taken: false }));
    this.stats.crystalsTotal = this.crystals.length;
    this.chips = this.level.chips.map((c) => ({ ...c, taken: false, known: (opts.knownChips || []).includes(c.id) }));
    this.upgrades = this.level.upgrades.map((u) => ({ ...u, taken: abilities.includes(u.ability) }));
    this.checkpoints = this.level.checkpoints.map((k) => ({ ...k, active: false }));
    this.terminals = this.level.terminals;
    this.anchors = this.level.anchors;
    this.movers = this.level.movers.map((m) => ({
      x: m.x * TILE,
      y: m.y * TILE,
      w: m.w * TILE,
      h: 8,
      x0: m.x * TILE,
      y0: m.y * TILE,
      ex: m.dx * TILE,
      ey: m.dy * TILE,
      speed: m.speed || 40,
      t: 0,
      dx: 0,
      dy: 0,
    }));
    for (const m of this.movers) m.len = Math.hypot(m.ex, m.ey) || 1;
    if (def.boss) {
      const arena = { w: this.level.w * TILE, h: this.level.h * TILE, floorY: this.floorYOfArena() };
      this.boss = createBoss(def.boss, arena, this.rng);
      this.bossActive = false;
    }
    this.hazards = createHazards(this.ngplus ? { ...def, hazards: ngPlusHazards(def.hazards) } : def, this);
    this.buildWorld();
  }

  floorYOfArena() {
    // first solid row from the bottom-up at the middle of the arena
    const mx = Math.floor(this.level.w / 2);
    for (let y = this.level.h - 1; y >= 0; y--) if (!this.map.isSolid(mx, y)) return (y + 1) * TILE;
    return this.level.h * TILE;
  }

  initEndless(seed) {
    this.seed = seed >>> 0;
    this.gen = new EndlessGenerator(this.seed);
    this.def = { id: "endless", name: "ENDLESS SURVIVAL", world: 0 };
    this.theme = 0;
    this.map = new Tilemap(0, CHUNK_H);
    this.map.leftSolid = true;
    this.level = { id: "endless", w: 0, h: CHUNK_H, map: this.map, zones: [], anchors: [], exit: null, spawn: { x: 1 * TILE + 3, y: 13 * TILE + TILE - 22, tx: 1, ty: 13 } };
    this.crystals = [];
    this.chips = [];
    this.upgrades = [];
    this.checkpoints = [];
    this.terminals = [];
    this.anchors = this.level.anchors;
    this.movers = [];
    this.maxHp = PLAYER.maxHp;
    this.respawn = { x: this.level.spawn.x, y: this.level.spawn.y, g: 1, index: -1 };
    this.endless = { distance: 0, best: 0, score: 0, multiplier: 1, cleanFrom: 0, chunks: 0 };
    for (let i = 0; i < 4; i++) this.appendChunk();
    this.spawnPlayer(ALL_ABILITIES);
    // Grace period: the "OUTRUN THE COLLAPSE" banner is up for 2.5s while play
    // is already live, so the wall stays put for the banner + ~3s (delay 5.5)
    // and starts well behind the spawn (startX -220, ~239px back) instead of
    // 99px back — a player still reading the card is no longer dead ~1s after
    // it fades. Speed and ramp are unchanged, so mid-run pressure is as before.
    this.hazards = [new ChaseWall({ speed: 62, delay: 5.5, ramp: 0.9, kind: "collapse", startX: -220 })];
    this.buildWorld();
  }

  appendChunk() {
    const c = this.gen.next();
    const ox = this.map.originX + this.map.w;
    const cols = [];
    for (let x = 0; x < CHUNK_W; x++) {
      const col = new Uint8Array(CHUNK_H);
      for (let y = 0; y < CHUNK_H; y++) {
        const ch = c.rows[y][x];
        col[y] = { "#": T.SOLID, B: T.BREAKABLE, C: T.COLLAPSE, D: T.BLINK, "^": T.SPIKE_UP, v: T.SPIKE_DOWN, "~": T.LAVA }[ch] ?? T.EMPTY;
        const px = (ox + x) * TILE;
        const py = y * TILE;
        if (ch === "o") this.crystals.push({ tx: ox + x, ty: y, x: px + 4, y: py + 4, w: 8, h: 8, taken: false });
        else if (ch === "H") this.anchors.push({ tx: ox + x, ty: y, x: px + 8, y: py + 8 });
        else if ("dsh".includes(ch)) this.enemies.push(createEnemy({ d: "drone", s: "soldier", h: "hunter" }[ch], px, py, this.rng));
      }
      cols.push(col);
    }
    this.map.appendColumns(cols);
    // Chunk zones (§3.4 Endless wells, Pass 10): the generator reports them
    // in chunk tiles; the level's zone list is world tiles + px rects, the
    // shape parseLevel produces and the renderer's zone pass reads.
    for (const z of c.zones || []) {
      const wx = ox + z.x;
      this.level.zones.push({ type: z.type, x: wx, y: z.y, w: z.w, h: z.h, px: wx * TILE, py: z.y * TILE, pw: z.w * TILE, ph: z.h * TILE });
    }
    this.level.w = this.map.originX + this.map.w;
    this.endless.chunks++;
  }

  spawnPlayer(abilities) {
    const old = this.player;
    this.player = new Player(this.respawn.x, this.respawn.y, abilities);
    this.player.maxHp = this.maxHp;
    this.player.hp = this.maxHp;
    // Assist levers ride on the player (Slice R3-1): respawns re-apply
    // them, and the endless path (assist always null) keeps both off.
    this.player.freeFlips = !!this.assist?.flips;
    this.player.assistShield = !!this.assist?.invincible;
    this.player.gravDir = this.respawn.g;
    this.player.g = this.respawn.g;
    if (old) this.player.energy = Math.max(old.energy, 50);
    this.safe = { x: this.respawn.x, y: this.respawn.y, g: this.respawn.g };
  }

  buildWorld() {
    const zones = this.level.zones || [];
    this.world = {
      map: this.map,
      solids: this.movers,
      anchors: this.anchors,
      zoneAt: (x, y) => {
        for (const z of zones) if (x >= z.px && x < z.px + z.pw && y >= z.py && y < z.py + z.ph) return z;
        return null;
      },
      anomalyDir: () => this.anomaly.dir,
    };
  }

  /* ------------------------------------------------------------------ services used by entities */
  sfx(name) {
    if (this.sfxQueue.length < 24) this.sfxQueue.push(name);
  }
  shake(amount, time) {
    if (this.settings.screenShake === false) return;
    if (amount >= this.shakeAmt || this.shakeTime <= 0) {
      this.shakeAmt = amount;
      this.shakeTime = Math.max(this.shakeTime, time);
    }
  }
  flashScreen(color, time) {
    this.flash = { color, time, max: time };
  }
  slowMotion(scale, time) {
    this.timeScale = scale;
    this.slowTimer = time;
  }
  /** Arms the boss phase-change banner (Evolution Pass 4, §6.1). The renderer draws the letterbox + name/phase flash from this state; it ages in real time in update() and never touches the simulation. */
  bossPhaseCine(boss) {
    this.bossCine = { name: boss.name, phase: boss.phase, time: 0, max: CINE.phaseShowTime };
  }
  message(type, data = {}) {
    this.messages.push({ type, ...data });
  }
  lineOfSight(x0, y0, x1, y1) {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 8);
    for (let i = 1; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const y = y0 + ((y1 - y0) * i) / n;
      if (this.map.isSolid(Math.floor(x / TILE), Math.floor(y / TILE))) return false;
    }
    return true;
  }
  forcePlayerGravity(dir) {
    const p = this.player;
    if (p.dead || p.gravDir === dir) return;
    p.gravDir = dir;
    this.particles.burst(p.cx, p.cy, 16, { colors: ["#a07cff", "#fff"], speed: 120, life: 0.4 });
  }
  gravityPulse(x, y, r) {
    const p = this.player;
    this.sfx("pulse");
    this.particles.burst(x, y, 30, { colors: ["#a07cff", "#c9a7ff"], speed: r * 2.2, life: 0.4, drag: 4 });
    if (Math.hypot(p.cx - x, p.cy - y) < r && !p.dead) {
      if (p.has("gravity")) this.forcePlayerGravity(-p.gravDir);
      else p.takeDamage(1, x);
    }
  }
  damagePlayer(amount, fromX) {
    const p = this.player;
    if (this.phase !== "play") return false;
    const hit = p.takeDamage(amount, fromX);
    if (hit) {
      this.stats.damageTaken += amount;
      this.shake(4, 0.2);
      this.flashScreen("#ff2050", 0.12);
      if (this.endless) this.endless.cleanFrom = this.endless.distance;
    }
    return hit;
  }
  killPlayer(cause) {
    const p = this.player;
    if (p.dead || this.phase !== "play") return;
    // Assist no-damage (Slice R3-1): lava — the only killPlayer caller —
    // degrades to the spike/fall behaviour: the shield eats the damage
    // inside hazardReturn and the player warps to the last safe ground
    // instead of dying.
    if (this.assist?.invincible) {
      this.hazardReturn(cause);
      return;
    }
    p.die();
    this.deathCause = cause;
  }
  onEnemyKilled(e) {
    this.stats.kills++;
    if (this.endless) this.endless.score += e.score * this.endless.multiplier;
    // enemies drop a little energy — surfaced in the HUD so the loop is
    // learnable: the kill pays for the next shot (Evolution Pass 3, §2.4).
    this.player.energy = Math.min(this.player.maxEnergy, this.player.energy + 10);
    this.energyRefund = { amount: 10, time: 0.9 };
  }
  onBossDefeated(boss) {
    this.message("bossDefeated", { name: boss.name });
    this.sfx("victory");
    if (this.def.reward?.ability) {
      this.player.abilities.add(this.def.reward.ability);
      this.message("upgrade", { ability: this.def.reward.ability });
    }
  }

  /* ------------------------------------------------------------------ main update */
  update(dt, input) {
    this.phaseTime += dt;
    if (this.flash) {
      this.flash.time -= dt;
      if (this.flash.time <= 0) this.flash = null;
    }
    if (this.bossCine) {
      this.bossCine.time += dt;
      if (this.bossCine.time >= this.bossCine.max) this.bossCine = null;
    }
    this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.slowTimer > 0) {
      this.slowTimer -= dt;
      if (this.slowTimer <= 0) this.timeScale = 1;
    }
    if (this.energyRefund) {
      this.energyRefund.time -= dt;
      if (this.energyRefund.time <= 0) this.energyRefund = null;
    }
    const sdt = dt * this.timeScale;
    this.particles.update(sdt);

    if (this.phase === "complete" || this.phase === "failed") {
      this.updateCamera(dt);
      return;
    }
    this.time += sdt;
    if (this.phase === "play") this.stats.time += dt;

    const p = this.player;
    // Evolution Pass 9 (§8.4): the low-HP heartbeat — the aural half of
    // the renderer's hp===1 vignette. Paced here in the sim (real dt,
    // like the vignette's pulse) and queued through sfx() so it inherits
    // the normal drain; it only sounds in play, alive, at exactly 1 HP.
    if (this.phase === "play" && !p.dead && p.hp === 1) {
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.heartbeatTimer = 1.05;
        this.sfx("heartbeat");
      }
    } else this.heartbeatTimer = 0;
    this.map.update(sdt, this._tileOccupied);
    this.updateMovers(sdt);
    this.updateAnomaly(sdt);

    if (this.externalForce && !p.dead) {
      p.vx += this.externalForce.x * sdt;
      p.vy += this.externalForce.y * sdt;
    }
    const inp = this.phase === "play" ? input : NO_INPUT;
    p.update(sdt, inp, this.world);
    this.handlePlayerEvents();
    this.movementSounds(sdt);

    if (this.boss && !this.bossActive && this.phase === "play") this.bossActive = true;
    for (const e of this.enemies) if (!e.dead && this.nearCamera(e, 260)) e.update(sdt, this);
    if (this.boss && this.bossActive) this.boss.update(sdt, this);
    for (const h of this.hazards) h.update(sdt, this);

    this.projectiles.update(sdt, this.map, (pr, tx, ty, id) => this.projectileHitTile(pr, tx, ty, id), { x: p.cx, y: p.cy });
    this.combat();
    this.tileHazards();
    this.pickups();
    this.trackSafeGround();
    this.outOfBounds();
    if (this.endless) this.updateEndless();
    compactInPlace(this.enemies, (e) => !e.dead);

    if (p.dead && this.phase === "play") {
      // A death the hazard paths didn't label (enemy contact, a bolt,
      // debris) is a combat death for the §9.3 recap.
      if (!this.deathCause) this.deathCause = "combat";
      this.phase = "dying";
      this.phaseTime = 0;
      this.stats.deaths++;
      this.sfx("death");
      this.shake(7, 0.4);
      this.particles.burst(p.cx, p.cy, 40, { colors: ["#5ff", "#ff4fd8", "#fff"], speed: 220, life: 0.8 });
    }
    if (this.phase === "dying" && this.phaseTime > 1.3) {
      if (this.endless) {
        this.phase = "failed";
        this.phaseTime = 0;
        this.message("gameOver", { score: Math.round(this.endless.score), distance: this.endless.best });
      } else if (this.rush) {
        // Boss Rush is one life pool (Pass 6): death ends the run — no
        // respawn, no boss reset. `beaten` is how many bosses fell before
        // this one; the shell adds this fight's time to the banked total.
        this.phase = "failed";
        this.phaseTime = 0;
        this.message("rushOver", { beaten: this.rush.index, time: this.stats.time });
      } else if (this.practice) {
        // Boss Training (Round 3, Slice R3-3) is one fight: death ends
        // the attempt — no respawn, no record. The shell shows the
        // training-failed screen with the time survived.
        this.phase = "failed";
        this.phaseTime = 0;
        this.message("practiceOver", { levelId: this.practice.levelId, time: this.stats.time });
      } else this.respawnPlayer();
    }
    this.updateCamera(dt);
  }

  nearCamera(e, margin) {
    const c = this.camera;
    return e.x > c.x - margin && e.x < c.x + VIEW_W + margin && e.y > c.y - margin && e.y < c.y + VIEW_H + margin;
  }

  updateMovers(dt) {
    for (const m of this.movers) {
      m.t += (dt * m.speed) / m.len;
      const k = 0.5 - Math.cos(m.t * Math.PI) * 0.5; // eased ping-pong 0..1..0
      const nx = m.x0 + m.ex * k;
      const ny = m.y0 + m.ey * k;
      m.dx = nx - m.x;
      m.dy = ny - m.y;
      m.x = nx;
      m.y = ny;
    }
  }

  updateAnomaly(dt) {
    if (!this.level.zones?.some((z) => z.type === "anomaly")) return;
    this.anomaly.timer -= dt;
    if (this.anomaly.timer <= 0) {
      this.anomaly.dir *= -1;
      this.anomaly.timer = 3.2;
      const z = this.world.zoneAt(this.player.cx, this.player.cy);
      if (z && z.type === "anomaly") this.sfx("gravity");
    }
  }

  handlePlayerEvents() {
    const p = this.player;
    for (const ev of p.events) {
      switch (ev.name) {
        case "jump":
          this.sfx("jump");
          this.dust(p.cx, p.g > 0 ? p.y + p.h : p.y, 5);
          break;
        case "doubleJump":
          this.sfx("doubleJump");
          this.particles.burst(p.cx, p.g > 0 ? p.y + p.h : p.y, 10, { colors: ["#5ff", "#fff"], speed: 90, life: 0.35 });
          break;
        case "wallJump":
          this.sfx("wallJump");
          this.dust(p.cx, p.cy, 5);
          break;
        case "land":
          if (ev.impact > 150) {
            this.sfx("land");
            this.dust(p.cx, p.g > 0 ? p.y + p.h : p.y, ev.impact > 300 ? 10 : 5);
            if (ev.impact > 360) this.shake(2, 0.1);
          }
          // Landing camera impulse (Evolution Pass 4, §8.2): a small
          // render-only nudge toward the floor, scaled by impact and
          // decayed in updateCamera. It never enters camera.x/y, so bot
          // near-camera checks and gameplay are untouched; like shake, it
          // is suppressed when the shake/effects setting is off (which is
          // also the reduced-motion default — see Game.effectiveShake).
          if (ev.impact > CAMERA.landKickImpact && this.settings.screenShake !== false) {
            const k = clamp((ev.impact - CAMERA.landKickImpact) / (CAMERA.landKickFull - CAMERA.landKickImpact), 0, 1);
            this.camImpulse = k * CAMERA.landKickMax * p.g;
          }
          break;
        case "dash":
          this.sfx("dash");
          this.particles.burst(p.cx, p.cy, 12, { colors: ["#5ff", "#a07cff", "#fff"], speed: 120, life: 0.3, angle: p.dashDir > 0 ? Math.PI : 0, spread: 1.2 });
          break;
        case "dashWall":
          this.breakTileAt(p.hitTileX, p.hitTileY, true);
          break;
        case "gravity":
          this.sfx("gravity");
          this.particles.burst(p.cx, p.cy, 14, { colors: ["#a07cff", "#5ff"], speed: 100, life: 0.35 });
          // Evolution Pass 3 (§3.3): a brief time-dip as the world inverts
          // sells the flip; the player's afterglow trail is sampled in
          // Player.finishStep for the same window.
          this.slowMotion(0.85, 0.08);
          break;
        case "flipReady":
          // Evolution Pass 2 cue: the spent air-flip is back — a soft blip
          // plus a small ring at the feet so the recharge reads at a glance.
          this.sfx("flipReady");
          this.particles.burst(p.cx, p.g > 0 ? p.y + p.h : p.y, 6, { colors: ["#a07cff", "#5ff"], speed: 55, life: 0.25 });
          break;
        case "flipDenied":
          this.sfx("deny");
          break;
        case "melee":
          this.sfx("melee");
          break;
        case "shot": {
          // Aimed bolts (Evolution Pass 3, §2.1): the event carries the aim
          // unit vector; vertical bolts swap dimensions so the sprite reads.
          const horiz = ev.dy === 0;
          this.projectiles.spawn({
            x: horiz ? ev.x - 4 : ev.x - 3,
            y: horiz ? ev.y - 3 : ev.y - 4,
            vx: ev.dx * 340,
            vy: ev.dy * 340,
            w: horiz ? 9 : 6,
            h: horiz ? 6 : 9,
            owner: "player",
            kind: "energy",
            dmg: 1,
            life: 0.9,
          });
          this.sfx("shot");
          break;
        }
        case "chargedShot": {
          // Piercing 3-damage bolt (Evolution Pass 3, §2.3): passes through
          // enemies it damages (hits tracked per projectile, see combat()),
          // dies on tiles and bosses like a normal bolt.
          const horiz = ev.dy === 0;
          this.projectiles.spawn({
            x: horiz ? ev.x - 6 : ev.x - 4,
            y: horiz ? ev.y - 4 : ev.y - 6,
            vx: ev.dx * 420,
            vy: ev.dy * 420,
            w: horiz ? 13 : 8,
            h: horiz ? 8 : 13,
            owner: "player",
            kind: "energy",
            dmg: PLAYER.chargedShotDmg,
            life: 1.2,
            pierce: true,
            hits: new Set(),
          });
          this.sfx("chargedShot");
          this.particles.burst(ev.x, ev.y, 10, { colors: ["#ff4fd8", "#5ff", "#fff"], speed: 160, life: 0.3 });
          break;
        }
        case "chargeHalf":
          this.sfx("tick");
          break;
        case "noEnergy":
          this.sfx("deny");
          this.message("toast", { text: "NOT ENOUGH ENERGY" });
          break;
        case "grapple":
          this.sfx("grapple");
          break;
        case "grappleMiss":
          this.sfx("deny");
          break;
        case "grappleRelease":
          this.sfx("release");
          break;
        case "slide":
          this.sfx("slide");
          this.dust(p.cx, p.g > 0 ? p.y + p.h : p.y, 4);
          break;
        case "skid":
          this.dust(p.cx - p.facing * 4, p.g > 0 ? p.y + p.h : p.y, 4);
          break;
        case "wallRun":
          this.sfx("wallRun");
          break;
        case "ledgeGrab":
          this.sfx("grab");
          break;
        case "climb":
          this.sfx("climb");
          break;
        case "hurt":
          this.sfx("hurt");
          this.particles.burst(p.cx, p.cy, 12, { colors: ["#ff2050", "#fff"], speed: 150, life: 0.35 });
          break;
      }
    }
  }

  /** Footsteps synced to the run cycle, wall-run steps and a wall-slide scrape. */
  movementSounds(dt) {
    const p = this.player;
    this.stepTimer = (this.stepTimer ?? 0) - dt;
    this.scrapeTimer = (this.scrapeTimer ?? 0) - dt;
    if (p.dead || this.phase !== "play") return;
    const interval = { walk: 0.34, run: 0.26, sprint: 0.19, wallRun: 0.11 }[p.anim] ?? (p.sliding && p.slideTimer <= 0 && Math.abs(p.vx) > 10 ? 0.4 : 0);
    if (interval && (p.grounded || p.anim === "wallRun")) {
      if (this.stepTimer <= 0) {
        this.stepTimer = interval;
        this.sfx(this.theme === 2 || p.platform ? "stepMetal" : "step");
        if (p.anim === "sprint" && Math.random() < 0.5) this.dust(p.cx - p.facing * 4, p.g > 0 ? p.y + p.h : p.y, 1);
      }
    } else this.stepTimer = Math.min(this.stepTimer, 0.05);
    if (p.wallSlide && !p.grounded && this.scrapeTimer <= 0) {
      this.scrapeTimer = 0.1;
      this.sfx("wallSlide");
      if (Math.random() < 0.5) this.particles.spawn({ x: p.wallDir > 0 ? p.x + p.w : p.x, y: p.cy, vx: -p.wallDir * 20, vy: -20 * p.g, life: 0.25, color: "#c9c9d9", size: 1 });
    }
  }

  dust(x, y, n) {
    this.particles.burst(x, y, n, { colors: ["#c9c9d9", "#8a8aa3"], speed: 60, life: 0.35, angle: this.player.g > 0 ? -Math.PI / 2 : Math.PI / 2, spread: 2.4, drag: 4 });
  }

  breakTileAt(tx, ty, byDash) {
    if (tx === undefined || ty === undefined) return false;
    if (this.map.get(tx, ty) !== T.BREAKABLE) return false;
    this.map.set(tx, ty, T.EMPTY);
    this.sfx("break");
    this.shake(2, 0.1);
    this.particles.burst(tx * TILE + 8, ty * TILE + 8, 14, { colors: ["#8b6b4a", "#c49a6c", "#5a4632"], speed: 150, life: 0.6, grav: 500, kind: "chunk", size: 3 });
    if (byDash) {
      // keep the dash going through the broken block
      this.player.vx = this.player.dashDir * 340;
    }
    return true;
  }

  projectileHitTile(pr, tx, ty, id) {
    if (pr.owner === "player" && id === T.BREAKABLE) this.breakTileAt(tx, ty);
    this.particles.burst(pr.x + pr.w / 2, pr.y + pr.h / 2, 4, { colors: pr.owner === "player" ? ["#5ff", "#fff"] : ["#ff5577", "#ffcc33"], speed: 80, life: 0.2 });
  }

  combat() {
    const p = this.player;
    const melee = p.meleeBox();
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (melee && !p.meleeHits.has(e) && overlaps(melee, e)) {
        p.meleeHits.add(e);
        const dmg = p.meleeDamage();
        if (e.hurt(dmg, p.cx, this, 1, p.meleeDir())) {
          // A landed hit advances the combo chain; the 3rd hit is the
          // finisher (2 dmg, bigger hitstop — see Player.noteMeleeHit).
          // A shielded enemy (hurt returns false) doesn't advance it.
          if (p.noteMeleeHit()) {
            this.hitStop(true);
            this.sfx("comboFinisher");
          } else this.hitStop(e.dead);
        }
      }
      if (p.dashing && !p.dashHits.has(e) && overlaps(p, e)) {
        p.dashHits.add(e);
        if (e.hurt(2, p.cx, this, 1.4, { x: p.dashDir, y: 0 }) && e.dead) this.hitStop(true);
      } else if (!p.dead && !e.dead && overlaps(p, e) && e.contactDamage) {
        this.damagePlayer(e.contactDamage, e.cx);
      }
    }
    if (melee) {
      // melee also breaks crates
      const tx0 = Math.floor(melee.x / TILE);
      const tx1 = Math.floor((melee.x + melee.w) / TILE);
      const ty0 = Math.floor(melee.y / TILE);
      const ty1 = Math.floor((melee.y + melee.h) / TILE);
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) this.breakTileAt(tx, ty);
    }

    // boss
    const b = this.boss;
    if (b && this.bossActive && !b.dead) {
      for (const body of b.bodies()) {
        if (melee && !p.meleeHits.has(body.node || body.weak + "b") && overlaps(melee, body)) {
          p.meleeHits.add(body.node || body.weak + "b");
          if (this.hitBossPart(b, body, p.meleeDamage(), p.meleeDir())) {
            if (p.noteMeleeHit()) {
              this.hitStop(true);
              this.sfx("comboFinisher");
            }
          }
        }
        if (p.dashing && !p.dashHits.has(body.node || body.weak + "b") && overlaps(p, body)) {
          p.dashHits.add(body.node || body.weak + "b");
          this.hitBossPart(b, body, 2, { x: p.dashDir, y: 0 });
        }
      }
      for (const hz of b.hazards) if (!p.dead && overlaps(p, hz)) this.damagePlayer(hz.dmg, hz.x + hz.w / 2);
    }

    // projectiles
    for (const pr of this.projectiles.items) {
      if (!pr.active) continue;
      if (pr.owner === "enemy") {
        if (melee && pr.hp > 0 && overlaps(melee, pr)) {
          pr.active = false;
          this.sfx("deflect");
          this.particles.burst(pr.x, pr.y, 8, { colors: ["#5ff", "#fff"], speed: 120, life: 0.25 });
          continue;
        }
        if (!p.dead && overlaps(p, pr)) {
          if (this.damagePlayer(pr.dmg, pr.x)) pr.active = false;
          else if (p.dashing) continue;
          else pr.active = false;
        }
      } else {
        for (const e of this.enemies) {
          if (!e.dead && overlaps(pr, e)) {
            // A piercing bolt passes through enemies it damages (tracked
            // per projectile so one enemy is never hit twice by the same
            // bolt); a shielded enemy stops it, like a wall.
            if (pr.pierce && pr.hits?.has(e)) continue;
            const landed = e.hurt(pr.dmg, pr.x, this, 0.6, { x: pr.vx, y: pr.vy });
            if (landed && e.dead) this.hitStop(true);
            if (!landed) {
              pr.active = false;
              break;
            }
            if (pr.pierce) {
              pr.hits?.add(e);
              continue;
            }
            pr.active = false;
            break;
          }
        }
        if (!pr.active) continue;
        for (const q of this.projectiles.items) {
          if (q.active && q.owner === "enemy" && q.hp > 0 && overlaps(pr, q)) {
            q.active = false;
            if (!pr.pierce) pr.active = false;
            this.sfx("deflect");
            this.particles.burst(q.x, q.y, 8, { colors: ["#5ff", "#ff4fd8"], speed: 120, life: 0.25 });
            break;
          }
        }
        if (!pr.active) continue;
        if (b && this.bossActive && !b.dead) {
          for (const body of b.bodies()) {
            if (overlaps(pr, body)) {
              this.hitBossPart(b, body, pr.dmg, { x: pr.vx, y: pr.vy });
              pr.active = false;
              break;
            }
          }
        }
      }
    }
  }

  hitBossPart(b, body, dmg, dir = null) {
    if (body.node) return b.hitNode(body.node, dmg, this);
    if (body.weak) {
      const ok = b.hurt(dmg, this);
      if (ok) {
        this.hitStop();
        // Directional hit sparks on the weak point too (Evolution Pass 4,
        // §8.3): spray along the hit's travel direction when known.
        if (dir) this.particles.burst(body.x + body.w / 2, body.y + body.h / 2, 10, { colors: ["#fff", "#ff4fd8", "#5ff"], speed: 150, life: 0.3, angle: Math.atan2(dir.y, dir.x), spread: 1.1 });
      }
      return ok;
    }
    this.sfx("clang");
    this.particles.burst(this.player.cx + this.player.facing * 10, this.player.cy, 4, { colors: ["#ffcc33", "#fff"], speed: 100, life: 0.2 });
    return false;
  }

  hitStop(kill = false) {
    // tiny freeze-frame on solid hits for impact; kills punch harder
    // (Evolution Pass 1: dash and shot kills now hitstop too, not just melee)
    if (this.slowTimer <= 0) {
      if (kill) this.slowMotion(0.1, 0.06);
      else this.slowMotion(0.15, 0.045);
    }
  }

  tileHazards() {
    const p = this.player;
    if (p.dead || this.phase !== "play") return;
    // shrink the hitbox a little: touching the very edge of a spike isn't a hit
    const x0 = Math.floor((p.x + 2) / TILE);
    const x1 = Math.floor((p.x + p.w - 3) / TILE);
    const y0 = Math.floor((p.y + 3) / TILE);
    const y1 = Math.floor((p.y + p.h - 3) / TILE);
    let spike = false;
    for (let ty = y0; ty <= y1; ty++)
      for (let tx = x0; tx <= x1; tx++) {
        const id = this.map.get(tx, ty);
        if (id === T.LAVA) {
          this.killPlayer("lava");
          this.particles.burst(p.cx, p.cy, 20, { colors: ["#ffb347", "#ff4400"], speed: 160, life: 0.5 });
          return;
        }
        if (SPIKES.has(id)) spike = true;
        if (id === T.ELECTRIC && electricState(this.time, 0, this.electricCycle) === "on") {
          if (this.damagePlayer(1, tx * TILE + 8)) {
            this.sfx("zap");
            this.particles.burst(p.cx, p.cy, 14, { colors: ["#9ff", "#fff", "#5ff"], speed: 180, life: 0.3 });
          }
        }
      }
    if (spike) this.hazardReturn("spike");
  }

  /** Spikes and falls: lose 1 HP and return to the last safe ground (dies if that was the last HP). */
  hazardReturn(cause) {
    const p = this.player;
    p.iframes = 0;
    p.dashTimer = 0;
    this.damagePlayer(1, null);
    if (p.dead) {
      this.deathCause = cause;
      return;
    }
    this.placePlayerAtSafe();
  }

  placePlayerAtSafe() {
    const p = this.player;
    p.x = this.safe.x;
    p.y = this.safe.y;
    p.vx = 0;
    p.vy = 0;
    p.grapple = null;
    p.hanging = false;
    p.gravDir = this.safe.g;
    p.g = this.safe.g;
    p.setHeight(PLAYER.h);
    p.sliding = false;
    this.sfx("warp");
    this.particles.burst(p.cx, p.cy, 16, { colors: ["#5ff", "#fff"], speed: 90, life: 0.4 });
  }

  trackSafeGround() {
    const p = this.player;
    if (!p.grounded || p.dead || p.platform || p.zeroG) return;
    // Never record the map's exterior shell as safe ground: outOfBounds
    // warps the player here, and a "safe" spot out there would loop.
    if (this.onExteriorFace()) return;
    const g = p.g;
    const fy = g > 0 ? Math.floor((p.y + p.h + 1) / TILE) : Math.floor((p.y - 1) / TILE);
    const a = this.map.get(Math.floor(p.x / TILE), fy);
    const b = this.map.get(Math.floor((p.x + p.w - 1) / TILE), fy);
    if (a !== T.SOLID || b !== T.SOLID) return;
    const z = this.world.zoneAt(p.cx, p.cy);
    if (z && z.type === "anomaly") return;
    // not right next to a hazard
    const tx0 = Math.floor((p.x - 8) / TILE);
    const tx1 = Math.floor((p.x + p.w + 8) / TILE);
    for (let ty = Math.floor(p.y / TILE) - 1; ty <= Math.floor((p.y + p.h) / TILE) + 1; ty++)
      for (let tx = tx0; tx <= tx1; tx++) {
        const id = this.map.get(tx, ty);
        if (SPIKES.has(id) || id === T.LAVA || id === T.ELECTRIC) return;
      }
    this.safe = { x: p.x, y: p.y, g };
  }

  /**
   * Evolution Pass 2: true when the player is standing on an EXTERIOR face
   * of the map shell — hanging under the bottom row's slab (gravity up,
   * feet plane at the map's bottom edge) or standing on top of the top row
   * from outside the map. No in-map position can satisfy either condition:
   * support faces sit on tile boundaries, and the only faces at the map's
   * outer edges are these two.
   */
  onExteriorFace() {
    const p = this.player;
    if (!p.grounded) return false;
    const H = this.map.h * TILE;
    return (p.g < 0 && p.y >= H - 1) || (p.g > 0 && p.y + p.h <= 1);
  }

  outOfBounds() {
    const p = this.player;
    if (p.dead || this.phase !== "play") return;
    const H = this.map.h * TILE;
    // Leaving the world is out of bounds regardless of gravity direction:
    // the margin checks catch bodies fully past an edge, and the exterior-
    // face check catches walking the map's outer shell (the under-slab
    // walk a flipped player could previously live on forever).
    if (p.y > H + 40 || p.y + p.h < -60 || this.onExteriorFace()) {
      this.sfx("fall");
      this.hazardReturn("fall");
    }
  }

  pickups() {
    const p = this.player;
    if (p.dead) return;
    for (const c of this.crystals) {
      if (!c.taken && overlaps(p, c)) {
        c.taken = true;
        this.stats.crystals++;
        p.energy = Math.min(p.maxEnergy, p.energy + 8);
        this.sfx("crystal");
        this.particles.burst(c.x + 4, c.y + 4, 8, { colors: ["#5ff", "#fff", "#a07cff"], speed: 80, life: 0.35 });
        if (this.endless) this.endless.score += 25 * this.endless.multiplier;
      }
    }
    for (const c of this.chips) {
      if (!c.taken && overlaps(p, c)) {
        c.taken = true;
        this.stats.chips.push(c.id);
        this.sfx("chip");
        this.message("toast", { text: "DATA CHIP RECOVERED" });
        this.particles.burst(c.x + 5, c.y + 5, 18, { colors: ["#ffcc33", "#fff"], speed: 120, life: 0.5 });
      }
    }
    for (const u of this.upgrades) {
      if (!u.taken && overlaps(p, u)) {
        u.taken = true;
        p.abilities.add(u.ability);
        if (u.ability === "doubleJump") p.jumpsLeft = 1;
        this.sfx("upgrade");
        this.shake(3, 0.3);
        this.flashScreen("#5ff", 0.3);
        this.message("upgrade", { ability: u.ability });
        this.particles.burst(u.x + 6, u.y + 8, 40, { colors: ["#5ff", "#fff", "#a07cff"], speed: 180, life: 0.8 });
      }
    }
    for (const k of this.checkpoints) {
      const inside = overlaps(p, k);
      if (!k.active && inside) {
        for (const o of this.checkpoints) if (o.index < k.index) o.active = true;
        k.active = true;
        k.wasInside = true;
        this.respawn = { x: k.x + 3, y: k.y + 2 * TILE - 22, g: 1, index: k.index };
        p.hp = p.maxHp;
        this.sfx("checkpoint");
        this.message("toast", { text: "CHECKPOINT" });
        this.particles.burst(k.x + 8, k.y + 4, 20, { colors: ["#5f5", "#fff"], speed: 100, life: 0.5 });
      } else if (k.active) {
        // Evolution Pass 9 (§4.3): checkpoint economy. First activation
        // refills to full (above, unchanged); RE-passing an already
        // active checkpoint restores +2 HP — but only on entry: the
        // heal re-arms after the player has fully left, so standing in
        // the light or straddling its edge can't farm it, and a full
        // tank gets nothing. Evidence for the change (combat bot's
        // per-level damage before/after) is in EVOLUTION_PASS_9.md.
        if (inside && !k.wasInside && p.hp < p.maxHp) {
          p.hp = Math.min(p.maxHp, p.hp + 2);
          this.sfx("crystal");
          this.particles.burst(k.x + 8, k.y + 4, 12, { colors: ["#5f5", "#fff"], speed: 70, life: 0.4 });
        }
        k.wasInside = inside;
      }
    }
    this.terminal = null;
    for (const t of this.terminals) {
      if (Math.abs(p.cx - (t.x + 8)) < 22 && Math.abs(p.cy - (t.y + 8)) < 24) this.terminal = t;
    }
    const ex = this.level.exit;
    if (ex && this.phase === "play" && overlaps(p, ex)) {
      if (this.boss && !this.boss.defeated) return;
      this.complete();
    }
  }

  get exitLocked() {
    return !!(this.boss && !this.boss.defeated);
  }

  complete() {
    this.phase = "complete";
    this.phaseTime = 0;
    this.sfx("levelComplete");
    const s = this.stats;
    const rank = this.computeRank();
    this.results = {
      levelId: this.def.id,
      time: s.time,
      deaths: s.deaths,
      crystals: s.crystals,
      crystalsTotal: s.crystalsTotal,
      chips: s.chips.slice(),
      chipsTotal: this.chips.length,
      kills: s.kills,
      // Carried for the mastery goals (Evolution Pass 5, §5.4): UNTOUCHED
      // reads this. It was already tracked for the rank calculation.
      damageTaken: s.damageTaken,
      rank,
      abilities: [...this.player.abilities],
      // Mode flags (Pass 6): the shell routes trial/rush completions to
      // their own records instead of the story completion path.
      trial: !!this.trial,
      rush: !!this.rush,
      ngplus: !!this.ngplus,
      practice: !!this.practice,
      echo: !!this.echo,
      // Assist flag (Slice R3-1): completeLevel records the completion
      // but withholds mastery goals and the S-stamp from assisted runs.
      assist: !!this.assist,
    };
    this.message("complete", { results: this.results });
  }

  computeRank() {
    const s = this.stats;
    const ratio = s.crystalsTotal ? s.crystals / s.crystalsTotal : 1;
    let pts = 0;
    if (s.deaths === 0) pts += 2;
    else if (s.deaths <= 2) pts += 1;
    if (ratio >= 0.9) pts += 2;
    else if (ratio >= 0.6) pts += 1;
    if (s.damageTaken <= 1) pts += 1;
    return pts >= 5 ? "S" : pts >= 4 ? "A" : pts >= 2 ? "B" : "C";
  }

  respawnPlayer() {
    // Death-cause recap (§9.3): name the lesson once per cause, then
    // clear the cause so the next death is labelled by its own killer.
    const recap = DEATH_RECAPS[this.deathCause];
    if (recap && !this.recapsShown.has(this.deathCause)) {
      this.recapsShown.add(this.deathCause);
      this.message("toast", { text: recap });
    }
    this.deathCause = null;
    const abilities = [...this.player.abilities];
    this.spawnPlayer(abilities);
    this.phase = "play";
    this.phaseTime = 0;
    this.projectiles.clear();
    this.externalForce = null;
    for (const h of this.hazards) h.reset(this);
    if (this.boss && !this.boss.defeated) {
      const arena = this.boss.arena;
      this.boss = createBoss(this.def.boss, arena, this.rng);
      this.message("toast", { text: "TRY AGAIN" });
    }
    this.sfx("respawn");
    this.snapCamera();
  }

  /* ------------------------------------------------------------------ endless */
  updateEndless() {
    const p = this.player;
    const E = this.endless;
    const tilesX = Math.floor(p.x / TILE);
    if (tilesX > E.best) {
      const gained = tilesX - E.best;
      E.best = tilesX;
      E.distance = tilesX;
      E.multiplier = multiplierFor(E.distance - E.cleanFrom);
      E.score += gained * 10 * E.multiplier;
    }
    E.multiplier = multiplierFor(E.distance - E.cleanFrom);
    const end = this.map.originX + this.map.w;
    if (tilesX > end - CHUNK_W * 2) this.appendChunk();
    const dropBefore = tilesX - CHUNK_W * 2;
    if (dropBefore > this.map.originX + CHUNK_W) {
      this.map.dropColumnsBefore(dropBefore);
      const minX = dropBefore * TILE;
      compactInPlace(this.crystals, (c) => c.x > minX);
      compactInPlace(this.enemies, (e) => e.x > minX - 40);
      compactInPlace(this.anchors, (a) => a.x > minX);
      // In place on purpose: buildWorld's zoneAt closure holds this array.
      compactInPlace(this.level.zones, (z) => z.px + z.pw > minX);
    }
  }

  /* ------------------------------------------------------------------ camera */
  cameraTarget() {
    const p = this.player;
    const look = clamp(p.vx * 0.35, -60, 60) + p.facing * 20;
    let tx = p.cx - VIEW_W / 2 + look;
    let ty = p.cy - VIEW_H / 2 - (p.g > 0 ? 16 : -16);
    const W = (this.map.originX + this.map.w) * TILE;
    const minX = this.map.originX * TILE;
    const H = this.map.h * TILE;
    tx = clamp(tx, minX, Math.max(minX, W - VIEW_W));
    ty = clamp(ty, 0, Math.max(0, H - VIEW_H));
    if (this.boss) {
      tx = clamp(p.cx - VIEW_W / 2, 0, Math.max(0, W - VIEW_W));
    }
    return { x: tx, y: ty };
  }
  snapCamera() {
    const t = this.cameraTarget();
    this.camera.x = t.x;
    this.camera.y = t.y;
    this.camImpulse = 0;
  }
  updateCamera(dt) {
    const t = this.cameraTarget();
    const k = 1 - Math.exp(-dt * 7);
    this.camera.x += (t.x - this.camera.x) * k;
    this.camera.y += (t.y - this.camera.y) * (1 - Math.exp(-dt * 5));
    if (this.camImpulse !== 0) {
      this.camImpulse *= Math.exp(-dt * CAMERA.landKickDecay);
      if (Math.abs(this.camImpulse) < 0.02) this.camImpulse = 0;
    }
  }
  get shakeOffset() {
    if (this.shakeTime <= 0) return { x: 0, y: 0 };
    const a = this.shakeAmt * Math.min(1, this.shakeTime * 4);
    return { x: (Math.random() - 0.5) * 2 * a, y: (Math.random() - 0.5) * 2 * a };
  }
}

export const NO_INPUT = { held: () => false, pressed: () => false, released: () => false };
export { sign };
