// Small canvas helpers shared by the sprite generators and renderer.

export function makeCanvas(w, h) {
  const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  return c;
}

export function ctx2d(c) {
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = false;
  return g;
}

/** Builds a canvas from ASCII art rows; palette maps characters to CSS colors ('.' and ' ' are transparent). */
export function fromAscii(rows, palette) {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x];
      if (!ch || ch === "." || ch === " ") continue;
      const col = palette[ch];
      if (!col) continue;
      g.fillStyle = col;
      g.fillRect(x, y, 1, 1);
    }
  return c;
}

/** Returns a new canvas with a 1px outline drawn around every opaque pixel. */
export function outlined(src, color = "#07040f", pad = 1) {
  const w = src.width + pad * 2;
  const h = src.height + pad * 2;
  const c = makeCanvas(w, h);
  const g = ctx2d(c);
  const sg = ctx2d(src);
  const data = sg.getImageData(0, 0, src.width, src.height).data;
  g.fillStyle = color;
  for (let y = 0; y < src.height; y++)
    for (let x = 0; x < src.width; x++) {
      if (data[(y * src.width + x) * 4 + 3] < 10) continue;
      g.fillRect(x + pad - 1, y + pad, 1, 1);
      g.fillRect(x + pad + 1, y + pad, 1, 1);
      g.fillRect(x + pad, y + pad - 1, 1, 1);
      g.fillRect(x + pad, y + pad + 1, 1, 1);
    }
  g.drawImage(src, pad, pad);
  return c;
}

/** Pixel-perfect line (Bresenham) with a given thickness. */
export function pline(g, x0, y0, x1, y1, color, t = 1) {
  if (!Number.isFinite(x0 + y0 + x1 + y1)) return;
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  g.fillStyle = color;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  const o = Math.floor(t / 2);
  for (;;) {
    g.fillRect(x0 - o, y0 - o, t, t);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

export function prect(g, x, y, w, h, color) {
  g.fillStyle = color;
  g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

/** Deterministic hash noise for procedural textures. */
export function hash2(x, y, s = 0) {
  let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
