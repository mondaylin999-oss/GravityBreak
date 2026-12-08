import { VIEW_H } from "../config.js";
import { makeCanvas, ctx2d, prect, hash2, pline } from "./canvas.js";

/*
 * Per-world visual themes: procedurally painted parallax layers and tile textures.
 * Theme ids follow world numbers (1..6); 0 is Endless (a night skyline remix).
 */

export const THEMES = {
  0: { name: "endless", sky: ["#090418", "#2b0f3f", "#5a1550"], tile: ["#2c2a45", "#3d3a5e", "#1c1a2e"], edge: "#ff4fd8", accent: "#55ffff", fog: "#ff4fd8" },
  1: { name: "city", sky: ["#070616", "#1b0f3a", "#4a1d5c"], tile: ["#2a2c46", "#3b3e62", "#1a1b2e"], edge: "#55ffff", accent: "#ff4fd8", fog: "#7a2a8a" },
  2: { name: "lab", sky: ["#04101a", "#0a2433", "#0f3a4a"], tile: ["#36485a", "#4f6a80", "#202c38"], edge: "#55ffff", accent: "#a07cff", fog: "#1c5a6a" },
  3: { name: "collapse", sky: ["#14040a", "#3a0d18", "#8a2a1a"], tile: ["#3e3434", "#5a4a48", "#241d1e"], edge: "#ffb347", accent: "#ff3355", fog: "#a0401a" },
  4: { name: "inferno", sky: ["#100204", "#3a0806", "#a02a06"], tile: ["#3a2420", "#56342a", "#1e1210"], edge: "#ff6a00", accent: "#ffcc33", fog: "#ff4400" },
  5: { name: "core", sky: ["#020108", "#120a2c", "#2a0f4a"], tile: ["#1e1838", "#2e2556", "#100c20"], edge: "#a07cff", accent: "#ff4fd8", fog: "#6a2aa0" },
  6: { name: "scar", sky: ["#0b0616", "#33183f", "#8a5a2a"], tile: ["#3b3549", "#574e6e", "#262033"], edge: "#ffd76a", accent: "#ffe9a8", fog: "#c78a3a" },
};

const LAYER_W = 512;

function gradient(g, w, h, stops) {
  const gr = g.createLinearGradient(0, 0, 0, h);
  stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c));
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
}

function skyline(g, seed, baseY, minH, maxH, color, windowColors, density = 0.3) {
  let x = 0;
  let i = 0;
  while (x < LAYER_W) {
    const w = 18 + Math.floor(hash2(i, 1, seed) * 34);
    const h = minH + Math.floor(hash2(i, 2, seed) * (maxH - minH));
    const top = baseY - h;
    prect(g, x, top, w, VIEW_H - top, color);
    // antenna / roof details
    if (hash2(i, 3, seed) < 0.35) prect(g, x + Math.floor(w / 2), top - 8, 1, 8, color);
    if (hash2(i, 4, seed) < 0.3) prect(g, x + 2, top - 3, w - 4, 3, color);
    if (windowColors)
      for (let wy = top + 4; wy < VIEW_H - 4; wy += 5)
        for (let wx = x + 3; wx < x + w - 3; wx += 4)
          if (hash2(wx, wy, seed) < density) prect(g, wx, wy, 2, 2, windowColors[Math.floor(hash2(wx, wy, seed + 9) * windowColors.length)]);
    x += w + Math.floor(hash2(i, 5, seed) * 6);
    i++;
  }
}

/**
 * Per-level backdrop seed (Round 3, Slice R3-5): a stable FNV-1a hash of
 * the level id ("1-1", "2-3", ...). Two levels of one world share the
 * palette but get different skyline silhouettes, fog-band heights and
 * weather densities from this seed. "endless" (and any falsy id) means
 * the plain theme backdrop — Endless and the world map never seed.
 */
