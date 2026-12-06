import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEVELS } from "../js/levels/levelManager.js";
import { LEVEL_1_1 } from "../js/levels/world1.js";
import { parseLevel } from "../js/levels/format.js";

/*
 * Source-level guards for two UI behaviours that need a real DOM to exercise
 * end-to-end (the menu screens / game shell are not Node-importable). They pin
 * the fixes so a future edit cannot silently reintroduce the bugs.
 */

test("title logo glitch is transient: 'BREAK' is not permanently flipped", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const base = css.match(/\.title \.flip \{([^}]*)\}/);
  assert.ok(base, ".title .flip rule exists");
  assert.ok(!/transform\s*:/.test(base[1]), "base .flip rule must not set a permanent transform");
  assert.match(base[1], /animation:\s*title-settle/, "base .flip rule runs the one-shot settle animation");
  const settle = css.match(/@keyframes title-settle \{([\s\S]*?)\n\}/);
  assert.ok(settle, "title-settle keyframes exist");
  assert.match(settle[1], /100%\s*\{\s*transform:\s*scaleY\(1\)/, "the animation ends upright, on the correct text");
});

/* ------------------------------------------------------------------ *
 * Touch controls vs HUD text (play-test item 3): with touch visible the
 * level name / timer move to (8.. / ..472, y27) and the terminal box
 * ends at y148 (see Renderer.drawHud). This parses the real button
 * geometry out of style.css and proves no button rect overlaps any of
 * those HUD text zones on the 480x270 stage.
 * ------------------------------------------------------------------ */
const STAGE = { w: 480, h: 270 };
function cssRule(css, selectorRe) {
  const m = css.match(selectorRe);
  assert.ok(m, `CSS rule found: ${selectorRe}`);
  const out = {};
  for (const key of ["left", "right", "top", "bottom", "width", "height"]) {
    const v = m[1].match(new RegExp(`${key}:\\s*(\\d+)px`));
    if (v) out[key] = Number(v[1]);
  }
  return out;
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("touch buttons never overlap the HUD text zones used when touch is visible", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const base = cssRule(css, /#touch button \{([^}]*)\}/);
  // Movement and sprint live on the dual-zone stick now (TOUCH_STICK.md);
  // its zone is checked against the same HUD zones below.
  const names = ["jump", "dash", "atk", "shot", "grav", "hook", "pause"];
  const buttons = names.map((n) => {
    const rule = { ...base, ...cssRule(css, new RegExp(`\\.t-${n} \\{([^}]*)\\}`)) };
    const w = rule.width ?? base.width;
    const h = rule.height ?? base.height;
    const x = rule.left ?? STAGE.w - rule.right - w;
    const y = rule.top ?? STAGE.h - rule.bottom - h;
    return { n, x, y, w, h };
  });
  for (const b of buttons) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= STAGE.w && b.y + b.h <= STAGE.h, `${b.n} stays on stage`);
    // Buttons are circles (border-radius: 50%): diagonal neighbours in the
    // D-pad cluster have overlapping bounding boxes but disjoint circles.
    for (const o of buttons) {
      if (o === b) continue;
      const d = Math.hypot(b.x + b.w / 2 - (o.x + o.w / 2), b.y + b.h / 2 - (o.y + o.h / 2));
      assert.ok(d >= (b.w + o.w) / 2, `${b.n} circle does not overlap ${o.n} circle (centre distance ${d.toFixed(1)})`);
    }
  }
  // HUD text zones in touch mode (5x7 font, 6px advance -> width = len*6-1, height 7)
  const nameW = Math.max(...LEVELS.map((l) => `${l.id} ${l.name}`.length * 6 - 1));
  const zones = [
    { n: "level name", x: 8, y: 27, w: nameW, h: 7 },
    { n: "timer", x: STAGE.w - 8 - ("59:59.99".length * 6 - 1), y: 27, w: "59:59.99".length * 6 - 1, h: 7 },
    // terminal (ECHO hint) box: full-width box, bottom edge at y148, 1-4 lines
    ...[1, 2, 3, 4].map((lines) => ({ n: `terminal box (${lines} lines)`, x: 20, y: 148 - (lines * 10 + 10), w: 440, h: lines * 10 + 10 })),
  ];
  for (const b of buttons)
    for (const z of zones) assert.ok(!overlaps(b, z), `${b.n} button (${b.x},${b.y},${b.w}x${b.h}) must not cover the ${z.n} zone (${z.x},${z.y},${z.w}x${z.h})`);
  // The stick zone (the movement thumb's landing area, bottom-left)
  // stays on stage and clear of the same HUD text zones.
  const zr = cssRule(css, /#touch \.stick-zone \{([^}]*)\}/);
  const zone = { n: "stick zone", x: zr.left ?? 0, y: STAGE.h - (zr.bottom ?? 0) - zr.height, w: zr.width, h: zr.height };
  assert.ok(zone.x >= 0 && zone.y >= 0 && zone.x + zone.w <= STAGE.w && zone.y + zone.h <= STAGE.h, "stick zone stays on stage");
  for (const z of zones) assert.ok(!overlaps(zone, z), `stick zone (${zone.x},${zone.y},${zone.w}x${zone.h}) must not cover the ${z.n} zone (${z.x},${z.y},${z.w}x${z.h})`);
});

