import test from "node:test";
import assert from "node:assert/strict";
import { LEVELS } from "../js/levels/levelManager.js";
import { TRIAL_LEVELS } from "../js/levels/trials.js";
import { botCheck } from "../tools/playtest-bot.mjs";

// Real-physics proof: a search bot drives the actual Player controller from spawn to the exit of every
// non-boss level (enemies and timed hazards ignored; spikes, lava and pits are fatal).
for (const def of [...LEVELS.filter((d) => !d.boss), ...TRIAL_LEVELS]) {
  test(`bot completes ${def.id} ${def.name} with the real movement code`, () => {
    const r = botCheck(def);
    assert.ok(r.ok, `closest ${JSON.stringify(r.closest)} after ${r.expansions} expansions`);
  });
}
