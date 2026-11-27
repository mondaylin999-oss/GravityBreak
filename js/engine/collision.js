import { TILE } from "../config.js";

/*
 * Axis-separated AABB collision against the tilemap and dynamic solids (moving platforms).
 * Movement is split into sub-steps of at most MAX_STEP pixels so fast bodies can't tunnel
 * through 16px tiles — even at dash speed with a long frame.
 */
const MAX_STEP = 4;
const EPS = 0.001;

/** Is any solid tile or solid body overlapping the rectangle? */
export function rectBlocked(world, x, y, w, h, ignore = null) {
  const tx0 = Math.floor(x / TILE);
  const tx1 = Math.floor((x + w - EPS) / TILE);
  const ty0 = Math.floor(y / TILE);
  const ty1 = Math.floor((y + h - EPS) / TILE);
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) if (world.map.isSolid(tx, ty)) return true;
  const solids = world.solids;
  if (solids) {
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (s === ignore || s.solid === false) continue;
      if (x < s.x + s.w && x + w > s.x && y < s.y + s.h && y + h > s.y) return true;
    }
  }
  return false;
}

function resolveX(b, sx, world) {
  const ty0 = Math.floor(b.y / TILE);
  const ty1 = Math.floor((b.y + b.h - EPS) / TILE);
  if (sx > 0) {
    const tx = Math.floor((b.x + b.w - EPS) / TILE);
    for (let ty = ty0; ty <= ty1; ty++) {
      if (world.map.isSolid(tx, ty)) {
        b.x = tx * TILE - b.w;
        b.hitR = true;
        break;
      }
    }
  } else if (sx < 0) {
    const tx = Math.floor(b.x / TILE);
    for (let ty = ty0; ty <= ty1; ty++) {
      if (world.map.isSolid(tx, ty)) {
        b.x = (tx + 1) * TILE;
        b.hitL = true;
        break;
      }
    }
  }
  const solids = world.solids;
  if (solids) {
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (s.solid === false) continue;
      if (b.x < s.x + s.w && b.x + b.w > s.x && b.y < s.y + s.h && b.y + b.h > s.y) {
        if (sx > 0) {
          b.x = s.x - b.w;
          b.hitR = true;
        } else {
          b.x = s.x + s.w;
          b.hitL = true;
        }
      }
    }
  }
}

function resolveY(b, sy, world) {
  const tx0 = Math.floor(b.x / TILE);
  const tx1 = Math.floor((b.x + b.w - EPS) / TILE);
  if (sy > 0) {
    const ty = Math.floor((b.y + b.h - EPS) / TILE);
    for (let tx = tx0; tx <= tx1; tx++) {
      if (world.map.isSolid(tx, ty)) {
        b.y = ty * TILE - b.h;
        b.hitD = true;
        b.hitTileX = tx;
        b.hitTileY = ty;
        break;
      }
    }
  } else if (sy < 0) {
    const ty = Math.floor(b.y / TILE);
    for (let tx = tx0; tx <= tx1; tx++) {
      if (world.map.isSolid(tx, ty)) {
        b.y = (ty + 1) * TILE;
        b.hitU = true;
        b.hitTileX = tx;
        b.hitTileY = ty;
        break;
      }
    }
  }
  const solids = world.solids;
  if (solids) {
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (s.solid === false) continue;
      if (b.x < s.x + s.w && b.x + b.w > s.x && b.y < s.y + s.h && b.y + b.h > s.y) {
        if (sy > 0) {
          b.y = s.y - b.h;
          b.hitD = true;
          b.hitSolid = s;
        } else {
          b.y = s.y + s.h;
          b.hitU = true;
          b.hitSolid = s;
        }
      }
    }
  }
}

/** Moves the body by (dx, dy), resolving collisions. Sets b.hitL/R/U/D. */
export function moveAndCollide(b, dx, dy, world) {
  b.hitL = b.hitR = b.hitU = b.hitD = false;
  b.hitSolid = null;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / MAX_STEP));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    if (sx !== 0 && !b.hitL && !b.hitR) {
      b.x += sx;
      resolveX(b, sx, world);
    }
    if (sy !== 0 && !b.hitU && !b.hitD) {
      b.y += sy;
      resolveY(b, sy, world);
    }
  }
}

/** Finds the dynamic solid the body is resting on (1px probe in gravity direction). */
export function solidBelow(b, world, g) {
  const solids = world.solids;
  if (!solids) return null;
  const py = g > 0 ? b.y + b.h + 1 : b.y - 1;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s.solid === false) continue;
    if (b.x < s.x + s.w && b.x + b.w > s.x && py >= s.y && py <= s.y + s.h) return s;
  }
  return null;
}