test("the shell tells the renderer when touch controls are visible", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const fn = main.slice(main.indexOf("updateTouchVisibility()"), main.indexOf("rebind(action"));
  assert.match(fn, /this\.renderer\.touchHud = visible/, "updateTouchVisibility forwards visibility to the renderer");
  const renderer = readFileSync(new URL("../js/render/renderer.js", import.meta.url), "utf8");
  assert.match(renderer, /this\.touchHud \? 27 : VIEW_H - 14/, "footer text relocates in touch mode");
  assert.match(renderer, /this\.touchHud \? 148 - h : VIEW_H - h - 24/, "terminal box relocates in touch mode");
});

test("1-1 teaches the sprint jump on a terminal right before the first wide gap", () => {
  const lvl = parseLevel(LEVEL_1_1);
  const teach = lvl.terminals.find((t) => /roof breaks right here/i.test(t.text));
  assert.ok(teach, "the pre-gap teaching terminal exists");
  assert.match(teach.text, /Hold SHIFT to sprint/);
  assert.match(teach.text, /SPACE at the very edge/);
  // First gap in room A: the ground row (14) is solid up to tile x=9, then breaks.
  const ground = LEVEL_1_1.rows[14].slice(0, 30);
  assert.equal(ground.indexOf("."), 9, "first gap starts at tile 9");
  assert.ok(teach.tx < 9, `teaching terminal (tile ${teach.tx}) stands before the gap (tile 9)`);
  assert.ok(teach.ty === 13, "teaching terminal is on the player's row, in the start area");
});

test("dash teaching matches the code: ground or air, from standstill, invulnerable mid-dash", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(main, /dash: \["DASH", "PRESS F TO DASH - FAST BURST ON GROUND OR IN AIR"\]/, "acquisition banner says ground or air");
  const w1 = readFileSync(new URL("../js/levels/world1.js", import.meta.url), "utf8");
  assert.match(w1, /on the ground or in mid-air, even from a standstill/, "1-3 outro (where dash is earned) says ground or air, even from standstill");
  assert.match(w1, /Nothing can hurt you mid-dash/, "1-3 outro states mid-dash invulnerability");
});

test("endless game-over screen explains what the name form and SAVE NAME button do", () => {
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  assert.match(screens, /"SAVE NAME"/, "the button is labelled for what it saves");
  assert.ok(!screens.includes('}, "SAVE")'), "the ambiguous bare SAVE label is gone");
  assert.match(screens, /YOUR SCORE IS SAVED WHEN YOU LEAVE THIS SCREEN — THIS BOX ONLY SETS THE NAME ON THE BOARD\./, "a line explains the score is saved on exit and the box only sets the name");
});

