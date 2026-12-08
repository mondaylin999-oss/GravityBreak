/*
 * Versioned save data in LocalStorage.
 *  - Falls back to an in-memory store when LocalStorage is unavailable (private mode, blocked storage).
 *  - Corrupted JSON is backed up under a separate key and replaced with defaults instead of crashing.
 *  - Older versions are migrated forward; unknown fields are dropped, missing ones defaulted.
 */

import { masteryFor, itemById, defaultItemFor } from "./meta.js";
import { medalFor, medalRank, PRACTICE_LEVELS, TRIAL_LEVELS } from "./modes.js";
import { defaultAssist, sanitizeAssist } from "./assist.js";
import { defaultComfort, sanitizeComfort } from "./comfort.js";

export const SAVE_KEY = "gravity-break.save";
export const SAVE_VERSION = 3;
const RANKS = ["C", "B", "A", "S"];

export function defaultSave() {
  return {
    version: SAVE_VERSION,
    progress: { unlocked: ["1-1"], completed: {}, chips: [], lastLevel: "1-1", storyComplete: false },
    // Evolution Pass 5 (§5): progression & meta. `spent` is crystals spent
    // in the Upgrade Cache — the balance is stats.crystals − spent, so the
    // lifetime counter stays the single source of earnings. `stamps` are
    // level ids whose first S-rank reward was claimed; per-level mastery
    // goal ids live inside each progress.completed entry.
    meta: {
      spent: 0,
      owned: [],
      equipped: { palette: "palette:default", trail: "trail:default", hud: "hud:default" },
      stamps: [],
    },
    settings: {
      master: 0.8,
      music: 0.6,
      sfx: 0.8,
      muted: false,
      screenShake: true,
      graphics: "high",
      touch: "auto",
      bindings: null,
      // Evolution Round 3 (Slice R3-1): assist options — opt-in
      // accessibility levers for Story mode (game speed, extra hearts,
      // infinite flips, no damage). Default all-off; sanitised by
      // migrate() through js/assist.js like every other settings field.
      assist: defaultAssist(),
      // Evolution Round 3 (Slice R3-2): comfort pack — flashing
      // effects, reduced-motion override, haptics. Sanitised by
      // migrate() through js/comfort.js like every other settings field.
      comfort: defaultComfort(),
    },
    // Evolution Pass 6 (§7): mode records. Trial bests/medals live apart
    // from progress.completed on purpose — a trial run is not a story
    // completion (it must not re-award chips, mastery or lifetime stats).
    // Added inside schema v3: migrate() rebuilds the save object field by
    // field, so older v3 saves simply gain the defaults below.
    modes: {
      trial: {}, // levelId -> { best, medal }
      rush: { bestTime: 0, clears: 0 },
      // NG+ / "Overdrive" clears (Evolution Pass 10, §7.3): levelId -> times
      // cleared at NG+ tempo. Like the trial table it lives apart from
      // progress.completed — an NG+ clear is a mode record, never a second
      // story completion. Added inside schema v3 the same way (migrate
      // rebuilds field by field, so older v3 saves gain the default).
      ngplus: { clears: {} },
      // Boss Training records (Round 3, Slice R3-3): levelId -> { best,
      // clears } — best clear time per boss. Like the trial table it lives
      // apart from progress.completed: a practice clear is a mode record,
      // never a second story completion. Added inside schema v3 the same
      // way (migrate rebuilds field by field, so older v3 saves gain it).
      practice: {},
      // ECHO TRIALS records (Round 3, Slice R3-6): levelId -> { best,
      // clears } — best clear time per trial. Same shape and same rule as
      // practice: a trial clear is a mode record, never a story
      // completion, so the unlock chain, lastLevel and storyComplete are
      // never touched by a trial run.
      echo: {},
    },
    endless: { leaderboard: [], bestScore: 0, bestDistance: 0, runs: 0, daily: { date: "", leaderboard: [] } },
    stats: { deaths: 0, crystals: 0, playTime: 0, kills: 0 },
  };
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

export function pickStorage() {
  try {
    const s = globalThis.localStorage;
    const k = "__gb_test__";
    s.setItem(k, "1");
    s.removeItem(k);
    return { storage: s, persistent: true };
  } catch {
    return { storage: memoryStorage(), persistent: false };
  }
}

const num = (v, d, lo = 0, hi = 1) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Brings any older/partial object up to the current schema. */
export function migrate(raw) {
  const d = defaultSave();
  if (!raw || typeof raw !== "object") return d;
  let s = raw;
  if (!s.version || s.version < 2) {
    // v1 stored settings.volume / settings.shake and a flat "unlocked" list
    s = {
      ...s,
      settings: { ...(s.settings || {}), master: s.settings?.volume ?? s.settings?.master, screenShake: s.settings?.shake ?? s.settings?.screenShake },
      progress: { ...(s.progress || {}), unlocked: s.progress?.unlocked || s.unlocked },
    };
  }
  const p = s.progress || {};
  const st = s.settings || {};
  const e = s.endless || {};
  // v2 → v3 (Evolution Pass 5): the meta block is new; older saves simply
  // have none and get the defaults. Equipped ids are re-validated against
  // the catalog so a hand-edited or future save can never equip a ghost.
  const m = s.meta && typeof s.meta === "object" ? s.meta : {};
  const owned = Array.isArray(m.owned) ? [...new Set(m.owned.filter((x) => typeof x === "string" && itemById(x)))] : [];
  const equipped = {};
  for (const slot of ["palette", "trail", "hud"]) {
    const want = m.equipped && typeof m.equipped === "object" ? m.equipped[slot] : null;
    const item = typeof want === "string" ? itemById(want) : null;
    equipped[slot] = item && item.slot === slot && (item.cost === 0 || owned.includes(item.id)) ? item.id : defaultItemFor(slot).id;
  }
  // Modes block (Evolution Pass 6): trial entries are kept only when they
  // carry a sane best time and a real medal (or none yet); anything else a
  // hand-edited save claims is dropped rather than trusted.
  const mo = s.modes && typeof s.modes === "object" ? s.modes : {};
  const trial = {};
  if (mo.trial && typeof mo.trial === "object") {
    for (const [id, v] of Object.entries(mo.trial)) {
      if (!v || typeof v !== "object" || typeof v.best !== "number" || !Number.isFinite(v.best) || v.best <= 0) continue;
      trial[id] = { best: v.best, medal: ["gold", "silver", "bronze"].includes(v.medal) ? v.medal : null };
    }
  }
  // NG+ clears (Pass 10): kept only as sane per-level counts; anything else
  // a hand-edited save claims is dropped rather than trusted.
  const ngplusClears = {};
  if (mo.ngplus && typeof mo.ngplus === "object" && mo.ngplus.clears && typeof mo.ngplus.clears === "object") {
    for (const [id, v] of Object.entries(mo.ngplus.clears)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) ngplusClears[id] = Math.floor(v);
    }
  }
  // Boss Training records (Round 3, Slice R3-3): kept only for the three
  // boss levels, and only with a sane best time; anything else a
  // hand-edited save claims is dropped rather than trusted.
  const practice = {};
  if (mo.practice && typeof mo.practice === "object") {
    for (const [id, v] of Object.entries(mo.practice)) {
      if (!PRACTICE_LEVELS.includes(id) || !v || typeof v !== "object" || typeof v.best !== "number" || !Number.isFinite(v.best) || v.best <= 0) continue;
      practice[id] = { best: v.best, clears: typeof v.clears === "number" && Number.isFinite(v.clears) && v.clears > 0 ? Math.floor(v.clears) : 0 };
    }
  }
  // ECHO TRIALS records (Round 3, Slice R3-6): same shape, same rule —
  // kept only for the three trial levels, only with a sane best time.
  const echo = {};
  if (mo.echo && typeof mo.echo === "object") {
    for (const [id, v] of Object.entries(mo.echo)) {
      if (!TRIAL_LEVELS.includes(id) || !v || typeof v !== "object" || typeof v.best !== "number" || !Number.isFinite(v.best) || v.best <= 0) continue;
      echo[id] = { best: v.best, clears: typeof v.clears === "number" && Number.isFinite(v.clears) && v.clears > 0 ? Math.floor(v.clears) : 0 };
    }
  }
  const out = {
    version: SAVE_VERSION,
    modes: {
      trial,
      rush: {
        bestTime: num(mo.rush?.bestTime, 0, 0, 1e9),
        clears: num(mo.rush?.clears, 0, 0, 1e9),
      },
      ngplus: { clears: ngplusClears },
      practice,
      echo,
    },
    meta: {
      spent: num(m.spent, 0, 0, 1e9),
      owned,
      equipped,
      stamps: Array.isArray(m.stamps) ? [...new Set(m.stamps.filter((x) => typeof x === "string"))] : [],
    },
    progress: {
      unlocked: Array.isArray(p.unlocked) && p.unlocked.length ? p.unlocked.filter((x) => typeof x === "string") : d.progress.unlocked,
      completed: typeof p.completed === "object" && p.completed ? p.completed : {},
      chips: Array.isArray(p.chips) ? p.chips.filter((x) => typeof x === "string") : [],
      lastLevel: typeof p.lastLevel === "string" ? p.lastLevel : "1-1",
      storyComplete: !!p.storyComplete,
    },
    settings: {
      master: num(st.master, d.settings.master),
      music: num(st.music, d.settings.music),
      sfx: num(st.sfx, d.settings.sfx),
      muted: !!st.muted,
      screenShake: st.screenShake !== false,
      graphics: ["high", "medium", "low"].includes(st.graphics) ? st.graphics : "high",
      touch: ["auto", "on", "off"].includes(st.touch) ? st.touch : "auto",
      bindings: st.bindings && typeof st.bindings === "object" ? st.bindings : null,
      assist: sanitizeAssist(st.assist),
      comfort: sanitizeComfort(st.comfort),
    },
    endless: {
      leaderboard: Array.isArray(e.leaderboard) ? e.leaderboard.filter((r) => r && typeof r.score === "number").slice(0, 10) : [],
      bestScore: num(e.bestScore, 0, 0, 1e12),
      bestDistance: num(e.bestDistance, 0, 0, 1e9),
      runs: num(e.runs, 0, 0, 1e9),
      // Daily-seed board (Pass 6, §7.4): entries count only on their date;
      // a board stamped with any other date reads as empty and is reset by
      // the next daily score (see dailyBoard/addDailyScore).
      daily: {
        date: typeof e.daily?.date === "string" ? e.daily.date : "",
        leaderboard: Array.isArray(e.daily?.leaderboard) ? e.daily.leaderboard.filter((r) => r && typeof r.score === "number").slice(0, 10) : [],
      },
    },
    stats: {
      deaths: num(s.stats?.deaths, 0, 0, 1e9),
      crystals: num(s.stats?.crystals, 0, 0, 1e9),
      playTime: num(s.stats?.playTime, 0, 0, 1e12),
      kills: num(s.stats?.kills, 0, 0, 1e9),
    },
  };
  // World 6 (Round 5, Slice R5-7): the epilogue world chains from 5-3.
  // A save that finished the story before World 6 existed has 5-3
  // completed and storyComplete set, but nothing ever unlocked 6-1 for
  // it (completeLevel only unlocks the next level at completion time).
  // Grant the unlock here — progress is id-keyed, so this is data, not
  // a schema change: the save stays v3.
  if (out.progress.storyComplete && !out.progress.unlocked.includes("6-1")) out.progress.unlocked.push("6-1");
  return out;
}

