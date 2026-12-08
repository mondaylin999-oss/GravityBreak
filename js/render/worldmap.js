import { VIEW_W, VIEW_H } from "../config.js";
import { makeCanvas, ctx2d, prect, hash2, pline } from "./canvas.js";
import { drawText } from "./font.js";

/*
 * Story world map: a hand-laid pixel-art overworld with the 18 levels as nodes on a winding path
 * through the six regions. The static terrain is painted once; nodes, path glow, Kai and labels are
 * drawn every frame. Node positions are in canvas pixels (480x270), shared with the DOM hit areas.
 */

export const MAP_NODES = {
  "1-1": { x: 14, y: 206 },
  "1-2": { x: 40, y: 168 },
  "1-3": { x: 66, y: 132 },
  "2-1": { x: 94, y: 160 },
  "2-2": { x: 120, y: 204 },
  "2-3": { x: 146, y: 166 },
  "3-1": { x: 174, y: 124 },
  "3-2": { x: 200, y: 90 },
  "3-3": { x: 226, y: 118 },
  "4-1": { x: 254, y: 160 },
  "4-2": { x: 280, y: 206 },
  "4-3": { x: 306, y: 172 },
  "5-1": { x: 334, y: 128 },
  "5-2": { x: 360, y: 88 },
  "5-3": { x: 386, y: 120 },
  "6-1": { x: 414, y: 164 },
  "6-2": { x: 440, y: 120 },
  "6-3": { x: 466, y: 152 },
};

export const REGIONS = [
  { world: 1, x0: 0, x1: 80, name: "NEON CITY", ground: "#1a1236", hi: "#2a1d55", accent: "#ff4fd8" },
  { world: 2, x0: 80, x1: 160, name: "GRAVITY LAB", ground: "#0b2532", hi: "#11404e", accent: "#55ffff" },
  { world: 3, x0: 160, x1: 240, name: "COLLAPSE", ground: "#2a0d14", hi: "#4a1a1e", accent: "#ffb347" },
  { world: 4, x0: 240, x1: 320, name: "INFERNO", ground: "#2a0806", hi: "#4a120a", accent: "#ff6a00" },
  { world: 5, x0: 320, x1: 400, name: "SINGULARITY", ground: "#120a2c", hi: "#22164a", accent: "#a07cff" },
  { world: 6, x0: 400, x1: 480, name: "THE SCAR", ground: "#2a1f14", hi: "#4a3418", accent: "#ffd76a" },
];

const ORDER = Object.keys(MAP_NODES);

