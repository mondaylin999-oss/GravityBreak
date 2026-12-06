// Real-physics completability check: `node tools/playtest-bot.mjs [levelId ...]`
//
// Searches each level with the ACTUAL Player controller (not the abstract validator): a best-first search
// over short input segments (run, sprint-jump, dash, gravity flip, grapple, slide, ...). A state is
// discarded if it touches spikes/lava or falls out of the map. Enemies and timed hazards (chase walls,
// debris, rising lava) are ignored — this proves the geometry is beatable with the real movement code.
import { Player } from "../js/entities/player.js";
import { parseLevel } from "../js/levels/format.js";
import { LEVELS, abilitiesForLevel, getLevel } from "../js/levels/levelManager.js";
import { TRIAL_LEVELS } from "../js/levels/trials.js";
import { T } from "../js/engine/tilemap.js";
import { TILE } from "../js/config.js";

const DT = 1 / 60;
const SEG = 12; // steps per segment (0.2s)
const HAZ = new Set([T.SPIKE_UP, T.SPIKE_DOWN, T.SPIKE_LEFT, T.SPIKE_RIGHT, T.LAVA]);

const ACTIONS = [];
for (const dir of [-1, 0, 1]) {
  ACTIONS.push({ dir });
  ACTIONS.push({ dir, jump: true });
  if (dir) {
    ACTIONS.push({ dir, sprint: true });
    ACTIONS.push({ dir, sprint: true, jump: true });
    ACTIONS.push({ dir, dash: true });
    ACTIONS.push({ dir, gravity: true });
    ACTIONS.push({ dir, grapple: true });
    ACTIONS.push({ dir, sprint: true, down: true });
    ACTIONS.push({ dir, jump: true, tap: true });
    ACTIONS.push({ dir, up: true });
  }
}
ACTIONS.push({ dir: 0, gravity: true }, { dir: 0, grapple: true }, { dir: 0, down: true }, { dir: 0, up: true });

function makeInput(a, first, step) {
  return {
    held: (k) =>
      (k === "right" && a.dir > 0) ||
      (k === "left" && a.dir < 0) ||
      (k === "sprint" && a.sprint) ||
      (k === "jump" && a.jump && (!a.tap || step < 3)) ||
      (k === "down" && a.down) ||
      (k === "up" && a.up),
    pressed: (k) => first && ((k === "jump" && a.jump) || (k === "dash" && a.dash) || (k === "gravity" && a.gravity) || (k === "grapple" && a.grapple) || (k === "down" && a.down) || (k === "up" && a.up)),
    released: () => false,
  };
}

const SNAP_KEYS = ["x", "y", "w", "h", "vx", "vy", "facing", "gravDir", "g", "zeroG", "grounded", "wasGrounded", "coyote", "jumpBuffer", "jumpsLeft", "jumpCut", "wallDir", "wallSlide", "wallLock", "wallRunTimer", "wallRunUsed", "dashTimer", "dashCooldown", "dashDir", "sliding", "slideTimer", "hanging", "hangDir", "hangTileX", "hangEdge", "hangCooldown", "flipCooldown", "flipsLeft", "airTime", "landTimer", "meleeAim", "meleeFinisher", "meleeCombo", "meleeComboTimer", "chargeTimer", "charging", "chargeHalfSignalled", "afterglow"];
function snap(p) {
  const s = {};
  for (const k of SNAP_KEYS) s[k] = p[k];
  s.grapple = p.grapple ? { ...p.grapple } : null;
  s.abilities = [...p.abilities];
  return s;
}
function restore(s) {
  const p = new Player(s.x, s.y, s.abilities);
  for (const k of SNAP_KEYS) p[k] = s[k];
  p.grapple = s.grapple ? { ...s.grapple } : null;
  return p;
}

