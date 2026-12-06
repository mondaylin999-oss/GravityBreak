import { createRng } from "../engine/rng.js";
import { parseLevel } from "./format.js";
import { analyze } from "./validator.js";
import { ALL_ABILITIES } from "../config.js";

/*
 * Endless Survival generator.
 * The run is an infinite strip of 18-row chunks. Each chunk starts and ends on a 3-column safe floor at the
 * same height, so any two chunks join seamlessly. Every candidate chunk is run through the same reachability
 * validator used for story levels (entry → exit with the full ability kit); chunks that fail are thrown away
 * and regenerated, with a guaranteed-safe fallback after a few attempts. Difficulty ramps with distance.
 */

export const CHUNK_W = 24;
export const CHUNK_H = 18;
const FLOOR = 14; // first solid row of the standard floor
const FEET = FLOOR - 1;

function blank() {
  return Array.from({ length: CHUNK_H }, () => Array(CHUNK_W).fill("."));
}
function fillFloor(g, x0, x1, top = FLOOR) {
  for (let x = x0; x < x1; x++) for (let y = top; y < CHUNK_H; y++) g[y][x] = "#";
}
function put(g, x, y, c) {
  if (x >= 0 && x < CHUNK_W && y >= 0 && y < CHUNK_H) g[y][x] = c;
}
function hline(g, x0, x1, y, c) {
  for (let x = x0; x < x1; x++) put(g, x, y, c);
}

/** Pattern library. Each fills columns 3..20 of a chunk (entry/exit pads are added separately). */
const PATTERNS = [
  {
    name: "gaps",
    min: 0,
    build(g, rng, d) {
      let x = 3;
      while (x < 21) {
        const run = rng.int(2, 5);
        fillFloor(g, x, Math.min(21, x + run));
        x += run;
        const gap = rng.int(2, 3 + Math.round(d * 4));
        if (x + gap >= 21) break;
        if (rng.chance(0.6)) put(g, x + (gap >> 1), FEET - 3, "o");
        x += gap;
      }
    },
  },
  {
    name: "stairs",
    min: 0,
    build(g, rng, d) {
      fillFloor(g, 3, 21);
      let y = FLOOR - 3;
      for (let x = 5; x < 19; x += 4) {
        hline(g, x, x + 3, y, rng.chance(d * 0.5) ? "C" : "#");
        put(g, x + 1, y - 2, "o");
        y = Math.max(5, y - rng.int(1, 2));
      }
      if (rng.chance(0.3 + d * 0.4)) put(g, rng.int(8, 16), FEET, "s");
    },
  },
  {
    name: "spikes",
    min: 0.05,
    build(g, rng, d) {
      fillFloor(g, 3, 21);
      const w = rng.int(3, 4 + Math.round(d * 4));
      const x0 = rng.int(5, 20 - w);
      hline(g, x0, x0 + w, FEET, "^");
      for (let x = x0; x < x0 + w; x += 2) put(g, x, FEET - 4, "o");
      if (d > 0.4 && rng.chance(0.5)) put(g, x0 + (w >> 1), FEET - 7, "d");
    },
  },
  {
    name: "crumble",
    min: 0.15,
    build(g, rng) {
      fillFloor(g, 3, 5);
      fillFloor(g, 19, 21);
      hline(g, 5, 19, FEET - 1, "C");
      for (let x = 6; x < 19; x += 3) put(g, x, FEET - 3, "o");
    },
  },
  {
    name: "blink",
    min: 0.25,
    build(g, rng) {
      fillFloor(g, 3, 5);
      fillFloor(g, 19, 21);
      for (let x = 6; x < 18; x += 4) hline(g, x, x + 2, FEET - rng.int(0, 2), "D");
      put(g, 12, FEET - 5, "o");
    },
  },
  {
    name: "tunnel",
    min: 0.1,
    build(g, rng, d) {
      fillFloor(g, 3, 21);
      // low ceiling: slide (or crawl) underneath
      const x0 = rng.int(6, 10);
      for (let x = x0; x < x0 + 6; x++) for (let y = 0; y <= FEET - 1; y++) put(g, x, y, "#");
      put(g, x0 - 2, FEET, "o");
      put(g, x0 + 7, FEET, "o");
      if (d > 0.3 && rng.chance(0.5)) put(g, x0 + 9, FEET, "s");
    },
  },
  {
    name: "ceiling-run",
    min: 0.3,
    build(g, rng) {
      // spiked floor, solid ceiling: flip gravity and run on the roof
      fillFloor(g, 3, 5);
      fillFloor(g, 19, 21);
      for (let x = 5; x < 19; x++) {
        put(g, x, FLOOR, "#");
        put(g, x, FEET, "^");
      }
      for (let x = 3; x < 21; x++) {
        put(g, x, 2, "#");
        put(g, x, 3, "#");
      }
      for (let x = 7; x < 18; x += 3) put(g, x, 5, "o");
    },
  },
  {
    name: "grapple",
    min: 0.35,
    build(g, rng) {
      fillFloor(g, 3, 6);
      fillFloor(g, 18, 21);
      put(g, 12, 4, "H");
      put(g, 12, 9, "o");
      put(g, 9, 8, "o");
      put(g, 15, 8, "o");
    },
  },
  {
    name: "patrol",
    min: 0.2,
    build(g, rng, d) {
      fillFloor(g, 3, 21);
      hline(g, 8, 16, FEET - 3, "#");
      put(g, 11, FEET - 4, "o");
      put(g, 13, FEET - 4, "o");
      put(g, rng.int(6, 17), FEET, rng.chance(0.4 + d * 0.3) ? "h" : "s");
      if (rng.chance(d)) put(g, rng.int(5, 18), 5, "d");
    },
  },
  {
    name: "breakwall",
    min: 0.1,
    build(g, rng) {
      fillFloor(g, 3, 21);
      const x = rng.int(9, 14);
      for (let y = 0; y < FLOOR; y++) put(g, x, y, y >= FEET - 2 ? "B" : "#");
      put(g, x + 3, FEET, "o");
    },
  },
  {
    // Gravity well (§3.4, Endless half — Pass 10): a spike strip crossed
    // under a well. The geometry is the "spikes" pattern's, so the chunk
    // validates exactly as before — the validator proves the strip is
    // jumpable dry, and the well (build's return value, in chunk tiles)
    // only bends the arc: its pull is budgeted under air control, and it
    // never touches a grounded player, so it cannot make the chunk
    // impassable or trap anyone. Late-run flavour only (min 0.45).
    name: "wellfield",
    min: 0.45,
    build(g, rng) {
      fillFloor(g, 3, 21);
      const w = rng.int(4, 6);
      const x0 = rng.int(6, 19 - w);
      hline(g, x0, x0 + w, FEET, "^");
      for (let x = x0; x < x0 + w; x += 2) put(g, x, FEET - 4, "o");
      return [{ type: "well", x: x0 - 2, y: FEET - 6, w: w + 4, h: 6 }];
    },
  },
];

