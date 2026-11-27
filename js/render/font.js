import { makeCanvas, ctx2d } from "./canvas.js";

// Original 5x7 bitmap font for the in-canvas HUD. Each glyph is 7 rows of 5-bit masks (MSB = left).
const G = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [30, 1, 1, 14, 1, 1, 30],
  4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  " ": [0, 0, 0, 0, 0, 0, 0], ".": [0, 0, 0, 0, 0, 12, 12], ",": [0, 0, 0, 0, 12, 4, 8], ":": [0, 12, 12, 0, 12, 12, 0],
  "!": [4, 4, 4, 4, 4, 0, 4], "?": [14, 17, 1, 2, 4, 0, 4], "-": [0, 0, 0, 31, 0, 0, 0], "+": [0, 4, 4, 31, 4, 4, 0],
  "/": [1, 1, 2, 4, 8, 16, 16], "'": [4, 4, 8, 0, 0, 0, 0], "(": [2, 4, 8, 8, 8, 4, 2], ")": [8, 4, 2, 2, 2, 4, 8],
  x: [0, 0, 17, 10, 4, 10, 17], "%": [24, 25, 2, 4, 8, 19, 3], "#": [10, 10, 31, 10, 31, 10, 10], "<": [2, 4, 8, 16, 8, 4, 2],
  ">": [8, 4, 2, 1, 2, 4, 8], "=": [0, 0, 31, 0, 31, 0, 0], "*": [0, 21, 14, 31, 14, 21, 0], "_": [0, 0, 0, 0, 0, 0, 31],
};

const cache = new Map();
function atlas(color) {
  if (cache.has(color)) return cache.get(color);
  const keys = Object.keys(G);
  const c = makeCanvas(keys.length * 6, 7);
  const g = ctx2d(c);
  g.fillStyle = color;
  keys.forEach((k, i) => {
    G[k].forEach((row, y) => {
      for (let x = 0; x < 5; x++) if (row & (16 >> x)) g.fillRect(i * 6 + x, y, 1, 1);
    });
  });
  const a = { canvas: c, index: Object.fromEntries(keys.map((k, i) => [k, i])) };
  cache.set(color, a);
  return a;
}

export function textWidth(str, scale = 1) {
  return str.length * 6 * scale - scale;
}

/** Draws text with an optional 1px drop shadow. align: 'left' | 'center' | 'right'. */
export function drawText(g, str, x, y, { color = "#f4f1ff", scale = 1, align = "left", shadow = "#07040f" } = {}) {
  str = String(str).toUpperCase().replace(/[\u2014\u2013]/g, "-").replace(/[\u2018\u2019]/g, "'").replace(/\u2026/g, "...").replace(/[\u00b7\u2022]/g, "-");
  const w = textWidth(str, scale);
  if (align === "center") x -= Math.floor(w / 2);
  else if (align === "right") x -= w;
  x = Math.round(x);
  y = Math.round(y);
  if (shadow) blit(g, str, x + scale, y + scale, shadow, scale);
  blit(g, str, x, y, color, scale);
  return w;
}

function blit(g, str, x, y, color, scale) {
  const a = atlas(color);
  for (let i = 0; i < str.length; i++) {
    const idx = a.index[str[i]] ?? a.index["?"];
    g.drawImage(a.canvas, idx * 6, 0, 5, 7, x + i * 6 * scale, y, 5 * scale, 7 * scale);
  }
}

/** Word-wraps text into lines of at most `maxChars`. */
export function wrap(str, maxChars) {
  const words = String(str).split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > maxChars) {
      if (line) lines.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  return lines;
}
