/*
 * Input: keyboard (remappable), touch buttons and gamepads, merged into one action interface.
 *   held(action)     — currently down
 *   pressed(action)  — went down since the last simulation step (cleared by endStep())
 *   released(action) — went up since the last simulation step (cleared by endStep())
 * Edge presses and releases are latched until a simulation step consumes them, so a quick
 * tap between two fixed-timestep updates is never lost. A release only latches when the
 * action becomes inactive across *all* sources — letting go of one of two keys/buttons
 * holding the same action is not a release.
 */

export const ACTIONS = ["left", "right", "up", "down", "jump", "sprint", "dash", "gravity", "grapple", "melee", "shot", "pause"];

export const ACTION_LABELS = {
  left: "Move left",
  right: "Move right",
  up: "Up / climb / reel in",
  down: "Slide / drop / reel out",
  jump: "Jump",
  sprint: "Sprint",
  dash: "Dash",
  gravity: "Reverse gravity",
  grapple: "Grapple",
  melee: "Melee attack",
  shot: "Energy shot",
  pause: "Pause",
};

export const DEFAULT_BINDINGS = {
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  up: ["KeyW", "ArrowUp"],
  down: ["KeyS", "ArrowDown"],
  jump: ["Space"],
  sprint: ["ShiftLeft", "ShiftRight"],
  dash: ["KeyF"],
  gravity: ["KeyG"],
  grapple: ["KeyE"],
  melee: ["KeyJ"],
  shot: ["KeyK"],
  pause: ["Escape", "KeyP"],
};

export function keyLabel(code) {
  if (!code) return "—";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  const map = { Space: "SPACE", ShiftLeft: "L-SHIFT", ShiftRight: "R-SHIFT", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "ESC", Enter: "ENTER", ControlLeft: "L-CTRL", ControlRight: "R-CTRL", AltLeft: "L-ALT", AltRight: "R-ALT", Tab: "TAB", Backspace: "BKSP" };
  return map[code] || code;
}

/**
 * Binding-aware prompt text (Evolution Pass 8, plan §9.2): tutorial copy
 * (terminals, dialogue) is authored against the DEFAULT key names — SPACE,
 * SHIFT, "press G", "A/D", "UP/DOWN". When the player has rebound an
 * action, swap the authored name for their actual primary key so prompts
 * never lie about what to press. Actions still on their defaults are left
 * byte-identical, so unrebound players see the authored text exactly.
 */
export function swapKeyNames(text, bindings) {
  if (!text || !bindings) return text;
  const primary = (a) => (bindings[a] || [])[0];
  const changed = (a) => !!primary(a) && primary(a) !== (DEFAULT_BINDINGS[a] || [])[0];
  let out = text;
  if (changed("left") || changed("right")) {
    out = out.replaceAll("A/D", `${keyLabel(primary("left"))}/${keyLabel(primary("right"))}`);
  }
  if (changed("up") || changed("down")) {
    out = out.replaceAll("UP/DOWN", `${keyLabel(primary("up"))}/${keyLabel(primary("down"))}`);
  }
  if (changed("jump")) out = out.replaceAll("SPACE", keyLabel(primary("jump")));
  if (changed("sprint")) out = out.replaceAll("SHIFT", keyLabel(primary("sprint")));
  const press = (letter, action) => {
    if (!changed(action)) return;
    out = out.replace(new RegExp(`\\b(press|Press) ${letter}\\b`, "g"), (m, p1) => `${p1} ${keyLabel(primary(action))}`);
  };
  press("G", "gravity");
  press("E", "grapple");
  press("F", "dash");
  press("K", "shot");
  press("J", "melee");
  press("S", "down");
  if (changed("shot")) out = out.replace(/\bkeep K held\b/, `keep ${keyLabel(primary("shot"))} held`);
  return out;
}

export class Input {
  constructor(target = window) {
    this.bindings = structuredClone(DEFAULT_BINDINGS);
    this.down = new Set(); // physical key codes
    this.touch = new Set(); // actions held by touch buttons
    this.pad = new Set(); // actions held on gamepad
    this._padScratch = new Set(); // recycled by pollGamepad (swapped with `pad` each poll)
    this.latched = new Set(); // actions pressed since last step
    this.releasedLatched = new Set(); // actions released since last step
    this.prevActive = new Set();
    this.listeners = [];
    this.enabled = true;
    this.captureNext = null;
    this.onAnyKey = null;
    this._kd = (e) => this.keydown(e);
    this._ku = (e) => this.keyup(e);
    this._blur = () => this.clear();
    target.addEventListener("keydown", this._kd);
    target.addEventListener("keyup", this._ku);
    window.addEventListener("blur", this._blur);
  }

