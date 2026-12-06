import test from "node:test";
import assert from "node:assert/strict";

/*
 * The renderer normally needs a browser canvas. These tests stub the minimal
 * Canvas 2D surface it touches so the HUD heart logic can be verified in Node:
 * every drawImage is recorded together with the context state at call time.
 */
class FakeCtx {
  constructor(canvas) {
    this.canvas = canvas;
    this.globalAlpha = 1;
    this.globalCompositeOperation = "source-over";
    this.fillStyle = "#000";
    this.strokeStyle = "#000";
    this.lineWidth = 1;
    this.imageSmoothingEnabled = true;
    this.draws = [];
    this.rects = [];
    this._stack = [];
  }
  save() {
    this._stack.push([this.globalAlpha, this.globalCompositeOperation]);
  }
  restore() {
    const s = this._stack.pop();
    if (s) [this.globalAlpha, this.globalCompositeOperation] = s;
  }
  drawImage(img, ...rest) {
    this.draws.push({ img, alpha: this.globalAlpha, op: this.globalCompositeOperation, rest });
  }
  fillRect(x, y, w, h) {
    this.rects.push({ x, y, w, h, fillStyle: this.fillStyle });
  }
  strokeRect() {}
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  quadraticCurveTo() {}
  arc() {}
  ellipse() {}
  stroke() {}
  fill() {}
  translate() {}
  scale() {}
  rotate() {}
  setLineDash() {}
  getImageData(x, y, w, h) {
    return { data: new Uint8ClampedArray(w * h * 4) };
  }
  createLinearGradient() {
    return { addColorStop() {} };
  }
}

class FakeCanvas {
  constructor(w = 0, h = 0) {
    this.width = w;
    this.height = h;
    this._ctx = new FakeCtx(this);
  }
  getContext() {
    return this._ctx;
  }
}

globalThis.OffscreenCanvas = FakeCanvas;
const { Renderer, bossPhasePips } = await import("../js/render/renderer.js");

function fakeScene(hp, maxHp) {
  return {
    player: { hp, maxHp, energy: 50, maxEnergy: 100, dead: false, has: () => false },
    endless: null,
    stats: { crystals: 0, crystalsTotal: 0, chips: [], time: 0 },
    chips: [],
    def: { id: "1-1", name: "TEST" },
    boss: null,
    bossActive: false,
    terminal: null,
    phase: "play",
    exitLocked: false,
  };
}

function heartDraws(r) {
  return r.g.draws.filter((d) => d.img === r.sprites.heart || d.img === r.sprites.heartEmpty);
}

test("HUD hearts reflect true health at full opacity even with dirty leaked context state", () => {
  const canvas = new FakeCanvas();
  const r = new Renderer(canvas);
  const g = r.g;

  // Simulate world-pass effect state leaking into the HUD pass (the reported
  // bug: full hearts rendering dark/empty with no damage taken).
  g.globalAlpha = 0.3;
  g.globalCompositeOperation = "source-in";
  r.drawHud(g, fakeScene(5, 5), 0);
  let hearts = heartDraws(r);
  assert.equal(hearts.length, 5);
  assert.ok(hearts.every((d) => d.img === r.sprites.heart), "full health draws only full hearts");
  assert.ok(hearts.every((d) => d.alpha === 1 && d.op === "source-over"), "hearts are drawn at full opacity with the default composite op");
  assert.equal(g.globalAlpha, 0.3, "drawHud restores the caller's context state");

  // Partial health: exactly hp full hearts, then empty ones — still opaque.
  g.draws.length = 0;
  g.globalAlpha = 0.25;
  r.drawHud(g, fakeScene(2, 5), 0);
  hearts = heartDraws(r);
  assert.equal(hearts.length, 5);
  assert.deepEqual(
    hearts.map((d) => d.img === r.sprites.heart),
    [true, true, false, false, false]
  );
  assert.ok(hearts.every((d) => d.alpha === 1));
});

test("touch HUD mode moves the footer text and terminal box clear of the touch buttons", () => {
  const canvas = new FakeCanvas();
  const r = new Renderer(canvas);
  const g = r.g;
  // Glyph draws are the 9-argument drawImage calls; rest[5] is the glyph y.
  const glyphYs = () => new Set(g.draws.filter((d) => d.rest.length === 8).map((d) => d.rest[5]));

  // Without touch controls the level name / timer sit at the bottom (y256).
  r.drawHud(g, fakeScene(5, 5), 0);
  assert.ok(glyphYs().has(256), "footer text sits at y256 without touch controls");

  // With touch controls visible they move to the strip under the top HUD.
  g.draws.length = 0;
  r.touchHud = true;
  r.drawHud(g, fakeScene(5, 5), 0);
  const ys = glyphYs();
  assert.ok(ys.has(27), "footer text moves to y27 when touch controls are visible");
  assert.ok(!ys.has(256), "no footer glyphs remain underneath the bottom button clusters");

  // The terminal (ECHO hint) box: one line of text -> box height 20.
  const scene = fakeScene(5, 5);
  scene.terminal = { text: "ECHO: HELLO" };
  const termBox = () => g.rects.find((b) => b.w === 440 && b.fillStyle === "rgba(7,4,15,0.88)");
  g.rects.length = 0;
  r.touchHud = false;
  r.drawHud(g, scene, 0);
  assert.equal(termBox().y, 270 - 20 - 24, "terminal box sits at the bottom without touch controls");
  g.rects.length = 0;
  r.touchHud = true;
  r.drawHud(g, scene, 0);
  const box = termBox();
  assert.equal(box.y, 148 - 20, "terminal box is lifted when touch controls are visible");
  assert.ok(box.y + box.h <= 148, "terminal box ends above the highest touch button (top edge y150)");
});

