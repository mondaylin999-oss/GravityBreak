import test from "node:test";
import assert from "node:assert/strict";

// Minimal event-target stand-in so the Input class can run under Node.
function fakeTarget() {
  const l = {};
  return { addEventListener: (t, f) => ((l[t] = l[t] || []).push(f)), fire: (t, e) => (l[t] || []).forEach((f) => f(e)) };
}
globalThis.window = fakeTarget();
const { Input, DEFAULT_BINDINGS, keyLabel, swapKeyNames } = await import("../js/input/input.js");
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

test("released() latches the up-edge until the next step, mirroring pressed()", () => {
  const t = fakeTarget();
  const inp = new Input(t);
  t.fire("keydown", key("Space"));
  inp.endStep();
  assert.ok(!inp.released("jump"), "no release while held");
  t.fire("keyup", key("Space"));
  assert.ok(inp.released("jump"), "release latches on keyup");
  assert.ok(!inp.held("jump"));
  inp.endStep();
  assert.ok(!inp.released("jump"), "release clears at endStep, like a press");
});

test("a tap within one step latches both the press and the release", () => {
  const t = fakeTarget();
  const inp = new Input(t);
  t.fire("keydown", key("KeyF"));
  t.fire("keyup", key("KeyF"));
  assert.ok(inp.pressed("dash") && inp.released("dash"));
});

test("keyup for a key that was never down latches no release", () => {
  const inp = new Input(fakeTarget());
  inp.keyup(key("Space"));
  assert.ok(!inp.released("jump"));
});

test("released() waits until every source lets go of the action", () => {
  const t = fakeTarget();
  const inp = new Input(t);
  t.fire("keydown", key("Space")); // keyboard holds jump
  inp.setTouch("jump", true); // touch holds jump too
  inp.endStep();
  t.fire("keyup", key("Space"));
  assert.ok(inp.held("jump"), "touch still holds jump");
  assert.ok(!inp.released("jump"), "no release while another source holds");
  inp.setTouch("jump", false);
  assert.ok(inp.released("jump"), "release latches when the last source lets go");
});

test("touch release latches released() like a key release", () => {
  const inp = new Input(fakeTarget());
  inp.setTouch("right", true);
  inp.endStep();
  inp.setTouch("right", false);
  assert.ok(inp.released("right"));
  inp.endStep();
  assert.ok(!inp.released("right"));
});

test("gamepad release latches released() on the next poll", () => {
  const inp = new Input(fakeTarget());
  const pad = (pressed) => ({ axes: [0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i) })) });
  let current = pad([0]); // button 0 = jump
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { getGamepads: () => [current] }, configurable: true });
  try {
    inp.pollGamepad();
    inp.endStep();
    assert.ok(!inp.released("jump"), "no release while the pad holds jump");
    current = pad([]);
    inp.pollGamepad();
    assert.ok(inp.released("jump"), "pad letting go latches the release");
    inp.endStep();
    assert.ok(!inp.released("jump"));
  } finally {
    if (navDesc) Object.defineProperty(globalThis, "navigator", navDesc);
    else delete globalThis.navigator;
  }
});

test("key labels are readable", () => {
  assert.equal(keyLabel("KeyG"), "G");
  assert.equal(keyLabel("Space"), "SPACE");
  assert.equal(keyLabel("ShiftLeft"), "L-SHIFT");
});

test("prompt text follows the player's bindings (Evolution Pass 8, §9.2)", () => {
  const texts = [
    "ECHO: You're awake. Good. Move with A/D or the arrow keys. SPACE to jump — hold it longer to jump higher.",
    "ECHO: That gap is wide. Hold SHIFT to sprint before you jump.",
    "ECHO: Vent ahead. Sprint, then press S to slide underneath.",
    "ECHO: That capsule is the gravity core itself. Take it — then press G to reverse gravity.",
    "ECHO: Get near a glowing anchor and press E to latch on and swing. Press E again — or jump — to let go. UP/DOWN reel the cable.",
    "Mech down. I pulled a dash routine from its servos — press F to dash: a short burst.",
    "I've adapted the Warden's emitter: press K to fire an energy shot. Aim it with the direction you hold — even straight up — and keep K held to charge a piercing bolt.",
    "ECHO: Security drones. Press J to strike — aim with ↑, or ↓ in mid-air to stab down.",
  ];
  // Default bindings: authored text is byte-identical.
  for (const t of texts) assert.equal(swapKeyNames(t, structuredClone(DEFAULT_BINDINGS)), t);
  // Rebind gravity to H and jump to W: only those names move.
  const b = structuredClone(DEFAULT_BINDINGS);
  b.gravity = ["KeyH"];
  b.jump = ["KeyW"];
  assert.match(swapKeyNames(texts[3], b), /press H to reverse gravity/);
  assert.match(swapKeyNames(texts[0], b), /W to jump/);
  assert.match(swapKeyNames(texts[1], b), /Hold SHIFT to sprint/, "unrebound actions keep their authored names");
  // Rebind the movement pairs and the shot key.
  const c = structuredClone(DEFAULT_BINDINGS);
  c.left = ["ArrowLeft"];
  c.right = ["ArrowRight"];
  c.up = ["ArrowUp"];
  c.down = ["ArrowDown"];
  c.shot = ["KeyL"];
  assert.match(swapKeyNames(texts[0], c), /Move with ←\/→ or the arrow keys/);
  assert.match(swapKeyNames(texts[4], c), /↑\/↓ reel the cable/);
  assert.match(swapKeyNames(texts[6], c), /press L to fire an energy shot/);
  assert.match(swapKeyNames(texts[6], c), /keep L held to charge/);
  // Null/empty inputs are safe.
  assert.equal(swapKeyNames("", b), "");
  assert.equal(swapKeyNames(texts[0], null), texts[0]);
});
