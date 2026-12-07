import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { defaultComfort, sanitizeComfort, effectiveReducedMotion, effectiveToggle, hapticFor, tryVibrate } from "../js/comfort.js";
import { migrate } from "../js/save.js";

/*
 * Comfort pack (Evolution Round 3, Slice R3-2): decoupled flashing /
 * shake controls, a reduced-motion override, and touch haptics.
 */

test("sanitizeComfort: defaults for missing/junk, closed sets for real values", () => {
  assert.deepEqual(defaultComfort(), { flashing: true, reducedMotion: "auto", haptics: true });
  assert.deepEqual(sanitizeComfort(undefined), defaultComfort());
  assert.deepEqual(sanitizeComfort(null), defaultComfort());
  assert.deepEqual(sanitizeComfort("on"), defaultComfort());
  // Explicit OFF survives; junk falls back to the ON default (mirrors
  // the screenShake `!== false` migrate rule).
  assert.deepEqual(sanitizeComfort({ flashing: false, reducedMotion: "on", haptics: false }), { flashing: false, reducedMotion: "on", haptics: false });
  assert.deepEqual(sanitizeComfort({ flashing: "yes", reducedMotion: "bogus", haptics: 0 }), { flashing: true, reducedMotion: "auto", haptics: true });
  assert.deepEqual(sanitizeComfort({ flashing: 1, reducedMotion: "off", haptics: "no" }), { flashing: true, reducedMotion: "off", haptics: true });
  // Every legal mode round-trips.
  for (const mode of ["auto", "on", "off"]) assert.equal(sanitizeComfort({ reducedMotion: mode }).reducedMotion, mode);
});

test("migrate: older saves gain comfort defaults; junk comfort is sanitised", () => {
  const old = migrate({ version: 2, settings: { master: 0.5 }, progress: { unlocked: ["1-1"] } });
  assert.deepEqual(old.settings.comfort, defaultComfort());
  const junk = migrate({ version: 3, settings: { comfort: { flashing: "lots", reducedMotion: "maybe", haptics: null } } });
  assert.deepEqual(junk.settings.comfort, defaultComfort());
  const kept = migrate({ version: 3, settings: { comfort: { flashing: false, reducedMotion: "off", haptics: false } } });
  assert.deepEqual(kept.settings.comfort, { flashing: false, reducedMotion: "off", haptics: false });
});

test("effectiveReducedMotion: override wins outright, AUTO defers to the OS query", () => {
  assert.equal(effectiveReducedMotion(true, "auto"), true);
  assert.equal(effectiveReducedMotion(false, "auto"), false);
  assert.equal(effectiveReducedMotion(false, "on"), true);
  assert.equal(effectiveReducedMotion(true, "on"), true);
  assert.equal(effectiveReducedMotion(true, "off"), false);
  assert.equal(effectiveReducedMotion(false, "off"), false);
  // Junk modes fall through to the OS value via the sanitiser, never here.
  assert.equal(effectiveReducedMotion(true, undefined), true);
});

test("effectiveToggle decision matrix: OS x chosen x saved (shake and flashing share it)", () => {
  // No reduced motion in force: the saved value always stands.
  assert.equal(effectiveToggle({ reduced: false, chosen: false, saved: true }), true);
  assert.equal(effectiveToggle({ reduced: false, chosen: false, saved: false }), false);
  assert.equal(effectiveToggle({ reduced: false, chosen: true, saved: false }), false);
  // Reduced motion in force, no explicit choice: defaults OFF.
  assert.equal(effectiveToggle({ reduced: true, chosen: false, saved: true }), false);
  assert.equal(effectiveToggle({ reduced: true, chosen: false, saved: false }), false);
  // Reduced motion in force, explicit choice: ON or OFF is respected.
  assert.equal(effectiveToggle({ reduced: true, chosen: true, saved: true }), true);
  assert.equal(effectiveToggle({ reduced: true, chosen: true, saved: false }), false);
});

test("hapticFor: damage, death, checkpoint and boss phase carry pulses; other sounds do not", () => {
  assert.equal(hapticFor("hurt"), 30);
  assert.equal(hapticFor("death"), 80);
  assert.equal(hapticFor("checkpoint"), 15);
  assert.deepEqual(hapticFor("bossPhase"), [40, 60, 40]);
  for (const name of ["gravity", "jump", "shot", "uiClick", "bossIntro", "levelStart", "coin", undefined, ""]) assert.equal(hapticFor(name), null);
});

test("tryVibrate gating: setting, touch device and a real vibrate function are all required", () => {
  const calls = [];
  const nav = { vibrate: (p) => calls.push(p) };
  const on = { enabled: true, isTouch: true };
  assert.equal(tryVibrate(nav, on, 30), true);
  assert.deepEqual(calls, [30]);
  assert.equal(tryVibrate(nav, on, [40, 60, 40]), true);
  assert.deepEqual(calls, [30, [40, 60, 40]]);
  // Each gate blocks the call.
  assert.equal(tryVibrate(nav, { enabled: false, isTouch: true }, 30), false);
  assert.equal(tryVibrate(nav, { enabled: true, isTouch: false }, 30), false);
  assert.equal(tryVibrate({}, on, 30), false);
  assert.equal(tryVibrate(null, on, 30), false);
  assert.equal(tryVibrate({ vibrate: "yes" }, on, 30), false);
  assert.equal(calls.length, 2);
  // A throwing vibrate implementation never propagates.
  assert.equal(tryVibrate({ vibrate: () => { throw new Error("nope"); } }, on, 30), false);
});

