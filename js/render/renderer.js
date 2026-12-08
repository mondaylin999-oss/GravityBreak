import { TILE, VIEW_W, VIEW_H, PHYS, PLAYER, CINE } from "../config.js";
import { T } from "../engine/tilemap.js";
import { buildSprites, buildKaiFrames, FPS } from "./sprites.js";
import { buildBackground, buildTiles, THEMES } from "./theme.js";
import { drawText, wrap, textWidth } from "./font.js";
import { prect, pline, hash2, makeCanvas, ctx2d } from "./canvas.js";
import { electricState, ELECTRIC_CYCLE } from "../game/hazards.js";
import { Drone, Soldier, Hunter, Guardian, Sentry } from "../game/enemies.js";
import { MechBoss, WardenBoss, CoreBoss } from "../game/bosses.js";
import { formatDelta, trialDelta, RUSH_LEVELS } from "../modes.js";
import { swapKeyNames, DEFAULT_BINDINGS } from "../input/input.js";

/*
 * Canvas renderer. Draws the scene at a fixed 480x270 internal resolution onto `canvas`; CSS scales it
 * up with nearest-neighbour filtering so every pixel stays crisp.
 */

const ABILITY_LABEL = { doubleJump: "DBL JUMP", dash: "DASH", gravity: "GRAVITY", shot: "SHOT", grapple: "GRAPPLE" };

/**
 * Phase thresholds of the boss HP bar (Evolution Pass 4, §6.2): pips sit at
 * 2/3 and 1/3 of max HP — the exact ratios Boss.hurt() uses to advance
 * phases. `next` marks the one threshold the boss will cross first and
 * `close` flags it once the boss is within 12% of it, so the bar can warn
 * that a phase change is coming instead of springing it on the player.
 */
