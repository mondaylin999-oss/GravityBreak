import test from "node:test";
import assert from "node:assert/strict";

// Minimal event-target stand-in so the Input class can run under Node.
function fakeTarget() {
  const l = {};
  return { addEventListener: (t, f) => ((l[t] = l[t] || []).push(f)), fire: (t, e) => (l[t] || []).forEach((f) => f(e)) };
}
globalThis.window = fakeTarget();
const { Input, DEFAULT_BINDINGS, keyLabel } = await import("../js/input/input.js");
const key = (code, extra = {}) => ({ code, repeat: false, preventDefault() {}, ...extra });

test("default bindings match the spec", () => {
  assert.deepEqual(DEFAULT_BINDINGS.left, ["KeyA", "ArrowLeft"]);
  assert.deepEqual(DEFAULT_BINDINGS.jump, ["Space"]);
  assert.ok(DEFAULT_BINDINGS.sprint.includes("ShiftLeft"));
  assert.deepEqual(DEFAULT_BINDINGS.down, ["KeyS", "ArrowDown"]);
  for (const [a, k] of [["dash", "KeyF"], ["gravity", "KeyG"], ["grapple", "KeyE"], ["melee", "KeyJ"], ["shot", "KeyK"], ["pause", "Escape"]]) assert.ok(DEFAULT_BINDINGS[a].includes(k), a);
});

test("presses latch until the next simulation step; holds persist", () => {
  const t = fakeTarget();
  const inp = new Input(t);
  t.fire("keydown", key("Space"));
  assert.ok(inp.pressed("jump"));
  assert.ok(inp.held("jump"));
  inp.endStep();
  assert.ok(!inp.pressed("jump"));
  assert.ok(inp.held("jump"));
  t.fire("keyup", key("Space"));
  assert.ok(!inp.held("jump"));
});

test("key repeat does not re-trigger a press", () => {
  const t = fakeTarget();
  const inp = new Input(t);
  t.fire("keydown", key("KeyF"));
  inp.endStep();
  t.fire("keydown", key("KeyF", { repeat: true }));
  assert.ok(!inp.pressed("dash"));
});

test("rebinding moves a key between actions without duplicates", () => {
  const inp = new Input(fakeTarget());
  inp.rebind("jump", 0, "KeyJ");
  assert.deepEqual(inp.bindings.jump, ["KeyJ"]);
  assert.ok(!inp.bindings.melee.includes("KeyJ"), "KeyJ removed from melee");
});

test("touch buttons act like keys", () => {
  const inp = new Input(fakeTarget());
  inp.setTouch("right", true);
  assert.ok(inp.held("right") && inp.pressed("right"));
  inp.setTouch("right", false);
  assert.ok(!inp.held("right"));
});

test("key labels are readable", () => {
  assert.equal(keyLabel("KeyG"), "G");
  assert.equal(keyLabel("Space"), "SPACE");
  assert.equal(keyLabel("ShiftLeft"), "L-SHIFT");
});
