import { T } from "../engine/tilemap.js";

/*
 * Reachability checker used by tests to prove every level (and every Endless chunk) is completable.
 *
 * It explores an abstract tile-space model of the player's movement that is deliberately conservative
 * compared to the real controller (e.g. it ignores wall-running and ledge grabs, and caps jump arcs):
 *   - body = 2 cells (feet + head relative to gravity), 1 cell when crouch-sliding
 *   - ground: walk, crouch through 1-tall gaps (slide), step off edges
 *   - jump: rise 3 cells (+2 with double jump), one sideways cell per vertical cell, plus apex drift
 *   - wall jump: rise 2 from a wall, must alternate walls (no single-wall climbing)
 *   - dash: up to 3 cells horizontally once per airtime
 *   - gravity flip (if unlocked) anywhere outside forcing zones; zones force/zero gravity;
 *     one flip per airtime (Evolution Pass 2), refreshed by landing — the `fl` state bit
 *   - grapple: swing to cells within rope range of an anchor with clear line of sight
 * Moving-platform paths count as standable support.
 */

const SOLID_FOR_BODY = new Set([T.SOLID]); // B/C/D are passable for the body (breakable / timed)
const SUPPORT = new Set([T.SOLID, T.BREAKABLE, T.COLLAPSE, T.BLINK]);
const HAZARD = new Set([T.SPIKE_UP, T.SPIKE_DOWN, T.SPIKE_LEFT, T.SPIKE_RIGHT, T.LAVA]);

