import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TouchPressTracker } from "../js/input/touchButtons.js";

/*
 * Fix Pass 5 (AUDIT B8): touch presses are bound to buttons by pointer id
 * with pointer capture, so a sliding thumb no longer drops its input.
 * The tracker is DOM-free and unit-tested directly; the shell wiring and
 * the index.html accessibility requirements are pinned with source guards
 * (the game shell is not Node-importable).
 */

function recorder() {
  const events = [];
  const tracker = new TouchPressTracker((act, on) => events.push([act, on]));
  return { tracker, events };
}

test("a press turns the action on and only its own pointer can end it", () => {
  const { tracker, events } = recorder();
  assert.ok(tracker.press("jump", 1));
  assert.ok(tracker.isDown("jump"));
  assert.ok(!tracker.release("jump", 2), "a different pointer id cannot release the press");
  assert.ok(tracker.isDown("jump"), "the press survives another pointer lifting");
  assert.deepEqual(events, [["jump", true]], "no spurious off transition");
  assert.ok(tracker.release("jump", 1));
  assert.ok(!tracker.isDown("jump"));
  assert.deepEqual(events, [["jump", true], ["jump", false]]);
});

test("two pointers on one button: the action stays on until both lift", () => {
  const { tracker, events } = recorder();
  tracker.press("right", 1);
  assert.ok(!tracker.press("right", 2), "second pointer on a down button is not a new transition");
  assert.ok(!tracker.release("right", 1), "first pointer lifting does not turn it off");
  assert.ok(tracker.isDown("right"));
  assert.ok(tracker.release("right", 2));
  assert.deepEqual(events, [["right", true], ["right", false]]);
});

test("multi-touch: two thumbs on two buttons are independent", () => {
  const { tracker, events } = recorder();
  tracker.press("left", 10);
  tracker.press("jump", 20);
  tracker.release("left", 10); // left thumb lifts (e.g. pointercancel)
  assert.ok(!tracker.isDown("left"));
  assert.ok(tracker.isDown("jump"), "the other thumb's press is untouched");
  tracker.release("jump", 20);
  assert.deepEqual(events, [["left", true], ["jump", true], ["left", false], ["jump", false]]);
});

test("releasePointer drops every action that pointer holds, and nothing else", () => {
  const { tracker } = recorder();
  tracker.press("sprint", 7);
  tracker.press("right", 7); // one pointer somehow holding two (slide between buttons)
  tracker.press("jump", 8);
  tracker.releasePointer(7);
  assert.ok(!tracker.isDown("sprint") && !tracker.isDown("right"));
  assert.ok(tracker.isDown("jump"));
});

test("releaseAll clears every press with one off transition each", () => {
  const { tracker, events } = recorder();
  tracker.press("left", 1);
  tracker.press("jump", 2);
  tracker.releaseAll();
  assert.ok(!tracker.isDown("left") && !tracker.isDown("jump"));
  assert.deepEqual(events, [["left", true], ["jump", true], ["left", false], ["jump", false]]);
  tracker.releaseAll(); // idempotent on an empty tracker
  assert.equal(events.length, 4);
});

test("releasing a press that never happened is a no-op", () => {
  const { tracker, events } = recorder();
  assert.ok(!tracker.release("dash", 99));
  assert.deepEqual(events, []);
});

/* ---------------------------------------------------------- shell wiring */

test("the shell captures pointers to touch buttons and tracks them by id", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const setup = main.slice(main.indexOf("setupTouch()"), main.indexOf("/* ------------------------------------------------------------------ screens */"));
  assert.match(setup, /new TouchPressTracker\(/, "setupTouch builds the pointer tracker");
  assert.match(setup, /setPointerCapture\(e\.pointerId\)/, "presses are captured to their button");
  assert.match(setup, /touchPresses\.press\(act, e\.pointerId\)/, "presses are recorded by pointer id");
  assert.match(setup, /touchPresses\.release\(act, e\.pointerId\)/, "releases are matched by pointer id");
  assert.match(setup, /addEventListener\("pointercancel"/, "pointercancel ends a press");
  assert.ok(!/pointerleave/.test(setup.replace(/\/\/[^\n]*pointerleave[^\n]*/g, "")), "no pointerleave handler drops a sliding thumb's input");
  assert.match(setup, /releaseAll\(\)/, "blur releases all tracked presses");
});

/* ------------------------------------------------------- index.html a11y */

test("touch controls are in the accessibility tree and every button is labelled", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const container = html.match(/<div id="touch"[^>]*>/);
  assert.ok(container, "touch container exists");
  assert.ok(!/aria-hidden/.test(container[0]), "the touch container is not aria-hidden");
  // Movement (left/right/up/down) and sprint moved to the dual-zone
  // stick (TOUCH_STICK.md); the seven remaining action buttons stay.
  const buttons = [...html.matchAll(/<button data-act="([a-z]+)"[^>]*>/g)];
  assert.equal(buttons.length, 7, "all 7 touch buttons are present");
  for (const [, act] of buttons) {
    const tag = buttons.find((m) => m[1] === act)[0];
    assert.match(tag, /aria-label="[^"]+"/, `${act} button has an aria-label`);
  }
  for (const act of ["left", "right", "up", "down", "sprint"]) {
    assert.ok(!html.includes(`data-act="${act}"`), `${act} is on the stick, not a button`);
  }
  const zone = html.match(/<div class="stick-zone" id="stickZone"[^>]*>/);
  assert.ok(zone, "the stick zone exists");
  assert.match(zone[0], /aria-label="[^"]+"/, "the stick zone is labelled");
  assert.match(html, /<div class="stick" id="stick"/, "the stick element exists");
  assert.match(html, /<div class="stick-knob" id="stickKnob"/, "the stick knob exists");
});

/* --------------------------------------------------------- dialogue keys */

test("dialogue advance follows the Jump binding, with Enter as fallback (B10)", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const dialogBranch = main.slice(main.indexOf('this.state === "dialog"'), main.indexOf('this.state === "menu"'));
  assert.match(dialogBranch, /this\.input\.bindings\.jump/, "advance checks the player's Jump bindings");
  assert.match(dialogBranch, /"Enter"/, "Enter remains a universal fallback");
  assert.match(dialogBranch, /"NumpadEnter"/, "NumpadEnter remains a universal fallback");
  assert.ok(!dialogBranch.includes('"KeyJ"'), "the old hardcoded KeyJ advance is gone");
  assert.match(main, /keyLabel\(\(this\.input\.bindings\.jump \|\| \[\]\)\[0\]\)/, "the dialogue hint names the actual Jump key");
});