function toRows(g) {
  return g.map((r) => r.join(""));
}

/** Validates a chunk: entry pad (col 1) must reach the exit pad (col CHUNK_W-2) with the full kit. */
export function validateChunk(rows) {
  const r = rows.map((s) => s.split(""));
  r[FEET][1] = "P";
  r[FEET][CHUNK_W - 2] = "E";
  const lvl = parseLevel({ id: "chunk", rows: r.map((x) => x.join("")) });
  const a = analyze(lvl, ALL_ABILITIES, { target: { x: CHUNK_W - 2, f: FEET } });
  return a.reached(CHUNK_W - 2, FEET);
}

export function safeChunk() {
  const g = blank();
  fillFloor(g, 0, CHUNK_W);
  for (let x = 6; x < 18; x += 3) put(g, x, FEET - 2, "o");
  return toRows(g);
}

export class EndlessGenerator {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = createRng(this.seed);
    this.index = 0;
    this.lastPattern = null;
  }

  difficultyFor(index) {
    return Math.min(1, index / 40);
  }

  next() {
    const i = this.index++;
    if (i < 2) return { rows: safeChunk(), pattern: "start", difficulty: 0, zones: [] };
    const d = this.difficultyFor(i);
    const pool = PATTERNS.filter((p) => p.min <= d && p.name !== this.lastPattern);
    for (let attempt = 0; attempt < 8; attempt++) {
      const p = this.rng.pick(pool);
      const g = blank();
      fillFloor(g, 0, 3);
      fillFloor(g, CHUNK_W - 3, CHUNK_W);
      // A pattern may return zones (chunk-tile coords) alongside its rows —
      // the wellfield's gravity well. Zones are flavour layered over
      // geometry the validator has already proven; they never gate a chunk.
      const zones = p.build(g, this.rng, d) || [];
      const rows = toRows(g);
      if (validateChunk(rows)) {
        this.lastPattern = p.name;
        return { rows, pattern: p.name, difficulty: d, zones };
      }
    }
    return { rows: safeChunk(), pattern: "fallback", difficulty: d, zones: [] };
  }
}

/** Score helpers (pure so they can be unit tested). */
export function multiplierFor(cleanTiles) {
  return Math.min(5, 1 + Math.floor(cleanTiles / 40));
}
