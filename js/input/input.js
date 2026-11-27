/*
 * Input: keyboard (remappable), touch buttons and gamepads, merged into one action interface.
 *   held(action)    — currently down
 *   pressed(action) — went down since the last simulation step (cleared by endStep())
 * Edge presses are latched until a simulation step consumes them, so a quick tap between two
 * fixed-timestep updates is never lost.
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

export class Input {
  constructor(target = window) {
    this.bindings = structuredClone(DEFAULT_BINDINGS);
    this.down = new Set(); // physical key codes
    this.touch = new Set(); // actions held by touch buttons
    this.pad = new Set(); // actions held on gamepad
    this.latched = new Set(); // actions pressed since last step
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
    this.down.delete(e.code);
  }

  clear() {
    this.down.clear();
    this.touch.clear();
    this.latched.clear();
  }

  setTouch(action, on) {
    if (on) {
      if (!this.touch.has(action)) this.latched.add(action);
      this.touch.add(action);
    } else this.touch.delete(action);
  }

  pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const now = new Set();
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
    this.pad = now;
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

  released() {
    return false;
  }

  /** Called after each fixed simulation step. */
  endStep() {
    this.latched.clear();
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