function paintTerrain() {
  const c = makeCanvas(VIEW_W, VIEW_H);
  const g = ctx2d(c);
  prect(g, 0, 0, VIEW_W, VIEW_H, "#07040f");
  // stars
  for (let i = 0; i < 120; i++) prect(g, Math.floor(hash2(i, 1, 41) * VIEW_W), Math.floor(hash2(i, 2, 41) * 60), 1, 1, hash2(i, 3, 41) < 0.2 ? "#ffffff" : "#5a4a8a");
  // land mass with a ragged coastline per region
  for (const r of REGIONS) {
    for (let x = r.x0; x < r.x1; x++) {
      const top = 62 + Math.round(Math.sin(x * 0.09 + r.world) * 6 + hash2(x, 0, r.world) * 4);
      const bot = 252 - Math.round(Math.sin(x * 0.07 + r.world * 2) * 5 + hash2(x, 1, r.world) * 3);
      prect(g, x, top, 1, bot - top, r.ground);
      prect(g, x, top, 1, 2, r.hi);
      prect(g, x, bot - 1, 1, 2, "#03020a");
    }
    // region border haze
    for (let y = 70; y < 248; y += 3) prect(g, r.x0, y, 1, 1, r.accent + "55");
  }
  const rng = (i, s) => hash2(i, s, 99);
  // 1: city blocks with lit windows
  for (let i = 0; i < 26; i++) {
    const x = 4 + Math.floor(rng(i, 1) * 68);
    const y = 80 + Math.floor(rng(i, 2) * 150);
    const w = 6 + Math.floor(rng(i, 3) * 7);
    const h = 8 + Math.floor(rng(i, 4) * 14);
    prect(g, x, y - h, w, h, "#0d0820");
    prect(g, x, y - h, w, 1, "#3a2a6a");
    for (let wy = y - h + 2; wy < y - 1; wy += 3) for (let wx = x + 1; wx < x + w - 1; wx += 2) if (rng(wx, wy) < 0.35) prect(g, wx, wy, 1, 1, ["#ff4fd8", "#55ffff", "#ffcc33"][(wx + wy) % 3]);
  }
  // 2: lab grid, tanks
  for (let x = 84; x < 158; x += 8) for (let y = 74; y < 246; y += 2) prect(g, x, y, 1, 1, "#0f3442");
  for (let y = 76; y < 246; y += 8) for (let x = 82; x < 158; x += 2) prect(g, x, y, 1, 1, "#0f3442");
  for (let i = 0; i < 6; i++) {
    const x = 86 + i * 12;
    const y = 96 + (i % 2) * 110;
    prect(g, x, y, 7, 14, "#0e3242");
    prect(g, x + 1, y + 3, 5, 10, "#1f8a8a");
    prect(g, x + 2, y + 5, 1, 2, "#8affff");
  }
  // 3: broken towers and rubble
  for (let i = 0; i < 14; i++) {
    const x = 164 + Math.floor(rng(i, 5) * 68);
    const y = 90 + Math.floor(rng(i, 6) * 150);
    const h = 8 + Math.floor(rng(i, 7) * 16);
    for (let k = 0; k < h; k++) prect(g, x + Math.round((k / h) * (i % 2 ? 3 : -3)), y - k, 5, 1, "#170609");
    prect(g, x - 2, y, 9, 2, "#3a1418");
  }
  // 4: lava river
  for (let x = 244; x < 318; x++) {
    const y = 120 + Math.round(Math.sin(x * 0.12) * 14 + Math.sin(x * 0.05) * 20);
    prect(g, x, y, 1, 5, "#b02a00");
    prect(g, x, y + 1, 1, 2, "#ff6a00");
    if (x % 5 === 0) prect(g, x, y + 2, 1, 1, "#ffcc33");
  }
  for (let i = 0; i < 18; i++) prect(g, 244 + Math.floor(rng(i, 8) * 68), 80 + Math.floor(rng(i, 9) * 160), 2, 2, "#5a1406");
  // 5: accretion disc
  for (let a = 0; a < Math.PI * 2; a += 0.01)
    for (const r of [13, 19, 25]) {
      const x = 360 + Math.cos(a) * r * 1.3;
      const y = 170 + Math.sin(a) * r * 0.5;
      if (hash2(Math.floor(a * 90), r, 7) < 0.5) prect(g, x, y, 1, 1, r === 13 ? "#ff4fd8" : "#5a2a9a");
    }
  for (let r = 7; r > 0; r--) {
    g.fillStyle = r > 4 ? "#2a0f4a" : r > 2 ? "#a07cff" : "#ffffff";
    g.beginPath();
    g.arc(360, 170, r, 0, Math.PI * 2);
    g.fill();
  }
  // 6: the Scar — a jagged gold seam torn through the land, with
  // shards of the old disc still hanging in the air beside it
  for (let y = 76; y < 244; y++) {
    const x = 440 + Math.round(Math.sin(y * 0.11) * 3 + (hash2(y, 3, 6) - 0.5) * 3);
    prect(g, x, y, 1, 1, "#ffd76a");
    if (y % 7 === 0) prect(g, x + (y % 14 === 0 ? 2 : -2), y, 1, 1, "#c78a3a");
  }
  for (let i = 0; i < 10; i++) {
    const x = 406 + Math.floor(rng(i, 11) * 68);
    const y = 84 + Math.floor(rng(i, 12) * 130);
    const s = 2 + Math.floor(rng(i, 13) * 4);
    for (let k = 0; k < s; k++) prect(g, x - (k >> 1), y + k, k + 1, 1, "#4a3418");
  }
  return c;
}

let terrain = null;

/** Points Kai walks through when travelling between two story levels (inclusive). */
export function pathBetween(fromId, toId) {
  const a = ORDER.indexOf(fromId);
  const b = ORDER.indexOf(toId);
  if (a < 0 || b < 0) return [MAP_NODES[toId] || MAP_NODES["1-1"]];
  const step = a <= b ? 1 : -1;
  const pts = [];
  for (let i = a; i !== b + step; i += step) pts.push(MAP_NODES[ORDER[i]]);
  return pts;
}