export function levelSeed(levelId) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < levelId.length; i++) {
    h ^= levelId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Builds the parallax backdrop for a world theme. With a level id the
 * backdrop is varied deterministically for that level (same id always
 * paints the same backdrop); without one it is the plain theme
 * backdrop, byte-identical to before this slice.
 */
export function buildBackground(themeId, levelId) {
  const T = THEMES[themeId] || THEMES[1];
  const seeded = typeof levelId === "string" && levelId.length > 0 && levelId !== "endless";
  const ls = seeded ? levelSeed(levelId) : 0;
  // Hash-seed shifter: the unseeded path passes the historic constants
  // through untouched, so the plain backdrop is pixel-identical.
  const S = (base) => (seeded ? base + ls : base);
  const sky = makeCanvas(LAYER_W, VIEW_H);
  const gs = ctx2d(sky);
  gradient(gs, LAYER_W, VIEW_H, T.sky);
  const layers = [];
  const far = makeCanvas(LAYER_W, VIEW_H);
  const mid = makeCanvas(LAYER_W, VIEW_H);
  const near = makeCanvas(LAYER_W, VIEW_H);
  const gf = ctx2d(far);
  const gm = ctx2d(mid);
  const gn = ctx2d(near);
  const name = T.name;

  // stars
  if (name !== "inferno" && name !== "lab")
    for (let i = 0; i < 90; i++) {
      const x = Math.floor(hash2(i, 0, 7) * LAYER_W);
      const y = Math.floor(hash2(i, 1, 7) * VIEW_H * 0.6);
      prect(gs, x, y, 1, 1, hash2(i, 2, 7) < 0.2 ? "#ffffff" : "#8a7ab8");
    }

  if (name === "city" || name === "endless") {
    // big moon + distant towers + neon mid-rise + near rooftops with signs
    for (let y = -20; y < 20; y++)
      for (let x = -20; x < 20; x++) if (x * x + y * y < 380) prect(gs, 380 + x, 52 + y, 1, 1, x * x + y * y < 250 ? "#f6d8ff" : "#d6a8e8");
    skyline(gf, S(11), VIEW_H, 60, 150, "#1a1236", ["#3a2a6a"], 0.18);
    skyline(gm, S(23), VIEW_H, 40, 120, "#120c26", ["#ff4fd8", "#55ffff", "#ffcc33", "#3a2a6a"], 0.12);
    skyline(gn, S(37), VIEW_H + 10, 20, 70, "#0a0716", null);
    for (let i = 0; i < 6; i++) {
      const x = Math.floor(hash2(i, 9, S(37)) * (LAYER_W - 30));
      const y = VIEW_H - 40 - Math.floor(hash2(i, 8, S(37)) * 50);
      // distant neon signs: dim, vertical, clearly part of the backdrop (not platforms)
      const c = ["#7a2a6e", "#2a6f7a", "#7a6a2a"][i % 3];
      prect(gn, x, y, 6, 22, "#07040f");
      prect(gn, x + 1, y + 1, 4, 20, c);
      for (let k = 0; k < 4; k++) prect(gn, x + 2, y + 3 + k * 5, 2, 3, "#07040f");
    }
  } else if (name === "lab") {
    // circuitry walls, tanks, pipes
    for (let i = 0; i < 40; i++) {
      const x = Math.floor(hash2(i, 0, S(3)) * LAYER_W);
      pline(gf, x, 0, x, VIEW_H, "#0c2a38", 2);
      const y = Math.floor(hash2(i, 1, S(3)) * VIEW_H);
      pline(gf, 0, y, LAYER_W, y, "#0b2532", 1);
    }
    for (let i = 0; i < 7; i++) {
      const x = 20 + i * 72;
      prect(gm, x, 70, 34, 160, "#0e3242");
      prect(gm, x + 3, 80, 28, 140, "#11505e");
      // tank liquid level varies per level; unseeded it is the historic (i % 3) step
      const liquidY = seeded ? 90 + Math.floor(hash2(i, 2, ls) * 40) : 90 + (i % 3) * 20;
      prect(gm, x + 6, liquidY, 22, 110, "#1f8a8a");
      for (let b = 0; b < 6; b++) prect(gm, x + 10 + (b % 3) * 6, 120 + b * 15, 2, 2, "#8affff");
      prect(gm, x - 2, 64, 38, 8, "#0a2430");
      prect(gm, x - 2, 228, 38, 8, "#0a2430");
    }
    for (let i = 0; i < 5; i++) {
      const y = 30 + i * 50 + (seeded ? Math.floor(hash2(i, 7, ls) * 8) : 0);
      prect(gn, 0, y, LAYER_W, 4, "#081a22");
      prect(gn, 0, y + 1, LAYER_W, 1, "#14404e");
    }
  } else if (name === "collapse") {
    for (let y = -26; y < 26; y++)
      for (let x = -26; x < 26; x++) if (x * x + y * y < 650) prect(gs, 120 + x, 70 + y, 1, 1, "#ff8a3a");
    skyline(gf, S(51), VIEW_H, 70, 170, "#2a0d14", ["#ff8a3a"], 0.05);
    // broken, leaning towers
    for (let i = 0; i < 6; i++) {
      const x = 30 + i * 85;
      const h = 90 + Math.floor(hash2(i, 0, S(61)) * 90);
      for (let y = 0; y < h; y++) prect(gm, x + Math.floor((y / h) * (i % 2 ? 10 : -10)), VIEW_H - y, 28, 1, "#1a080c");
      for (let k = 0; k < 4; k++) prect(gm, x + 4 + k * 6, VIEW_H - h + 4, 3, 6, "#1a080c");
    }
    for (let i = 0; i < 12; i++) prect(gn, Math.floor(hash2(i, 1, S(71)) * LAYER_W), VIEW_H - 18 - Math.floor(hash2(i, 2, S(71)) * 20), 30, 40, "#0d0406");
  } else if (name === "inferno") {
    // furnace walls, chains, glowing vents
    for (let i = 0; i < 9; i++) {
      const x = i * 60;
      prect(gf, x, 0, 40, VIEW_H, "#250605");
      for (let y = 20; y < VIEW_H; y += 40) prect(gf, x + 8, y, 24, 10, "#5a1406");
    }
    for (let i = 0; i < 8; i++) {
      const x = 30 + i * 64 + (seeded ? Math.floor(hash2(i, 3, ls) * 8) : 0);
      // chain drop length varies per level; unseeded it is the historic (i % 3) step
      const drop = seeded ? 120 + Math.floor(hash2(i, 4, ls) * 60) : 120 + (i % 3) * 30;
      for (let y = 0; y < drop; y += 4) prect(gm, x + (y % 8 ? 0 : 1), y, 2, 3, "#3a1208");
      prect(gm, x - 6, drop, 14, 8, "#3a1208");
    }
    for (let x = 0; x < LAYER_W; x++) {
      const h = 18 + Math.sin(x * 0.07) * 6 + Math.sin(x * 0.23) * 3 + (seeded ? ls % 7 : 0);
      prect(gn, x, VIEW_H - h, 1, h, "#1c0503");
    }
  } else if (name === "scar") {
    // a low pale sun over a broken ridge; gold shards still drifting
    // where the Core's disc used to turn
    for (let y = -30; y < 30; y++)
      for (let x = -30; x < 30; x++) if (x * x + y * y < 850) prect(gs, 356 + x, 96 + y, 1, 1, x * x + y * y < 500 ? "#ffe9a8" : "#c78a3a");
    skyline(gf, S(91), VIEW_H, 50, 120, "#241430", ["#ffd76a"], 0.1);
    for (let i = 0; i < 16; i++) {
      const x = Math.floor(hash2(i, 0, S(93)) * LAYER_W);
      const y = Math.floor(hash2(i, 1, S(93)) * VIEW_H * 0.7);
      const s = 3 + Math.floor(hash2(i, 2, S(93)) * 8);
      for (let k = 0; k < s; k++) prect(i % 2 ? gf : gm, x - k / 2, y + k, k + 1, 1, i % 2 ? "#3a2440" : "#57402a");
    }
    for (let x = 0; x < LAYER_W; x++) {
      const h = 14 + Math.sin(x * 0.05) * 5 + Math.sin(x * 0.19) * 3 + (seeded ? ls % 5 : 0);
      prect(gn, x, VIEW_H - h, 1, h, "#170d20");
    }
  } else if (name === "core") {
    // accretion rings painted on the sky; floating shards
    for (let r = 160; r > 30; r -= 3) {
      for (let a = 0; a < Math.PI * 2; a += 0.01) {
        const x = 256 + Math.cos(a) * r * 1.6;
        const y = 135 + Math.sin(a) * r * 0.35;
        if (hash2(Math.floor(a * 100), r, S(5)) < 0.12) prect(gs, x, y, 1, 1, r % 9 === 0 ? "#ff4fd8" : "#5a2a9a");
      }
    }
    for (let i = 0; i < 18; i++) {
      const x = Math.floor(hash2(i, 0, S(81)) * LAYER_W);
      const y = Math.floor(hash2(i, 1, S(81)) * VIEW_H);
      const s = 4 + Math.floor(hash2(i, 2, S(81)) * 10);
      for (let k = 0; k < s; k++) prect(i % 2 ? gf : gm, x - k / 2, y + k, k + 1, 1, i % 2 ? "#1a1236" : "#2a1b4d");
    }
  }
  layers.push({ canvas: far, k: 0.12 }, { canvas: mid, k: 0.3 }, { canvas: near, k: 0.55 });
  // Per-level atmosphere (seeded only): a fog band in the theme's fog
  // colour at a level-specific height, and a level-specific ambient
  // weather density for the particle weather. The plain backdrop
  // carries neither — null keeps the menu / world-map / Endless path
  // exactly as before, and the lab's scanline has no particle count
  // to vary, so its weatherCount stays null even when seeded.
  const fogBand = seeded
    ? { y: Math.floor(VIEW_H * (0.3 + hash2(ls, 0, 0) * 0.35)), h: 16 + Math.floor(hash2(ls, 1, 0) * 32) }
    : null;
  const weatherCount = !seeded
    ? null
    : name === "city" || name === "endless"
      ? 44 + Math.floor(hash2(ls, 2, 0) * 32)
      : name === "inferno" || name === "collapse" || name === "core" || name === "scar"
        ? 30 + Math.floor(hash2(ls, 3, 0) * 24)
        : null;
  return { sky, layers, theme: T, fogBand, weatherCount };
}

/** 16x16 base textures (4 variants) for solid ground in a theme. */
export function buildTiles(themeId) {
  const T = THEMES[themeId] || THEMES[1];
  const [base, hi, lo] = T.tile;
  const variants = [];
  for (let v = 0; v < 4; v++) {
    const c = makeCanvas(16, 16);
    const g = ctx2d(c);
    prect(g, 0, 0, 16, 16, base);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const n = hash2(x, y, v + themeId * 10);
        if (n < 0.08) prect(g, x, y, 1, 1, lo);
        else if (n > 0.95) prect(g, x, y, 1, 1, hi);
      }
    switch (T.name) {
      case "lab":
        prect(g, 0, 0, 16, 1, hi);
        prect(g, 0, 15, 16, 1, lo);
        prect(g, 0, 0, 1, 16, hi);
        prect(g, 15, 0, 1, 16, lo);
        prect(g, 2, 2, 1, 1, "#9ab8cc");
        prect(g, 13, 2, 1, 1, "#9ab8cc");
        prect(g, 2, 13, 1, 1, "#9ab8cc");
        prect(g, 13, 13, 1, 1, "#9ab8cc");
        if (v === 1) prect(g, 4, 7, 8, 2, "#1d6b7a");
        break;
      case "inferno":
        if (v % 2 === 0) pline(g, 2, 3 + v, 13, 11, "#ff6a00");
        if (v === 3) pline(g, 4, 14, 9, 6, "#a02a06");
        break;
      case "collapse":
        pline(g, 1, 1 + v * 3, 8 + v, 9, lo);
        prect(g, 0, 7, 16, 1, lo);
        break;
      case "core":
        if (v < 2) pline(g, 3, 13, 12, 2 + v * 4, "#5a2a9a");
        break;
      case "scar":
        if (v % 2 === 0) pline(g, 2, 12, 13, 4 + v, "#c78a3a");
        if (v === 3) prect(g, 6, 6, 3, 2, "#ffd76a");
        break;
      default:
        prect(g, 0, 7, 16, 1, lo);
        prect(g, 7, 0, 1, 7, lo);
        prect(g, 3, 8, 1, 8, lo);
        if (v === 2) prect(g, 10, 10, 3, 2, T.accent);
    }
    variants.push(c);
  }
  return { variants, theme: T };
}
