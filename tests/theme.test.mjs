import test from "node:test";
import assert from "node:assert/strict";

/*
 * Round 3, Slice R3-5 — per-level backdrop variety. The renderer normally
 * needs a browser canvas; these tests reuse the minimal Canvas 2D stub
 * from renderer.test.mjs: every fillRect is recorded with its coordinates
 * and fillStyle, so two backdrops can be compared rect-for-rect without
 * pixels, and determinism is exact.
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
const { buildBackground, levelSeed, THEMES } = await import("../js/render/theme.js");
const { Renderer } = await import("../js/render/renderer.js");
const { GameScene } = await import("../js/game/scene.js");
const { VIEW_H } = await import("../js/config.js");

/** Serialises every painted rect of a backdrop (sky + all parallax layers). */
function paintOf(bg) {
  const rects = [...bg.sky._ctx.rects];
  for (const L of bg.layers) rects.push(...L.canvas._ctx.rects);
  return JSON.stringify(rects);
}

const LEVEL_IDS = ["1-1", "1-2", "1-3", "2-1", "2-2", "2-3", "3-1", "3-2", "3-3", "4-1", "4-2", "4-3", "5-1", "5-2", "5-3", "6-1", "6-2", "6-3"];

test("levelSeed is deterministic, a uint32, and distinct per level id", () => {
  assert.equal(levelSeed("1-1"), levelSeed("1-1"));
  assert.ok(Number.isInteger(levelSeed("1-1")) && levelSeed("1-1") >= 0 && levelSeed("1-1") < 2 ** 32);
  const seeds = new Set(LEVEL_IDS.map(levelSeed));
  assert.equal(seeds.size, LEVEL_IDS.length, "all 18 story levels hash to different seeds");
});

test("buildBackground is deterministic per (theme, level)", () => {
  for (const themeId of [1, 2, 3, 4, 5, 6]) {
    for (const id of ["1-1", "2-3", "5-2"]) {
      assert.equal(paintOf(buildBackground(themeId, id)), paintOf(buildBackground(themeId, id)), `theme ${themeId} level ${id}`);
    }
  }
});

test("two levels of one world paint different backdrops, in every world", () => {
  for (let world = 1; world <= 6; world++) {
    const a = paintOf(buildBackground(world, `${world}-1`));
    const b = paintOf(buildBackground(world, `${world}-2`));
    const c = paintOf(buildBackground(world, `${world}-3`));
    assert.notEqual(a, b, `world ${world}: level 1 and 2 share a backdrop`);
    assert.notEqual(a, c, `world ${world}: level 1 and 3 share a backdrop`);
  }
});

test("the plain theme backdrop is unchanged by the slice: no seed, null and 'endless' agree, seeded differs", () => {
  for (let themeId = 0; themeId <= 6; themeId++) {
    const plain = paintOf(buildBackground(themeId));
    assert.equal(plain, paintOf(buildBackground(themeId, null)), `theme ${themeId}: null seed differs from plain`);
    assert.equal(plain, paintOf(buildBackground(themeId, "endless")), `theme ${themeId}: 'endless' differs from plain`);
    assert.notEqual(plain, paintOf(buildBackground(themeId, `${themeId || 1}-1`)), `theme ${themeId}: seeded equals plain`);
  }
});

test("fogBand exists only when seeded, inside the viewport, and varies per level", () => {
  for (const themeId of [1, 2, 3, 4, 5, 6]) {
    assert.equal(buildBackground(themeId).fogBand, null, `theme ${themeId}: plain backdrop carries a fog band`);
    const bands = [`${themeId}-1`, `${themeId}-2`, `${themeId}-3`].map((id) => buildBackground(themeId, id).fogBand);
    for (const b of bands) {
      assert.ok(b.y >= 0 && b.y < VIEW_H, `fog band y ${b.y} outside the viewport`);
      assert.ok(b.h >= 16 && b.h <= 48, `fog band height ${b.h} outside 16..48`);
      assert.ok(b.y + b.h <= VIEW_H, "fog band overflows the viewport");
    }
    assert.equal(new Set(bands.map((b) => `${b.y}/${b.h}`)).size, 3, `theme ${themeId}: fog bands identical across its levels`);
  }
});