/* ------------------------------------------------ source guards */

function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = `${dir}/${entry}`;
    if (statSync(p).isDirectory()) walkJs(p, out);
    else if (entry.endsWith(".js")) out.push(p);
  }
  return out;
}

test("haptics live only in the shell: no vibrate call outside js/comfort.js and its Game wrapper", () => {
  const root = new URL("../js/", import.meta.url).pathname.replace(/\/$/, "");
  const files = walkJs(root);
  const withVibrate = files.filter((f) => /vibrate/.test(readFileSync(f, "utf8")));
  assert.deepEqual(
    withVibrate.map((f) => f.slice(root.length + 1)),
    ["comfort.js", "main.js"],
    "only the comfort module and the shell mention vibration"
  );
  // Exactly one real navigator vibration in the whole game: the
  // `nav.vibrate(pattern)` inside tryVibrate. (`this.vibrate(pulse)` in
  // main.js is the shell calling its own guarded wrapper, not the
  // navigator; prose mentions in comments do not count.)
  const calls = files.map((f) => readFileSync(f, "utf8")).join("\n").match(/nav\.vibrate\(/g) || [];
  assert.equal(calls.length, 1, "one nav.vibrate() call site (comfort.js tryVibrate)");
  for (const dir of ["game", "entities", "render", "audio", "input", "levels", "engine"]) {
    const hit = files.filter((f) => f.startsWith(`${root}${dir}/`) && /vibrate/.test(readFileSync(f, "utf8")));
    assert.deepEqual(hit, [], `no vibration in js/${dir}/ — the sim never vibrates`);
  }
});

test("shell wiring: shake and effects are computed separately, haptics drain with the SFX queue", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(main, /effectiveShake\(\) \{\s*return effectiveToggle\(/, "shake goes through the shared toggle decision");
  assert.match(main, /chosen: this\.shakeChosen, saved: this\.save\.data\.settings\.screenShake/, "shake keeps its own explicit-choice tracking");
  assert.match(main, /effectiveEffects\(\) \{\s*return effectiveToggle\(/, "effects go through the shared toggle decision");
  assert.match(main, /chosen: this\.fxChosen, saved: this\.save\.data\.settings\.comfort\.flashing/, "flashing effects have their own choice tracking and setting");
  assert.doesNotMatch(main, /effectiveEffects\(\) \{\s*return this\.effectiveShake\(\);/, "the effects decision no longer mirrors shake");
  assert.match(main, /effectiveReducedMotion\(\) \{\s*return effectiveReducedMotion\(this\.reducedMotion, this\.save\.data\.settings\.comfort\.reducedMotion\);/, "the override defers to the OS query on AUTO");
  assert.match(main, /if \(S\.comfort\.flashing !== this\.lastUserFlash\) \{\s*this\.lastUserFlash = S\.comfort\.flashing;\s*this\.fxChosen = true;\s*\}/, "a flashing choice in Settings opts out of the reduced-motion default");
  assert.match(main, /const pulse = hapticFor\(name\);\s*if \(pulse\) this\.vibrate\(pulse\);/, "scene SFX names map to haptic pulses as they drain");
  assert.match(main, /vibrate\(pattern\) \{\s*return tryVibrate\(/, "the shell vibrates through the guarded helper only");
});

test("Settings screen exposes the comfort controls and writes settings.comfort", () => {
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  assert.match(screens, /segComfort\("flashing", "Flashing effects"/, "flashing effects control exists");
  assert.match(screens, /segComfort\("reducedMotion", "Reduced motion", \[\["auto", "AUTO"\], \["on", "ON"\], \["off", "OFF"\]\]\)/, "reduced-motion override control exists");
  assert.match(screens, /segComfort\("haptics", "Haptics \(touch\)"/, "haptics control exists");
  assert.match(screens, /S\.comfort\[key\] = v;/, "comfort controls write the nested comfort block");
  assert.match(screens, /h\("label", \{\}, "COMFORT"\)/, "comfort section is labelled");
});

test("the reduced-motion override reaches the DOM: the shell mirrors the decision to a root class (R4-3)", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(
    main,
    /applyReducedMotionClass\(\) \{\s*document\.documentElement\.classList\.toggle\("reduced-motion", this\.effectiveReducedMotion\(\)\);/,
    "the class is toggled from the same decision function the canvas uses — no second decision to drift"
  );
  assert.match(main, /this\.applyEffects\(\);\s*this\.applyReducedMotionClass\(\);\s*this\.applyCosmetics\(\)/, "applySettings refreshes the mirror on every settings change (and at boot)");
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  assert.match(css, /\.reduced-motion \.title \.flip \{\s*animation: none;/, "the class stills the title glitch settle, exactly as the OS media query does");
  assert.match(css, /\.reduced-motion \.blink \{\s*animation: none;/, "the class stills the blinking PRESS ANY KEY, exactly as the OS media query does");
});
