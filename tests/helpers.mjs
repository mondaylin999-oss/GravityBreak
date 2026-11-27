import { Tilemap, T } from "../js/engine/tilemap.js";

/** Builds a world from ASCII rows: '#' solid, '.' empty. */
export function worldFrom(rows, extra = {}) {
  const h = rows.length;
  const w = rows[0].length;
  const map = new Tilemap(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rows[y][x] === "#") map.set(x, y, T.SOLID);
  return { map, solids: [], anchors: [], zoneAt: () => null, anomalyDir: () => 1, ...extra };
}

/** Scripted input: set held actions; pressed fires once on the next update. */
export function makeInput() {
  const held = new Set();
  const pressedOnce = new Set();
  return {
    held: (a) => held.has(a),
    pressed: (a) => pressedOnce.has(a),
    released: () => false,
    hold(a) { held.add(a); },
    release(a) { held.delete(a); },
    tap(a) { pressedOnce.add(a); held.add(a); },
    endFrame() { pressedOnce.clear(); },
  };
}

export function step(player, input, world, seconds, dt = 1 / 120) {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    player.update(dt, input, world);
    input.endFrame();
  }
}
