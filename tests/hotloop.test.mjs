import test from "node:test";
import assert from "node:assert/strict";

/*
 * Behaviour guards for the Fix Pass 4 hot-loop allocation changes: the
 * in-place replacements must be indistinguishable from the old
 * allocating versions (same contents, same order, same latching).
 */

function fakeTarget() {
  const l = {};
  return { addEventListener: (t, f) => ((l[t] = l[t] || []).push(f)), fire: (t, e) => (l[t] || []).forEach((f) => f(e)) };
}
globalThis.window = fakeTarget();

const { compactInPlace } = await import("../js/game/scene.js");
const { Input } = await import("../js/input/input.js");

test("compactInPlace keeps matching elements in order and preserves identity", () => {
  const a = { id: 1 }, b = { id: 2 }, c = { id: 3 }, d = { id: 4 };
  const arr = [a, b, c, d];
  const out = compactInPlace(arr, (e) => e.id % 2 === 1);
  assert.equal(out, arr); // same array object, no reallocation
  assert.deepEqual(arr, [a, c]);
  compactInPlace(arr, () => false);
  assert.deepEqual(arr, []);
  const all = [a, b];
  compactInPlace(all, () => true);
  assert.deepEqual(all, [a, b]);
});

function fakePad(pressed) {
  return {
    axes: [0, 0],
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i) })), // standard mapping: d-pad is 12-15
  };
}

test("pollGamepad reuses its sets while held/latched behaviour is unchanged", () => {
  const inp = new Input(fakeTarget());
  let current = fakePad([15, 0]); // d-pad right + A (jump)
  // Node exposes `navigator` as a getter-only global, so define it outright.
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { getGamepads: () => [current] }, configurable: true });
  try {
    inp.pollGamepad();
    assert.ok(inp.held("right") && inp.held("jump"));
    assert.ok(inp.pressed("jump"), "new pad press latches");
    const firstPadSet = inp.pad;
    inp.endStep();
    inp.pollGamepad(); // same buttons held
    assert.ok(inp.held("right") && inp.held("jump"));
    assert.ok(!inp.pressed("jump"), "held button does not re-latch");
    assert.notEqual(inp.pad, firstPadSet, "pad set is swapped, not reallocated from scratch each poll");
    assert.equal(inp.pad.size, 2);
    current = fakePad([]); // everything released
    inp.pollGamepad();
    assert.ok(!inp.held("right") && !inp.held("jump"));
    assert.equal(inp.pad.size, 0);
    current = fakePad([0]);
    inp.pollGamepad();
    assert.ok(inp.pressed("jump"), "re-press after release latches again");
  } finally {
    if (navDesc) Object.defineProperty(globalThis, "navigator", navDesc);
    else delete globalThis.navigator;
  }
});
