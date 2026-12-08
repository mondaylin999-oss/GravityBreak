import { LEVEL_1_1, LEVEL_1_2, LEVEL_1_3 } from "./world1.js";
import { WORLD_2 } from "./world2.js";
import { WORLD_3 } from "./world3.js";
import { WORLD_4 } from "./world4.js";
import { WORLD_5 } from "./world5.js";
import { WORLD_6 } from "./world6.js";
import { TRIAL_LEVELS } from "./trials.js";

export const WORLDS = [
  { id: 1, name: "NEON CITY", subtitle: "Rooftop escape", theme: "city" },
  { id: 2, name: "GRAVITY LABORATORY", subtitle: "Where it all began", theme: "lab" },
  { id: 3, name: "THE COLLAPSE", subtitle: "A city falling apart", theme: "collapse" },
  { id: 4, name: "INFERNO ZONE", subtitle: "Beneath the furnace", theme: "inferno" },
  { id: 5, name: "FINAL SINGULARITY", subtitle: "The engine's heart", theme: "core" },
  { id: 6, name: "THE SCAR", subtitle: "Where gravity came back wrong", theme: "scar" },
];

export const LEVELS = [LEVEL_1_1, LEVEL_1_2, LEVEL_1_3, ...WORLD_2, ...WORLD_3, ...WORLD_4, ...WORLD_5, ...WORLD_6];

export const BASE_ABILITIES = ["move", "jump", "sprint", "wall", "slide", "melee"];

/** Abilities the player is guaranteed to have when starting a level (from earlier upgrades/boss rewards). */
export function abilitiesForLevel(id) {
  const out = [...BASE_ABILITIES];
  for (const def of LEVELS) {
    if (def.id === id) break;
    if (def.upgrade) out.push(def.upgrade);
    if (def.reward?.ability) out.push(def.reward.ability);
  }
  return [...new Set(out)];
}

export function getLevel(id) {
  // ECHO TRIALS (Round 3, Slice R3-6) resolve here too so scenes and bots
  // can load them by id — but they are NOT in LEVELS: the story chain
  // (nextLevelId, levelsOfWorld, the world map) never sees them.
  return LEVELS.find((l) => l.id === id) || TRIAL_LEVELS.find((l) => l.id === id) || null;
}

export function nextLevelId(id) {
  const i = LEVELS.findIndex((l) => l.id === id);
  return i >= 0 && i < LEVELS.length - 1 ? LEVELS[i + 1].id : null;
}

export function levelsOfWorld(world) {
  return LEVELS.filter((l) => l.world === world);
}
