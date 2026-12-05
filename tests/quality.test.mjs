import test from "node:test";
import assert from "node:assert/strict";
import { AdaptiveQuality, ADAPTIVE_QUALITY } from "../js/engine/quality.js";

/** Feed `seconds` worth of 1-second FPS windows; return all level changes. */
function feed(aq, fps, seconds) {
  const changes = [];
  for (let i = 0; i < seconds; i++) {
    const r = aq.sample(fps, 1);
    if (r) changes.push(r);
  }
  return changes;
}

test("sustained low FPS steps quality down one level at a time, never below low", () => {
  const aq = new AdaptiveQuality("high");
  assert.deepEqual(feed(aq, 30, ADAPTIVE_QUALITY.downAfterSec), ["medium"]);
  // Cooldown + another sustained window before the next step.
  assert.deepEqual(feed(aq, 30, ADAPTIVE_QUALITY.cooldownSec + ADAPTIVE_QUALITY.downAfterSec), ["low"]);
  assert.deepEqual(feed(aq, 10, 30), []);
  assert.equal(aq.level, "low");
});

test("a brief FPS dip does not change quality", () => {
  const aq = new AdaptiveQuality("high");
  assert.deepEqual(feed(aq, 20, ADAPTIVE_QUALITY.downAfterSec - 1), []);
  assert.equal(aq.level, "high");
});

test("FPS in the dead band resets the low-FPS timer", () => {
  const aq = new AdaptiveQuality("high");
  feed(aq, 30, ADAPTIVE_QUALITY.downAfterSec - 1);
  feed(aq, 50, 2); // between downFps and upFps: timers reset
  assert.deepEqual(feed(aq, 30, ADAPTIVE_QUALITY.downAfterSec - 1), []);
  assert.equal(aq.level, "high");
});

test("sustained strong FPS steps back up, one level per window, never above the user's setting", () => {
  const aq = new AdaptiveQuality("medium");
  feed(aq, 30, ADAPTIVE_QUALITY.downAfterSec); // -> low
  assert.equal(aq.level, "low");
  const changes = feed(aq, 60, ADAPTIVE_QUALITY.upAfterSec + ADAPTIVE_QUALITY.cooldownSec + ADAPTIVE_QUALITY.upAfterSec + 10);
  assert.deepEqual(changes, ["medium"]); // capped at the user's "medium"
  assert.equal(aq.level, "medium");
});

test("stepping up requires a longer sustained recovery than stepping down", () => {
  const aq = new AdaptiveQuality("high");
  feed(aq, 30, ADAPTIVE_QUALITY.downAfterSec); // -> medium
  assert.deepEqual(feed(aq, 60, ADAPTIVE_QUALITY.upAfterSec - 1), []);
  assert.equal(aq.level, "medium");
});

test("an explicit user choice disables auto-adjustment for the session", () => {
  const aq = new AdaptiveQuality("high");
  aq.setUserQuality("medium");
  assert.equal(aq.level, "medium");
  assert.equal(aq.auto, false);
  assert.deepEqual(feed(aq, 5, 60), []); // terrible FPS: no change
  assert.deepEqual(feed(aq, 60, 60), []); // great FPS: no change either
  assert.equal(aq.level, "medium");
});

test("unknown quality names fall back to the nearest valid level", () => {
  const aq = new AdaptiveQuality("ultra");
  assert.equal(aq.level, "low"); // indexOf misses clamp to 0 -> "low" cap, conservative
  aq.setUserQuality("high");
  assert.equal(aq.level, "high");
});
