/*
 * Assist options (Evolution Round 3, Slice R3-1) — opt-in accessibility /
 * difficulty levers for Story mode: game speed, extra hearts, infinite
 * gravity flips, and a no-damage shield.
 *
 * Design rules (see EVOLUTION_PLAN_R3.md):
 *  - Everything defaults OFF; the unassisted game is the shipped game and
 *    the only one the bots measure. Scenes built without an `assist` opt
 *    (Time Trial, Boss Rush, Boss Training, Echo Trials, NG+, Endless,
 *    every bot) behave exactly as before — assist exists only where the
 *    shell explicitly passes it (the story scene construction in main.js).
 *  - This module is pure data + sanitising: no DOM, no imports, so the
 *    save migrator, the scene and the tests all share one definition of
 *    what a legal assist block is. Values are clamped to closed sets —
 *    a hand-edited or future save can never smuggle in 0.5× speed or
 *    +99 hearts.
 */

export const ASSIST_SPEEDS = [1, 0.85, 0.7];
export const ASSIST_HEARTS = [0, 2, 4];

export function defaultAssist() {
  return { speed: 1, hearts: 0, flips: false, invincible: false };
}

/** Normalises any raw value into a legal assist block. */
export function sanitizeAssist(raw) {
  const d = defaultAssist();
  if (!raw || typeof raw !== "object") return d;
  return {
    speed: ASSIST_SPEEDS.includes(raw.speed) ? raw.speed : d.speed,
    hearts: ASSIST_HEARTS.includes(raw.hearts) ? raw.hearts : d.hearts,
    flips: raw.flips === true,
    invincible: raw.invincible === true,
  };
}

/** True when any lever differs from the default (unassisted) block. */
export function assistActive(a) {
  if (!a || typeof a !== "object") return false;
  return a.speed !== 1 || a.hearts > 0 || a.flips === true || a.invincible === true;
}
