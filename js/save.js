/*
 * Versioned save data in LocalStorage.
 *  - Falls back to an in-memory store when LocalStorage is unavailable (private mode, blocked storage).
 *  - Corrupted JSON is backed up under a separate key and replaced with defaults instead of crashing.
 *  - Older versions are migrated forward; unknown fields are dropped, missing ones defaulted.
 */

export const SAVE_KEY = "gravity-break.save";
export const SAVE_VERSION = 2;
const RANKS = ["C", "B", "A", "S"];

export function defaultSave() {
  return {
    version: SAVE_VERSION,
    progress: { unlocked: ["1-1"], completed: {}, chips: [], lastLevel: "1-1", storyComplete: false },
    settings: {
      master: 0.8,
      music: 0.6,
      sfx: 0.8,
      muted: false,
      screenShake: true,
      graphics: "high",
      touch: "auto",
      bindings: null,
    },
    endless: { leaderboard: [], bestScore: 0, bestDistance: 0, runs: 0 },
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
  const out = {
    version: SAVE_VERSION,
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
    },
    endless: {
      leaderboard: Array.isArray(e.leaderboard) ? e.leaderboard.filter((r) => r && typeof r.score === "number").slice(0, 10) : [],
      bestScore: num(e.bestScore, 0, 0, 1e12),
      bestDistance: num(e.bestDistance, 0, 0, 1e9),
      runs: num(e.runs, 0, 0, 1e9),
    },
    stats: {
      deaths: num(s.stats?.deaths, 0, 0, 1e9),
      crystals: num(s.stats?.crystals, 0, 0, 1e9),
      playTime: num(s.stats?.playTime, 0, 0, 1e12),
      kills: num(s.stats?.kills, 0, 0, 1e9),
    },
  };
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
    this.data = this.load();
  }

  load() {
    let text = null;
    try {
      text = this.storage.getItem(SAVE_KEY);
    } catch {
      text = null;
    }
    if (!text) return defaultSave();
    try {
      return migrate(JSON.parse(text));
    } catch {
      // corrupted: keep a copy for debugging, start fresh
      try {
        this.storage.setItem(SAVE_KEY + ".corrupt", text);
      } catch {}
      this.recovered = true;
      return defaultSave();
    }
  }

  save() {
    try {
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

  /** Records a finished level; unlocks the next one. */
  completeLevel(results, nextId) {
    const P = this.data.progress;
    const prev = P.completed[results.levelId];
    const better = (a, b) => RANKS.indexOf(a) > RANKS.indexOf(b);
    P.completed[results.levelId] = {
      bestTime: prev ? Math.min(prev.bestTime, results.time) : results.time,
      bestRank: prev && !better(results.rank, prev.bestRank) ? prev.bestRank : results.rank,
      crystals: Math.max(prev?.crystals || 0, results.crystals),
      crystalsTotal: results.crystalsTotal,
      deaths: results.deaths,
    };
    for (const c of results.chips) if (!P.chips.includes(c)) P.chips.push(c);
    if (nextId && !P.unlocked.includes(nextId)) P.unlocked.push(nextId);
    if (nextId) P.lastLevel = nextId;
    else P.storyComplete = true;
    this.data.stats.deaths += results.deaths;
    this.data.stats.crystals += results.crystals;
    this.data.stats.kills += results.kills || 0;
    this.data.stats.playTime += results.time;
    this.save();
  }

  /** Inserts an Endless result into the top-10 board; returns its rank (1-based) or 0. */
  addEndlessScore(name, score, distance) {
    const E = this.data.endless;
    E.runs++;
    E.bestScore = Math.max(E.bestScore, score);
    E.bestDistance = Math.max(E.bestDistance, distance);
    const entry = { name: String(name || "KAI").toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 8) || "KAI", score: Math.round(score), distance, date: new Date().toISOString().slice(0, 10) };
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
}