test("applyDistortion draws strips from the offscreen buffer, never from the canvas itself (Fix Pass 6, B7)", () => {
  const canvas = new FakeCanvas();
  const r = new Renderer(canvas);
  r.distort = 0.35;
  r.distortX = 240;
  r.distortY = 135;
  r.applyDistortion(r.g, { x: 0, y: 0 });

  assert.ok(r.distortBuf, "distortion buffer is created");
  assert.equal(r.distortBuf.width, canvas.width);
  assert.equal(r.distortBuf.height, canvas.height);
  // The buffer's own context received exactly one draw: the canvas snapshot.
  assert.equal(r.distortBufCtx.draws.length, 1);
  assert.equal(r.distortBufCtx.draws[0].img, canvas, "buffer snapshots the visible canvas");
  // Every strip drawn to the visible canvas comes from the buffer.
  assert.ok(r.g.draws.length > 0, "distortion strips are drawn");
  assert.ok(r.g.draws.every((d) => d.img === r.distortBuf), "strips draw from the buffer");
  assert.ok(r.g.draws.every((d) => d.img !== canvas), "the canvas is never drawn onto itself");
  // Strip shape is unchanged: 9-arg drawImage with a 2px-high source strip.
  assert.ok(r.g.draws.every((d) => d.rest.length === 8 && d.rest[3] === 2));

  // The same buffer is reused on the next frame (no per-frame allocation).
  const buf = r.distortBuf;
  r.g.draws.length = 0;
  r.applyDistortion(r.g, { x: 0, y: 0 });
  assert.equal(r.distortBuf, buf, "buffer identity is preserved across frames");
  assert.ok(r.g.draws.every((d) => d.img === buf));
});

test("boss phase pips track the 2/3 and 1/3 thresholds (Evolution 4)", () => {
  let pips = bossPhasePips(30, 30);
  assert.deepEqual(pips.map((p) => p.passed), [false, false]);
  assert.equal(pips[0].next, true, "the 2/3 break is crossed first");
  assert.equal(pips[0].close, false);
  pips = bossPhasePips(21, 30); // 0.70: within 12% of the 2/3 break
  assert.equal(pips[0].next, true);
  assert.equal(pips[0].close, true);
  pips = bossPhasePips(15, 30); // 0.50: first break spent, second is next
  assert.deepEqual(pips.map((p) => p.passed), [true, false]);
  assert.equal(pips[1].next, true);
  assert.equal(pips[1].close, false);
  pips = bossPhasePips(12, 30); // 0.40: closing on the final break
  assert.equal(pips[1].close, true);
  pips = bossPhasePips(5, 30); // both breaks spent
  assert.deepEqual(pips.map((p) => p.passed), [true, true]);
  assert.ok(pips.every((p) => !p.next));
});

test("Upgrade Cache cosmetics swap palette frames, trail colours and HUD theme (Pass 5)", async () => {
  const { itemById } = await import("../js/meta.js");
  const r = new Renderer(new FakeCanvas());
  // defaults reproduce the base game exactly
  assert.equal(r.kaiSet(), r.sprites.kai);
  assert.deepEqual(r.trailColors, ["#55ffff", "#ff4fd8"]);
  assert.equal(r.hudTheme.energy, "#55ffff");
  // a bought palette builds a distinct frame set, cached per item
  const solar = itemById("palette:solar");
  r.setCosmetics({ palette: solar });
  const solarFrames = r.kaiSet();
  assert.notEqual(solarFrames, r.sprites.kai, "the palette variant replaces the base frames");
  assert.ok(solarFrames.idle.length > 0 && solarFrames.run.length > 0, "the variant has real frames");
  r.setCosmetics({ palette: solar });
  assert.equal(r.kaiSet(), solarFrames, "re-applying the same palette reuses the cached build");
  // trail + HUD defs land verbatim
  r.setCosmetics({ trail: itemById("trail:ember"), hud: itemById("hud:amber") });
  assert.deepEqual(r.trailColors, ["#ff6a00", "#ffcc33"]);
  assert.equal(r.hudTheme.energy, "#ffcc33");
  assert.equal(r.hudTheme.dash, "#ff6a00");
  // back to the free defaults restores the base look
  r.setCosmetics({ palette: itemById("palette:default"), trail: itemById("trail:default"), hud: itemById("hud:default") });
  assert.equal(r.kaiSet(), r.sprites.kai);
  assert.deepEqual(r.trailColors, ["#55ffff", "#ff4fd8"]);
});

test("renderer tick ages and prunes toasts in place (Fix Pass 4 hot-loop change)", () => {
  const r = new Renderer(new FakeCanvas());
  r.toast("ONE", 1);
  r.toast("TWO", 3);
  const arr = r.toasts;
  r.tick(1.5);
  assert.equal(r.toasts, arr, "toast array identity is preserved (no per-frame reallocation)");
  assert.deepEqual(r.toasts.map((t) => t.text), ["TWO"]);
  assert.ok(Math.abs(r.toasts[0].time - 1.5) < 1e-9, "surviving toast keeps ageing");
  r.tick(2);
  assert.deepEqual(r.toasts, []);
});
