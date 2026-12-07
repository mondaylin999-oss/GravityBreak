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

/* ------------------------------------------------------------------ *
 * R4-5 HUD collisions the test above does not cover: (a) the Endless
 * right-hand score stack vs. the touch pause button, (b) the toast
 * stack vs. the boss mode line, (c) the footer name colour lift.
 * ------------------------------------------------------------------ */
test("endless score stack clears the touch pause button (R4-5)", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const renderer = readFileSync(new URL("../js/render/renderer.js", import.meta.url), "utf8");
  // Pause button rect, parsed from the same CSS as the test above.
  const base = cssRule(css, /#touch button \{([^}]*)\}/);
  const pr = { ...base, ...cssRule(css, /\.t-pause \{([^}]*)\}/) };
  const pause = { x: STAGE.w - pr.right - pr.width, y: pr.top, w: pr.width, h: pr.height };
  // The stack's right anchor switches on touchHud; desktop is unchanged.
  const anchor = renderer.match(/const stackX = this\.touchHud \? VIEW_W - (\d+) : VIEW_W - (\d+);/);
  assert.ok(anchor, "endless stack anchor switches on touchHud");
  const touchRight = STAGE.w - Number(anchor[1]);
  const deskRight = STAGE.w - Number(anchor[2]);
  assert.equal(deskRight, STAGE.w - 8, "desktop anchor unchanged");
  assert.match(renderer, /drawText\(g, `\$\{Math\.round\(E\.score\)\}`, stackX, 8,/, "score is drawn from the stack anchor");
  assert.match(renderer, /drawText\(g, `\$\{E\.best\}M`, stackX, 18,/, "best is drawn from the stack anchor");
  // Multiplier glyphs, worst case: "X5" at scale 2 -> width 2*6*2-2, height 7*2.
  const mult = renderer.match(/drawText\(g, `X\$\{E\.multiplier\}`, stackX, (\d+), \{ align: "right", color: mc, scale: E\.multiplier >= 3 \? 2 : 1 \}\)/);
  assert.ok(mult, "multiplier is drawn from the stack anchor");
  const mw = 2 * 6 * 2 - 2, mh = 7 * 2;
  const zoneTouch = { x: touchRight - mw, y: Number(mult[1]), w: mw, h: mh };
  const zoneDesk = { x: deskRight - mw, y: Number(mult[1]), w: mw, h: mh };
  assert.ok(overlaps(zoneDesk, pause), "geometry check is live: at the desktop anchor the scale-2 multiplier would sit behind the pause button");
  assert.ok(!overlaps(zoneTouch, pause), `touch anchor moves the multiplier (${zoneTouch.x},${zoneTouch.y},${zoneTouch.w}x${zoneTouch.h}) clear of the pause button (${pause.x},${pause.y},${pause.w}x${pause.h})`);
  assert.ok(zoneTouch.x >= 0, "relocated multiplier stays on stage");
  // The score/best rows never reach the pause button's top edge at any anchor.
  for (const y of [8, 18]) assert.ok(y + 7 <= pause.y, `stack row at y${y} ends above the pause button`);
});

test("toasts start below the boss mode line (R4-5)", () => {
  const renderer = readFileSync(new URL("../js/render/renderer.js", import.meta.url), "utf8");
  const mode = renderer.match(/const modeY = scene\.boss \? (\d+) : (\d+);/);
  assert.ok(mode, "mode line Y is boss-dependent");
  const off = renderer.match(/const toastY = bossModeLine \? (\d+) : (\d+);/);
  assert.ok(off, "toast stack Y offsets when a boss mode line is present");
  const bossLineY = Number(mode[1]), plainLineY = Number(mode[2]);
  const bossToastY = Number(off[1]), plainToastY = Number(off[2]);
  // 5x7 glyphs: a line drawn at y occupies y..y+7; both pairings must clear.
  assert.ok(bossLineY + 7 < bossToastY, `boss mode line (glyphs to y${bossLineY + 7}) clears the toast stack (y${bossToastY})`);
  assert.ok(plainLineY + 7 < plainToastY, `plain mode line (glyphs to y${plainLineY + 7}) clears the toast stack (y${plainToastY})`);
  assert.equal(plainToastY, 46, "non-boss toast stack position unchanged");
  // The offset is gated on exactly the draws that produce a mode line.
  assert.match(renderer, /const bossModeLine = !scene\.endless && scene\.boss && \(scene\.trial \|\| scene\.rush \|\| scene\.practice \|\| scene\.echo\);/, "offset condition matches the mode-line draws");
  assert.match(renderer, /toastY \+ i \* 14/, "toast rows stack from the computed offset");
});

test("story footer level name uses the lifted muted tone (R4-5)", () => {
  const renderer = readFileSync(new URL("../js/render/renderer.js", import.meta.url), "utf8");
  assert.match(renderer, /drawText\(g, `\$\{scene\.def\.id\} \$\{scene\.def\.name\}`, 8, footY, \{ color: "#9aa0b5" \}\)/, "footer name lifted from #6b6f82 to the muted #9aa0b5 the timer uses");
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

/* ------------------------------------------------------------------ *
 * Pass 22 (R4-1): every screen is reachable — the screen is its own
 * scroll container. Before this, .screen had NO overflow handling at
 * all (the stylesheet's only overflow rules were body:hidden and the
 * .scroll panels): content taller than the 270px stage spilled past
 * it with no scroll path, which is why the Settings BACK button sat
 * below the fold in the round-3 live re-test. These guards pin the
 * mechanism; the settings-row pin keeps the reason measured.
 * ------------------------------------------------------------------ */

test("screens scroll: .screen is a scroll container that starts at the top", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const rule = css.match(/\.screen \{([^}]*)\}/);
  assert.ok(rule, ".screen rule exists");
  assert.match(rule[1], /overflow-y:\s*auto/, "an overflowing screen scrolls instead of spilling unreachable");
  assert.match(rule[1], /justify-content:\s*flex-start/, "content anchors at the top so the scroll origin is the first row");
  assert.match(rule[1], /touch-action:\s*pan-y/, "touch drags pan the screen despite the shell's global touch-action: none");
  assert.match(rule[1], /overscroll-behavior:\s*contain/, "screen scrolling never chains to the page behind it");
});

test("screens that fit stay centred: auto margins split the free space", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  assert.match(css, /\.screen > :first-child \{\s*margin-top:\s*auto/, "first child takes the top share of free space");
  assert.match(css, /\.screen > :last-child \{\s*margin-bottom:\s*auto/, "last child takes the bottom share; both collapse to 0 when the screen overflows and scrolls");
});

test("the world map opts out of screen scrolling and centering", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const map = css.match(/\.mapscreen \{([^}]*)\}/);
  assert.ok(map, ".mapscreen rule exists");
  assert.match(map[1], /overflow:\s*hidden/, "the map is a fixed full-stage overlay and never scrolls");
  assert.match(css, /\.screen\.mapscreen > :first-child \{\s*margin-top:\s*0/, "the map bar stays pinned to the top edge");
  assert.match(css, /\.screen\.mapscreen > :last-child \{\s*margin-bottom:\s*0/, "no auto-margin centering inside the map overlay");
});

test("the reset-progress confirm stays centred on the visible stage", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const rule = css.match(/\.confirm \{([^}]*)\}/);
  assert.ok(rule, ".confirm rule exists");
  assert.match(rule[1], /position:\s*fixed/, "fixed positions against the transformed stage, so the modal is centred on view even when the settings column is scrolled");
});

