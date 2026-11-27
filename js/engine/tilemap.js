import { TILE } from "../config.js";

/** Tile ids. */
export const T = {
  EMPTY: 0,
  SOLID: 1,
  BREAKABLE: 2,
  COLLAPSE: 3,
  BLINK: 4, // disappearing platform (timed)
  SPIKE_UP: 5,
  SPIKE_DOWN: 6,
  ELECTRIC: 7,
  LAVA: 8,
  SPIKE_RIGHT: 9, // attached to a wall on its left, points right
  SPIKE_LEFT: 10,
};

export const HAZARD_TILES = new Set([T.SPIKE_UP, T.SPIKE_DOWN, T.ELECTRIC, T.LAVA, T.SPIKE_RIGHT, T.SPIKE_LEFT]);

/**
 * Tile grid with per-tile dynamic state (collapse timers, blink phase).
 * Horizontal out-of-bounds is solid (walls); vertical out-of-bounds is empty (falling out kills).
 * `originX` lets Endless mode drop old columns while keeping world coordinates stable.
 */
export class Tilemap {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h);
    this.state = new Float32Array(w * h); // collapse: >0 counting down to fall, <0 counting down to respawn
    this.originX = 0; // tile column index of data column 0
    this.blinkTime = 0;
    this.blinkPeriod = 3.2;
    this.leftSolid = true;
  }

  idx(tx, ty) {
    return ty * this.w + (tx - this.originX);
  }

  inBounds(tx, ty) {
    return tx >= this.originX && tx < this.originX + this.w && ty >= 0 && ty < this.h;
  }

  get(tx, ty) {
    if (ty < 0 || ty >= this.h) return T.EMPTY;
    if (tx < this.originX) return this.leftSolid ? T.SOLID : T.EMPTY;
    if (tx >= this.originX + this.w) return T.SOLID;
    return this.data[this.idx(tx, ty)];
  }

  set(tx, ty, id) {
    if (!this.inBounds(tx, ty)) return;
    const i = this.idx(tx, ty);
    this.data[i] = id;
    this.state[i] = 0;
  }

  /** Blink tiles alternate: visible for the first ~60% of each period (phase offset by column group). */
  blinkVisible(tx) {
    const phase = ((Math.floor(tx / 3) % 2) * 0.5 * this.blinkPeriod);
    const t = (this.blinkTime + phase) % this.blinkPeriod;
    return t < this.blinkPeriod * 0.6;
  }

  isSolid(tx, ty) {
    const id = this.get(tx, ty);
    if (id === T.SOLID || id === T.BREAKABLE) return true;
    if (id === T.COLLAPSE) return this.inBounds(tx, ty) ? this.state[this.idx(tx, ty)] >= 0 : true;
    if (id === T.BLINK) return this.blinkVisible(tx);
    return false;
  }

  /** Called when the player stands on a collapse tile. */
  touchCollapse(tx, ty) {
    if (!this.inBounds(tx, ty) || this.get(tx, ty) !== T.COLLAPSE) return;
    const i = this.idx(tx, ty);
    if (this.state[i] === 0) this.state[i] = 0.45; // shake time before falling
  }

  update(dt, isOccupied) {
    this.blinkTime += dt;
    for (let i = 0; i < this.state.length; i++) {
      const s = this.state[i];
      if (s === 0) continue;
      if (s > 0) {
        const n = s - dt;
        this.state[i] = n <= 0 ? -2.6 : n; // fell: respawn after 2.6s
      } else {
        const n = s + dt;
        if (n >= 0) {
          const tx = (i % this.w) + this.originX;
          const ty = Math.floor(i / this.w);
          this.state[i] = isOccupied && isOccupied(tx, ty) ? -0.2 : 0;
        } else this.state[i] = n;
      }
    }
  }

  /** Endless mode: append columns on the right. `cols` is an array of column arrays (length h). */
  appendColumns(cols) {
    const nw = this.w + cols.length;
    const nd = new Uint8Array(nw * this.h);
    const ns = new Float32Array(nw * this.h);
    for (let y = 0; y < this.h; y++) {
      nd.set(this.data.subarray(y * this.w, y * this.w + this.w), y * nw);
      ns.set(this.state.subarray(y * this.w, y * this.w + this.w), y * nw);
      for (let c = 0; c < cols.length; c++) nd[y * nw + this.w + c] = cols[c][y];
    }
    this.w = nw;
    this.data = nd;
    this.state = ns;
  }

  /** Endless mode: drop columns left of `tx` to bound memory. */
  dropColumnsBefore(tx) {
    const n = tx - this.originX;
    if (n <= 0 || n >= this.w) return;
    const nw = this.w - n;
    const nd = new Uint8Array(nw * this.h);
    const ns = new Float32Array(nw * this.h);
    for (let y = 0; y < this.h; y++) {
      nd.set(this.data.subarray(y * this.w + n, y * this.w + this.w), y * nw);
      ns.set(this.state.subarray(y * this.w + n, y * this.w + this.w), y * nw);
    }
    this.w = nw;
    this.data = nd;
    this.state = ns;
    this.originX = tx;
  }

  get pixelWidth() {
    return (this.originX + this.w) * TILE;
  }
  get pixelHeight() {
    return this.h * TILE;
  }
}
