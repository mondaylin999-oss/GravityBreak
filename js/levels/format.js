import { TILE } from "../config.js";
import { Tilemap, T } from "../engine/tilemap.js";

/*
 * ASCII level format. Each character is one 16px tile.
 *
 *   #  solid wall/floor        B  breakable block (melee/dash/shot)   C  collapsing platform
 *   D  blinking (timed) block  ^ v > <  spikes (point direction)      x  electric trap (timed)
 *   ~  lava                    P  player spawn                         E  exit gate
 *   K  checkpoint              o  energy crystal                       *  secret data chip
 *   u  ability upgrade capsule H  grapple anchor                       T  lore terminal
 *   d  security drone          s  cyber soldier                        h  hunter robot
 *   g  gravity guardian        t  sentry gun-pod (stationary, aimed bolt)
 *   .  (or space) empty
 *   S  burst-fire soldier (variant, worlds 3+)   R  rapid hunter (variant, worlds 4+)
 *
 * Extra structured data lives next to the rows: zones, movers, hazards, boss, story text.
 */
const TILE_CHARS = {
  "#": T.SOLID,
  B: T.BREAKABLE,
  C: T.COLLAPSE,
  D: T.BLINK,
  "^": T.SPIKE_UP,
  v: T.SPIKE_DOWN,
  ">": T.SPIKE_RIGHT,
  "<": T.SPIKE_LEFT,
  x: T.ELECTRIC,
  "~": T.LAVA,
};

const ENEMY_CHARS = { d: "drone", s: "soldier", h: "hunter", g: "guardian", S: "soldier-burst", R: "hunter-swift", t: "sentry" };
const KNOWN = new Set([..."#BCD^v><x~PEKou*HTdshgSRt. "]);

/** Joins rooms (arrays of equal-height strings) left to right. */
export function joinRooms(...rooms) {
  const h = rooms[0].length;
  rooms.forEach((r, i) => {
    if (r.length !== h) throw new Error(`Room ${i} height mismatch: ${r.length} vs ${h}`);
    const w = r[0].length;
    r.forEach((row, y) => {
      if (row.length !== w) throw new Error(`Room ${i} row ${y} width ${row.length} != ${w}: "${row}"`);
    });
  });
  return Array.from({ length: h }, (_, y) => rooms.map((r) => r[y]).join(""));
}

/** Template-literal helper: one row per line, blank first/last lines ignored. */
export function room(str) {
  const rows = str.replace(/^\n/, "").replace(/\n\s*$/, "").split("\n").map((l) => l.trim());
  const w = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => r.padEnd(w, "."));
}

export function parseLevel(def) {
  const rows = def.rows;
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const map = new Tilemap(w, h);
  const out = {
    def,
    id: def.id,
    w,
    h,
    map,
    spawn: null,
    exit: null,
    checkpoints: [],
    crystals: [],
    chips: [],
    upgrades: [],
    anchors: [],
    terminals: [],
    enemies: [],
    electric: [],
  };
  let chipIdx = 0;
  let termIdx = 0;
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < w; x++) {
      const c = row[x] ?? ".";
      if (!KNOWN.has(c)) throw new Error(`Level ${def.id}: unknown character '${c}' at ${x},${y}`);
      if (TILE_CHARS[c] !== undefined) {
        map.set(x, y, TILE_CHARS[c]);
        if (c === "x") out.electric.push({ x, y });
        continue;
      }
      const px = x * TILE;
      const py = y * TILE;
      switch (c) {
        case "P":
          out.spawn = { tx: x, ty: y, x: px + 3, y: py + TILE - 22 };
          break;
        case "E":
          out.exit = { tx: x, ty: y, x: px, y: py - TILE, w: TILE, h: TILE * 2 };
          break;
        case "K":
          out.checkpoints.push({ tx: x, ty: y, x: px, y: py - TILE, w: TILE, h: TILE * 2, index: out.checkpoints.length });
          break;
        case "o":
          out.crystals.push({ tx: x, ty: y, x: px + 4, y: py + 4, w: 8, h: 8, id: `c${x}_${y}` });
          break;
        case "*":
          out.chips.push({ tx: x, ty: y, x: px + 3, y: py + 3, w: 10, h: 10, id: `${def.id}:chip${chipIdx++}` });
          break;
        case "u":
          out.upgrades.push({ tx: x, ty: y, x: px + 2, y: py, w: 12, h: 16, ability: def.upgrade });
          break;
        case "H":
          out.anchors.push({ tx: x, ty: y, x: px + 8, y: py + 8 });
          break;
        case "T":
          out.terminals.push({ tx: x, ty: y, x: px, y: py, w: TILE, h: TILE, text: (def.terminals || [])[termIdx++] || "…" });
          break;
        default:
          if (ENEMY_CHARS[c]) out.enemies.push({ type: ENEMY_CHARS[c], tx: x, ty: y, x: px, y: py });
      }
    }
  }
  if (!out.spawn) throw new Error(`Level ${def.id}: missing spawn 'P'`);
  if (!out.exit && !def.boss) throw new Error(`Level ${def.id}: missing exit 'E'`);
  if (def.upgrade && out.upgrades.length === 0) throw new Error(`Level ${def.id}: declares upgrade but has no 'u'`);
  out.zones = (def.zones || []).map((z) => ({ ...z, px: z.x * TILE, py: z.y * TILE, pw: z.w * TILE, ph: z.h * TILE }));
  out.movers = def.movers || [];
  return out;
}