export function drawWorldMap(renderer, state, time) {
  const g = renderer.g;
  const S = renderer.sprites;
  if (!terrain) terrain = paintTerrain();
  g.drawImage(terrain, 0, 0);
  const { unlocked, completed, selected, kai, chipsByWorld } = state;

  // region labels
  for (const r of REGIONS) {
    const open = unlocked.some((id) => id.startsWith(r.world + "-"));
    drawText(g, r.name, (r.x0 + r.x1) / 2, 236, { align: "center", color: open ? r.accent : "#3a3550" });
    const ch = chipsByWorld[r.world];
    if (ch && ch.total) drawText(g, `${ch.found}/${ch.total}`, (r.x0 + r.x1) / 2 + 6, 246, { align: "center", color: ch.found === ch.total ? "#ffcc33" : "#5a5470" });
    if (ch && ch.total) g.drawImage(S.chip, (r.x0 + r.x1) / 2 - 22, 244, 9, 9);
  }

  // path segments (dotted; lit once the next level is unlocked)
  for (let i = 0; i < ORDER.length - 1; i++) {
    const a = MAP_NODES[ORDER[i]];
    const b = MAP_NODES[ORDER[i + 1]];
    const lit = unlocked.includes(ORDER[i + 1]);
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4);
    for (let k = 1; k < n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n;
      const y = a.y + ((b.y - a.y) * k) / n;
      const pulse = lit && Math.floor(time * 8 - k - i * 6) % 6 === 0;
      prect(g, x - 1, y - 1, 2, 2, lit ? (pulse ? "#ffffff" : "#55ffff") : "#2a2540");
    }
  }

  // nodes
  for (const id of ORDER) {
    const p = MAP_NODES[id];
    const open = unlocked.includes(id);
    const done = completed[id];
    const boss = state.bosses.includes(id);
    const sel = id === selected;
    const r = boss ? 7 : 5;
    if (sel) {
      const rr = r + 4 + Math.round(Math.sin(time * 6));
      g.strokeStyle = "#ffcc33";
      g.strokeRect(p.x - rr + 0.5, p.y - rr + 0.5, rr * 2 - 1, rr * 2 - 1);
    }
    // diamond node
    const col = !open ? "#3a3550" : done ? "#55ffff" : boss ? "#ff3355" : "#ff4fd8";
    for (let k = 0; k <= r; k++) {
      prect(g, p.x - k, p.y - r + k, k * 2 + 1, 1, "#07040f");
      prect(g, p.x - k, p.y + r - k, k * 2 + 1, 1, "#07040f");
    }
    for (let k = 0; k < r; k++) {
      prect(g, p.x - k, p.y - r + 1 + k, k * 2 + 1, 1, col);
      prect(g, p.x - k, p.y + r - 1 - k, k * 2 + 1, 1, col);
    }
    prect(g, p.x - 1, p.y - 1, 2, 2, open ? "#ffffff" : "#1a1630");
    if (boss) {
      // skull marker
      prect(g, p.x - 3, p.y - r - 9, 6, 5, open ? "#f4f1ff" : "#3a3550");
      prect(g, p.x - 2, p.y - r - 4, 4, 2, open ? "#f4f1ff" : "#3a3550");
      prect(g, p.x - 2, p.y - r - 8, 1, 2, "#07040f");
      prect(g, p.x + 1, p.y - r - 8, 1, 2, "#07040f");
    }
    if (!open) {
      prect(g, p.x - 2, p.y - 1, 5, 4, "#6b6f82");
      prect(g, p.x - 1, p.y - 3, 3, 2, "#6b6f82");
    } else if (done) drawText(g, done.bestRank, p.x, p.y + r + 2, { align: "center", color: "#ffcc33" });
    // S-rank stamp (Evolution Pass 5, §5.2): a gold seal beside the node,
    // earned the first time the level is cleared with an S rank and kept
    // even if a later run scores lower.
    if (open && (state.stamps || []).includes(id)) {
      const sx = p.x + r + 4;
      const sy = p.y - r - 4;
      for (let k = 0; k <= 3; k++) {
        prect(g, sx - k, sy - 3 + k, k * 2 + 1, 1, "#ffcc33");
        prect(g, sx - k, sy + 3 - k, k * 2 + 1, 1, "#ffcc33");
      }
      prect(g, sx - 1, sy - 1, 2, 2, "#07040f");
    }
    else if (!boss && Math.floor(time * 3) % 2) drawText(g, "NEW", p.x, p.y + r + 2, { align: "center", color: "#ff4fd8" });
  }

  // Kai (in the equipped Cache palette, like in-game — Evolution Pass 5)
  const kaiSet = renderer.kaiSet ? renderer.kaiSet() : S.kai;
  const frames = kai.walking ? kaiSet.run : kaiSet.idle;
  const img = frames[Math.floor(time * (kai.walking ? 14 : 4)) % frames.length];
  g.save();
  g.translate(Math.round(kai.x), Math.round(kai.y) - 3);
  if (kai.facing < 0) g.scale(-1, 1);
  g.drawImage(img, -15, -29);
  g.restore();
}