test("restarting a level skips an intro already seen this session", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(main, /this\.seenIntros = new Set\(\)/, "the shell tracks seen intros per session");
  const startLevel = main.slice(main.indexOf("startLevel(id)"), main.indexOf("startEndless()"));
  assert.match(startLevel, /if \(this\.seenIntros\.has\(id\)\) this\.beginPlay\(\)/, "a seen intro goes straight to play");
  assert.match(startLevel, /this\.seenIntros\.add\(id\)[\s\S]*this\.startDialog\(def\.intro/, "a first entry records the intro, then plays it");
});

/* ------------------------------------------------------------------ *
 * Web-release polish (Fix Pass 7): viewport zoom, social/PWA meta,
 * reduced motion and the portrait rotate hint. All DOM-level concerns,
 * so they are pinned as source guards like the tests above.
 * ------------------------------------------------------------------ */

test("viewport allows pinch zoom (no user-scalable=no / maximum-scale)", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const viewport = html.match(/<meta name="viewport" content="([^"]*)"/);
  assert.ok(viewport, "viewport meta exists");
  assert.match(viewport[1], /width=device-width/, "viewport keeps device width");
  assert.match(viewport[1], /initial-scale=1/, "viewport keeps initial scale");
  assert.ok(!/user-scalable/.test(viewport[1]), "pinch zoom is not disabled");
  assert.ok(!/maximum-scale/.test(viewport[1]), "zoom is not capped");
});

test("index.html carries description, theme-color and social meta", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<meta name="description" content="[^"]*GRAVITY BREAK[^"]*"/, "meta description present");
  assert.match(html, /<meta name="theme-color" content="#07040f"/, "theme-color matches the game background");
  assert.match(html, /<meta property="og:title" content="GRAVITY BREAK"/, "og:title");
  assert.match(html, /<meta property="og:description" content="[^"]+"/, "og:description");
  assert.match(html, /<meta property="og:type" content="website"/, "og:type");
  assert.match(html, /<meta property="og:url" content="https:\/\/gravitybreak\.pages\.dev\/"/, "og:url");
  assert.match(html, /<meta name="twitter:card" content="summary"/, "twitter:card");
  assert.match(html, /<meta name="twitter:title" content="GRAVITY BREAK"/, "twitter:title");
  assert.match(html, /<meta name="twitter:description" content="[^"]+"/, "twitter:description");
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest"/, "manifest is linked");
  assert.match(html, /<link rel="apple-touch-icon" href="icons\/icon\.svg"/, "apple-touch-icon is linked");
});

test("PWA manifest is valid and points at the SVG icon", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.webmanifest", import.meta.url), "utf8"));
  assert.equal(manifest.name, "GRAVITY BREAK");
  assert.equal(manifest.short_name, "GravityBreak");
  assert.equal(manifest.start_url, ".");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.orientation, "landscape");
  assert.equal(manifest.background_color, "#07040f", "background matches the game background");
  assert.equal(manifest.theme_color, "#07040f", "theme matches the game background");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 1, "manifest declares icons");
  const icon = manifest.icons.find((i) => i.src === "icons/icon.svg");
  assert.ok(icon, "manifest icon is the SVG file icon");
  assert.equal(icon.sizes, "any");
  assert.equal(icon.purpose, "any");
  const svg = readFileSync(new URL("../icons/icon.svg", import.meta.url), "utf8");
  assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, "icon.svg is an SVG document");
  assert.match(svg, /#55ffff/, "icon uses the neon cyan of the game palette");
  assert.match(svg, /#ff4fd8/, "icon uses the neon magenta of the game palette");
});