test("inner .scroll panels pan on touch too", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const rule = css.match(/\.scroll \{([^}]*)\}/);
  assert.ok(rule, ".scroll rule exists");
  assert.match(rule[1], /touch-action:\s*pan-y/, "panel scrolling works by touch drag inside the touch-action: none shell");
});

test("the settings screen's measured size is why the scroll mechanism must exist", () => {
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  const start = screens.indexOf("export function settingsScreen");
  const end = screens.indexOf("export function controlsScreen");
  assert.ok(start >= 0 && end > start, "settingsScreen source located");
  const slice = screens.slice(start, end);
  const rows = (slice.match(/\.\.\.(slider|seg|segComfort|segAssist)\(/g) || []).length;
  assert.equal(rows, 14, "settings builds 14 control rows (3 sliders, 4 + 3 + 4 segmented controls)");
  const labels = (slice.match(/h\("label", \{\}, "(COMFORT|Display|ASSIST \(STORY\))"\)/g) || []).length;
  assert.equal(labels, 3, "plus 3 section-label rows = a 17-row grid, taller than the 270px stage on its own");
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  assert.match(css.match(/\.screen \{([^}]*)\}/)[1], /overflow-y:\s*auto/, "and the .screen scroll container is what keeps all 17 rows + BACK reachable");
});