export class SaveManager {
  constructor(storage) {
    if (storage) {
      this.storage = storage;
      this.persistent = true;
    } else {
      const s = pickStorage();
      this.storage = s.storage;
      this.persistent = s.persistent;
    }
    this.recovered = false;
    // Round 3, Slice R3-4: true only when load() actually restored the
    // last-good backup (as opposed to starting fresh after both copies
    // were unreadable) — the menu line can then say "recovered", not
    // "reset", and the shell toast fires for either recovery.
    this.recoveredFromBackup = false;
    this.data = this.load();
  }

  load() {
    let text = null;
    try {
      text = this.storage.getItem(SAVE_KEY);
    } catch {
      text = null;
    }
    if (text) {
      try {
        return migrate(JSON.parse(text));
      } catch {
        // Main copy unreadable: fall through to the last-good backup.
      }
    }
    // Round 3, Slice R3-4: last-good backup. The main copy is missing or
    // unreadable, so try SAVE_KEY + ".bak" before giving up on the
    // player's progress.
    let backup = null;
    try {
      backup = this.storage.getItem(SAVE_KEY + ".bak");
    } catch {
      backup = null;
    }
    if (backup) {
      try {
        this.recovered = true;
        this.recoveredFromBackup = true;
        return migrate(JSON.parse(backup));
      } catch {
        // Backup unreadable too: fall through to the fresh start below.
        this.recovered = false;
        this.recoveredFromBackup = false;
      }
    }
    if (!text) return defaultSave();
    // Both copies unreadable: keep a copy of the bad main payload for
    // debugging, start fresh.
    try {
      this.storage.setItem(SAVE_KEY + ".corrupt", text);
    } catch {}
    this.recovered = true;
    return defaultSave();
  }

