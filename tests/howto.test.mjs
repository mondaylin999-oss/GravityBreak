import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defaultSave } from "../js/save.js";
import { mainMenu, howToPlayScreen, controlsScreen } from "../js/ui/screens.js";
import { DEFAULT_BINDINGS } from "../js/input/input.js";

/*
 * Round 4, Slice R4-6 — the HOW TO PLAY surface. The help content
 * used to live as three 8px paragraphs under the CONTROLS rebinding
 * grid (the advanced combat kit, the whole crystal/chip economy,
 * the mastery goals). These tests build the real screens under the
 * DOM shim (extended from tests/focus.test.mjs) and assert: the
 * main menu carries the entry and it opens the screen; the screen
 * renders its three headed sections with the loop and the modes;
 * the key names in the text follow the player's bindings through
 * swapKeyNames; and CONTROLS no longer carries the moved text.
 */
class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.style = {};
    this.className = "";
    this.disabled = false;
    this._text = "";
    this._html = "";
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
    if (k === "disabled") this.disabled = true;
  }
  addEventListener(k, fn) {
    (this.listeners[k] ||= []).push(fn);
  }
  appendChild(c) {
    this.children.push(c);
    return c;
  }
  append(...cs) {
    for (const c of cs) this.appendChild(c);
  }
  set textContent(v) {
    this._text = String(v);
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent ?? "").join("");
  }
  set innerHTML(v) {
    this._html = String(v);
    if (v === "") this.children = [];
  }
  get innerHTML() {
    return this._html;
  }
  get classList() {
    const el = this;
    const set = () => new Set(el.className.split(/\s+/).filter(Boolean));
    const write = (s) => {
      el.className = [...s].join(" ");
    };
    return {
      add: (...cs) => {
        const s = set();
        for (const c of cs) s.add(c);
        write(s);
      },
      remove: (...cs) => {
        const s = set();
        for (const c of cs) s.delete(c);
        write(s);
      },
      contains: (c) => set().has(c),
      toggle: (c, force) => {
        const s = set();
        const on = force === undefined ? !s.has(c) : !!force;
        if (on) s.add(c);
        else s.delete(c);
        write(s);
        return on;
      },
    };
  }
  focus() {
    document.activeElement = this;
  }
  contains(el) {
    return el === this || this.children.some((c) => c instanceof FakeEl && c.contains(el));
  }
  querySelectorAll(sel) {
    const tag = sel.toUpperCase();
    const out = [];
    const walk = (e) => {
      for (const c of e.children)
        if (c instanceof FakeEl) {
          if (c.tagName === tag) out.push(c);
          walk(c);
        }
    };
    walk(this);
    return out;
  }
  click() {
    for (const fn of this.listeners.click || []) fn();
  }
}
globalThis.document = {
  createElement: (t) => new FakeEl(t),
  createTextNode: (t) => ({ textContent: String(t) }),
  activeElement: null,
  fullscreenElement: null,
};

function walk(el, out = []) {
  out.push(el);
  for (const c of el.children || []) if (c instanceof FakeEl) walk(c, out);
  return out;
}
const buttonsOf = (root) => walk(root).filter((e) => e.tagName === "BUTTON");
const buttonByLabel = (root, label) => buttonsOf(root).find((b) => b.textContent === label);

/* ------------------------------------------------------------------ menu entry */

test("main menu: HOW TO PLAY entry exists and opens the howto screen", () => {
  const shown = [];
  const game = {
    shown,
    save: { data: defaultSave(), persistent: true, recovered: false, crystalBalance: () => 0 },
    show: (n) => shown.push(n),
    continueStory: () => shown.push("continue"),
  };
  const { el } = mainMenu(game);
  const entry = buttonByLabel(el, "HOW TO PLAY");
  assert.ok(entry, "the main menu lists HOW TO PLAY");
  entry.click();
  assert.deepEqual(shown, ["howto"], "the entry opens the howto screen");
});

test("main.js routes the howto screen name to the builder", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(main, /howto:\s*Screens\.howToPlayScreen/, "the show() builder map resolves 'howto'");
});

/* ------------------------------------------------------------------ the screen */

function howtoGame(bindings = structuredClone(DEFAULT_BINDINGS)) {
  const shown = [];
  return { shown, input: { bindings }, show: (n) => shown.push(n) };
}