export function analyze(level, abilities, opts = {}) {
  const ab = new Set(abilities);
  const { map, w, h } = level;
  const rise1 = 3;
  const rise2 = ab.has("doubleJump") ? 2 : 0;
  const canWall = ab.has("wall");
  const canSlide = ab.has("slide");
  const canDash = ab.has("dash");
  const canFlip = ab.has("gravity");
  const canGrapple = ab.has("grapple");
  const breakable = ab.has("melee") || ab.has("dash");

  const support = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (SUPPORT.has(map.get(x, y))) support[y * w + x] = 1;
  for (const m of level.movers || []) {
    const steps = Math.max(Math.abs(m.dx), Math.abs(m.dy));
    for (let s = 0; s <= steps; s++) {
      const fx = m.x + Math.round((m.dx * s) / (steps || 1));
      const fy = m.y + Math.round((m.dy * s) / (steps || 1));
      for (let i = 0; i < m.w; i++) if (fx + i >= 0 && fx + i < w && fy >= 0 && fy < h) support[fy * w + fx + i] = 1;
    }
  }

  const zoneAt = (x, y) => {
    for (const z of level.zones || []) if (x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h) return z.type;
    return null;
  };
  const tileAt = (x, y) => map.get(x, y);
  const blocked = (x, y) => {
    if (x < 0 || x >= w) return true;
    if (y < 0 || y >= h) return true;
    const t = tileAt(x, y);
    if (SOLID_FOR_BODY.has(t)) return true;
    if (t === T.BREAKABLE && !breakable) return true;
    if (HAZARD.has(t)) return true;
    return false;
  };
  const supportAt = (x, y) => x >= 0 && x < w && y >= 0 && y < h && support[y * w + x] === 1;
  const fits = (x, f, g) => !blocked(x, f) && !blocked(x, f - g);
  const fitsCrouch = (x, f) => !blocked(x, f);
  const grounded = (x, f, g) => supportAt(x, f + g);

  // State key: x, f (feet row), g(0/1), mode, rise(0..5), dj(0/1), dash(0/1), wall(0..2), flip(0/1)
  // mode: 0 ground-stand, 1 ground-crouch, 2 air
  // Dense visited table: x, f, g(2), m(3), r(0..5), dj(2), d(2), wl(3), fl(2)
  const STATES = 2 * 3 * 6 * 2 * 2 * 3 * 2;
  const seen = new Uint8Array(w * h * STATES);
  let seenCount = 0;
  const reachedCells = new Uint8Array(w * h);
  const queue = [];
  const swingCache = new Map();
  const target = opts.target || null;
  let found = false;
  const key = (s) => (((((((s.f * w + s.x) * 2 + (s.g > 0 ? 1 : 0)) * 3 + s.m) * 6 + s.r) * 2 + s.dj) * 2 + s.d) * 3 + s.wl) * 2 + (s.fl ?? 1);
  const push = (s) => {
    if (s.x < 0 || s.x >= w || s.f < 0 || s.f >= h) return;
    const k = key(s);
    if (seen[k]) return;
    seen[k] = 1;
    seenCount++;
    reachedCells[s.f * w + s.x] = 1;
    if (target && s.x === target.x && s.f === target.f) found = true;
    const head = s.f - s.g;
    if (s.m !== 1 && head >= 0 && head < h) reachedCells[head * w + s.x] = 1;
    queue.push(s);
  };

  const effG = (x, f, g) => {
    const z = zoneAt(x, f);
    if (z === "up") return -1;
    if (z === "down") return 1;
    return g;
  };

  const start = level.spawn;
  const startFeet = start.ty;
  push({ x: start.tx, f: startFeet, g: 1, m: 2, r: 0, dj: rise2 ? 1 : 0, d: canDash ? 1 : 0, wl: 0, fl: 1 });
  for (const extra of opts.extraStarts || []) push(extra);

  const air = (x, f, g, r, dj, d, wl, fl = 1) => {
    g = effG(x, f, g);
    // Landing refreshes every per-airtime budget, the flip included.
    if (grounded(x, f, g) && fits(x, f, g) && r === 0) return { x, f, g, m: 0, r: 0, dj: 0, d: 0, wl: 0, fl: 1 };
    return { x, f, g, m: 2, r, dj, d, wl, fl };
  };

  while (queue.length && !found) {
    const s = queue.pop();
    const { x, f, g } = s;
    const zone = zoneAt(x, f);

    if (zone === "zero") {
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          if (fits(x + dx, f + dy, g)) push(air(x + dx, f + dy, g, 0, 1, canDash ? 1 : 0, 0, s.fl));
        }
    }

    // Gravity flip (not inside forcing zones). Anomaly zones allow either direction.
    // Evolution Pass 2: the player's own flip spends the one-per-airtime
    // budget (fl); an anomaly zone flipping you is environmental — the
    // player's input is denied there — so it leaves the budget untouched.
    const ownFlip = canFlip && zone !== "up" && zone !== "down" && zone !== "anomaly" && s.fl > 0;
    if (ownFlip || zone === "anomaly") {
      const nf = f - g; // head cell becomes the new feet cell
      const ng = -g;
      const nfl = ownFlip ? 0 : s.fl;
      if (s.m === 1) {
        if (fits(x, f, ng)) push(air(x, f, ng, 0, rise2 ? 1 : 0, canDash ? 1 : 0, 0, nfl));
      } else if (fits(x, nf, ng)) push(air(x, nf, ng, 0, rise2 ? 1 : 0, canDash ? 1 : 0, 0, nfl));
    }

    // Grapple swing: any body position within rope range of a visible anchor "above" us.
    if (canGrapple) {
      for (const a of level.anchors || []) {
        const dx = a.tx - x;
        const dy = a.ty - f;
        if (dy * g >= 0) continue;
        const r2 = dx * dx + dy * dy;
        if (r2 > 8 * 8) continue;
        if (!lineClear(blocked, x, f - g, a.tx, a.ty)) continue;
        const R = Math.min(8, Math.sqrt(r2) + 0.5);
        const ck = `${a.tx},${a.ty},${g},${Math.round(R * 2)}`;
        let targets = swingCache.get(ck);
        if (!targets) {
          targets = [];
          for (let ty = a.ty - 8; ty <= a.ty + 8; ty++)
            for (let tx = a.tx - 8; tx <= a.tx + 8; tx++) {
              const ddx = tx - a.tx;
              const ddy = ty - a.ty;
              if ((ty - a.ty) * g <= 0) continue;
              if (ddx * ddx + ddy * ddy > R * R) continue;
              if (!fits(tx, ty, g)) continue;
              if (!lineClear(blocked, a.tx, a.ty, tx, ty - g)) continue;
              targets.push(tx, ty);
            }
          swingCache.set(ck, targets);
        }
        for (let i = 0; i < targets.length; i += 2) push(air(targets[i], targets[i + 1], g, 2, rise2 ? 1 : 0, canDash ? 1 : 0, 0, s.fl));
      }
    }

    if (s.m === 0 || s.m === 1) {
      const crouch = s.m === 1;
      for (const dx of [-1, 1]) {
        const nx = x + dx;
        if (fits(nx, f, g)) {
          if (grounded(nx, f, g)) push({ x: nx, f, g, m: 0, r: 0, dj: 0, d: 0, wl: 0, fl: 1 });
          else push(air(nx, f, g, 0, rise2 ? 1 : 0, canDash ? 1 : 0, 0, s.fl));
        } else if (canSlide && fitsCrouch(nx, f) && grounded(nx, f, g)) {
          push({ x: nx, f, g, m: 1, r: 0, dj: 0, d: 0, wl: 0, fl: 1 });
        }
        // Dash along the ground
        if (canDash && !crouch) {
          for (let k = 2; k <= 4; k++) {
            const tx = x + dx * k;
            let ok = true;
            for (let j = 1; j <= k; j++) if (!fits(x + dx * j, f, g)) ok = false;
            if (!ok) break;
            push(air(tx, f, g, 0, rise2 ? 1 : 0, 0, 0, s.fl));
          }
        }
      }
      if (crouch) {
        if (fits(x, f, g)) push({ x, f, g, m: 0, r: 0, dj: 0, d: 0, wl: 0, fl: 1 });
        continue;
      }
      // Jump
      push({ x, f, g, m: 2, r: rise1, dj: rise2 ? 1 : 0, d: canDash ? 1 : 0, wl: 0, fl: s.fl });
      continue;
    }

    // ---- airborne
    const { r, dj, d, wl } = s;
    if (r > 0) {
      for (const dx of [-1, 0, 1]) {
        const nx = x + dx;
        const nf = f - g;
        if (fits(nx, nf, g) && (dx === 0 || fits(nx, f, g) || fits(x, nf, g))) push({ x: nx, f: nf, g: effG(nx, nf, g), m: 2, r: r - 1, dj, d, wl, fl: s.fl });
        else if (dx === 0) push({ x, f, g, m: 2, r: 0, dj, d, wl, fl: s.fl }); // bonk
      }
      // apex drift at the top of the arc
      if (r === 1) for (const dx of [-1, 1]) if (fits(x + dx, f, g)) push(air(x + dx, f, g, 0, dj, d, wl, s.fl));
    } else {
      // falling (with sideways control); landing handled by air()
      for (const dx of [-1, 0, 1]) {
        const nx = x + dx;
        const nf = f + g;
        if (nf < 0 || nf >= h) continue; // falling out of the map = death
        if (grounded(x, f, g) && fits(x, f, g)) {
          push({ x, f, g, m: 0, r: 0, dj: 0, d: 0, wl: 0, fl: 1 });
          break;
        }
        if (fits(nx, nf, g) && (dx === 0 || fits(nx, f, g) || fits(x, nf, g))) push(air(nx, nf, g, 0, dj, d, wl, s.fl));
      }
      if (dj) push({ x, f, g, m: 2, r: rise2, dj: 0, d, wl, fl: s.fl });
    }
    // Air dash
    if (d) {
      for (const dx of [-1, 1]) {
        for (let k = 1; k <= 3; k++) {
          let ok = true;
          for (let j = 1; j <= k; j++) if (!fits(x + dx * j, f, g)) ok = false;
          if (!ok) break;
          push(air(x + dx * k, f, g, 0, dj, 0, wl, s.fl));
        }
      }
    }
    // Wall jump: alternate walls
    if (canWall) {
      for (const side of [-1, 1]) {
        const code = side < 0 ? 1 : 2;
        if (wl === code) continue;
        if (blocked(x + side, f) && blocked(x + side, f - g)) {
          const nx = x - side;
          const nf = f - g;
          if (fits(nx, nf, g)) push({ x: nx, f: nf, g, m: 2, r: 2, dj: rise2 ? 1 : 0, d, wl: code, fl: s.fl });
        }
      }
    }
  }

  return {
    reachedCells,
    reached: (tx, ty) => tx >= 0 && tx < w && ty >= 0 && ty < h && reachedCells[ty * w + tx] === 1,
    states: seenCount,
  };
}