export function bossPhasePips(hp, maxHp) {
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  return [2 / 3, 1 / 3].map((t) => ({
    ratio: t,
    passed: ratio <= t,
    next: ratio > t && (t === 2 / 3 || ratio <= 2 / 3),
    close: ratio - t <= 0.12,
  }));
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    this.g = canvas.getContext("2d", { alpha: false });
    this.g.imageSmoothingEnabled = false;
    this.sprites = buildSprites();
    // Upgrade Cache cosmetics (Evolution Pass 5, §5.1): the shell pushes
    // the equipped items in via setCosmetics(). All three are cosmetic
    // only — palette frame set, trail ghost colours, HUD accent colours —
    // and default to the base game's look.
    this.kaiVariants = new Map(); // palette item id -> frame set
    this.kaiFrames = null; // active palette frames (null = base sprites.kai)
    this.trailColors = ["#55ffff", "#ff4fd8"];
    this.hudTheme = { energy: "#55ffff", energyLow: "#2a6f8f", dash: "#ff4fd8", grav: "#a07cff", text: "#55ffff" };
    this.bgCache = {};
    this.tileCache = {};
    this.quality = "high";
    // Set by the shell (Game.updateTouchVisibility): true while the on-screen
    // touch controls are visible, so the HUD can keep its text clear of them.
    this.touchHud = false;
    // Set by the shell (Game.applyEffects, Fix Pass 10): true while
    // reduced-flash effects are in force — the gravity distortion is
    // skipped and the full-screen flash/strobe sites in drawScreenFx
    // render damped (steady, low alpha) instead of strobing.
    this.reducedFx = false;
    this.toasts = [];
    this.banner = null;
    this.distort = 0;
    this.distortX = 0;
    this.distortY = 0;
    // Offscreen snapshot buffer for the gravity distortion (Fix Pass 6,
    // AUDIT B7): created lazily, sized to the canvas, and reused every
    // frame — applyDistortion must never draw the canvas onto itself.
    this.distortBuf = null;
    this.distortBufCtx = null;
  }

  setQuality(q) {
    this.quality = q;
  }

  theme(id, levelId) {
    // Per-level backdrops (Round 3, Slice R3-5): the cache key is
    // (theme, level) — two levels of one world get different painted
    // backdrops, while the plain theme backdrop (no level) keeps its
    // own entry and is shared by the menu, world map and Endless.
    const key = levelId ? `${id}:${levelId}` : `${id}`;
    if (!this.bgCache[key]) this.bgCache[key] = buildBackground(id, levelId);
    if (!this.tileCache[id]) this.tileCache[id] = buildTiles(id);
    return { bg: this.bgCache[key], tiles: this.tileCache[id] };
  }

  toast(text, time = 2) {
    this.toasts.push({ text, time, max: time });
    if (this.toasts.length > 3) this.toasts.shift();
  }

  showBanner(title, sub, time = 3.2) {
    this.banner = { title, sub, time, max: time };
  }

  tick(dt) {
    // Age and prune toasts by in-place compaction — tick runs every render
    // frame, so a `.filter()` here would allocate a new array per frame.
    let w = 0;
    for (let i = 0; i < this.toasts.length; i++) {
      const t = this.toasts[i];
      t.time -= dt;
      if (t.time > 0) this.toasts[w++] = t;
    }
    this.toasts.length = w;
    if (this.banner) {
      this.banner.time -= dt;
      if (this.banner.time <= 0) this.banner = null;
    }
    this.distort = Math.max(0, this.distort - dt);
  }

  gravityRipple(x, y) {
    this.distort = 0.35;
    this.distortX = x;
    this.distortY = y;
  }

  /* ------------------------------------------------------------------ frame */
  render(scene, opts = {}) {
    const g = this.g;
    // Per-level backdrop (Round 3, Slice R3-5): story / trial / rush /
    // practice scenes paint their level's backdrop; Endless keeps the
    // plain theme backdrop.
    const levelId = scene.mode === "endless" ? null : (scene.def && scene.def.id) || null;
    const { bg, tiles } = this.theme(scene.theme, levelId);
    const sh = scene.shakeOffset;
    // camImpulse is the render-only landing nudge (Evolution Pass 4, §8.2):
    // it offsets the drawn frame but never scene.camera itself.
    const cam = { x: Math.round(scene.camera.x + sh.x), y: Math.round(scene.camera.y + sh.y + (scene.camImpulse || 0)) };
    this.cam = cam;
    const time = scene.time;

    this.drawBackground(g, bg, cam, time, scene.theme);
    g.save();
    g.translate(-cam.x, -cam.y);
    this.drawZones(g, scene, cam, time);
    this.drawTiles(g, scene, tiles, cam, time);
    this.drawMovers(g, scene);
    this.drawObjects(g, scene, time);
    this.drawEnemies(g, scene, time);
    if (scene.boss) this.drawBoss(g, scene, time);
    this.drawPlayer(g, scene, time);
    this.drawProjectiles(g, scene, time);
    this.drawParticles(g, scene);
    this.drawHazards(g, scene, cam, time);
    g.restore();

    if (this.distort > 0 && this.quality !== "low" && !this.reducedFx) this.applyDistortion(g, cam);
    this.drawScreenFx(g, scene, time);
    if (!opts.noHud) this.drawHud(g, scene, time);
  }

  drawBackground(g, bg, cam, time, themeId) {
    g.drawImage(bg.sky, 0, 0);
    const W = bg.sky.width;
    for (const L of bg.layers) {
      const ox = -Math.floor((cam.x * L.k) % W);
      const oy = -Math.floor(cam.y * L.k * 0.4);
      for (let x = ox; x < VIEW_W; x += W) g.drawImage(L.canvas, x, oy);
      for (let x = ox; x < VIEW_W; x += W) if (oy < 0) g.drawImage(L.canvas, 0, VIEW_H + oy - 1, W, 1, x, VIEW_H + oy, W, -oy + 1);
    }
    const name = (THEMES[themeId] || THEMES[1]).name;
    if (this.quality === "low") return;
    // per-level fog band (Round 3, Slice R3-5): a translucent band of
    // the theme's fog colour at the level's height. Plain backdrops
    // carry fogBand null, so the menu / world-map / Endless sky is
    // exactly as before.
    if (bg.fogBand) {
      g.globalAlpha = 0.12;
      g.fillStyle = (THEMES[themeId] || THEMES[1]).fog;
      g.fillRect(0, bg.fogBand.y, VIEW_W, bg.fogBand.h);
      g.globalAlpha = 1;
    }
    // ambient weather — the count is the level's density when seeded
    if (name === "city" || name === "endless") {
      g.fillStyle = "rgba(160,180,255,0.25)";
      for (let i = 0; i < (bg.weatherCount ?? 60); i++) {
        const x = (hash2(i, 0, 1) * VIEW_W + time * 40 - cam.x * 0.8) % VIEW_W;
        const y = (hash2(i, 1, 1) * VIEW_H + time * 260) % VIEW_H;
        g.fillRect((x + VIEW_W) % VIEW_W, y, 1, 4);
      }
    } else if (name === "inferno" || name === "collapse") {
      for (let i = 0; i < (bg.weatherCount ?? 40); i++) {
        const x = (hash2(i, 0, 2) * VIEW_W + Math.sin(time + i) * 10 - cam.x * 0.6) % VIEW_W;
        const y = VIEW_H - ((hash2(i, 1, 2) * VIEW_H + time * 30) % VIEW_H);
        g.fillStyle = i % 3 ? "#ff6a00" : "#ffcc33";
        g.fillRect((x + VIEW_W) % VIEW_W, y, 1, 1);
      }
    } else if (name === "core") {
      g.fillStyle = "rgba(160,124,255,0.5)";
      for (let i = 0; i < (bg.weatherCount ?? 40); i++) {
        const a = time * 0.3 + i * 0.7;
        const r = 60 + ((i * 37) % 160);
        g.fillRect(240 + Math.cos(a) * r * 1.4, 135 + Math.sin(a) * r * 0.4, 1, 1);
      }
    } else if (name === "scar") {
      // gold dust on a slow updraft — the Scar settling, not burning
      for (let i = 0; i < (bg.weatherCount ?? 40); i++) {
        const x = (hash2(i, 0, 3) * VIEW_W + Math.sin(time * 0.7 + i) * 8 - cam.x * 0.6) % VIEW_W;
        const y = VIEW_H - ((hash2(i, 1, 3) * VIEW_H + time * 14) % VIEW_H);
        g.fillStyle = i % 3 ? "#ffd76a" : "#ffe9a8";
        g.fillRect((x + VIEW_W) % VIEW_W, y, 1, 1);
      }
    } else if (name === "lab") {
      g.fillStyle = "rgba(85,255,255,0.08)";
      const y = (time * 30) % VIEW_H;
      g.fillRect(0, y, VIEW_W, 2);
    }
  }

  drawZones(g, scene, cam, time) {
    for (const z of scene.level.zones || []) {
      if (z.px > cam.x + VIEW_W || z.px + z.pw < cam.x) continue;
      let col;
      if (z.type === "up") col = "rgba(85,255,255,0.07)";
      else if (z.type === "down") col = "rgba(255,204,51,0.07)";
      else if (z.type === "zero") col = "rgba(255,255,255,0.05)";
      else if (z.type === "well") col = "rgba(64,255,170,0.06)";
      else {
        const warn = scene.anomaly.timer < 0.7 && Math.floor(time * 10) % 2 === 0;
        col = warn ? "rgba(255,79,216,0.16)" : "rgba(160,124,255,0.09)";
      }
      g.fillStyle = col;
      g.fillRect(z.px, z.py, z.pw, z.ph);
      if (z.type === "well") {
        // Gravity well (§3.4): motes spiral inward toward the centre —
        // the pull made visible. Each mote rides a fixed spoke, its
        // radius cycling from the rim to the heart and wrapping.
        const cxp = z.px + z.pw / 2;
        const cyp = z.py + z.ph / 2;
        const maxR = Math.min(z.pw, z.ph) / 2;
        g.fillStyle = "#64ffaa";
        for (let i = 0; i < Math.floor((z.pw * z.ph) / 1600); i++) {
          const a = hash2(i, 3, z.px) * Math.PI * 2 + time * 0.35;
          const frac = (hash2(i, 4, z.px) + time * 0.07) % 1;
          const r = maxR * (1 - frac);
          g.globalAlpha = 0.25 + frac * 0.45;
          g.fillRect(cxp + Math.cos(a) * r - 1, cyp + Math.sin(a) * r - 1, 2, 2);
        }
        g.globalAlpha = 1;
        g.fillStyle = "rgba(64,255,170,0.5)";
        g.fillRect(cxp - 2, cyp - 2, 4, 4);
        // border (green dashes, distinct from the cyan/magenta zones)
        g.fillStyle = "rgba(64,255,170,0.3)";
        for (let x = z.px; x < z.px + z.pw; x += 6) {
          g.fillRect(x, z.py, 3, 1);
          g.fillRect(x, z.py + z.ph - 1, 3, 1);
        }
        continue;
      }
      // drifting markers showing the gravity direction
      const dir = z.type === "up" ? -1 : z.type === "down" ? 1 : z.type === "anomaly" ? scene.anomaly.dir : 0;
      for (let i = 0; i < Math.floor((z.pw * z.ph) / 1400); i++) {
        const x = z.px + hash2(i, 0, z.px) * z.pw;
        let y = z.py + hash2(i, 1, z.px) * z.ph;
        if (dir) y = z.py + ((((y - z.py + dir * time * 40) % z.ph) + z.ph) % z.ph);
        else y += Math.sin(time * 2 + i) * 4;
        g.fillStyle = z.type === "anomaly" ? "#c9a7ff" : z.type === "zero" ? "#ffffff" : "#55ffff";
        g.globalAlpha = 0.5;
        if (dir) {
          g.fillRect(x, y, 1, 3);
          g.fillRect(x - 1, y + (dir < 0 ? 0 : 2), 3, 1);
        } else g.fillRect(x, y, 1, 1);
        g.globalAlpha = 1;
      }
      // border
      g.fillStyle = z.type === "anomaly" ? "rgba(255,79,216,0.35)" : "rgba(85,255,255,0.25)";
      for (let x = z.px; x < z.px + z.pw; x += 6) {
        g.fillRect(x, z.py, 3, 1);
        g.fillRect(x, z.py + z.ph - 1, 3, 1);
      }
    }
  }

  drawTiles(g, scene, tiles, cam, time) {
    const map = scene.map;
    const th = tiles.theme;
    const tx0 = Math.max(map.originX, Math.floor(cam.x / TILE) - 1);
    const tx1 = Math.floor((cam.x + VIEW_W) / TILE) + 1;
    const ty0 = Math.max(0, Math.floor(cam.y / TILE) - 1);
    const ty1 = Math.min(map.h - 1, Math.floor((cam.y + VIEW_H) / TILE) + 1);
    const solidAt = (x, y) => {
      const id = map.get(x, y);
      return id === T.SOLID;
    };
    const elec = electricState(scene.time, 0, scene.electricCycle || ELECTRIC_CYCLE);
    for (let ty = ty0; ty <= ty1; ty++)
      for (let tx = tx0; tx <= tx1; tx++) {
        const id = map.get(tx, ty);
        if (id === T.EMPTY) continue;
        const x = tx * TILE;
        const y = ty * TILE;
        switch (id) {
          case T.SOLID: {
            g.drawImage(tiles.variants[Math.floor(hash2(tx, ty, 3) * 4)], x, y);
            const up = solidAt(tx, ty - 1);
            const dn = solidAt(tx, ty + 1);
            const lf = solidAt(tx - 1, ty);
            const rt = solidAt(tx + 1, ty);
            if (!up) {
              prect(g, x, y, 16, 2, th.tile[1]);
              prect(g, x, y, 16, 1, th.edge);
            }
            if (!dn) {
              prect(g, x, y + 14, 16, 2, th.tile[2]);
              prect(g, x, y + 15, 16, 1, th.edge);
            }
            if (!lf) prect(g, x, y, 1, 16, "#07040f");
            if (!rt) prect(g, x + 15, y, 1, 16, "#07040f");
            break;
          }
          case T.BREAKABLE:
            prect(g, x, y, 16, 16, "#5a4632");
            prect(g, x + 1, y + 1, 14, 14, "#8b6b4a");
            prect(g, x + 1, y + 1, 14, 2, "#c49a6c");
            for (let i = 2; i < 14; i++) {
              prect(g, x + i, y + i, 1, 1, "#5a4632");
              prect(g, x + 15 - i, y + i, 1, 1, "#5a4632");
            }
            prect(g, x, y, 16, 1, "#07040f");
            prect(g, x, y + 15, 16, 1, "#07040f");
            break;
          case T.COLLAPSE: {
            const s = map.state[(ty * map.w) + (tx - map.originX)];
            if (s < 0) {
              // gone: faint outline where it will reappear
              if (s > -0.6) {
                g.globalAlpha = 0.4;
                prect(g, x, y + 2, 16, 1, th.accent);
                g.globalAlpha = 1;
              }
              break;
            }
            const jx = s > 0 ? Math.round(Math.sin(time * 70 + tx) * 1) : 0;
            prect(g, x + jx, y, 16, 7, "#07040f");
            prect(g, x + jx + 1, y + 1, 14, 5, s > 0 ? "#c47a3a" : "#8a6a52");
            prect(g, x + jx + 1, y + 1, 14, 1, "#d8a878");
            prect(g, x + jx + 5, y + 2, 1, 4, "#4a3628");
            prect(g, x + jx + 10, y + 1, 1, 3, "#4a3628");
            break;
          }
          case T.BLINK: {
            const vis = map.blinkVisible(tx);
            const phase = ((map.blinkTime + (Math.floor(tx / 3) % 2) * 0.5 * map.blinkPeriod) % map.blinkPeriod) / map.blinkPeriod;
            const warn = vis && phase > 0.48;
            if (vis) {
              const c = warn && Math.floor(time * 12) % 2 ? "#ffffff" : "#a07cff";
              prect(g, x, y, 16, 16, "#2a1b4d");
              prect(g, x + 1, y + 1, 14, 14, "#5a44a3");
              prect(g, x + 1, y + 1, 14, 1, c);
              prect(g, x + 1, y + 14, 14, 1, c);
              prect(g, x + 6, y + 6, 4, 4, c);
            } else {
              g.globalAlpha = 0.35;
              prect(g, x + 1, y + 1, 14, 1, "#a07cff");
              prect(g, x + 1, y + 14, 14, 1, "#a07cff");
              prect(g, x + 1, y + 1, 1, 14, "#a07cff");
              prect(g, x + 14, y + 1, 1, 14, "#a07cff");
              g.globalAlpha = 1;
            }
            break;
          }
          case T.SPIKE_UP:
          case T.SPIKE_DOWN:
          case T.SPIKE_LEFT:
          case T.SPIKE_RIGHT:
            this.drawSpikes(g, x, y, id);
            break;
          case T.ELECTRIC: {
            prect(g, x + 5, y, 6, 16, "#2a2e3d");
            prect(g, x + 6, y, 4, 16, "#444a5e");
            if (elec === "on" || (elec === "warn" && Math.floor(time * 16) % 2)) {
              const c = elec === "on" ? "#e6ffff" : "#55ffff";
              let px = x + 8;
              for (let yy = 0; yy < 16; yy += 2) {
                const nx = x + 8 + Math.round((hash2(tx, yy, Math.floor(time * 20)) - 0.5) * (elec === "on" ? 12 : 4));
                prect(g, Math.min(px, nx), y + yy, Math.abs(nx - px) + 1, 2, c);
                px = nx;
              }
              if (elec === "on") {
                g.globalAlpha = 0.18;
                prect(g, x - 4, y, 24, 16, "#55ffff");
                g.globalAlpha = 1;
              }
            }
            break;
          }
          case T.LAVA: {
            const top = map.get(tx, ty - 1) !== T.LAVA;
            for (let i = 0; i < 16; i += 2) {
              const wy = top ? Math.round(Math.sin(time * 3 + (tx * 16 + i) * 0.3) * 1.5) + 2 : 0;
              prect(g, x + i, y + wy, 2, 16 - wy, "#b02a00");
              if (top) prect(g, x + i, y + wy, 2, 2, "#ffcc33");
              if (hash2(tx * 16 + i, ty, Math.floor(time * 3)) < 0.1) prect(g, x + i, y + 6 + ((i * 3) % 8), 2, 2, "#ff6a00");
            }
            if (top) {
              g.globalAlpha = 0.25 + Math.sin(time * 4 + tx) * 0.05;
              prect(g, x, y - 10, 16, 10, "#ff6a00");
              g.globalAlpha = 1;
            }
            break;
          }
        }
      }
  }

  drawSpikes(g, x, y, id) {
    const dark = "#5a5f78";
    const light = "#d8dcf0";
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < 4; i++) {
        const w = 4 - i;
        const off = k * 4 + i / 2;
        if (id === T.SPIKE_UP) {
          prect(g, x + k * 4 + i / 2, y + 16 - (i + 1) * 3, w, 3, i === 3 ? light : dark);
        } else if (id === T.SPIKE_DOWN) {
          prect(g, x + k * 4 + i / 2, y + i * 3, w, 3, i === 3 ? light : dark);
        } else if (id === T.SPIKE_RIGHT) {
          prect(g, x + i * 3, y + off, 3, w, i === 3 ? light : dark);
        } else {
          prect(g, x + 16 - (i + 1) * 3, y + off, 3, w, i === 3 ? light : dark);
        }
      }
    }
    if (id === T.SPIKE_UP) prect(g, x, y + 15, 16, 1, "#2a2e3d");
    if (id === T.SPIKE_DOWN) prect(g, x, y, 16, 1, "#2a2e3d");
  }

  drawMovers(g, scene) {
    for (const m of scene.movers) {
      prect(g, m.x, m.y, m.w, m.h, "#07040f");
      prect(g, m.x + 1, m.y + 1, m.w - 2, m.h - 2, "#6b6f82");
      prect(g, m.x + 1, m.y + 1, m.w - 2, 1, "#55ffff");
      for (let i = 4; i < m.w - 4; i += 8) prect(g, m.x + i, m.y + 4, 3, 2, "#ffcc33");
      // thruster glow
      prect(g, m.x + 4, m.y + m.h, 3, 2, Math.floor(scene.time * 20) % 2 ? "#55ffff" : "#2fb8d8");
      prect(g, m.x + m.w - 7, m.y + m.h, 3, 2, Math.floor(scene.time * 20) % 2 ? "#2fb8d8" : "#55ffff");
    }
  }

  drawObjects(g, scene, time) {
    const S = this.sprites;
    for (const t of scene.terminals) {
      g.drawImage(S.terminal, t.x - 1, t.y - 1);
      if (scene.terminal === t && Math.floor(time * 4) % 2) prect(g, t.x + 6, t.y - 6, 4, 3, "#55ffff");
    }
    for (const k of scene.checkpoints) g.drawImage(S.checkpoint[k.active ? 1 : 0], k.x + 1, k.y - 1);
    for (const a of scene.anchors) {
      const p = scene.player;
      const inRange = p.has("grapple") && Math.hypot(a.x - p.cx, a.y - p.cy) < 128;
      g.drawImage(S.anchor, a.x - 7, a.y - 7);
      if (inRange) {
        g.globalAlpha = 0.5 + Math.sin(time * 8) * 0.3;
        g.strokeStyle = "#55ffff";
        g.strokeRect(a.x - 9.5, a.y - 9.5, 19, 19);
        g.globalAlpha = 1;
      }
    }
    const ex = scene.level.exit;
    if (ex) {
      const open = !scene.exitLocked;
      g.drawImage(S.exitGate[open ? 1 : 0], ex.x - 3, ex.y - 3);
      if (open) {
        g.globalAlpha = 0.2 + Math.sin(time * 4) * 0.1;
        prect(g, ex.x, ex.y, 16, 32, "#55ffff");
        g.globalAlpha = 1;
      }
    }
    for (const c of scene.crystals) {
      if (c.taken) continue;
      const bob = Math.round(Math.sin(time * 3 + c.x * 0.1) * 1.5);
      g.drawImage(S.crystal, c.x - 1, c.y - 1 + bob);
      if (Math.floor(time * 3 + c.x) % 5 === 0) prect(g, c.x + 3, c.y - 2 + bob, 1, 1, "#ffffff");
    }
    for (const c of scene.chips) {
      if (c.taken) continue;
      const bob = Math.round(Math.sin(time * 2.5 + c.x) * 2);
      g.globalAlpha = c.known ? 0.5 : 1;
      g.drawImage(S.chip, c.x - 1, c.y - 1 + bob);
      g.globalAlpha = 1;
    }
    for (const u of scene.upgrades) {
      if (u.taken) continue;
      const f = Math.floor(time * 6) % 4;
      g.globalAlpha = 0.25;
      prect(g, u.x - 4, u.y - 4 + Math.sin(time * 3) * 2, 20, 24, "#55ffff");
      g.globalAlpha = 1;
      g.drawImage(S.capsule[f], u.x - 1, u.y - 2 + Math.round(Math.sin(time * 3) * 2));
    }
  }

  drawEnemies(g, scene, time) {
    const S = this.sprites;
    for (const e of scene.enemies) {
      if (e.dead) continue;
      if (e.x < this.cam.x - 40 || e.x > this.cam.x + VIEW_W + 40) continue;
      const flash = e.flash > 0;
      g.save();
      if (e instanceof Drone) {
        const fr = Math.floor(time * 20) % 2;
        const img = e.state === "windup" || e.state === "dive" ? S.droneAngry[fr] : S.drone[fr];
        this.blit(g, img, e.cx, e.y + e.h + 1, e.facing, 1, flash, 0.5);
        if (e.state === "windup") {
          g.globalAlpha = 0.6;
          prect(g, e.cx - 1, e.y - 8, 2, 4, "#ff3355");
          g.globalAlpha = 1;
        }
      } else if (e instanceof Soldier) {
        // Burst variant (Pass 7): red armour frameset and a thicker amber
        // laser, so the volley is telegraphed by colour before it fires.
        const burst = e.variant === "burst";
        const anim = e.state === "aim" || e.state === "cool" || e.state === "burst" ? "attack" : Math.abs(e.vx) > 5 ? "walk" : "idle";
        const frames = (burst ? S.soldierBurst : S.soldier)[anim];
        const fr = frames[Math.floor(time * (anim === "walk" ? 8 : 4)) % frames.length];
        this.blit(g, fr, e.cx, e.y + e.h, e.facing, 1, flash);
        if (e.state === "aim") {
          const y = e.y + 9;
          g.globalAlpha = 0.35 + (e.stateTime / (e.aimTime || 0.6)) * 0.5;
          const len = 190;
          prect(g, e.facing > 0 ? e.cx + 8 : e.cx - 8 - len, y, len, burst ? 2 : 1, burst ? "#ffcc33" : "#ff3355");
          g.globalAlpha = 1;
        }
      } else if (e instanceof Hunter) {
        const swift = e.variant === "swift";
        const img = e.state === "crouch" ? (swift ? S.hunterSwiftCrouch : S.hunterCrouch) : (swift ? S.hunterSwift : S.hunter)[Math.floor(time * (Math.abs(e.vx) > 20 ? 12 : 3)) % 2];
        this.blit(g, img, e.cx, e.y + e.h + 1, e.facing, 1, flash);
      } else if (e instanceof Guardian) {
        this.blit(g, S.guardian, e.cx, e.y + e.h, 1, 1, flash);
        if (e.shielded) {
          g.globalAlpha = 0.3 + Math.sin(time * 6) * 0.1;
          g.strokeStyle = "#c9a7ff";
          g.beginPath();
          g.arc(e.cx, e.cy, 17, 0, Math.PI * 2);
          g.stroke();
          g.globalAlpha = 1;
        }
        if (e.state === "charge") {
          g.globalAlpha = 0.4 + e.stateTime * 0.6;
          g.strokeStyle = "#ff4fd8";
          g.beginPath();
          g.arc(e.cx, e.cy, 90 * (1 - e.stateTime / 0.8) + 8, 0, Math.PI * 2);
          g.stroke();
          g.beginPath();
          g.arc(e.cx, e.cy, 90, 0, Math.PI * 2);
          g.setLineDash([3, 4]);
          g.stroke();
          g.setLineDash([]);
          g.globalAlpha = 1;
        }
      } else if (e instanceof Sentry) {
        this.blit(g, S.sentry, e.cx, e.y + e.h, 1, 1, flash);
        if (e.state === "aim") {
          // Tracked laser sight (Round 5, R5-1): the Soldier's laser
          // language extended to 2D — the line follows the player while
          // the sentry aims and brightens as the lock approaches. It is
          // drawn to the live track point; at the lock beat the sentry
          // fires and leaves "aim", so the line never lies about where
          // the bolt will go: it goes to the last tracked point.
          g.globalAlpha = 0.3 + (e.stateTime / (e.aimTime || 0.65)) * 0.55;
          pline(g, e.cx, e.cy, e.trackX, e.trackY, "#ff4fd8", 1);
          g.globalAlpha = 1;
        }
      }
      g.restore();
      if (e.hp < e.maxHp) {
        prect(g, e.cx - 8, e.y - 6, 16, 2, "#07040f");
        prect(g, e.cx - 8, e.y - 6, Math.ceil((16 * e.hp) / e.maxHp), 2, "#ff3355");
      }
    }
  }

  /** Draw a sprite anchored at its bottom-centre. */
  blit(g, img, cx, bottom, facing = 1, gdir = 1, flash = false, ay = 1) {
    g.save();
    g.translate(Math.round(cx), Math.round(bottom));
    if (facing < 0) g.scale(-1, 1);
    if (gdir < 0) g.scale(1, -1);
    const ox = -Math.floor(img.width / 2);
    const oy = -img.height;
    if (flash) {
      g.drawImage(this.whiteOf(img), ox, oy);
    } else g.drawImage(img, ox, oy);
    g.restore();
  }

  whiteOf(img) {
    if (!img._white) {
      const c = makeCanvas(img.width, img.height);
      const g = ctx2d(c);
      g.drawImage(img, 0, 0);
      g.globalCompositeOperation = "source-in";
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, img.width, img.height);
      img._white = c;
    }
    return img._white;
  }

  tintOf(img, color) {
    img._tint = img._tint || {};
    if (!img._tint[color]) {
      const c = makeCanvas(img.width, img.height);
      const g = ctx2d(c);
      g.drawImage(img, 0, 0);
      g.globalCompositeOperation = "source-in";
      g.fillStyle = color;
      g.fillRect(0, 0, img.width, img.height);
      img._tint[color] = c;
    }
    return img._tint[color];
  }

  /** The active Kai frame set: the equipped Cache palette, or the base set. */
  kaiSet() {
    return this.kaiFrames || this.sprites.kai;
  }

  /** Applies the equipped Upgrade Cache cosmetics (Evolution Pass 5, §5.1).
   *  Palette frame sets are built once per item and cached for the session. */
  setCosmetics({ palette = null, trail = null, hud = null } = {}) {
    if (palette) {
      if (!palette.def || !Object.keys(palette.def).length) this.kaiFrames = null;
      else {
        if (!this.kaiVariants.has(palette.id)) this.kaiVariants.set(palette.id, buildKaiFrames(palette.def));
        this.kaiFrames = this.kaiVariants.get(palette.id);
      }
    }
    if (trail?.def?.colors) this.trailColors = trail.def.colors;
    if (hud?.def) this.hudTheme = { ...this.hudTheme, ...hud.def };
  }

  playerFrame(anim, animTime) {
    const set = this.kaiSet();
    const frames = set[anim] || set.idle;
    if (anim === "death") return frames[Math.min(frames.length - 1, Math.floor(animTime * FPS.death))];
    if (anim === "attack") return frames[Math.min(frames.length - 1, Math.floor(animTime * FPS.attack))];
    const fps = FPS[anim] || 8;
    return frames[Math.floor(animTime * fps) % frames.length];
  }

  drawPlayer(g, scene, time) {
    const p = scene.player;
    // grapple rope
    if (p.grapple) {
      g.strokeStyle = "#55ffff";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.round(p.cx) + 0.5, Math.round(p.cy - 4 * p.g) + 0.5);
      const mx = (p.cx + p.grapple.x) / 2;
      const my = (p.cy + p.grapple.y) / 2 + 2;
      g.quadraticCurveTo(mx, my, p.grapple.x + 0.5, p.grapple.y + 0.5);
      g.stroke();
      prect(g, p.grapple.x - 1, p.grapple.y - 1, 3, 3, "#ffffff");
    }
    // motion trail
    for (let i = 0; i < p.trail.length; i++) {
      const tr = p.trail[i];
      const img = this.tintOf(this.playerFrame(tr.anim, 0), this.trailColors[i % this.trailColors.length]);
      g.globalAlpha = (0.08 + (i / p.trail.length) * 0.25) * (this.quality === "low" ? 0.5 : 1);
      this.drawPlayerImg(g, img, tr.x, tr.y, p.w, p.h, tr.f, tr.g, tr.anim, 0, p);
      g.globalAlpha = 1;
    }
    if (p.iframes > 0 && !p.dead && Math.floor(time * 16) % 2) return;
    const img = this.playerFrame(p.anim, p.animTime);
    this.drawPlayerImg(g, img, p.x, p.y, p.w, p.h, p.facing, p.g, p.anim, p.animTime, p, p.squash ?? 1);
    // melee slash arc (aimed: the arc follows the swing direction; the
    // combo finisher draws a wider magenta arc — Evolution Pass 3)
    if (p.meleeTimer > 0) {
      const k = 1 - p.meleeTimer / 0.16;
      const fin = p.meleeFinisher;
      const r = fin ? 18 : 13;
      const prog = Math.min(1, k * 1.5);
      g.strokeStyle = fin ? "#ff4fd8" : k < 0.5 ? "#ffffff" : "#55ffff";
      g.lineWidth = fin ? 3 : 2;
      g.beginPath();
      if (p.meleeAim === "up" || p.meleeAim === "down") {
        const ay = p.meleeAim === "up" ? -p.g : p.g;
        const cx = p.cx;
        const cy = p.cy + ay * 8;
        const mid = Math.atan2(ay, 0);
        g.arc(cx, cy, r, mid - 1.3 * prog, mid + 1.3 * prog);
      } else {
        const cx = p.cx + p.facing * 8;
        const cy = p.cy;
        const a0 = -1.3 * p.g;
        const a1 = a0 + 2.6 * p.g * prog;
        if (p.facing > 0) g.arc(cx, cy, r, Math.min(a0, a1), Math.max(a0, a1));
        else g.arc(cx, cy, r, Math.PI - Math.max(a0, a1), Math.PI - Math.min(a0, a1));
      }
      g.stroke();
      g.lineWidth = 1;
    }
  }

  drawPlayerImg(g, img, x, y, w, h, facing, gdir, anim, animTime, p, squash = 1) {
    g.save();
    const cx = Math.round(x + w / 2);
    const feet = Math.round(gdir > 0 ? y + h : y);
    g.translate(cx, feet);
    if (gdir < 0) g.scale(1, -1);
    // Squash & stretch (Evolution Pass 1): scale about the feet, widening
    // inversely so the sprite roughly keeps its volume. Trail ghosts call
    // with the default 1 and stay unstretched.
    if (squash !== 1) g.scale(1 / Math.sqrt(squash), squash);
    if (anim === "doubleJump") {
      g.translate(0, -11);
      g.rotate(facing * Math.min(1, animTime / 0.32) * Math.PI * 2);
      g.translate(0, 11);
    } else if (anim === "wallRun") {
      g.translate(0, -11);
      g.rotate(-facing * Math.PI / 2);
      g.translate(0, 11);
    } else if (anim === "slide") {
      g.translate(0, 1);
    }
    if (facing < 0) g.scale(-1, 1);
    g.drawImage(img, -15, -29);
    g.restore();
  }

  drawProjectiles(g, scene, time) {
    for (const pr of scene.projectiles.items) {
      if (!pr.active) continue;
      const x = Math.round(pr.x);
      const y = Math.round(pr.y);
      switch (pr.kind) {
        case "energy": {
          // Charged bolts (piercing) read magenta; aimed bolts run vertical.
          const col = pr.pierce ? "#ff4fd8" : "#55ffff";
          g.globalAlpha = 0.35;
          if (pr.vx === 0 && pr.vy !== 0) prect(g, x + 1, y - 6 * Math.sign(pr.vy), 4, 10, col);
          else prect(g, x - 6 * Math.sign(pr.vx), y + 1, 10, 4, col);
          g.globalAlpha = 1;
          prect(g, x, y, pr.w, pr.h, col);
          prect(g, x + 2, y + 1, pr.w - 4, pr.h - 2, "#ffffff");
          break;
        }
        case "orb":
          prect(g, x, y, pr.w, pr.h, "#a07cff");
          prect(g, x + 1, y + 1, pr.w - 2, pr.h - 2, Math.floor(time * 10) % 2 ? "#ffffff" : "#c9a7ff");
          break;
        case "spark":
          prect(g, x, y, pr.w, pr.h, "#ff4fd8");
          prect(g, x + 2, y + 2, 2, 2, "#ffffff");
          break;
        default:
          prect(g, x - 1, y - 1, pr.w + 2, pr.h + 2, "#07040f");
          prect(g, x, y, pr.w, pr.h, pr.kind === "bullet" ? "#ffcc33" : "#ff3355");
          prect(g, x + 1, y + 1, Math.max(1, pr.w - 2), Math.max(1, pr.h - 2), "#ffffff");
      }
    }
  }

  drawParticles(g, scene) {
    const cam = this.cam;
    for (const p of scene.particles.items) {
      if (p.life <= 0) continue;
      if (p.x < cam.x - 10 || p.x > cam.x + VIEW_W + 10 || p.y < cam.y - 10 || p.y > cam.y + VIEW_H + 10) continue;
      const k = p.life / p.max;
      g.globalAlpha = Math.min(1, k * 1.6);
      const s = p.kind === "chunk" ? p.size : Math.max(1, Math.round(p.size * (0.5 + k * 0.5)));
      g.fillStyle = p.color;
      g.fillRect(Math.round(p.x), Math.round(p.y), s, s);
    }
    g.globalAlpha = 1;
  }

  drawBoss(g, scene, time) {
    const b = scene.boss;
    const S = this.sprites;
    const flash = b.flash > 0;
    // telegraphs
    for (const w of b.warnings) {
      const blink = Math.floor(time * 14) % 2;
      switch (w.kind) {
        case "beam":
          if (w.active) {
            prect(g, w.x0, w.y - 2, w.x1 - w.x0, w.h + 4, "rgba(255,51,85,0.35)");
            prect(g, w.x0, w.y, w.x1 - w.x0, w.h, "#ff5577");
            prect(g, w.x0, w.y + 3, w.x1 - w.x0, w.h - 6, "#ffffff");
          } else if (blink) prect(g, w.x0, w.y, w.x1 - w.x0, 1, w.color);
          break;
        case "vbeam":
          // Mech phase-3 side-laser (R5-6): the beam case stood upright —
          // a flickering hairline while the electric cycle warns, the
          // full red-white column while it is live.
          if (w.active) {
            prect(g, w.x - 2, w.y, w.w + 4, w.h, "rgba(255,51,85,0.35)");
            prect(g, w.x, w.y, w.w, w.h, "#ff5577");
            prect(g, w.x + 3, w.y, w.w - 6, w.h, "#ffffff");
          } else if (blink) prect(g, w.x + Math.floor(w.w / 2), w.y, 1, w.h, w.color);
          break;
        case "marker":
          if (blink) {
            prect(g, w.x - 6, w.y - 2, 12, 2, w.color);
            prect(g, w.x - 1, w.y - 9, 2, 5, w.color);
          }
          break;
        case "missile":
          prect(g, w.x - 3, w.y, 6, 14, "#444a5e");
          prect(g, w.x - 2, w.y + 12, 4, 4, "#ffcc33");
          prect(g, w.x - 1, w.y - 6, 2, 6, "rgba(255,255,255,0.4)");
          break;
        case "wave":
          prect(g, w.x, w.y - 14, 10, 14, "rgba(255,179,71,0.5)");
          prect(g, w.x + 2, w.y - 10, 6, 10, "#ffcc33");
          break;
        case "rect":
          g.globalAlpha = blink ? 0.28 : 0.12;
          prect(g, w.x, w.y, w.w, w.h, w.color);
          g.globalAlpha = 1;
          g.strokeStyle = w.color;
          g.strokeRect(w.x + 0.5, w.y + 0.5, w.w - 1, w.h - 1);
          break;
        case "field":
          g.globalAlpha = 0.35 + Math.sin(time * 30) * 0.1;
          prect(g, w.x, w.y, w.w, w.h, "#a07cff");
          g.globalAlpha = 0.8;
          for (let i = 0; i < 12; i++) prect(g, w.x + hash2(i, Math.floor(time * 20), 1) * w.w, w.y + hash2(i, 2, Math.floor(time * 20)) * w.h, 6, 1, "#ffffff");
          g.globalAlpha = 1;
          break;
        case "pillar":
          prect(g, w.x, w.y, w.w, w.h, "rgba(255,79,216,0.5)");
          prect(g, w.x + 10, w.y, 12, w.h, "#ff4fd8");
          prect(g, w.x + 14, w.y, 4, w.h, "#ffffff");
          break;
        case "pulse":
          g.strokeStyle = w.color;
          g.globalAlpha = 0.7;
          g.beginPath();
          g.arc(w.x, w.y, Math.max(1, w.r), 0, Math.PI * 2);
          g.stroke();
          g.globalAlpha = 1;
          break;
        case "vortex":
          g.strokeStyle = "#a07cff";
          for (let r = 20; r < 150; r += 22) {
            g.globalAlpha = 0.3;
            g.beginPath();
            g.arc(w.x, w.y, r - ((time * 60) % 22), 0, Math.PI * 2);
            g.stroke();
          }
          g.globalAlpha = 1;
          break;
      }
    }
    if (b.defeated) return;
    const shake = b.dead ? (Math.random() - 0.5) * 4 : 0;
    if (b instanceof MechBoss) {
      const step = Math.floor(time * 4) % 2;
      const img = S.mech[(b.state === "vent" ? 2 : 0) + step];
      this.blit(g, img, b.x + b.w / 2 + shake, b.y + b.h + 2, b.facing, 1, flash);
      if (b.state === "vent") {
        g.globalAlpha = 0.3 + Math.sin(time * 12) * 0.2;
        prect(g, b.x + 10, b.y + 12, 24, 32, "#ffcc33");
        g.globalAlpha = 1;
      }
    } else if (b instanceof WardenBoss) {
      g.globalAlpha = Math.max(0, Math.min(1, b.alpha));
      const img = S.warden[b.state === "exposed" ? 1 : 0];
      const y = (b.renderY ?? b.y) + b.h + 2;
      this.blit(g, img, b.x + b.w / 2 + shake, y, 1, 1, flash);
      if (b.state !== "exposed" && b.alpha > 0.5) {
        g.strokeStyle = "#c9a7ff";
        g.globalAlpha = 0.4;
        g.beginPath();
        g.arc(b.x + 14, (b.renderY ?? b.y) + 14, 20 + Math.sin(time * 5) * 2, 0, Math.PI * 2);
        g.stroke();
      }
      g.globalAlpha = 1;
    } else if (b instanceof CoreBoss) {
      const cx = b.x + 20 + shake;
      const cy = b.y + 20;
      const open = b.state === "exposed";
      for (let r = 22; r > 0; r -= 2) {
        g.fillStyle = r > 18 ? "#2a0f4a" : r > 12 ? (open ? "#ff4fd8" : "#5a2a9a") : r > 6 ? (open ? "#ffccf0" : "#a07cff") : "#ffffff";
        g.beginPath();
        g.arc(cx, cy, r + (r === 22 ? Math.sin(time * 4) : 0), 0, Math.PI * 2);
        g.fill();
      }
      if (flash) {
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.arc(cx, cy, 22, 0, Math.PI * 2);
        g.fill();
      }
      if (!open) {
        g.strokeStyle = "#5ff";
        g.globalAlpha = 0.6;
        for (let i = 0; i < 3; i++) {
          g.beginPath();
          g.arc(cx, cy, 27 + i * 3, time * (1 + i) + i, time * (1 + i) + i + 3.5);
          g.stroke();
        }
        g.globalAlpha = 1;
      }
      for (const body of b.bodies()) {
        if (!body.node) continue;
        const n = body.node;
        g.strokeStyle = "rgba(85,255,255,0.35)";
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(body.x + 8, body.y + 8);
        g.stroke();
        prect(g, body.x, body.y, 16, 16, "#07040f");
        prect(g, body.x + 1, body.y + 1, 14, 14, "#2a6f8f");
        prect(g, body.x + 4, body.y + 4, 8, 8, Math.floor(time * 6) % 2 ? "#55ffff" : "#e6ffff");
        prect(g, body.x + 1, body.y - 3, Math.ceil((14 * n.hp) / n.max), 2, "#55ffff");
      }
    }
  }

  drawHazards(g, scene, cam, time) {
    const S = this.sprites;
    for (const h of scene.hazards) {
      const name = h.constructor.name;
      if (name === "ChaseWall") {
        const x = Math.round(h.x);
        if (x < cam.x - 60) continue;
        if (h.kind === "flame") {
          for (let y = cam.y; y < cam.y + VIEW_H; y += 4) {
            const w = 30 + Math.sin(y * 0.1 + time * 9) * 8 + hash2(y, Math.floor(time * 15), 4) * 10;
            prect(g, x - 60, y, 60 + w * 0.3, 4, "#a02a06");
            prect(g, x - 20, y, w * 0.5, 4, "#ff6a00");
            prect(g, x - 6, y, w * 0.25, 4, "#ffcc33");
          }
        } else if (h.kind === "collapse") {
          for (let y = cam.y; y < cam.y + VIEW_H; y += 8) {
            const w = 16 + hash2(Math.floor(y / 8), Math.floor(time * 6), 5) * 14;
            prect(g, x - 80, y, 80 + w * 0.2, 8, "#07040f");
            prect(g, x - 4 + w * 0.2 - 6, y, 6, 6, "#a07cff");
          }
          prect(g, x - 2, cam.y, 2, VIEW_H, "#ff4fd8");
        } else {
          prect(g, x - 120, cam.y, 120, VIEW_H, "rgba(40,0,20,0.75)");
          for (let i = 0; i < 9; i++) {
            const dy = cam.y + 14 + i * 30 + Math.sin(time * 3 + i) * 6;
            const img = S.droneAngry[Math.floor(time * 20 + i) % 2];
            g.drawImage(img, x - 18 - (i % 2) * 10, dy);
          }
          g.globalAlpha = 0.5 + Math.sin(time * 20) * 0.2;
          prect(g, x - 2, cam.y, 3, VIEW_H, "#ff3355");
          g.globalAlpha = 1;
        }
      } else if (name === "Helicopter") {
        g.drawImage(S.heli[Math.floor(time * 24) % 2], Math.round(h.x), Math.round(h.y));
        if (h.aim && (h.state === "aim" || h.state === "fire")) {
          const gun = h.gun;
          g.strokeStyle = h.stateTime > 0.6 || h.state === "fire" ? "#ff3355" : "rgba(255,51,85,0.5)";
          g.lineWidth = 1;
          g.setLineDash(h.state === "aim" && h.stateTime < 0.6 ? [4, 3] : []);
          g.beginPath();
          g.moveTo(gun.x, gun.y);
          const dx = h.aim.x - gun.x;
          const dy = h.aim.y - gun.y;
          g.lineTo(gun.x + dx * 3, gun.y + dy * 3);
          g.stroke();
          g.setLineDash([]);
        }
        // searchlight
        g.globalAlpha = 0.08;
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.moveTo(h.x + 40, h.y + 22);
        g.lineTo(h.x + 10, h.y + 260);
        g.lineTo(h.x + 90, h.y + 260);
        g.fill();
        g.globalAlpha = 1;
      } else if (name === "Debris") {
        for (const d of h.items) {
          if (d.warn > 0) {
            if (Math.floor(time * 12) % 2) {
              prect(g, d.x - 1, d.groundY - 2, 16, 2, "#ff3355");
              prect(g, d.x + 6, d.groundY - 10, 2, 5, "#ff3355");
            }
          } else {
            g.save();
            g.translate(Math.round(d.x + 7), Math.round(d.y + 7));
            g.rotate(Math.round(d.spin * 2) * (Math.PI / 4));
            g.drawImage(S.debris, -8, -8);
            g.restore();
          }
        }
      } else if (name === "RisingLava") {
        const y = Math.round(h.y);
        if (y > cam.y + VIEW_H) continue;
        g.globalAlpha = 0.25;
        prect(g, cam.x, y - 20, VIEW_W, 20, "#ff6a00");
        g.globalAlpha = 1;
        prect(g, cam.x, y, VIEW_W, cam.y + VIEW_H - y + 4, "#b02a00");
        for (let x = 0; x < VIEW_W; x += 2) {
          const wy = Math.round(Math.sin(time * 3 + (cam.x + x) * 0.15) * 2);
          prect(g, cam.x + x, y + wy, 2, 3, "#ffcc33");
          if (hash2(x, Math.floor(time * 4), 9) < 0.05) prect(g, cam.x + x, y + 8 + (x % 20), 2, 2, "#ff6a00");
        }
      }
    }
  }

  applyDistortion(g, cam) {
    // Snapshot the finished frame to the offscreen buffer first, then draw
    // the displaced strips FROM the buffer. Drawing the canvas onto itself
    // in overlapping strips (the old implementation) is a classic source of
    // browser-specific smearing; the buffer makes the result identical on
    // every engine. Strip offsets/math are unchanged.
    if (!this.distortBuf || this.distortBuf.width !== this.canvas.width || this.distortBuf.height !== this.canvas.height) {
      this.distortBuf = makeCanvas(this.canvas.width, this.canvas.height);
      this.distortBufCtx = ctx2d(this.distortBuf);
    }
    const buf = this.distortBufCtx;
    if (buf.clearRect) buf.clearRect(0, 0, this.distortBuf.width, this.distortBuf.height);
    buf.drawImage(this.canvas, 0, 0);
    const k = this.distort / 0.35;
    const cy = Math.round(this.distortY - cam.y);
    const band = 60;
    for (let y = Math.max(0, cy - band); y < Math.min(VIEW_H, cy + band); y += 2) {
      const off = Math.round(Math.sin((y - cy) * 0.25 + k * 20) * 4 * k * (1 - Math.abs(y - cy) / band));
      if (off) g.drawImage(this.distortBuf, 0, y, VIEW_W, 2, off, y, VIEW_W, 2);
    }
  }

  drawScreenFx(g, scene, time) {
    // Reduced-flash (Fix Pass 10): the three full-screen flash/strobe
    // sites below — the boss screen-warning border, the low-HP vignette
    // pulse and the scene.flash overlay — render steady and faint
    // instead of strobing/pulsing/full-strength while this.reducedFx.
    // boss screen warnings (gravity flips)
    if (scene.boss) {
      for (const w of scene.boss.warnings)
        if (w.kind === "screen") {
          g.globalAlpha = this.reducedFx ? 0.15 + w.strength * 0.15 : 0.15 + w.strength * 0.35 * (Math.floor(time * 12) % 2 ? 1 : 0.5);
          g.fillStyle = w.color;
          g.fillRect(0, 0, VIEW_W, 6);
          g.fillRect(0, VIEW_H - 6, VIEW_W, 6);
          g.fillRect(0, 0, 6, VIEW_H);
          g.fillRect(VIEW_W - 6, 0, 6, VIEW_H);
          g.globalAlpha = 1;
          drawText(g, "GRAVITY SHIFT", VIEW_W / 2, 40, { color: "#c9a7ff", align: "center" });
        }
    }
    // low HP vignette
    const p = scene.player;
    if (!p.dead && p.hp === 1) {
      g.globalAlpha = this.reducedFx ? 0.12 : 0.12 + Math.sin(time * 5) * 0.06;
      g.fillStyle = "#ff2050";
      g.fillRect(0, 0, VIEW_W, 3);
      g.fillRect(0, VIEW_H - 3, VIEW_W, 3);
      g.globalAlpha = 1;
    }
    if (scene.flash) {
      g.globalAlpha = Math.max(0, scene.flash.time / scene.flash.max) * (this.reducedFx ? 0.15 : 0.6);
      g.fillStyle = scene.flash.color;
      g.fillRect(0, 0, VIEW_W, VIEW_H);
      g.globalAlpha = 1;
    }
    if (scene.phase === "dying") {
      g.globalAlpha = Math.min(0.85, scene.phaseTime * 0.7);
      g.fillStyle = "#07040f";
      g.fillRect(0, 0, VIEW_W, VIEW_H);
      g.globalAlpha = 1;
    }
    // Boss phase-change letterbox (Evolution Pass 4, §6.1): bars ease in,
    // hold, and ease out over scene.bossCine's lifetime while the boss
    // name and new phase flash at centre screen. Pure overlay — the sim
    // never pauses for it. Under reduced-flash the bars and text render
    // at damped alpha instead of full strength, like the flash sites
    // above.
    if (scene.bossCine) {
      const c = scene.bossCine;
      const t = c.time / c.max;
      const k = Math.min(1, t / 0.18, (1 - t) / 0.25);
      if (k > 0) {
        const barH = Math.round(CINE.letterboxH * k);
        g.globalAlpha = this.reducedFx ? 0.5 : 0.92;
        g.fillStyle = "#07040f";
        g.fillRect(0, 0, VIEW_W, barH);
        g.fillRect(0, VIEW_H - barH, VIEW_W, barH);
        g.globalAlpha = (this.reducedFx ? 0.55 : 1) * Math.min(1, k * 1.6);
        drawText(g, c.name, VIEW_W / 2, VIEW_H / 2 - 16, { align: "center", color: "#ff4fd8" });
        drawText(g, `PHASE ${c.phase}`, VIEW_W / 2, VIEW_H / 2 - 4, { align: "center", color: "#f4f1ff", scale: 2 });
        g.globalAlpha = 1;
      }
    }
    // scanlines
    if (this.quality === "high") {
      g.fillStyle = "rgba(0,0,0,0.08)";
      for (let y = 0; y < VIEW_H; y += 3) g.fillRect(0, y, VIEW_W, 1);
    }
  }

  /* ------------------------------------------------------------------ HUD */
  drawHud(g, scene, time) {
    const p = scene.player;
    const S = this.sprites;
    // The HUD shares one context with the whole world pass, and several world
    // effects (gravity distortion, hazard flicker, boss warnings, searchlights)
    // set globalAlpha / composite state on it. The HUD must always show true
    // state, so isolate it: draw at full opacity with the default composite op
    // regardless of whatever state the world pass left behind — otherwise a
    // full heart could be painted dimmed and read as an empty one.
    g.save();
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    // hearts
    for (let i = 0; i < p.maxHp; i++) g.drawImage(i < p.hp ? S.heart : S.heartEmpty, 8 + i * 9, 8);
    // energy bar
    prect(g, 8, 17, 62, 5, "#07040f");
    prect(g, 9, 18, 60, 3, "#14243a");
    const ew = Math.round((60 * p.energy) / p.maxEnergy);
    // HUD accent colours come from the equipped Cache theme (Pass 5, §5.1).
    const HT = this.hudTheme;
    prect(g, 9, 18, ew, 3, p.energy >= 20 ? HT.energy : HT.energyLow);
    for (let i = 1; i < 5; i++) prect(g, 9 + i * 12, 18, 1, 3, "#07040f");
    // Charged-shot meter (Evolution Pass 3, §2.3): fills while the shot
    // button is held; the bolt fires automatically at full.
    if (p.charging && p.chargeTimer > 0) {
      const cw = Math.round((60 * p.chargeTimer) / PLAYER.chargeTime);
      prect(g, 9, 23, 60, 2, "#14243a");
      prect(g, 9, 23, cw, 2, p.chargeTimer >= PLAYER.chargeTime * 0.9 ? HT.dash : HT.energy);
    }
    // Kill energy refund (Evolution Pass 3, §2.4): "+10" floats by the bar
    // so the player learns kills pay for the next shot.
    if (scene.energyRefund) {
      g.globalAlpha = Math.min(1, scene.energyRefund.time / 0.9);
      drawText(g, `+${scene.energyRefund.amount}`, 76, 8, { color: HT.text });
      g.globalAlpha = 1;
    }
    // dash cooldown + gravity indicator
    let ix = 74;
    if (p.has("dash")) {
      const ready = p.dashCooldown <= 0;
      prect(g, ix, 16, 7, 7, "#07040f");
      prect(g, ix + 1, 17, 5, 5, ready ? HT.dash : "#4a2040");
      ix += 9;
    }
    if (p.has("gravity")) {
      prect(g, ix, 16, 7, 7, "#07040f");
      const c = HT.grav;
      if (p.gravDir > 0) {
        prect(g, ix + 3, 17, 1, 4, c);
        prect(g, ix + 1, 19, 5, 1, c);
        prect(g, ix + 2, 20, 3, 1, c);
      } else {
        prect(g, ix + 3, 18, 1, 4, c);
        prect(g, ix + 1, 19, 5, 1, c);
        prect(g, ix + 2, 18, 3, 1, c);
      }
    }

    if (scene.endless) {
      const E = scene.endless;
      // Daily-seed tag (Pass 6, §7.4): a daily run says so on the HUD.
      if (scene.dailySeed) drawText(g, `DAILY ${scene.dailySeed}`, VIEW_W / 2, 8, { align: "center", color: "#ffcc33" });
      // With the touch controls visible, the stack's right anchor moves
      // left of the pause button (x430-474, top edge y34): at scale 2 the
      // multiplier's glyphs reach y42 and used to sit behind it (R4-5).
      // Desktop (no touch HUD) keeps the original VIEW_W - 8 anchor.
      const stackX = this.touchHud ? VIEW_W - 56 : VIEW_W - 8;
      drawText(g, `${Math.round(E.score)}`, stackX, 8, { align: "right", color: "#ffffff" });
      drawText(g, `${E.best}M`, stackX, 18, { align: "right", color: "#55ffff" });
      const mc = ["#f4f1ff", "#f4f1ff", "#55ffff", "#ff4fd8", "#ffcc33", "#ff3355"][E.multiplier];
      drawText(g, `X${E.multiplier}`, stackX, 28, { align: "right", color: mc, scale: E.multiplier >= 3 ? 2 : 1 });
    } else {
      g.drawImage(S.crystal, VIEW_W - 70, 7);
      drawText(g, `${scene.stats.crystals}/${scene.stats.crystalsTotal}`, VIEW_W - 60, 8, { color: HT.text });
      if (scene.chips.length) {
        g.drawImage(S.chip, VIEW_W - 71, 17);
        drawText(g, `${scene.stats.chips.length}/${scene.chips.length}`, VIEW_W - 60, 19, { color: "#ffcc33" });
      }
      // With the touch controls visible, the bottom corners belong to the
      // D-pad and JUMP clusters (see style.css), which used to cover this
      // footer text. It then moves to the free strip under the top HUD rows
      // (glyphs y27-33: below the hearts/energy/icons, above the pause
      // button's top edge at y34, clear of every touch button).
      const footY = this.touchHud ? 27 : VIEW_H - 14;
      drawText(g, formatTime(scene.stats.time), VIEW_W - 8, footY, { align: "right", color: "#9aa0b5" });
      // R4-5: the name is lifted one palette step to the timer's muted
      // tone — at #6b6f82 it read as a watermark, not as text.
      drawText(g, `${scene.def.id} ${scene.def.name}`, 8, footY, { color: "#9aa0b5" });
      // Mode race lines (Pass 6, §7): one centred line under the top HUD —
      // the trial's live delta against its target (green ahead, red
      // behind), or the rush's fight counter and running total. On boss
      // levels it drops below the boss bar (and the Core's node counter).
      const modeY = scene.boss ? 44 : 38;
      if (scene.trial) {
        const d = trialDelta(scene.stats.time, scene.trial.target);
        drawText(g, `TARGET ${formatTime(scene.trial.target)}  ${formatDelta(d)}`, VIEW_W / 2, modeY, { align: "center", color: d <= 0 ? "#5fff8a" : "#ff5577" });
      } else if (scene.rush) {
        drawText(g, `BOSS RUSH ${scene.rush.index + 1}/${RUSH_LEVELS.length}  ${formatTime(scene.rush.carried + scene.stats.time)}`, VIEW_W / 2, modeY, { align: "center", color: "#ffcc33" });
      } else if (scene.practice) {
        // Boss Training (Round 3, Slice R3-3): the fight's name and the
        // best time to beat — the footer already carries the live clock.
        drawText(g, scene.practice.best ? `BOSS TRAINING  BEST ${formatTime(scene.practice.best)}` : "BOSS TRAINING", VIEW_W / 2, modeY, { align: "center", color: "#ffcc33" });
      } else if (scene.echo) {
        // ECHO TRIALS (Round 3, Slice R3-6): the trial's name and the
        // best time to beat — the footer already carries the live clock.
        drawText(g, scene.echo.best ? `ECHO TRIAL  BEST ${formatTime(scene.echo.best)}` : "ECHO TRIAL", VIEW_W / 2, modeY, { align: "center", color: "#ffcc33" });
      }
    }

    // boss bar
    const b = scene.boss;
    if (b && !b.defeated && scene.bossActive) {
      const w = 220;
      const x = (VIEW_W - w) / 2;
      const y = 26;
      drawText(g, b.name, VIEW_W / 2, y - 10, { align: "center", color: "#ff4fd8" });
      prect(g, x - 1, y - 1, w + 2, 7, "#07040f");
      prect(g, x, y, w, 5, "#2a0b1b");
      const hw = Math.round((w * b.hp) / b.maxHp);
      prect(g, x, y, hw, 5, b.vulnerable ? "#ffffff" : "#ff3355");
      prect(g, x, y, hw, 1, "#ff8aa0");
      // Phase pips (Evolution Pass 4, §6.2): bright ticks at the 2/3 and
      // 1/3 thresholds, standing proud of the bar so the breaks read at a
      // glance. A spent threshold dims; the next one pulses yellow once
      // the boss is close to it (steady under reduced-flash, like the
      // other strobing sites in drawScreenFx).
      for (const pip of bossPhasePips(b.hp, b.maxHp)) {
        const px = x + Math.round(w * pip.ratio);
        const warn = pip.next && pip.close && (this.reducedFx || Math.floor(time * 4) % 2 === 0);
        prect(g, px - 1, y - 2, 3, 9, "#07040f");
        prect(g, px, y - 1, 1, 7, pip.passed ? "#5a2b45" : warn ? "#ffcc33" : "#f4f1ff");
      }
      for (let i = 0; i < 3; i++) prect(g, x + w + 5 + i * 5, y, 3, 5, i < b.phase ? "#ff4fd8" : "#3a2440");
      if (b instanceof CoreBoss && b.nodesAlive > 0 && b.state !== "exposed") drawText(g, `NODES ${b.nodesAlive}`, VIEW_W / 2, y + 9, { align: "center", color: "#55ffff" });
    }
    if (scene.exitLocked && b?.defeated === false && scene.level.exit && Math.abs(p.cx - scene.level.exit.x) < 60) drawText(g, "LOCKED", scene.level.exit.x - this.cam.x + 8, scene.level.exit.y - this.cam.y - 10, { align: "center", color: "#ff3355" });

    // terminal text (key names follow the player's bindings, §9.2)
    if (scene.terminal && scene.phase === "play") {
      const lines = wrap(swapKeyNames(scene.terminal.text, this.bindings || DEFAULT_BINDINGS), 62);
      const h = lines.length * 10 + 10;
      // Same touch-overlap problem as the footer: at the bottom of the stage
      // this box sits behind the D-pad / GRAV buttons. With touch controls
      // visible it instead ends at y=148, just above the highest touch
      // button (HOOK, top edge y150), so ECHO's hints stay readable.
      const y = this.touchHud ? 148 - h : VIEW_H - h - 24;
      prect(g, 20, y, VIEW_W - 40, h, "rgba(7,4,15,0.88)");
      prect(g, 20, y, VIEW_W - 40, 1, "#55ffff");
      prect(g, 20, y + h - 1, VIEW_W - 40, 1, "#55ffff");
      lines.forEach((l, i) => drawText(g, l, 28, y + 6 + i * 10, { color: i === 0 && l.includes(":") ? "#ffffff" : "#bfefff" }));
    }

    // toasts — on boss levels a mode race line (trial/rush/practice/echo)
    // sits at y44 with glyphs to y51, so the stack starts below it (y52)
    // instead of its usual y46, keeping the same 1px clearance the
    // non-boss pairing (line to y45, stack at y46) has (R4-5).
    const bossModeLine = !scene.endless && scene.boss && (scene.trial || scene.rush || scene.practice || scene.echo);
    const toastY = bossModeLine ? 52 : 46;
    this.toasts.forEach((t, i) => {
      const a = Math.min(1, t.time * 3, (t.max - t.time) * 6);
      g.globalAlpha = a;
      const w = textWidth(t.text) + 16;
      prect(g, (VIEW_W - w) / 2, toastY + i * 14, w, 12, "rgba(7,4,15,0.85)");
      drawText(g, t.text, VIEW_W / 2, toastY + 2 + i * 14, { align: "center", color: "#ffcc33" });
      g.globalAlpha = 1;
    });

    // big banner (upgrades, boss defeated)
    if (this.banner) {
      const bn = this.banner;
      const a = Math.min(1, bn.time * 2, (bn.max - bn.time) * 4);
      g.globalAlpha = a;
      prect(g, 0, 96, VIEW_W, 50, "rgba(7,4,15,0.8)");
      prect(g, 0, 96, VIEW_W, 1, "#55ffff");
      prect(g, 0, 145, VIEW_W, 1, "#55ffff");
      drawText(g, bn.title, VIEW_W / 2, 104, { align: "center", color: "#55ffff", scale: 2 });
      if (bn.sub) drawText(g, bn.sub, VIEW_W / 2, 126, { align: "center", color: "#f4f1ff" });
      g.globalAlpha = 1;
    }
    g.restore();
  }
}

export function formatTime(s) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s * 100) % 100);
  return `${m}:${String(sec).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export { ABILITY_LABEL, PHYS };