test("HOW TO PLAY: the three headed sections render in order, with the loop and every mode", () => {
  const game = howtoGame();
  const { el, back } = howToPlayScreen(game);
  const heads = walk(el)
    .filter((e) => e.tagName === "H3")
    .map((e) => e.textContent);
  assert.deepEqual(heads, ["MOVES & TECHNIQUES", "THE LOOP", "MODES IN BRIEF"], "the blueprint's three sections, in order");
  const text = el.textContent;
  // THE LOOP: crystals, chips, mastery — the economy that used to hide in CONTROLS.
  for (const s of ["banked for life", "UPGRADE CACHE", "Data chips", "DATA CHIPS", "UNTOUCHED", "FLAWLESS", "SPEEDSTER", "CRYSTAL CLEAR", "FULL RECOVERY", "S rank"])
    assert.ok(text.includes(s), `the loop section covers: ${s}`);
  // MODES IN BRIEF: one line per mode, matching the hub's six entries.
  for (const s of ["TIME TRIAL", "BOSS RUSH", "BOSS TRAINING", "ENDLESS SURVIVAL", "OVERDRIVE (NG+)", "ECHO TRIALS"])
    assert.ok(text.includes(s), `modes in brief covers: ${s}`);
  // MOVES & TECHNIQUES: the Slice 3 combat kit.
  for (const s of ["stab down and bounce", "heavy finisher", "piercing bolt"]) assert.ok(text.includes(s), `the techniques section covers: ${s}`);
  buttonByLabel(el, "BACK").click();
  assert.deepEqual(game.shown, ["main"], "BACK returns to the main menu");
  back();
  assert.deepEqual(game.shown, ["main", "main"], "ESC (back) returns to the main menu too");
});

test("HOW TO PLAY: key names follow the player's bindings (swapKeyNames path)", () => {
  const plain = howToPlayScreen(howtoGame()).el.textContent;
  assert.ok(plain.includes("Press J to strike"), "default bindings keep the authored melee key");
  assert.ok(plain.includes("Press K to fire"), "default bindings keep the authored shot key");
  assert.ok(plain.includes("keep K held to charge"), "default bindings keep the authored charge wording");
  assert.ok(plain.includes("Press G to reverse gravity"), "default bindings keep the authored gravity key");

  const bindings = structuredClone(DEFAULT_BINDINGS);
  bindings.melee = ["KeyH"];
  bindings.shot = ["KeyL"];
  bindings.gravity = ["KeyR"];
  const swapped = howToPlayScreen(howtoGame(bindings)).el.textContent;
  assert.ok(swapped.includes("Press H to strike"), "a rebound melee key is named");
  assert.ok(swapped.includes("Press L to fire"), "a rebound shot key is named");
  assert.ok(swapped.includes("keep L held to charge"), "the charge wording follows the shot binding");
  assert.ok(swapped.includes("Press R to reverse gravity"), "a rebound gravity key is named");
  assert.ok(!swapped.includes("Press J to strike") && !swapped.includes("Press K to fire"), "no stale default key names remain");
});

/* ------------------------------------------------------------------ CONTROLS slimmed */

test("CONTROLS: rebinding only — the economy and techniques text moved out, the gamepad line stays", () => {
  const game = { input: { bindings: structuredClone(DEFAULT_BINDINGS), captureNext: null }, show: () => {} };
  const { el } = controlsScreen(game);
  const text = el.textContent;
  assert.ok(!text.includes("banked for life"), "the crystal economy paragraph is gone from CONTROLS");
  assert.ok(!text.includes("Data chips decrypt"), "the chip explainer is gone from CONTROLS");
  assert.ok(!text.includes("mastery goals"), "the mastery explainer is gone from CONTROLS");
  assert.ok(!text.includes("finisher") && !text.includes("piercing bolt"), "the combat-kit paragraph is gone from CONTROLS");
  assert.ok(text.includes("Gamepad: A jump"), "the gamepad layout line stays in CONTROLS");
  assert.ok(text.includes("HOW TO PLAY (main menu)"), "CONTROLS points at the new surface");
  assert.ok(buttonByLabel(el, "J"), "the rebind grid still renders (melee slot shows its key)");
  assert.ok(buttonByLabel(el, "SPACE"), "the rebind grid still renders (jump slot shows its key)");
  assert.ok(buttonByLabel(el, "RESET TO DEFAULT") && buttonByLabel(el, "BACK"), "the screen's own actions are unchanged");
});
