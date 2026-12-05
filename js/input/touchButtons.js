/*
 * TouchPressTracker: binds touch/mouse presses to on-screen buttons by
 * pointer id (AUDIT B8). The shell calls setPointerCapture() on the button
 * for each press, so the button keeps receiving that pointer's events even
 * when the thumb slides off its edge — and this tracker makes sure only the
 * pointer that started a press can end it:
 *
 *   press(action, id)   — a pointer went down on the button. The action
 *                         turns on when the first pointer lands.
 *   release(action, id) — that same pointer went up / was cancelled. The
 *                         action turns off only when its last pointer is
 *                         gone; a release carrying any other pointer id is
 *                         ignored, so one thumb lifting never drops the
 *                         other thumb's input (multi-touch).
 *
 * onChange(action, on) fires only on real on/off transitions, mirroring
 * Input.setTouch's latching. DOM-free so it can be unit-tested in Node.
 */

export class TouchPressTracker {
  constructor(onChange) {
    this.onChange = onChange || (() => {});
    this.pointers = new Map(); // action -> Set of pointer ids holding it
  }

  isDown(action) {
    const s = this.pointers.get(action);
    return !!s && s.size > 0;
  }

  /** Returns true if the action turned on. */
  press(action, pointerId) {
    let s = this.pointers.get(action);
    if (!s) {
      s = new Set();
      this.pointers.set(action, s);
    }
    const wasDown = s.size > 0;
    s.add(pointerId);
    if (wasDown) return false;
    this.onChange(action, true);
    return true;
  }

  /** Returns true if the action turned off. */
  release(action, pointerId) {
    const s = this.pointers.get(action);
    if (!s || !s.has(pointerId)) return false;
    s.delete(pointerId);
    if (s.size > 0) return false;
    this.pointers.delete(action);
    this.onChange(action, false);
    return true;
  }

  /** Release every action a pointer holds (pointercancel safety net). */
  releasePointer(pointerId) {
    let turnedOff = false;
    for (const action of [...this.pointers.keys()]) {
      if (this.release(action, pointerId)) turnedOff = true;
    }
    return turnedOff;
  }

  /** Release everything (e.g. window blur, where Input.clear() also runs). */
  releaseAll() {
    for (const action of [...this.pointers.keys()]) {
      this.pointers.delete(action);
      this.onChange(action, false);
    }
  }
}
