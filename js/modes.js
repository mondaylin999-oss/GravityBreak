/*
 * Modes & replayability data (Evolution Pass 6, plan §7): Time Trial medal
 * thresholds and delta math, the Boss Rush sequence, and the Daily-seed
 * Endless derivation.
 *
 * Like meta.js, everything here is pure data + pure functions — no DOM, no
 * storage — so the save layer, the menus, the HUD and the tests all read the
 * same source of truth. Nothing in this module can change a physics, damage
 * or energy value: modes reuse the story scenes exactly as they are, and
 * the bots' baseline battery is the balance proof.
 */

import { PAR_TIMES } from "./meta.js";
import { TRIAL_IDS, TRIAL_PARS } from "./levels/trials.js";
import { hashString } from "./engine/rng.js";

/* ------------------------------------------------------------------ Time Trial (§7.1)
 * A per-level timer chase against your own best time, with the medal table
 * derived from the existing bot-evidenced par times (meta.js PAR_TIMES —
 * the same numbers the SPEEDSTER mastery goal uses):
 *   GOLD   = par itself (the bot's lines, humanised at ×1.75, beat it)
 *   SILVER = par × 1.3, BRONZE = par × 1.6 (rounded up to whole 5 s steps,
 *            matching how the pars themselves were rounded).
 * The on-screen delta races the target: your saved trial best when you
 * have one, par when you don't (see trialTarget in save.js callers).
 */
export const MEDALS = ["gold", "silver", "bronze"];

const roundUp5 = (s) => Math.ceil(s / 5) * 5;

/** Medal thresholds in seconds for a level: { gold, silver, bronze } or null. */
export function medalThresholds(levelId) {
  const par = PAR_TIMES[levelId];
  if (!par) return null;
  return { gold: par, silver: roundUp5(par * 1.3), bronze: roundUp5(par * 1.6) };
}

/** The medal a finished trial time earns on a level, or null for none. */
export function medalFor(levelId, time) {
  const t = medalThresholds(levelId);
  if (!t || !(time > 0)) return null;
  if (time <= t.gold) return "gold";
  if (time <= t.silver) return "silver";
  if (time <= t.bronze) return "bronze";
  return null;
}

/** Medal ordering for "keep the best ever earned": higher is better. */
export function medalRank(medal) {
  return medal ? MEDALS.length - MEDALS.indexOf(medal) : -1;
}

/** Seconds ahead of (negative) or behind (positive) the target. */
export function trialDelta(elapsed, target) {
  return elapsed - target;
}

/** Signed delta readout: "-0:03.2" when ahead of the target, "+0:03.2" behind. */
export function formatDelta(d) {
  const sign = d < 0 ? "-" : "+";
  const a = Math.abs(d);
  const m = Math.floor(a / 60);
  const sec = Math.floor(a % 60);
  const ds = Math.floor((a * 10) % 10);
  return `${sign}${m}:${String(sec).padStart(2, "0")}.${ds}`;
}

/* ------------------------------------------------------------------ Boss Rush (§6.4 / §7.2)
 * The three boss levels back-to-back on one life pool. The bosses are used
 * exactly as they ship — each rush scene is the level's own scene with its
 * own ability kit and max HP — the wrapper only carries the pool: the HP
 * left when a boss falls, plus a small refill, becomes the next fight's
 * starting HP. Death anywhere ends the rush (no respawn, no boss reset).
 */
export const RUSH_LEVELS = ["1-3", "2-3", "5-3"];
export const RUSH_REFILL = 2;

/** The next boss level id in the rush, or null when `id` was the last. */
export function rushNext(id) {
  const i = RUSH_LEVELS.indexOf(id);
  return i >= 0 && i < RUSH_LEVELS.length - 1 ? RUSH_LEVELS[i + 1] : null;
}

/* ------------------------------------------------------------------ Boss practice (Round 3, Slice R3-3)
 * Standalone refights of the three defeated bosses. Each entry unlocks
 * once its story level is completed; a practice scene is a Rush-style
 * single fight (the level's own scene, the kit for that point in the
 * game, a fresh HP pool, no carry) and its records live apart from
 * story — best time per boss in modes.practice (see save.js).
 * The set is the boss levels by definition, so it shares the rush list
 * rather than restating it.
 */
export const PRACTICE_LEVELS = RUSH_LEVELS;

/** True when the boss of `levelId` is unlocked for practice: its story level is completed. */
export function practiceUnlocked(progress, levelId) {
  return !!progress?.completed?.[levelId];
}

/* ------------------------------------------------------------------ ECHO TRIALS (Round 3, Slice R3-6)
 * The post-story gauntlet pack: three short challenge levels built only
 * from existing tiles, hazards, enemies and mechanics. The set is the
 * trial levels by definition, so it shares the trials list rather than
 * restating it. Unlock is the whole story complete — one gate for the
 * whole track, not per level.
 */
export const TRIAL_LEVELS = TRIAL_IDS;

/** True when the ECHO TRIALS track is unlocked: the story is complete. */
export function trialsUnlocked(progress) {
  return !!progress?.storyComplete;
}

/** The par time of a trial, in seconds (bot-evidenced, see trials.js). */
export function trialPar(levelId) {
  return TRIAL_PARS[levelId] ?? null;
}

/** Medal thresholds for a trial, mirroring medalThresholds() but from
 * the trial pars (meta.js PAR_TIMES stays story-only — its test pins the
 * key set to the story levels). */
export function echoMedalThresholds(levelId) {
  const par = TRIAL_PARS[levelId];
  if (!par) return null;
  return { gold: par, silver: roundUp5(par * 1.3), bronze: roundUp5(par * 1.6) };
}

/** The medal a finished trial time earns, or null for none. */
export function echoMedalFor(levelId, time) {
  const t = echoMedalThresholds(levelId);
  if (!t || !(time > 0)) return null;
  if (time <= t.gold) return "gold";
  if (time <= t.silver) return "silver";
  if (time <= t.bronze) return "bronze";
  return null;
}

/* ------------------------------------------------------------------ Daily-seed Endless (§7.4)
 * Endless is already fully seeded; the daily run derives its seed from the
 * calendar date so every player gets the same layout on the same day, and
 * its scores live on a board keyed by that date. The date key is the UTC
 * ISO date — the same format the leaderboard entries already stamp.
 */
export function todayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/** The shared Endless seed for a date key ("YYYY-MM-DD"). Pure and stable. */
export function dailySeedFor(dateKey) {
  return hashString(`gravitybreak-daily:${dateKey}`) >>> 0;
}