function lineClear(blocked, x0, y0, x1, y1) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 1; i < n; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / n);
    const y = Math.round(y0 + ((y1 - y0) * i) / n);
    if (blocked(x, y)) return false;
  }
  return true;
}

/**
 * Full level check: exit (or boss arena), checkpoints, and upgrade capsules must be reachable.
 * If the level contains an upgrade, the ability it grants is added for the second half.
 */
export function checkLevel(level, startAbilities) {
  const issues = [];
  let abilities = [...startAbilities];
  let result = analyze(level, abilities);
  const reachedAny = (cells) => (pt) => cells.reached(pt.tx, pt.ty) || cells.reached(pt.tx, pt.ty - 1) || cells.reached(pt.tx, pt.ty + 1);
  for (const u of level.upgrades) {
    if (!reachedAny(result)(u)) issues.push(`upgrade at ${u.tx},${u.ty} unreachable`);
    else if (u.ability) {
      abilities = [...abilities, u.ability];
      const second = analyze(level, abilities, { extraStarts: [{ x: u.tx, f: u.ty, g: 1, m: 2, r: 0, dj: 0, d: 0, wl: 0, fl: 1 }, { x: u.tx, f: u.ty, g: -1, m: 2, r: 0, dj: 0, d: 0, wl: 0, fl: 1 }] });
      const merged = new Uint8Array(result.reachedCells.length);
      for (let i = 0; i < merged.length; i++) merged[i] = result.reachedCells[i] | second.reachedCells[i];
      result = { reachedCells: merged, reached: (tx, ty) => tx >= 0 && tx < level.w && ty >= 0 && ty < level.h && merged[ty * level.w + tx] === 1 };
    }
  }
  const ok = reachedAny(result);
  if (level.exit && !ok(level.exit)) issues.push(`exit at ${level.exit.tx},${level.exit.ty} unreachable`);
  level.checkpoints.forEach((k) => !ok(k) && issues.push(`checkpoint at ${k.tx},${k.ty} unreachable`));
  const missedChips = level.chips.filter((c) => !ok(c)).map((c) => `${c.tx},${c.ty}`);
  if (missedChips.length) issues.push(`data chips unreachable: ${missedChips.join(" ")}`);
  const missedCrystals = level.crystals.filter((c) => !ok(c)).length;
  return { ok: issues.length === 0, issues, missedCrystals, abilities };
}