test("weatherCount is null when plain, in band when seeded, and varies per level", () => {
  for (const themeId of [1, 2, 3, 4, 5, 6]) {
    assert.equal(buildBackground(themeId).weatherCount, null, `theme ${themeId}: plain backdrop carries a weather count`);
    const counts = [`${themeId}-1`, `${themeId}-2`, `${themeId}-3`].map((id) => buildBackground(themeId, id).weatherCount);
    if (themeId === 2) {
      // lab's scanline has no particle count to vary
      assert.ok(counts.every((c) => c === null), "lab seeded backdrop carries a weather count");
      continue;
    }
    const [lo, hi] = themeId === 1 ? [44, 75] : [30, 53];
    for (const c of counts) assert.ok(c >= lo && c <= hi, `weather count ${c} outside ${lo}..${hi}`);
    assert.ok(new Set(counts).size > 1, `theme ${themeId}: weather count identical across its levels`);
  }
});

test("Renderer caches backdrops per (theme, level) and keeps the plain entry separate", () => {
  const r = new Renderer(new FakeCanvas(480, 270));
  assert.equal(r.theme(1, "1-1").bg, r.theme(1, "1-1").bg, "same level repaints instead of reusing the cache");
  assert.notEqual(r.theme(1, "1-1").bg, r.theme(1, "1-2").bg, "two levels share one cached backdrop");
  assert.equal(r.theme(1).bg, r.theme(1).bg, "plain theme backdrop is not cached");
  assert.notEqual(r.theme(1).bg, r.theme(1, "1-1").bg, "plain and seeded backdrops share a cache entry");
  assert.deepEqual(Object.keys(r.bgCache).sort(), ["1", "1:1-1", "1:1-2"], "cache keys are not (theme, level)");
});

test("drawBackground paints the fog band and the level's weather density", () => {
  const r = new Renderer(new FakeCanvas(480, 270));
  const fog = THEMES[1].fog;
  const seeded = r.theme(1, "1-1").bg;
  r.g.rects.length = 0;
  r.drawBackground(r.g, seeded, { x: 0, y: 0 }, 0, 1);
  const fogRects = r.g.rects.filter((q) => q.fillStyle === fog);
  assert.equal(fogRects.length, 1, "seeded backdrop paints no fog band");
  assert.equal(fogRects[0].y, seeded.fogBand.y, "fog band painted at the wrong height");
  assert.equal(fogRects[0].h, seeded.fogBand.h, "fog band painted at the wrong thickness");
  const rain = r.g.rects.filter((q) => q.fillStyle === "rgba(160,180,255,0.25)");
  assert.equal(rain.length, seeded.weatherCount, "rain count does not match the level's weather density");

  const plain = r.theme(1).bg;
  r.g.rects.length = 0;
  r.drawBackground(r.g, plain, { x: 0, y: 0 }, 0, 1);
  assert.equal(r.g.rects.filter((q) => q.fillStyle === fog).length, 0, "plain backdrop paints a fog band");
  assert.equal(r.g.rects.filter((q) => q.fillStyle === "rgba(160,180,255,0.25)").length, 60, "plain backdrop rain count changed");
});

test("render() wires the level backdrop for story scenes and the plain one for Endless", () => {
  const r = new Renderer(new FakeCanvas(480, 270));
  const story = new GameScene({ levelId: "1-2", seed: 7 });
  r.render(story, { noHud: true });
  assert.ok(r.bgCache["1:1-2"], "story scene did not cache its level backdrop");
  assert.equal(r.bgCache["1:1-2"].fogBand === null, false, "story scene used the plain backdrop");

  const endless = new GameScene({ mode: "endless", seed: 7 });
  r.render(endless, { noHud: true });
  assert.ok(r.bgCache["0"], "endless scene did not cache the plain theme backdrop");
  assert.equal(r.bgCache["0"].fogBand, null, "endless scene used a seeded backdrop");
  assert.equal(r.bgCache["0:endless"], undefined, "endless scene seeded its backdrop by id");
});