test("prefers-reduced-motion disables CSS animation and defaults shake off", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const block = css.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/);
  assert.ok(block, "a reduced-motion media query exists");
  assert.match(block[1], /\.title \.flip \{\s*animation: none/, "title glitch settle is disabled");
  assert.match(block[1], /\.blink \{\s*animation: none/, "blink is disabled");
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(main, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/, "the shell reads the OS preference");
  assert.match(main, /effectiveShake\(\) \{\s*return effectiveToggle\(/, "effective shake is computed through the shared toggle decision");
  assert.match(main, /chosen: this\.shakeChosen, saved: this\.save\.data\.settings\.screenShake/, "an explicit Settings choice wins over the default");
  assert.match(main, /effectiveReducedMotion\(\) \{\s*return effectiveReducedMotion\(this\.reducedMotion, this\.save\.data\.settings\.comfort\.reducedMotion\);/, "the override defers to the OS query on AUTO (Slice R3-2)");
  assert.match(main, /settings: \{ screenShake: this\.effectiveShake\(\) \}/, "scenes are created with the effective shake");
});

test("prefers-reduced-motion also damps the canvas effects (Fix Pass 10)", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  // Slice R3-2 decouples the effects decision from shake: flashing
  // effects have their own setting and their own explicit-choice
  // tracking, sharing only the toggle-decision helper with shake.
  assert.match(main, /effectiveEffects\(\) \{\s*return effectiveToggle\(/, "the effects decision goes through the shared toggle decision");
  assert.match(main, /chosen: this\.fxChosen, saved: this\.save\.data\.settings\.comfort\.flashing/, "flashing effects have their own explicit-choice tracking, separate from shake");
  assert.doesNotMatch(main, /effectiveEffects\(\) \{\s*return this\.effectiveShake\(\);/, "the effects decision no longer mirrors shake");
  assert.match(main, /applyEffects\(\) \{/, "effects are pushed to renderer/scene in one place");
  assert.match(main, /this\.renderer\.reducedFx = !fx;/, "the renderer is told when reduced-flash is in force");
  assert.match(main, /REDUCED_FX_PARTICLE_SCALE = 0\.25/, "particle bursts are scaled down under reduced-flash");
  assert.match(main, /this\.scene\.particles\.scale = this\.particleScale \* \(fx \? 1 : REDUCED_FX_PARTICLE_SCALE\)/, "the particle scale combines quality and reduced-flash multipliers");
  const renderer = readFileSync(new URL("../js/render/renderer.js", import.meta.url), "utf8");
  assert.match(renderer, /this\.reducedFx = false;/, "the renderer defaults to full effects");
  assert.match(renderer, /if \(this\.distort > 0 && this\.quality !== "low" && !this\.reducedFx\) this\.applyDistortion\(g, cam\);/, "gravity distortion is skipped under reduced-flash");
  assert.match(renderer, /this\.reducedFx \? 0\.15 \+ w\.strength \* 0\.15/, "the boss screen-warning strobe renders steady under reduced-flash");
  assert.match(renderer, /this\.reducedFx \? 0\.15 : 0\.6/, "the full-screen flash overlay is capped under reduced-flash");
});

test("portrait rotate hint is CSS-only and can only appear on small touch screens in portrait", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<div id="rotate-hint" aria-hidden="true">ROTATE DEVICE FOR THE FULL SCREEN<\/div>/, "the hint element exists with the game-style message");
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const base = css.match(/#rotate-hint \{([^}]*)\}/);
  assert.ok(base, "#rotate-hint base rule exists");
  assert.match(base[1], /display:\s*none/, "the hint is hidden by default (landscape / desktop)");
  const media = css.match(/@media \(orientation: portrait\) and \(pointer: coarse\) and \(max-width: 700px\) \{([\s\S]*?)\n\}/);
  assert.ok(media, "the hint only appears in portrait on small coarse-pointer screens");
  assert.match(media[1], /#rotate-hint \{\s*display: block/, "the media query shows the hint");
  assert.match(media[1], /pointer-events: none/, "the hint can never block input");
});

test("chip reader header shows the computed fragment total, never a hardcoded one", () => {
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  assert.ok(!/\/\d+ FRAGMENTS DECRYPTED/.test(screens), "no hardcoded fragment total in the archive header");
  assert.match(screens, /Object\.keys\(CHIP_LORE\)\.length/, "the header total is computed from the CHIP_LORE registry");
  assert.match(screens, /\$\{found\.length\}\/\$\{totalFragments\} FRAGMENTS DECRYPTED/, "the header renders found/computed-total");
});
