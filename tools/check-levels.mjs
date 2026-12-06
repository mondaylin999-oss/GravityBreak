// Dev tool: node tools/check-levels.mjs [levelId] — validates levels and prints reachability maps.
import { LEVELS, abilitiesForLevel } from "../js/levels/levelManager.js";
import { TRIAL_LEVELS } from "../js/levels/trials.js";
import { parseLevel } from "../js/levels/format.js";
import { checkLevel, analyze } from "../js/levels/validator.js";

const only = process.argv[2];
const ALL = [...LEVELS, ...TRIAL_LEVELS];
let bad = 0;
for (const def of ALL) {
  if (only && def.id !== only) continue;
  let lvl;
  try {
    lvl = parseLevel(def);
  } catch (e) {
    console.log(`✗ ${def.id}: ${e.message}`);
    bad++;
    continue;
  }
  const ab = abilitiesForLevel(def.id);
  const r = checkLevel(lvl, ab);
  console.log(`${r.ok ? "✓" : "✗"} ${def.id} ${def.name} (${lvl.w}x${lvl.h}) chips:${lvl.chips.length} crystals:${lvl.crystals.length} enemies:${lvl.enemies.length} ${r.issues.join("; ")}${r.missedCrystals ? ` [${r.missedCrystals} crystals unreachable]` : ""}`);
  if (!r.ok) bad++;
  if (only) {
    const a = analyze(lvl, r.abilities);
    for (let y = 0; y < lvl.h; y++) {
      let line = "";
      for (let x = 0; x < lvl.w; x++) {
        const c = def.rows[y][x] ?? ".";
        line += c === "." && a.reached(x, y) ? "·" : c === "." ? " " : c;
      }
      console.log(line);
    }
  }
}
process.exit(bad ? 1 : 0);