/* ------------------------------------------------------------------ *
 * Round 4, Slice R4-4: touch targets & type on coarse pointers.
 * Menu buttons were ≈22px tall and seg/binds buttons ≈16px — half
 * the 44px standard Fix Pass 1 applied to the in-game touch
 * buttons. The fix is one @media (pointer: coarse) block: it must
 * exist, carry the 32px stage-px floor (≥40px on screen at phone
 * scales), and leave the base rules — what fine pointers render —
 * untouched. The map node hit areas are pinned OUT: they are sized
 * to the drawn nodes, whose neighbours sit 28–38px away.
 * ------------------------------------------------------------------ */

// The R4-4 block is the last thing in the stylesheet; slice from its
// media query to EOF so the rule matches below cannot pick up the
// base rules (or the portrait hint's earlier coarse query).
function coarseBlock(css) {
  const at = css.indexOf("@media (pointer: coarse) {");
  assert.ok(at >= 0, "the coarse-pointer media block exists");
  return css.slice(at);
}

function minHeightPx(ruleBody) {
  const m = ruleBody.match(/min-height:\s*(\d+)px/);
  assert.ok(m, "rule carries a px min-height");
  return Number(m[1]);
}

test("coarse pointers: menu buttons reach the 32px floor, fine pointers unchanged", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const block = coarseBlock(css);
  const generic = block.match(/button:not\(\.node-hit\) \{([^}]*)\}/);
  assert.ok(generic, "the generic button rule excludes the map node hit areas");
  assert.ok(minHeightPx(generic[1]) >= 32, "menu buttons are at least 32px tall in stage px on touch devices");
  const base = css.match(/^button \{([^}]*)\}/m);
  assert.ok(base, "base button rule exists");
  assert.doesNotMatch(base[1], /min-height/, "the base rule carries no min-height — desktop rendering is unchanged");
  assert.match(base[1], /padding:\s*4px 10px/, "the base padding is the pre-R4-4 value");
});

test("coarse pointers: seg, binds and world buttons grow to the same floor", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const block = coarseBlock(css);
  for (const sel of [".seg button", ".binds button", ".world button"]) {
    const rule = block.match(new RegExp(sel.replace(".", "\\.") + " \\{([^}]*)\\}"));
    assert.ok(rule, `${sel} grows inside the coarse block`);
    assert.ok(minHeightPx(rule[1]) >= 32, `${sel} reaches the 32px floor (was ≈16–18px)`);
  }
  const name = block.match(/input\.name \{([^}]*)\}/);
  assert.ok(name && minHeightPx(name[1]) >= 32, "the endless name field is a full-height tap target too");
  const range = block.match(/input\[type="range"\] \{([^}]*)\}/);
  assert.ok(range, "sliders grow inside the coarse block");
  const h = range[1].match(/height:\s*(\d+)px/);
  assert.ok(h && Number(h[1]) >= 24, "slider tracks are at least 24px tall to grab (was 10px)");
});

test("coarse pointers: .small lifts 8px to 9px on touch only", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const block = coarseBlock(css);
  const small = block.match(/\.small \{([^}]*)\}/);
  assert.ok(small, ".small is restated inside the coarse block");
  assert.match(small[1], /font-size:\s*9px/, "small print reads one step larger under a thumb");
  const base = css.match(/\.small \{([^}]*)\}/);
  assert.match(base[1], /font-size:\s*8px/, "the base .small stays 8px — fine pointers keep the dense layout");
});

test("coarse pointers: the in-game touch buttons and map nodes keep their sizes", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const block = coarseBlock(css);
  assert.doesNotMatch(block, /#touch/, "the 44px in-game touch controls are not restated or resized");
  const hit = css.match(/\.node-hit \{([^}]*)\}/);
  assert.ok(hit, ".node-hit rule exists");
  assert.match(hit[1], /width:\s*20px/, "node hit areas stay matched to the drawn nodes");
  assert.match(hit[1], /height:\s*22px/, "node hit areas stay matched to the drawn nodes");
  assert.doesNotMatch(hit[1], /min-height/, "no min-height leaks into the node hit areas");
});
