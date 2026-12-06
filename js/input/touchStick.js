/*
 * TouchStick: dual-zone analog movement stick for touch play, modelled on
 * TideCatcher's two-circle control (full study in TOUCH_STICK.md). One
 * thumb replaces the old D-pad cluster plus the RUN button:
 *
 *   - displacement inside the DEAD radius: nothing held (idle)
 *   - WALK zone (DEAD .. RUN_ENTER): direction only — Kai's normal move
 *     speed, exactly as if the matching D-pad button were held
 *   - RUN zone (RUN_ENTER .. the MAX rim): direction + the "sprint"
 *     action — the same sprint Shift gives on keyboard, flowing through
 *     Input.setTouch like every other touch action, so the player's
 *     ability gate, top speed and wall-run rules all apply unchanged.
 *
 * The run threshold is sticky (RUN_EXIT < RUN_ENTER): once running, the
 * thumb must pull back inside RUN_EXIT before walk resumes, so a thumb
 * wobbling on the boundary never flickers between walk and run — the
 * same hysteresis TideCatcher uses (46px in / 34px out on its larger
 * stage; scaled to this 480x270 stage below).
 *
 * Direction uses per-axis thresholds with a dominance ratio: an axis
 * engages when it clears STICK_AXIS and is at least half the other
 * axis, so a deliberate diagonal (aim up while moving, fast-fall while
 * running) engages both axes, while the natural sideways drift of a
 * thumb pushing purely left/right never trips up/down by accident.
 *
 * DOM-free so it can be unit-tested in Node: the shell feeds it stage
 * coordinates (480x270 space) and paints the circles from its state.
 * onChange(action, on) fires only on real on/off transitions, mirroring
 * TouchPressTracker's contract.
 */

export const STICK_DEAD = 6; // radial dead zone (stage px)
export const STICK_AXIS = 4; // per-axis direction threshold (stage px)
export const STICK_RUN_ENTER = 30; // walk -> run at this radius
export const STICK_RUN_EXIT = 22; // run -> walk below this radius (hysteresis)
export const STICK_MAX = 40; // knob travel clamp = the outer rim

export class TouchStick {
  constructor(onChange) {
    this.onChange = onChange || (() => {});
    this.pointerId = null; // the one pointer that owns the stick
    this.originX = 0; // stage px where the owning thumb landed
    this.originY = 0;
    this.knobX = 0; // clamped thumb offset, for painting the knob
    this.knobY = 0;
    this.zone = "idle"; // "idle" | "walk" | "run"
    this.held = new Set(); // actions currently turned on by the stick
  }

  get active() {
    return this.pointerId !== null;
  }

  isDown(action) {
    return this.held.has(action);
  }

  /** A thumb landed. Only the first pointer owns the stick. */
  press(pointerId, x, y) {
    if (this.pointerId !== null) return false;
    this.pointerId = pointerId;
    this.originX = x;
    this.originY = y;
    this.knobX = 0;
    this.knobY = 0;
    this.zone = "idle";
    return true;
  }

  /** The owning thumb moved. Returns false for any other pointer. */
  move(pointerId, x, y) {
    if (pointerId !== this.pointerId) return false;
    const dx = x - this.originX;
    const dy = y - this.originY;
    const r = Math.hypot(dx, dy);
    // The knob follows the thumb but never leaves the outer rim.
    const k = r > STICK_MAX ? STICK_MAX / r : 1;
    this.knobX = dx * k;
    this.knobY = dy * k;
    // Zone, with the sticky run threshold.
    if (r < STICK_DEAD) this.zone = "idle";
    else if (this.zone === "run") this.zone = r > STICK_RUN_EXIT ? "run" : "walk";
    else this.zone = r >= STICK_RUN_ENTER ? "run" : "walk";
    const want = new Set();
    if (this.zone !== "idle") {
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      if (dx <= -STICK_AXIS && ax >= ay * 0.5) want.add("left");
      if (dx >= STICK_AXIS && ax >= ay * 0.5) want.add("right");
      if (dy <= -STICK_AXIS && ay >= ax * 0.5) want.add("up");
      if (dy >= STICK_AXIS && ay >= ax * 0.5) want.add("down");
      if (this.zone === "run") want.add("sprint");
    }
    for (const a of [...this.held]) {
      if (!want.has(a)) {
        this.held.delete(a);
        this.onChange(a, false);
      }
    }
    for (const a of want) {
      if (!this.held.has(a)) {
        this.held.add(a);
        this.onChange(a, true);
      }
    }
    return true;
  }

  /** The owning thumb lifted. Any other pointer id is ignored. */
  release(pointerId) {
    if (pointerId !== this.pointerId) return false;
    this.pointerId = null;
    this.knobX = 0;
    this.knobY = 0;
    this.zone = "idle";
    for (const a of [...this.held]) {
      this.held.delete(a);
      this.onChange(a, false);
    }
    return true;
  }

  /** Release whatever the stick holds (e.g. window blur). */
  releaseAll() {
    if (this.pointerId !== null) this.release(this.pointerId);
  }
}