  setBindings(b) {
    this.bindings = { ...structuredClone(DEFAULT_BINDINGS), ...structuredClone(b || {}) };
  }

  actionsForCode(code) {
    const out = [];
    for (const a of ACTIONS) if (this.bindings[a]?.includes(code)) out.push(a);
    return out;
  }

  keydown(e) {
    if (this.captureNext) {
      e.preventDefault();
      const cb = this.captureNext;
      this.captureNext = null;
      cb(e.code);
      return;
    }
    this.onAnyKey && this.onAnyKey(e);
    const acts = this.actionsForCode(e.code);
    if (acts.length && this.enabled) {
      // keep the page from scrolling on Space/arrows while playing
      e.preventDefault();
    }
    if (e.repeat) return;
    this.down.add(e.code);
    for (const a of acts) this.latched.add(a);
  }

  keyup(e) {
    if (!this.down.has(e.code)) return;
    const acts = this.actionsForCode(e.code);
    const was = acts.map((a) => this.held(a));
    this.down.delete(e.code);
    acts.forEach((a, i) => this._latchRelease(a, was[i]));
  }

  clear() {
    this.down.clear();
    this.touch.clear();
    this.latched.clear();
    this.releasedLatched.clear();
  }

  setTouch(action, on) {
    if (on) {
      if (!this.touch.has(action)) this.latched.add(action);
      this.touch.add(action);
    } else {
      if (!this.touch.has(action)) return;
      const was = this.held(action);
      this.touch.delete(action);
      this._latchRelease(action, was);
    }
  }

  /** Latch a release edge for `action` if it was active and no longer is. */
  _latchRelease(action, wasActive) {
    if (wasActive && !this.held(action)) this.releasedLatched.add(action);
  }

  pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    // Reuse the scratch set instead of allocating a new Set every frame:
    // fill it, then swap it with the previous `pad` set, which becomes next
    // poll's scratch. `held()` reads only the current `pad`, so the swap is
    // invisible outside this method.
    const now = this._padScratch;
    now.clear();
    for (const p of pads) {
      if (!p) continue;
      const b = (i) => p.buttons[i] && p.buttons[i].pressed;
      const ax = p.axes[0] || 0;
      const ay = p.axes[1] || 0;
      if (ax < -0.4 || b(14)) now.add("left");
      if (ax > 0.4 || b(15)) now.add("right");
      if (ay < -0.5 || b(12)) now.add("up");
      if (ay > 0.5 || b(13)) now.add("down");
      if (b(0)) now.add("jump");
      if (b(2)) now.add("melee");
      if (b(3)) now.add("shot");
      if (b(1)) now.add("dash");
      if (b(4)) now.add("gravity");
      if (b(5)) now.add("grapple");
      if (b(6) || b(7)) now.add("sprint");
      if (b(9)) now.add("pause");
    }
    for (const a of now) if (!this.pad.has(a)) this.latched.add(a);
    // Actions the pad held last poll but no longer does are release
    // candidates; they only latch once the swap below makes held()
    // reflect the new pad state (another source may still hold them).
    const dropped = [];
    for (const a of this.pad) if (!now.has(a)) dropped.push(a);
    const prev = this.pad;
    prev.clear();
    this._padScratch = prev;
    this.pad = now;
    for (const a of dropped) this._latchRelease(a, true);
  }

  held(a) {
    if (this.touch.has(a) || this.pad.has(a)) return true;
    const keys = this.bindings[a];
    if (!keys) return false;
    for (const k of keys) if (this.down.has(k)) return true;
    return false;
  }

  pressed(a) {
    return this.latched.has(a);
  }

  released(a) {
    return this.releasedLatched.has(a);
  }

  /** Called after each fixed simulation step. */
  endStep() {
    this.latched.clear();
    this.releasedLatched.clear();
  }

  /** Consumes a latched press outside of gameplay (menus/pause). */
  consume(a) {
    if (this.latched.has(a)) {
      this.latched.delete(a);
      return true;
    }
    return false;
  }

  /** Bind `action` to `code` in slot (0 primary, 1 secondary); removes the code from other actions. */
  rebind(action, slot, code) {
    for (const a of ACTIONS) {
      const list = this.bindings[a] || [];
      const i = list.indexOf(code);
      if (i >= 0 && !(a === action && i === slot)) list.splice(i, 1);
    }
    const list = (this.bindings[action] = this.bindings[action] || []);
    list[slot] = code;
    this.bindings[action] = list.filter(Boolean);
    return this.bindings;
  }
}