export function botCheck(def, { maxExpansions = 60000, verbose = false } = {}) {
  const level = parseLevel(def);
  const map = level.map;
  const zones = level.zones;
  const movers = level.movers.map((m) => ({ x0: m.x * TILE, y0: m.y * TILE, ex: m.dx * TILE, ey: m.dy * TILE, w: m.w * TILE, h: 8, speed: m.speed || 40, len: Math.hypot(m.dx, m.dy) * TILE || 1, x: 0, y: 0, dx: 0, dy: 0 }));
  let anomalyTime = 0;
  const world = {
    map,
    solids: movers,
    anchors: level.anchors,
    zoneAt: (x, y) => zones.find((z) => x >= z.px && x < z.px + z.pw && y >= z.py && y < z.py + z.ph) || null,
    anomalyDir: () => (Math.floor(anomalyTime / 3.2) % 2 ? -1 : 1),
  };
  const setTime = (t) => {
    map.blinkTime = t;
    anomalyTime = t;
    for (const m of movers) {
      const k = 0.5 - Math.cos(((t * m.speed) / m.len) * Math.PI) * 0.5;
      const nx = m.x0 + m.ex * k;
      const ny = m.y0 + m.ey * k;
      m.dx = nx - m.x;
      m.dy = ny - m.y;
      m.x = nx;
      m.y = ny;
    }
  };
  // collapse tiles: optimistic (stay solid) — they respawn, so a careful player can always use them
  map.touchCollapse = () => {};
  const exit = level.exit;
  const goal = { x: exit.x + 8, y: exit.y + 16 };
  const H = map.h * TILE;
  const hazardHit = (p) => {
    const x0 = Math.floor((p.x + 2) / TILE), x1 = Math.floor((p.x + p.w - 3) / TILE);
    const y0 = Math.floor((p.y + 3) / TILE), y1 = Math.floor((p.y + p.h - 3) / TILE);
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) if (HAZ.has(map.get(tx, ty))) return true;
    // Under-slab trap (Evolution Pass 1): with gravity reversed below the
    // floor line, the player is walking the underside of the world's bottom
    // slab — a dead end the best-first heuristic loves (metres from the exit
    // in Euclidean distance, unreachable: flipping drops them out of the
    // world). The heavier fall gravity made this state cheap to reach, so
    // unpruned searches drown in it (2-1: 200k expansions without finding
    // the mover route; pruned: 326). The intended routes never go there.
    if (p.g === -1 && p.y > H - 16) return true;
    return p.y > H + 40 || p.y + p.h < -60;
  };
  const upgrades = level.upgrades.map((u) => ({ ...u }));
  const start = new Player(level.spawn.x, level.spawn.y, abilitiesForLevel(def.id));
  const seen = new Set();
  const keyOf = (p, t) => `${Math.floor(p.x / 6)},${Math.floor(p.y / 6)},${p.g},${p.grounded ? 1 : 0},${p.jumpsLeft},${p.flipsLeft},${p.dashCooldown > 0 ? 1 : 0},${Math.sign(Math.round(p.vx / 60))},${p.vy * p.g < -50 ? -1 : p.vy * p.g > 50 ? 1 : 0},${p.grapple ? 1 : 0},${p.abilities.size},${p.hanging ? 1 : 0},${level.zones.some((z) => z.type === "anomaly") || movers.length ? Math.floor(t / 0.8) % 8 : 0}`;
  // best-first by distance to goal (plus a little depth so it doesn't dither)
  const open = [{ s: snap(start), t: 0, d: 0 }];
  let best = Infinity;
  let bestNode = null;
  let expansions = 0;
  const pop = () => {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const n = open[bi];
    open[bi] = open[open.length - 1];
    open.pop();
    return n;
  };
  open[0].f = 0;
  while (open.length && expansions < maxExpansions) {
    const node = pop();
    expansions++;
    for (const a of ACTIONS) {
      const p = restore(node.s);
      if ((a.gravity && !p.has("gravity")) || (a.grapple && !p.has("grapple")) || (a.dash && !p.has("dash"))) continue;
      let t = node.t;
      let dead = false;
      for (let i = 0; i < SEG; i++) {
        setTime(t);
        p.update(DT, makeInput(a, i === 0, i), world);
        t += DT;
        for (const u of upgrades) if (!p.abilities.has(u.ability) && p.x < u.x + u.w && p.x + p.w > u.x && p.y < u.y + u.h && p.y + p.h > u.y) p.abilities.add(u.ability);
        if (hazardHit(p)) {
          dead = true;
          break;
        }
        if (p.x < exit.x + exit.w && p.x + p.w > exit.x && p.y < exit.y + exit.h && p.y + p.h > exit.y) return { ok: true, expansions, time: t };
      }
      if (dead) continue;
      const k = keyOf(p, t);
      if (seen.has(k)) continue;
      seen.add(k);
      const dist = Math.hypot(p.cx - goal.x, (p.cy - goal.y) * 1.2);
      if (dist < best) {
        best = dist;
        bestNode = { x: Math.round(p.x / TILE), y: Math.round(p.y / TILE) };
      }
      open.push({ s: snap(p), t, d: node.d + 1, f: dist + node.d * 2 });
    }
  }
  return { ok: false, expansions, closest: bestNode, bestDist: Math.round(best) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ids = process.argv.slice(2);
  const defs = ids.length ? ids.map(getLevel) : [...LEVELS.filter((d) => !d.boss), ...TRIAL_LEVELS];
  let fail = 0;
  for (const def of defs) {
    const t0 = Date.now();
    const r = botCheck(def);
    console.log(`${r.ok ? "✓" : "✗"} ${def.id} ${def.name}  expansions=${r.expansions} ${r.ok ? `run≈${r.time.toFixed(1)}s` : `closest tile=${JSON.stringify(r.closest)} dist=${r.bestDist}px`} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (!r.ok) fail++;
  }
  process.exit(fail ? 1 : 0);
}