  save() {
    try {
      // Round 3, Slice R3-4: keep a last-good backup — copy the currently
      // stored payload to SAVE_KEY + ".bak" first, but only if it still
      // parses, so an unparseable stored payload never overwrites the
      // good backup. The backup is a separate localStorage key, not a
      // schema field, so the save schema stays v3.
      let current = null;
      try {
        current = this.storage.getItem(SAVE_KEY);
      } catch {
        current = null;
      }
      if (current) {
        try {
          JSON.parse(current);
          this.storage.setItem(SAVE_KEY + ".bak", current);
        } catch {
          // Stored payload unreadable: leave the backup alone.
        }
      }
      this.storage.setItem(SAVE_KEY, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }

  reset() {
    const keepSettings = this.data.settings;
    this.data = defaultSave();
    this.data.settings = keepSettings;
    this.save();
  }

  /** Records a finished level; unlocks the next one.
   *  Returns the meta earnings of this run (Evolution Pass 5): mastery goal
   *  ids earned for the first time on this level, and whether the run
   *  claimed the level's first-S stamp. */
  completeLevel(results, nextId) {
    const P = this.data.progress;
    const prev = P.completed[results.levelId];
    const better = (a, b) => RANKS.indexOf(a) > RANKS.indexOf(b);
    // Mastery goals (§5.4): union of every goal ever earned on this level;
    // only the ones this run added are reported back as new.
    const prevMastery = Array.isArray(prev?.mastery) ? prev.mastery : [];
    // Assist integrity (Round 3, Slice R3-1): an assisted run still
    // completes the level — unlock, chips, crystals and stats below all
    // record — but mastery goals are the unassisted challenge record, so
    // an assisted run earns none. The stored union is left untouched, so
    // a later unassisted run can still earn every goal.
    const earned = results.assist ? [] : masteryFor(results);
    const newMastery = earned.filter((g) => !prevMastery.includes(g));
    P.completed[results.levelId] = {
      bestTime: prev ? Math.min(prev.bestTime, results.time) : results.time,
      bestRank: prev && !better(results.rank, prev.bestRank) ? prev.bestRank : results.rank,
      crystals: Math.max(prev?.crystals || 0, results.crystals),
      crystalsTotal: results.crystalsTotal,
      deaths: results.deaths,
      mastery: [...new Set([...prevMastery, ...earned])],
    };
    // S-rank stamp (§5.2): the first S on a level stamps it on the world map.
    // Assisted runs are excluded (Slice R3-1): the stamp certifies an
    // unassisted S, and an assisted S must not seal it early.
    let stampEarned = false;
    if (!results.assist && results.rank === "S" && !this.data.meta.stamps.includes(results.levelId)) {
      this.data.meta.stamps.push(results.levelId);
      stampEarned = true;
    }
    for (const c of results.chips) if (!P.chips.includes(c)) P.chips.push(c);
    if (nextId && !P.unlocked.includes(nextId)) P.unlocked.push(nextId);
    if (nextId) P.lastLevel = nextId;
    else P.storyComplete = true;
    this.data.stats.deaths += results.deaths;
    this.data.stats.crystals += results.crystals;
    this.data.stats.kills += results.kills || 0;
    this.data.stats.playTime += results.time;
    this.save();
    return { newMastery, stampEarned };
  }

  /* ---------------------------------------------------- Upgrade Cache (§5.1) */

  /** Spendable crystals: everything ever collected minus everything spent. */
  crystalBalance() {
    return Math.max(0, this.data.stats.crystals - this.data.meta.spent);
  }

  owns(itemId) {
    const item = itemById(itemId);
    return !!item && (item.cost === 0 || this.data.meta.owned.includes(item.id));
  }

  /** Buys (and equips) a Cache item. Returns { ok } or { ok:false, reason }. */
  buyItem(itemId) {
    const item = itemById(itemId);
    if (!item) return { ok: false, reason: "unknown" };
    if (this.owns(item.id)) return { ok: false, reason: "owned" };
    if (this.crystalBalance() < item.cost) return { ok: false, reason: "funds" };
    this.data.meta.spent += item.cost;
    this.data.meta.owned.push(item.id);
    this.data.meta.equipped[item.slot] = item.id;
    this.save();
    return { ok: true };
  }

  /** Equips an owned item in its slot. Returns false for unowned/unknown ids. */
  equipItem(itemId) {
    const item = itemById(itemId);
    if (!item || !this.owns(item.id)) return false;
    this.data.meta.equipped[item.slot] = item.id;
    this.save();
    return true;
  }

  /** The catalog item currently equipped in a slot (always a real item). */
  equippedItem(slot) {
    return itemById(this.data.meta.equipped[slot]) || defaultItemFor(slot);
  }

  /** Inserts an Endless result into the top-10 board; returns its rank (1-based) or 0. */
  addEndlessScore(name, score, distance) {
    const E = this.data.endless;
    E.runs++;
    E.bestScore = Math.max(E.bestScore, score);
    E.bestDistance = Math.max(E.bestDistance, distance);
    const entry = { name: cleanName(name), score: Math.round(score), distance, date: new Date().toISOString().slice(0, 10) };
    E.leaderboard.push(entry);
    E.leaderboard.sort((a, b) => b.score - a.score);
    E.leaderboard = E.leaderboard.slice(0, 10);
    this.save();
    const i = E.leaderboard.indexOf(entry);
    return i >= 0 ? i + 1 : 0;
  }

  qualifies(score) {
    const L = this.data.endless.leaderboard;
    return score > 0 && (L.length < 10 || score > L[L.length - 1].score);
  }

  /** True only when `score` beats the best Endless score saved before this run. */
  isNewHighScore(score) {
    return score > 0 && score > this.data.endless.bestScore;
  }

  /* ---------------------------------------------------- modes (Pass 6, §7) */

  /** Records a finished Time Trial run. Keeps the best time and the best
   *  medal ever earned on the level; returns what this run changed. */
  recordTrial(levelId, time) {
    const T = this.data.modes.trial;
    const prev = T[levelId] || null;
    const medal = medalFor(levelId, time);
    const isBest = !prev || time < prev.best;
    const bestMedal = medalRank(medal) > medalRank(prev?.medal) ? medal : prev?.medal || null;
    T[levelId] = { best: isBest ? time : prev.best, medal: bestMedal };
    this.save();
    return { medal, isBest, newMedal: medalRank(medal) > medalRank(prev?.medal) && !!medal, best: T[levelId].best };
  }

  /** Records a cleared NG+ level (§7.3). Returns the level's clear count,
   *  the total NG+ clears, and whether this was the level's first clear. */
  recordNgPlus(levelId) {
    const C = this.data.modes.ngplus.clears;
    const firstClear = !C[levelId];
    C[levelId] = (C[levelId] || 0) + 1;
    this.save();
    const total = Object.values(C).reduce((a, b) => a + b, 0);
    return { clears: C[levelId], total, firstClear };
  }

  /** Records a cleared Boss Rush. Returns whether it set a new best time. */
  recordRush(time) {
    const R = this.data.modes.rush;
    const isBest = !R.bestTime || time < R.bestTime;
    if (isBest) R.bestTime = time;
    R.clears++;
    this.save();
    return { isBest, clears: R.clears };
  }

  /** Records a cleared Boss Training fight (Round 3, Slice R3-3). Keeps
   *  the best clear time per boss and counts clears; a non-positive or
   *  non-finite time records nothing. Returns whether it set a new best
   *  time, the boss's best time and its clear count. */
  recordPractice(levelId, time) {
    const P = this.data.modes.practice;
    const prev = P[levelId] || null;
    if (typeof time !== "number" || !Number.isFinite(time) || time <= 0) {
      return { isBest: false, best: prev?.best ?? 0, clears: prev?.clears ?? 0 };
    }
    const isBest = !prev || time < prev.best;
    P[levelId] = { best: isBest ? time : prev.best, clears: (prev?.clears || 0) + 1 };
    this.save();
    return { isBest, best: P[levelId].best, clears: P[levelId].clears };
  }

  /** Records a cleared ECHO TRIAL (Round 3, Slice R3-6). Same shape as
   *  recordPractice: best clear time per trial, clear count; a
   *  non-positive or non-finite time records nothing. Story bookkeeping
   *  is never touched — the caller routes here instead of completeLevel. */
  recordEchoTrial(levelId, time) {
    const E = this.data.modes.echo;
    const prev = E[levelId] || null;
    if (typeof time !== "number" || !Number.isFinite(time) || time <= 0) {
      return { isBest: false, best: prev?.best ?? 0, clears: prev?.clears ?? 0 };
    }
    const isBest = !prev || time < prev.best;
    E[levelId] = { best: isBest ? time : prev.best, clears: (prev?.clears || 0) + 1 };
    this.save();
    return { isBest, best: E[levelId].best, clears: E[levelId].clears };
  }

  /** Today's daily-board entries (empty when the stored board is stale). */
  dailyBoard(dateKey) {
    const D = this.data.endless.daily;
    return D.date === dateKey ? D.leaderboard : [];
  }

  /** Inserts a Daily-seed Endless result into today's top-10; a board left
   *  over from another date is reset first. Returns rank (1-based) or 0. */
  addDailyScore(name, score, distance, dateKey) {
    const D = this.data.endless.daily;
    if (D.date !== dateKey) {
      D.date = dateKey;
      D.leaderboard = [];
    }
    const entry = { name: cleanName(name), score: Math.round(score), distance, date: dateKey };
    D.leaderboard.push(entry);
    D.leaderboard.sort((a, b) => b.score - a.score);
    D.leaderboard = D.leaderboard.slice(0, 10);
    this.save();
    const i = D.leaderboard.indexOf(entry);
    return i >= 0 ? i + 1 : 0;
  }

  qualifiesDaily(score, dateKey) {
    const L = this.dailyBoard(dateKey);
    return score > 0 && (L.length < 10 || score > L[L.length - 1].score);
  }

  /** True only when `score` beats today's best daily score so far. */
  isNewDailyBest(score, dateKey) {
    const L = this.dailyBoard(dateKey);
    return score > 0 && (L.length === 0 || score > L[0].score);
  }
}

/** Leaderboard name rules, shared by the Endless and Daily boards. */
function cleanName(name) {
  return String(name || "KAI").toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 8) || "KAI";
}
