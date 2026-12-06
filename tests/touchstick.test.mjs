import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TouchStick, STICK_DEAD, STICK_AXIS, STICK_RUN_ENTER, STICK_RUN_EXIT, STICK_MAX } from "../js/input/touchStick.js";

/*
 * Dual-zone movement stick (TOUCH_STICK.md), modelled on TideCatcher's
 * two-circle control: inner circle walks, outer ring runs (the sprint
 * action), with a sticky run threshold so a wobbling thumb never
 * flickers between the two. The stick is DOM-free and unit-tested
 * directly; the shell wiring is pinned with source guards below.
 */

function recorder() {
  const events = [];
  const stick = new TouchStick((act, on) => events.push([act, on]));
  return { stick, events };
}

test("inside the dead zone nothing is held and the zone is idle", () => {
  const { stick, events } = recorder();
  assert.ok(stick.press(1, 100, 200));
  stick.move(1, 100 + STICK_DEAD - 1, 200);
  assert.equal(stick.zone, "idle");
  assert.deepEqual(events, []);
  stick.move(1, 100, 200 + STICK_DEAD - 1);
  assert.equal(stick.zone, "idle");
  assert.deepEqual(events, []);
});

test("the walk zone holds the direction only — no sprint", () => {
  const { stick, events } = recorder();
  stick.press(1, 100, 200);
  stick.move(1, 100 + STICK_DEAD + 4, 200); // just out of the dead zone
  assert.equal(stick.zone, "walk");
  assert.ok(stick.isDown("right"));
  assert.ok(!stick.isDown("sprint"), "walk speed is the plain move action");
  stick.move(1, 100 + STICK_RUN_ENTER - 1, 200); // top of the walk band
  assert.equal(stick.zone, "walk");
  assert.ok(!stick.isDown("sprint"));
  assert.deepEqual(events, [["right", true]], "one transition, no flicker inside the band");
});

test("pushing to the outer ring adds sprint; the threshold back is sticky", () => {
  const { stick, events } = recorder();
  stick.press(1, 100, 200);
  stick.move(1, 100 + STICK_RUN_ENTER, 200);
  assert.equal(stick.zone, "run");
  assert.ok(stick.isDown("right") && stick.isDown("sprint"));
  // Pull back into the hysteresis band: still running.
  stick.move(1, 100 + STICK_RUN_EXIT + 1, 200);
  assert.equal(stick.zone, "run", "run persists until the thumb crosses the lower exit threshold");
  assert.ok(stick.isDown("sprint"));
  // Back inside the exit threshold: walk again, direction kept.
  stick.move(1, 100 + STICK_RUN_EXIT, 200);
  assert.equal(stick.zone, "walk");
  assert.ok(stick.isDown("right") && !stick.isDown("sprint"));
  assert.deepEqual(events, [["right", true], ["sprint", true], ["sprint", false]]);
});

test("all four directions map to the D-pad actions they replaced", () => {
  const { stick } = recorder();
  stick.press(1, 100, 200);
  const d = STICK_RUN_ENTER - 6; // mid walk band
  stick.move(1, 100 - d, 200);
  assert.ok(stick.isDown("left") && !stick.isDown("right"));
  stick.move(1, 100, 200 - d);
  assert.ok(stick.isDown("up") && !stick.isDown("left") && !stick.isDown("down"));
  stick.move(1, 100, 200 + d);
  assert.ok(stick.isDown("down") && !stick.isDown("up"));
  stick.move(1, 100, 200); // back to centre: everything off
  assert.equal(stick.zone, "idle");
  assert.ok(!stick.isDown("down"));
});

test("a deliberate diagonal engages both axes; a sloppy horizontal does not trip down", () => {
  const { stick } = recorder();
  stick.press(1, 100, 200);
  stick.move(1, 100 + 20, 200 - 20); // 45 degrees up-right: aim while moving
  assert.ok(stick.isDown("right") && stick.isDown("up"), "diagonal engages both axes");
  stick.move(1, 100 + STICK_RUN_ENTER + 5, 200 + STICK_AXIS + 1); // hard right, slight downward drift
  assert.ok(stick.isDown("right") && stick.isDown("sprint"));
  assert.ok(!stick.isDown("down"), "thumb drift must not fast-fall the player");
});

test("the knob follows the thumb and clamps at the outer rim", () => {
  const { stick } = recorder();
  stick.press(1, 100, 200);
  stick.move(1, 100 + 15, 200 + 5);
  assert.equal(stick.knobX, 15);
  assert.equal(stick.knobY, 5);
  stick.move(1, 100 + 300, 200); // far past the rim
  assert.ok(Math.abs(Math.hypot(stick.knobX, stick.knobY) - STICK_MAX) < 1e-9, "knob stops at the rim");
  assert.equal(stick.zone, "run");
});

test("only the owning pointer drives the stick, and only it can end the press", () => {
  const { stick, events } = recorder();
  assert.ok(stick.press(1, 100, 200));
  assert.ok(!stick.press(2, 40, 200), "a second thumb cannot steal the stick");
  assert.ok(!stick.move(2, 0, 200), "moves from another pointer are ignored");
  assert.ok(!stick.isDown("left"));
  stick.move(1, 100 + 20, 200);
  assert.ok(!stick.release(2), "another pointer cannot end the press");
  assert.ok(stick.isDown("right"), "the press survives another pointer lifting");
  assert.ok(stick.release(1));
  assert.ok(!stick.active && !stick.isDown("right"));
  assert.deepEqual(events, [["right", true], ["right", false]]);
});

test("releaseAll drops every held action with one off transition each", () => {
  const { stick, events } = recorder();
  stick.press(1, 100, 200);
  stick.move(1, 100 + STICK_RUN_ENTER + 5, 200 - 20); // run + aim up
  assert.ok(stick.isDown("right") && stick.isDown("up") && stick.isDown("sprint"));
  stick.releaseAll();
  assert.ok(!stick.active);
  assert.equal(events.filter(([, on]) => !on).length, 3, "each held action turns off exactly once");
  stick.releaseAll(); // idempotent when idle
  assert.equal(events.filter(([, on]) => !on).length, 3);
});

/* ---------------------------------------------------------- shell wiring */

test("the shell wires the stick zone to Input like the buttons", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  const setup = main.slice(main.indexOf("setupTouch()"), main.indexOf("/* ------------------------------------------------------------------ screens */"));
  assert.match(setup, /new TouchStick\(/, "setupTouch builds the stick");
  assert.match(setup, /touchStick\.press\(e\.pointerId/, "stick presses are recorded by pointer id");
  assert.match(setup, /touchStick\.move\(e\.pointerId/, "stick moves are matched by pointer id");
  assert.match(setup, /touchStick\.release\(e\.pointerId\)/, "stick releases are matched by pointer id");
  assert.match(setup, /zoneEl\.setPointerCapture\(e\.pointerId\)/, "the stick pointer is captured to the zone");
  assert.match(setup, /touchStick\.releaseAll\(\)/, "blur releases the stick");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(!html.includes('data-act="sprint"'), "the RUN button is gone — the outer ring is sprint now");
});
