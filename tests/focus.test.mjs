import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SaveManager, defaultSave } from "../js/save.js";
import { settingsScreen, cacheScreen, controlsScreen, storyMenu } from "../js/ui/screens.js";
import { DEFAULT_BINDINGS } from "../js/input/input.js";

/*
 * Round 4, Slice R4-3 — keyboard/gamepad navigation & comfort
 * coherence: focus retention across in-place rebuilds, aria-pressed
 * on the seg controls, focus management for the reset-progress
 * confirm, and world-map locked-level inspection. The DOM shim here
 * extends the modes.test.mjs one with the pieces focus behaviour
 * needs: document.activeElement, focus(), contains(),
 * querySelectorAll("button") and a classList backed by className.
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

function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

/* ---------------------------------------------------------- seg controls */

function settingsGame() {
  const save = new SaveManager(mem());
  return { save, applySettings: () => {}, toggleFullscreen: () => {}, show: () => {}, toast: () => {}, audio: { play: () => {} } };
}

test("seg controls: aria-pressed mirrors the selected value on every seg button", () => {
  document.activeElement = null;
  const game = settingsGame();
  const { el } = settingsScreen(game);
  // Graphics seg: exactly one pressed button, and it is the saved value.
  const trio = ["HIGH", "MEDIUM", "LOW"].map((t) => buttonByLabel(el, t));
  for (const b of trio) assert.ok(b, "graphics seg renders");
  assert.deepEqual(
    trio.map((b) => b.attrs["aria-pressed"]),
    ["true", "false", "false"],
    "the default graphics value (high) is the pressed one"
  );
  // Assist and Comfort segs expose it too (spot checks on unique labels).
  assert.equal(buttonByLabel(el, "100%").attrs["aria-pressed"], "true", "assist speed default is pressed");
  assert.equal(buttonByLabel(el, "85%").attrs["aria-pressed"], "false");
  assert.equal(buttonByLabel(el, "+0").attrs["aria-pressed"], "true", "assist hearts default is pressed");
  for (const b of buttonsOf(el).filter((b) => b.textContent === "AUTO")) assert.ok("aria-pressed" in b.attrs, "every AUTO seg button carries aria-pressed");
});

test("seg controls: changing a value hands focus to the rebuilt button for that value", () => {
  document.activeElement = null;
  const game = settingsGame();
  const { el } = settingsScreen(game);
  const low = buttonByLabel(el, "LOW");
  low.focus();
  low.click();
  assert.equal(game.save.data.settings.graphics, "low", "the setting changed exactly as before");
  const after = document.activeElement;
  assert.ok(after && after.tagName === "BUTTON", "focus stayed on a button instead of falling to <body>");
  assert.notEqual(after, low, "focus is on the rebuilt element, not the destroyed one");
  assert.equal(after.textContent, "LOW", "focus followed the value that was picked");
  assert.equal(after.attrs["aria-pressed"], "true", "the rebuilt button reports its new pressed state");
});

test("seg controls: a change made without focus inside the control never steals focus", () => {
  document.activeElement = null;
  const game = settingsGame();
  const { el } = settingsScreen(game);
  buttonByLabel(el, "LOW").click();
  assert.equal(game.save.data.settings.graphics, "low");
  assert.equal(document.activeElement, null, "mouse/touch-style activation leaves focus alone");
});

/* ---------------------------------------------------------- reset confirm */

test("reset confirm: opening moves focus to CANCEL, closing returns it to RESET PROGRESS", () => {
  document.activeElement = null;
  const game = settingsGame();
  const scr = settingsScreen(game);
  const confirmDiv = walk(scr.el).find((e) => e.className.split(/\s+/).includes("confirm"));
  assert.ok(confirmDiv, "the confirm box exists");
  assert.ok(confirmDiv.classList.contains("hidden"), "it starts hidden");
  const reset = buttonByLabel(scr.el, "RESET PROGRESS");
  reset.focus();
  reset.click();
  assert.ok(!confirmDiv.classList.contains("hidden"), "the confirm opens");
  const cancel = buttonByLabel(scr.el, "CANCEL");
  assert.equal(document.activeElement, cancel, "the confirm takes focus — on CANCEL, the safe choice");
  cancel.click();
  assert.ok(confirmDiv.classList.contains("hidden"), "CANCEL closes the confirm");
  assert.equal(document.activeElement, reset, "closing hands focus back to RESET PROGRESS");
  // The ESC path (the screen's back) closes it the same way.
  reset.click();
  assert.equal(document.activeElement, buttonByLabel(scr.el, "CANCEL"), "reopening focuses CANCEL again");
  scr.back();
  assert.ok(confirmDiv.classList.contains("hidden"), "ESC closes the confirm");
  assert.equal(document.activeElement, reset, "ESC-close also returns focus to RESET PROGRESS");
});

/* ---------------------------------------------------------- upgrade cache */

function cacheGame(crystals = 100) {
  const save = new SaveManager(mem());
  save.data.stats.crystals = crystals;
  return { save, applyCosmetics: () => {}, show: () => {}, audio: { play: () => {} } };
}

test("cache: buying with focus on BUY keeps focus live — the item equips itself, so focus steps to the next control", () => {
  document.activeElement = null;
  const game = cacheGame();
  const { el } = cacheScreen(game);
  const buy = buttonByLabel(el, "BUY ◆25");
  assert.ok(buy, "SOLAR FLARE is buyable with 100 crystals banked");
  buy.focus();
  buy.click();
  assert.ok(game.save.owns("palette:solar"), "the purchase went through exactly as before");
  assert.equal(game.save.data.meta.equipped.palette, "palette:solar", "buying equips, as before");
  const after = document.activeElement;
  assert.ok(after && after.tagName === "BUTTON", "focus stayed on a button instead of falling to <body>");
  assert.notEqual(after, buy, "focus is on a rebuilt element, not the destroyed one");
  assert.ok(!after.disabled, "focus did not land on the now-disabled EQUIPPED button");
  assert.equal(after.textContent, "BUY ◆55", "focus stepped forward to the next live control (VENOM's BUY)");
});

test("cache: equipping an owned item hands focus forward when its button becomes EQUIPPED", () => {
  document.activeElement = null;
  const game = cacheGame(200);
  const { el } = cacheScreen(game);
  buttonByLabel(el, "BUY ◆25").click(); // SOLAR FLARE — buying equips it
  buttonByLabel(el, "BUY ◆55").click(); // VENOM PROTOCOL — buying equips it instead
  // Two EQUIP buttons now exist: the default palette's (row 1) and
  // SOLAR's (row 2). SOLAR's is the second one.
  const equip = buttonsOf(el).filter((b) => b.textContent === "EQUIP")[1];
  assert.ok(equip, "the bought-but-unequipped SOLAR palette offers EQUIP");
  equip.focus();
  equip.click();
  assert.equal(game.save.data.meta.equipped.palette, "palette:solar", "the equip went through exactly as before");
  const after = document.activeElement;
  assert.ok(after && after.tagName === "BUTTON", "focus stayed on a button");
  assert.ok(!after.disabled, "focus did not land on the disabled EQUIPPED button");
  // Equipping SOLAR un-equips VENOM (one equipped item per slot), so
  // the next live control after SOLAR's button is VENOM's fresh
  // EQUIP — focus steps straight to it.
  const list = walk(el).find((e) => e.className === "cache");
  assert.equal(after, list.querySelectorAll("button")[2], "focus stepped forward to the next live control");
  assert.equal(after.textContent, "EQUIP", "that control is VENOM's EQUIP");
});

/* ---------------------------------------------------------- controls grid */

function controlsGame() {
  const bindings = structuredClone(DEFAULT_BINDINGS);
  const rebinds = [];
  return {
    rebinds,
    input: {
      bindings,
      captureNext: null,
      setBindings: (b) => {
        for (const k of Object.keys(bindings)) bindings[k] = b[k];
      },
    },
    rebind: (a, slot, code) => {
      rebinds.push([a, slot, code]);
      bindings[a][slot] = code;
    },
    renderer: {},
    save: { data: { settings: { bindings: null } }, save: () => {} },
    audio: { play: () => {} },
    show: () => {},
  };
}

test("controls: starting and finishing a rebind keeps focus on the same slot", () => {
  document.activeElement = null;
  const game = controlsGame();
  const { el } = controlsScreen(game);
  const space = buttonByLabel(el, "SPACE");
  assert.ok(space, "jump's primary slot shows SPACE");
  space.focus();
  space.click();
  assert.equal(document.activeElement.textContent, "PRESS KEY", "focus followed the slot into its waiting state");
  assert.equal(typeof game.input.captureNext, "function", "the capture is armed as before");
  game.input.captureNext("KeyX");
  assert.deepEqual(game.rebinds, [["jump", 0, "KeyX"]], "the rebind itself is unchanged");
  assert.equal(document.activeElement.textContent, "X", "focus is back on the jump slot, showing the new key");
});

/* ---------------------------------------------------------- world map */

function storyGame(selected) {
  const data = defaultSave();
  data.progress.unlocked = ["1-1"];
  return {
    save: { data },
    mapState: () => ({ selected }),
    chipsInLevel: () => 2,
    mapPlay: () => {},
    mapSelect: () => {},
    show: () => {},
  };
}

test("world map screen: a locked selection shows its name, unlock condition and a disabled PLAY", () => {
  document.activeElement = null;
  const { el } = storyMenu(storyGame("1-2"));
  assert.ok(el.textContent.includes("1-2  LOCKED"), "the locked level is named on the info bar");
  assert.ok(el.textContent.includes("Finish the previous level to unlock."), "its unlock condition is stated");
  assert.equal(buttonByLabel(el, "PLAY").disabled, true, "PLAY stays disabled for a locked selection");
});

test("world map screen: an unlocked selection still enables PLAY", () => {
  document.activeElement = null;
  const { el } = storyMenu(storyGame("1-1"));
  assert.equal(buttonByLabel(el, "PLAY").disabled, false, "PLAY is enabled for an unlocked selection");
});

test("world map arrows: selection steps through every level in map order, locked included; play and walking stay gated", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.match(
    main,
    /mapStep\(dir\) \{\s*const m = this\.mapState\(\);\s*const ids = Object\.keys\(MAP_NODES\);\s*const i = ids\.indexOf\(m\.selected\);/,
    "stepping is based on the current selection over the full node list"
  );
  assert.doesNotMatch(main, /mapStep\(dir\) \{[^}]*unlocked\.includes/, "mapStep no longer filters the step list to unlocked levels");
  assert.match(
    main,
    /mapPlay\(\) \{\s*const m = this\.mapState\(\);\s*if \(!this\.save\.data\.progress\.unlocked\.includes\(m\.selected\)\) \{\s*this\.audio\.play\("deny"\);\s*return;/,
    "mapPlay still refuses a locked selection"
  );
  assert.match(main, /if \(P\.unlocked\.includes\(id\)\) \{\s*m\.path = pathBetween\(m\.at, id\)\.slice\(1\);/, "Kai's walk path is still set only for unlocked selections");
});
