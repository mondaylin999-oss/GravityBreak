import { h } from "./dom.js";
import { WORLDS, LEVELS, levelsOfWorld, getLevel } from "../levels/levelManager.js";
import { TRIAL_LEVELS as TRIAL_DEFS } from "../levels/trials.js";
import { ACTIONS, ACTION_LABELS, keyLabel, DEFAULT_BINDINGS, swapKeyNames } from "../input/input.js";
import { formatTime } from "../render/renderer.js";
import { MAP_NODES } from "../render/worldmap.js";
import { CACHE_ITEMS, CACHE_SLOTS, CHIP_LORE, MASTERY_GOALS, PAR_TIMES, masteryFor, masteryTotal, loreFor } from "../meta.js";
import { medalThresholds, RUSH_LEVELS, PRACTICE_LEVELS, practiceUnlocked, TRIAL_LEVELS, trialsUnlocked, trialPar, echoMedalThresholds, todayKey } from "../modes.js";

/*
 * Menu screens. Each builder returns { el, back? } where `back` is what ESC does on that screen.
 * Every button here performs a real action — nothing is decorative.
 */

/*
 * Focus retention across rebuilds (Round 4, Slice R4-3): several
 * screens rebuild part of their DOM in place — the settings seg
 * controls, the Cache list, the Controls bind grid. The rebuild
 * replaces the very element the player just activated, so keyboard
 * focus falls to <body> and the next arrow key restarts navigation
 * from the top of the screen — after every single toggle, on the
 * longest screens in the game. `captureFocus(container)` remembers
 * which button inside the container holds focus, by position among
 * the container's buttons (every rebuild here is order-stable), and
 * the returned function hands focus to the button at the same
 * position afterwards — stepping to the nearest enabled one when
 * that position's new button is disabled (a just-bought Cache item
 * becomes a disabled EQUIPPED button). When focus was not inside
 * the container (mouse/touch use), the returned function is a no-op:
 * focus is never stolen.
 */
function captureFocus(container) {
  const btns = [...container.querySelectorAll("button")];
  const i = btns.indexOf(document.activeElement);
  if (i < 0) return () => {};
  return () => {
    const now = [...container.querySelectorAll("button")];
    const target = now[i] && !now[i].disabled ? now[i] : now.slice(i + 1).find((b) => !b.disabled) || now.slice(0, i).reverse().find((b) => !b.disabled);
    target?.focus();
  };
}

const titleBlock = () =>
  h("div", {}, h("div", { class: "title" }, "GRAVITY ", h("span", { class: "flip" }, "BREAK")), h("div", { class: "subtitle" }, "A CYBERPUNK GRAVITY PLATFORMER"));

export function bootScreen(game) {
  return {
    el: h("div", { class: "screen", onclick: () => game.boot() }, titleBlock(), h("div", { class: "blink" }, "PRESS ANY KEY OR TAP TO START"), h("div", { class: "small", style: { marginTop: "10px" } }, "Audio starts after you press a key. Best with headphones.")),
  };
}

export function mainMenu(game) {
  const save = game.save.data;
  const hasProgress = save.progress.unlocked.length > 1 || Object.keys(save.progress.completed).length > 0;
  return {
    el: h(
      "div",
      { class: "screen" },
      titleBlock(),
      h(
        "div",
        { class: "menu" },
        hasProgress ? h("button", { onclick: () => game.continueStory() }, `CONTINUE  ${save.progress.lastLevel}`) : null,
        h("button", { onclick: () => game.show("story") }, hasProgress ? "STORY MODE" : "NEW GAME"),
        h("button", { onclick: () => game.show("modes") }, "MODES"),
        h("button", { onclick: () => game.show("endless") }, "ENDLESS SURVIVAL"),
        h("button", { onclick: () => game.show("cache") }, "UPGRADE CACHE"),
        h("button", { onclick: () => game.show("chips") }, "DATA CHIPS"),
        h("button", { onclick: () => game.show("settings") }, "SETTINGS"),
        h("button", { onclick: () => game.show("controls") }, "CONTROLS"),
        h("button", { onclick: () => game.show("howto") }, "HOW TO PLAY"),
        h("button", { onclick: () => game.show("credits") }, "CREDITS")
      ),
      game.save.persistent ? null : h("div", { class: "small", style: { color: "#ffcc33" } }, "Storage is unavailable — progress will last only for this session."),
      game.save.recovered
        ? h(
            "div",
            { class: "small", style: { color: "#ffcc33" } },
            // Round 3, Slice R3-4: say what actually happened — a backup
            // restore kept the player's progress, a both-copies-bad load
            // reset it.
            game.save.recoveredFromBackup ? "Your save was recovered from backup." : "Your save data was unreadable and has been reset."
          )
        : null,
      h("div", { class: "small" }, `v1.0 · ${save.progress.chips.length} data chips found · ◆ ${game.save.crystalBalance()} crystals banked · ${save.meta.stamps.length}/${LEVELS.length} S-stamps`)
    ),
  };
}

/*
 * Upgrade Cache (Evolution Pass 5, §5.1): lifetime crystals buy horizontal
 * cosmetics — Kai palettes, trail styles, HUD themes. Nothing here touches
 * gameplay power; the balance is earned crystals minus what was spent.
 */
const SLOT_LABELS = { palette: "KAI PALETTES", trail: "TRAIL STYLES", hud: "HUD THEMES" };

export function cacheScreen(game) {
  const list = h("div", { class: "cache" });
  const balance = h("div", { class: "small", style: { color: "#ffcc33" } });
  const render = () => {
    const refocus = captureFocus(list);
    balance.textContent = `◆ ${game.save.crystalBalance()} CRYSTALS BANKED — earned for life, spent only here`;
    list.innerHTML = "";
    for (const slot of CACHE_SLOTS) {
      list.append(h("div", { class: "cache-slot" }, SLOT_LABELS[slot]));
      for (const item of CACHE_ITEMS.filter((i) => i.slot === slot)) {
        const owned = game.save.owns(item.id);
        const equipped = game.save.data.meta.equipped[slot] === item.id;
        const afford = game.save.crystalBalance() >= item.cost;
        const btn = equipped
          ? h("button", { class: "on", disabled: true }, "EQUIPPED")
          : owned
            ? h("button", { onclick: () => { game.save.equipItem(item.id); game.applyCosmetics(); game.audio.play("uiSelect"); render(); } }, "EQUIP")
            : h("button", { disabled: !afford, onclick: () => { const r = game.save.buyItem(item.id); game.audio.play(r.ok ? "upgrade" : "deny"); if (r.ok) game.applyCosmetics(); render(); } }, afford ? `BUY ◆${item.cost}` : `◆${item.cost}`);
        list.append(
          h("div", { class: "cache-row" },
            h("div", { class: "cache-info" }, h("div", {}, item.name), h("div", { class: "small" }, item.desc)),
            btn
          )
        );
      }
    }
    refocus();
  };
  render();
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "UPGRADE CACHE"),
      balance,
      h("div", { class: "panel scroll" }, list),
      h("div", { class: "small" }, "Looks only — nothing in the Cache changes Kai's power. Replaying levels banks more crystals; mastery goals are the fastest route."),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("main") }, "BACK"))
    ),
    back: () => game.show("main"),
  };
}

/*
 * Chip reader (Evolution Pass 5, §5.3): every recovered data chip decrypts
 * one fragment of the NOVA archive. Unrecovered chips show where they hide.
 */
export function chipReaderScreen(game) {
  const found = game.save.data.progress.chips;
  // Total fragments = the CHIP_LORE registry size. A test pins CHIP_LORE's
  // keys to exactly the chips parseLevel() finds in the level data, so this
  // count can never drift from the real chip total (33 since Pass 8).
  const totalFragments = Object.keys(CHIP_LORE).length;
  const list = h("div", { class: "lore" });
  for (const def of LEVELS) {
    const ids = found.filter((c) => c.startsWith(def.id + ":")).sort();
    const total = game.chipsInLevel(def.id);
    if (!total) continue;
    list.append(h("div", { class: "cache-slot" }, `${def.id} ${def.name} — ${ids.length}/${total}`));
    for (let i = 0; i < total; i++) {
      const id = `${def.id}:chip${i}`;
      const lore = found.includes(id) ? loreFor(id) : null;
      list.append(
        lore
          ? h("div", { class: "lore-entry" }, h("div", { class: "lore-title" }, lore.title), h("p", { class: "small" }, lore.text))
          : h("div", { class: "lore-entry locked" }, h("div", { class: "lore-title" }, "▓▓▓ UNRECOVERED FRAGMENT"), h("p", { class: "small" }, `A data chip is still hidden in ${def.id} ${def.name}.`))
      );
    }
  }
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "DATA CHIPS"),
      h("div", { class: "small", style: { color: "#ffcc33" } }, `${found.length}/${totalFragments} FRAGMENTS DECRYPTED — ECHO'S ARCHIVE`),
      h("div", { class: "panel scroll" }, list),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("main") }, "BACK"))
    ),
    back: () => game.show("main"),
  };
}

export function storyMenu(game) {
  const P = game.save.data.progress;
  const map = game.mapState();
  const title = h("div", { class: "mapname" });
  const meta = h("div", { class: "mapmeta" });
  const play = h("button", { onclick: () => game.mapPlay() }, "PLAY");
  const hits = Object.entries(MAP_NODES).map(([id, p]) =>
    h("button", {
      class: "node-hit",
      tabindex: "-1",
      "aria-label": `Level ${id}`,
      style: { left: `${p.x - 10}px`, top: `${p.y - 12}px` },
      onclick: () => (map.selected === id && P.unlocked.includes(id) ? game.mapPlay() : game.mapSelect(id, true)),
    })
  );
  const update = () => {
    const id = map.selected;
    const def = getLevel(id);
    const world = WORLDS.find((w) => w.id === def.world);
    const open = P.unlocked.includes(id);
    const done = P.completed[id];
    const chipsTotal = game.chipsInLevel(id);
    const chipsFound = P.chips.filter((c) => c.startsWith(id + ":")).length;
    title.textContent = `${id}  ${open ? def.name : "LOCKED"}`;
    meta.innerHTML = "";
    // Mastery progress (Pass 5, §5.4): goals earned on this level, of the
    // ones that can apply to it (boss levels have no crystal/chip goals).
    const mTotal = masteryTotal(done?.crystalsTotal ?? 0, chipsTotal);
    const mDone = done && Array.isArray(done.mastery) ? done.mastery.length : 0;
    meta.append(
      h("span", { class: "w" }, `WORLD ${world.id} · ${world.name}${def.boss ? " · BOSS" : ""}`),
      open
        ? done
          ? h("span", {}, "RANK ", h("b", { class: "rank" }, done.bestRank), `  ·  BEST ${formatTime(done.bestTime)}  ·  ◆ ${done.crystals}/${done.crystalsTotal}  ·  CHIPS ${chipsFound}/${chipsTotal}  ·  MASTERY ${mDone}/${mTotal}${game.save.data.meta.stamps.includes(id) ? "  ·  ★ S-STAMP" : ""}`)
          : h("span", {}, def.boss ? "Defeat the boss to continue." : `Not cleared yet  ·  CHIPS ${chipsFound}/${chipsTotal}`)
        : h("span", {}, "Finish the previous level to unlock.")
    );
    play.disabled = !open;
  };
  update();
  game.mapUi = { update };
  return {
    el: h(
      "div",
      { class: "screen mapscreen" },
      h(
        "div",
        { class: "mapbar" },
        h("div", { class: "mapinfo" }, title, meta),
        h("div", { class: "menu row" }, play, h("button", { onclick: () => game.show("main") }, "BACK"))
      ),
      ...hits,
      h("div", { class: "maphint small" }, "← → choose level  ·  ENTER play  ·  click a level to walk there  ·  ESC back")
    ),
    back: () => game.show("main"),
  };
}

export function endlessMenu(game) {
  const E = game.save.data.endless;
  const today = todayKey();
  const daily = game.save.dailyBoard(today);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "ENDLESS SURVIVAL"),
      h("div", { class: "small" }, "Run as far as you can. Every chunk is generated and checked to be passable. Stay unhurt to raise your multiplier (up to x5)."),
      h("div", { class: "panel" }, leaderboard(E.leaderboard)),
      h("div", { class: "small" }, `Best distance ${E.bestDistance}m · ${E.runs} runs`),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startEndless() }, "START RUN"), h("button", { onclick: () => game.show("main") }, "BACK")),
      h("h2", { style: { marginTop: "10px" } }, "DAILY RUN"),
      h("div", { class: "small" }, `One shared layout for everyone today (${today}) — same seed, same chunks, its own board.`),
      daily.length ? h("div", { class: "panel" }, leaderboard(daily)) : h("div", { class: "small" }, "No daily runs yet today. Set the first one."),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startEndless(true) }, `DAILY RUN · ${today}`))
    ),
    back: () => game.show("main"),
  };
}

/*
 * Modes hub (Evolution Pass 6, §7): Time Trial, Boss Rush, Boss Training
 * (Round 3, Slice R3-3), Echo Trials, Endless and Overdrive live here.
 * The modes reuse the story scenes untouched — they are new ways to
 * replay what exists, not new balance.
 *
 * Round 4, Slice R4-2: gated modes are always listed. ECHO TRIALS and
 * OVERDRIVE render as disabled LOCKED entries (with their unlock
 * conditions in the status lines below) until the story is complete —
 * the practiceScreen locked-row pattern promoted to the hub — so a
 * mid-story player can see what exists and what it takes to unlock.
 * The hub's Endless entry is labelled ENDLESS: it opens the same
 * ENDLESS SURVIVAL screen as the main menu (whose primary run is the
 * casual one); the old DAILY ENDLESS label promised the daily run.
 */
export function modesScreen(game) {
  const M = game.save.data.modes;
  const medals = Object.values(M.trial).filter((t) => t.medal).length;
  const golds = Object.values(M.trial).filter((t) => t.medal === "gold").length;
  const storyDone = game.save.data.progress.storyComplete;
  const ngTotal = Object.values(M.ngplus.clears).reduce((a, b) => a + b, 0);
  const pracUnlocked = PRACTICE_LEVELS.filter((id) => practiceUnlocked(game.save.data.progress, id)).length;
  const pracBests = PRACTICE_LEVELS.map((id) => M.practice[id]?.best).filter(Boolean);
  const echoUnlocked = trialsUnlocked(game.save.data.progress);
  const echoBests = TRIAL_LEVELS.map((id) => M.echo[id]?.best).filter(Boolean);
  const echoClears = TRIAL_LEVELS.reduce((a, id) => a + (M.echo[id]?.clears || 0), 0);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "MODES"),
      h("div", { class: "small" }, "Mastery modes for cleared ground. Story progress, ranks and mastery are untouched by anything here."),
      h(
        "div",
        { class: "menu" },
        h("button", { onclick: () => game.show("trial") }, "TIME TRIAL"),
        h("button", { onclick: () => game.startBossRush() }, "BOSS RUSH"),
        h("button", { onclick: () => game.show("practice") }, "BOSS TRAINING"),
        echoUnlocked ? h("button", { onclick: () => game.show("echo") }, "ECHO TRIALS") : h("button", { disabled: true }, "ECHO TRIALS — LOCKED"),
        h("button", { onclick: () => game.show("endless") }, "ENDLESS"),
        storyDone ? h("button", { onclick: () => game.show("ngplus") }, "OVERDRIVE — NG+") : h("button", { disabled: true }, "OVERDRIVE — NG+ — LOCKED")
      ),
      h("div", { class: "small" }, `Trial medals: ${medals} earned (${golds} gold) · Boss Rush: ${M.rush.clears ? `cleared ${M.rush.clears}× · best ${formatTime(M.rush.bestTime)}` : "never cleared"}`),
      h("div", { class: "small" }, `Boss Training: ${pracUnlocked}/3 bosses unlocked${pracBests.length ? ` · fastest clear ${formatTime(Math.min(...pracBests))}` : ""}`),
      h("div", { class: "small" }, echoUnlocked ? `Echo Trials: ${echoClears ? `${echoClears} clears · fastest ${formatTime(Math.min(...echoBests))}` : "unlocked — three gauntlets, no new tricks"}` : "Echo Trials unlock when the story is complete."),
      h("div", { class: "small" }, storyDone ? `Overdrive: ${ngTotal ? `${ngTotal} level clears at NG+ tempo` : "unlocked — the story again, full kit, hazards + enemies +25%"}` : "Overdrive (NG+) unlocks when the story is complete."),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("main") }, "BACK"))
    ),
    back: () => game.show("main"),
  };
}

/*
 * NG+ / "Overdrive" (Evolution Pass 10, §7.3): the story again with the
 * full ability kit from level 1 and every hazard at +25% tempo — and,
 * since Round 5 (R5-5), the enemies at the same tempo (speeds up,
 * telegraphs never shrink). Unlocked by completing the story; clears
 * are mode records only (modes.ngplus), so story ranks, chips and
 * mastery are never re-farmed here.
 */
export function ngplusScreen(game) {
  const P = game.save.data.progress;
  const C = game.save.data.modes.ngplus.clears;
  const list = h("div", { class: "cache" });
  for (const def of LEVELS) {
    if (!P.unlocked.includes(def.id)) continue;
    const n = C[def.id] || 0;
    list.append(
      h(
        "div",
        { class: "cache-row" },
        h(
          "div",
          { class: "cache-info" },
          h("div", {}, `${def.id} ${def.name}`),
          h("div", { class: "small" }, n ? `CLEARED ${n}× AT NG+` : "NOT CLEARED AT NG+ YET")
        ),
        h("button", { onclick: () => game.startNgPlus(def.id) }, "PLAY NG+")
      )
    );
  }
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "OVERDRIVE — NG+"),
      h("div", { class: "small" }, "The whole story again with every ability from the start — every hazard running 25% faster: chase walls, lava, debris, gunships and the electric grid. Enemies too: hunters chase and pounce faster, soldiers and sentries fire again sooner — but every aim warning lasts exactly as long as in the story. Clears are recorded here only; story progress is untouched."),
      h("div", { class: "panel scroll" }, list),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("modes") }, "BACK"))
    ),
    back: () => game.show("modes"),
  };
}

export function ngplusResultsScreen(game, r) {
  const def = getLevel(r.levelId);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "OVERDRIVE CLEAR"),
      h("div", { class: "small" }, `${def.id} ${def.name} — at NG+ tempo`),
      h("div", { class: "bigrank" }, r.rank),
      r.firstClear ? h("div", { class: "small", style: { color: "#ffcc33" } }, "FIRST NG+ CLEAR OF THIS LEVEL") : null,
      h(
        "div",
        { class: "stats" },
        h("span", {}, "TIME"),
        h("span", {}, formatTime(r.time)),
        h("span", {}, "DEATHS"),
        h("span", {}, String(r.deaths)),
        h("span", {}, "LEVEL CLEARS"),
        h("span", {}, `${r.clears}×`),
        h("span", {}, "TOTAL NG+ CLEARS"),
        h("span", {}, String(r.total))
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startNgPlus(r.levelId) }, "RETRY"), h("button", { onclick: () => game.show("ngplus") }, "LEVELS"), h("button", { onclick: () => game.show("modes") }, "MODES"))
    ),
    back: () => game.show("ngplus"),
  };
}

const MEDAL_LABEL = { gold: "★ GOLD", silver: "★ SILVER", bronze: "★ BRONZE" };

export function trialScreen(game) {
  const P = game.save.data.progress;
  const T = game.save.data.modes.trial;
  const list = h("div", { class: "cache" });
  for (const def of LEVELS) {
    if (!P.unlocked.includes(def.id)) continue;
    const t = T[def.id];
    const th = medalThresholds(def.id);
    list.append(
      h(
        "div",
        { class: "cache-row" },
        h(
          "div",
          { class: "cache-info" },
          h("div", {}, `${def.id} ${def.name}`),
          h("div", { class: "small" }, t ? `BEST ${formatTime(t.best)}${t.medal ? ` · ${MEDAL_LABEL[t.medal]}` : ""}` : `GOLD ${formatTime(th.gold)} · SILVER ${formatTime(th.silver)} · BRONZE ${formatTime(th.bronze)}`)
        ),
        h("button", { onclick: () => game.startTrial(def.id) }, "RACE")
      )
    );
  }
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "TIME TRIAL"),
      h("div", { class: "small" }, "Race the clock on any unlocked level. The HUD delta runs against your best time — or par, until you set one. Medals: gold at par, silver and bronze behind it."),
      h("div", { class: "panel scroll" }, list),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("modes") }, "BACK"))
    ),
    back: () => game.show("modes"),
  };
}

export function trialResultsScreen(game, r) {
  const def = getLevel(r.levelId);
  const th = medalThresholds(r.levelId);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "TIME TRIAL"),
      h("div", { class: "small" }, `${def.id} ${def.name}`),
      r.medal ? h("div", { class: "bigrank" }, MEDAL_LABEL[r.medal]) : h("div", { class: "bigrank" }, "—"),
      r.newMedal ? h("div", { class: "small", style: { color: "#ffcc33" } }, "NEW MEDAL SEALED") : null,
      h(
        "div",
        { class: "stats" },
        h("span", {}, "TIME"),
        h("span", {}, formatTime(r.time) + (r.isBest ? "  NEW BEST" : "")),
        h("span", {}, "TARGET"),
        h("span", {}, formatTime(r.target)),
        h("span", {}, "GOLD"),
        h("span", {}, formatTime(th.gold)),
        h("span", {}, "SILVER"),
        h("span", {}, formatTime(th.silver)),
        h("span", {}, "BRONZE"),
        h("span", {}, formatTime(th.bronze))
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startTrial(r.levelId) }, "RETRY"), h("button", { onclick: () => game.show("trial") }, "LEVELS"), h("button", { onclick: () => game.show("modes") }, "MODES"))
    ),
    back: () => game.show("trial"),
  };
}

export function rushOverScreen(game, data) {
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "RUSH OVER"),
      h("div", { class: "small" }, `The life pool ran dry at boss ${data.beaten + 1} of ${RUSH_LEVELS.length}.`),
      h(
        "div",
        { class: "stats" },
        h("span", {}, "BOSSES DOWN"),
        h("span", {}, `${data.beaten} / ${RUSH_LEVELS.length}`),
        h("span", {}, "TOTAL TIME"),
        h("span", {}, formatTime(data.time))
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startBossRush() }, "TRY AGAIN"), h("button", { onclick: () => game.show("modes") }, "MODES"), h("button", { onclick: () => game.show("main") }, "MAIN MENU"))
    ),
    back: () => game.show("modes"),
  };
}

/*
 * Boss Training (Round 3, Slice R3-3): standalone refights of the three
 * bosses. Each entry unlocks once its story level is completed — locked
 * rows say so and cannot be launched. A clear banks only the practice
 * record (best time per boss); story progress, ranks and mastery are
 * never touched, and Assist never applies here.
 */
export function practiceScreen(game) {
  const P = game.save.data.progress;
  const R = game.save.data.modes.practice;
  const list = h("div", { class: "cache" });
  for (const id of PRACTICE_LEVELS) {
    const def = getLevel(id);
    const unlocked = practiceUnlocked(P, id);
    const rec = R[id];
    list.append(
      h(
        "div",
        { class: "cache-row" },
        h(
          "div",
          { class: "cache-info" },
          h("div", {}, `${def.id} ${def.name}`),
          h("div", { class: "small" }, unlocked ? (rec ? `BEST ${formatTime(rec.best)} · CLEARED ${rec.clears}×` : "NOT CLEARED IN TRAINING YET") : `LOCKED — CLEAR ${def.id} IN STORY MODE`)
        ),
        unlocked ? h("button", { onclick: () => game.startPractice(id) }, "FIGHT") : h("button", { disabled: true }, "LOCKED")
      )
    );
  }
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "BOSS TRAINING"),
      h("div", { class: "small" }, "Refight any boss you have already beaten in Story — one fight, fresh HP, the kit you had at that point in the game. Best times are recorded here only; story progress is untouched, and Assist never applies."),
      h("div", { class: "panel scroll" }, list),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("modes") }, "BACK"))
    ),
    back: () => game.show("modes"),
  };
}

export function practiceResultsScreen(game, r) {
  const def = getLevel(r.levelId);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "TRAINING CLEAR"),
      h("div", { class: "small" }, `${def.id} ${def.name} — one fight, fresh HP`),
      r.isBest ? h("div", { class: "small", style: { color: "#ffcc33" } }, "NEW BEST TIME") : null,
      h(
        "div",
        { class: "stats" },
        h("span", {}, "CLEAR TIME"),
        h("span", {}, formatTime(r.time)),
        h("span", {}, "BEST TIME"),
        h("span", {}, formatTime(r.best)),
        h("span", {}, "CLEARS"),
        h("span", {}, `${r.clears}×`)
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startPractice(r.levelId) }, "FIGHT AGAIN"), h("button", { onclick: () => game.show("practice") }, "TRAINING"), h("button", { onclick: () => game.show("modes") }, "MODES"))
    ),
    back: () => game.show("practice"),
  };
}

export function practiceOverScreen(game, data) {
  const def = getLevel(data.levelId);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "TRAINING FAILED"),
      h("div", { class: "small" }, `${def.id} ${def.name} still stands. No time recorded — the fight is the practice.`),
      h(
        "div",
        { class: "stats" },
        h("span", {}, "TIME SURVIVED"),
        h("span", {}, formatTime(data.time))
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startPractice(data.levelId) }, "TRY AGAIN"), h("button", { onclick: () => game.show("practice") }, "TRAINING"), h("button", { onclick: () => game.show("modes") }, "MODES"))
    ),
    back: () => game.show("practice"),
  };
}

/*
 * ECHO TRIALS (Round 3, Slice R3-6): a post-story gauntlet pack — three
 * short, dense challenge levels built only from existing tiles, hazards,
 * enemies and mechanics. One gate for the whole track (story complete);
 * each row shows the par and the saved best time, and a clear banks only
 * the trial record (best time + clears) — story progress, ranks and
 * mastery are never touched, and Assist never applies.
 */
const TRIAL_BLURBS = {
  "T-1": "FLIP-PRECISION — barriers, slalom, anomaly, zero-g. No enemies.",
  "T-2": "HAZARD-TEMPO — blink bridge, collapse bridge, electric, lava.",
  "T-3": "COMBAT-ARENA — three arenas, six hostiles, one guardian.",
};

export function echoScreen(game) {
  const R = game.save.data.modes.echo;
  const list = h("div", { class: "cache" });
  for (const def of TRIAL_DEFS) {
    const rec = R[def.id];
    const th = echoMedalThresholds(def.id);
    list.append(
      h(
        "div",
        { class: "cache-row" },
        h(
          "div",
          { class: "cache-info" },
          h("div", {}, `${def.id} ${def.name}`),
          h("div", { class: "small" }, TRIAL_BLURBS[def.id]),
          h("div", { class: "small" }, rec ? `BEST ${formatTime(rec.best)} · CLEARED ${rec.clears}× · PAR ${formatTime(th.gold)}` : `NOT CLEARED YET · PAR ${formatTime(th.gold)} · GOLD ${formatTime(th.gold)} · SILVER ${formatTime(th.silver)} · BRONZE ${formatTime(th.bronze)}`)
        ),
        h("button", { onclick: () => game.startEchoTrial(def.id) }, "RUN IT")
      )
    );
  }
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "ECHO TRIALS"),
      h("div", { class: "small" }, "Three gauntlets for finished players — the full post-story kit, no new tricks, no Assist. Death sends you back to the last checkpoint; the clock keeps your best. Best times are recorded here only; story progress is untouched."),
      h("div", { class: "panel scroll" }, list),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("modes") }, "BACK"))
    ),
    back: () => game.show("modes"),
  };
}

export function echoResultsScreen(game, r) {
  const def = getLevel(r.levelId);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "TRIAL CLEAR"),
      h("div", { class: "small" }, `${def.id} ${def.name} — ECHO TRIALS`),
      r.medal ? h("div", { class: "bigrank" }, MEDAL_LABEL[r.medal]) : h("div", { class: "bigrank" }, "—"),
      r.isBest ? h("div", { class: "small", style: { color: "#ffcc33" } }, "NEW BEST TIME") : null,
      h(
        "div",
        { class: "stats" },
        h("span", {}, "CLEAR TIME"),
        h("span", {}, formatTime(r.time)),
        h("span", {}, "BEST TIME"),
        h("span", {}, formatTime(r.best)),
        h("span", {}, "PAR"),
        h("span", {}, formatTime(r.par)),
        h("span", {}, "DEATHS"),
        h("span", {}, String(r.deaths)),
        h("span", {}, "CLEARS"),
        h("span", {}, `${r.clears}×`)
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startEchoTrial(r.levelId) }, "RUN AGAIN"), h("button", { onclick: () => game.show("echo") }, "TRIALS"), h("button", { onclick: () => game.show("modes") }, "MODES"))
    ),
    back: () => game.show("echo"),
  };
}

export function rushVictoryScreen(game, data) {
  const R = game.save.data.modes.rush;
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "BOSS RUSH CLEAR"),
      h("div", { class: "small" }, "All three bosses, one life pool. NOVA's finest, recycled."),
      h(
        "div",
        { class: "stats" },
        h("span", {}, "TOTAL TIME"),
        h("span", {}, formatTime(data.time) + (data.isBest ? "  NEW BEST" : "")),
        h("span", {}, "BEST TIME"),
        h("span", {}, formatTime(R.bestTime)),
        h("span", {}, "CLEARS"),
        h("span", {}, String(R.clears))
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startBossRush() }, "RUN IT AGAIN"), h("button", { onclick: () => game.show("modes") }, "MODES"), h("button", { onclick: () => game.show("main") }, "MAIN MENU"))
    ),
    back: () => game.show("modes"),
  };
}

export function leaderboard(list, highlight = -1) {
  if (!list.length) return h("div", { class: "small" }, "No runs yet. Set the first record.");
  return h(
    "table",
    { class: "board" },
    h("tr", {}, h("th", {}, "#"), h("th", {}, "NAME"), h("th", {}, "SCORE"), h("th", {}, "DIST"), h("th", {}, "DATE")),
    ...list.map((r, i) => h("tr", { class: i === highlight ? "me" : "" }, h("td", {}, i + 1), h("td", {}, r.name), h("td", {}, r.score), h("td", {}, `${r.distance}m`), h("td", {}, r.date)))
  );
}

export function settingsScreen(game, from = "main") {
  const S = game.save.data.settings;
  const back = () => (from === "pause" ? game.show("pause") : game.show("main"));
  const slider = (key, label) => {
    const val = h("span", {}, `${Math.round(S[key] * 100)}`);
    const input = h("input", {
      type: "range",
      min: 0,
      max: 100,
      value: Math.round(S[key] * 100),
      "aria-label": label,
      oninput: (e) => {
        S[key] = e.target.value / 100;
        val.textContent = e.target.value;
        game.applySettings();
      },
      onchange: () => {
        game.save.save();
        game.audio.play("uiMove");
      },
    });
    return [h("label", {}, label), input, val];
  };
  // One segmented control (Round 4, Slice R4-3): the buttons carry
  // aria-pressed for their selected state (the `.on` class alone was
  // invisible to assistive tech), and a rebuild hands focus back to
  // the button for the value just picked — a keyboard player toggling
  // a setting stays where they are instead of restarting navigation
  // from the top of the longest screen in the game. read/write are
  // the only difference between the plain, Assist and Comfort
  // variants below; the value sets and defaults are untouched.
  const segControl = (read, write, options) => {
    const wrap = h("div", { class: "seg" });
    const render = () => {
      const refocus = captureFocus(wrap);
      wrap.innerHTML = "";
      for (const [v, text] of options)
        wrap.appendChild(
          h(
            "button",
            {
              class: read() === v ? "on" : "",
              "aria-pressed": read() === v ? "true" : "false",
              onclick: () => {
                write(v);
                game.applySettings();
                game.save.save();
                game.audio.play("uiSelect");
                render();
              },
            },
            text
          )
        );
      refocus();
    };
    render();
    return wrap;
  };
  const seg = (key, label, options) => [h("label", {}, label), segControl(() => S[key], (v) => { S[key] = v; }, options), h("span", {})];
  // Assist controls (Round 3, Slice R3-1): same segmented pattern, but
  // writing the nested settings.assist block. Values come from the
  // closed sets in js/assist.js — the buttons below are their only
  // source, and migrate() re-sanitises on load regardless.
  const segAssist = (key, label, options) => [h("label", {}, label), segControl(() => S.assist[key], (v) => { S.assist[key] = v; }, options), h("span", {})];
  // Comfort controls (Round 3, Slice R3-2): same segmented pattern, but
  // writing the nested settings.comfort block. Values come from the
  // closed sets in js/comfort.js — the buttons below are their only
  // source, and migrate() re-sanitises on load regardless.
  const segComfort = (key, label, options) => [h("label", {}, label), segControl(() => S.comfort[key], (v) => { S.comfort[key] = v; }, options), h("span", {})];
  // Reset-progress confirm (Round 4, Slice R4-3): the box takes focus
  // when it opens — CANCEL, the safe choice — and hands it back to the
  // RESET PROGRESS button when it closes, however it closes (CANCEL
  // or ESC). Before this, focus stayed on the button behind the modal
  // and keyboard focus was simply lost when the box appeared.
  let resetBtn = null;
  const closeConfirm = () => {
    confirmBox.classList.add("hidden");
    resetBtn?.focus();
  };
  const cancelBtn = h("button", { onclick: () => closeConfirm() }, "CANCEL");
  const confirmBox = h("div", { class: "confirm hidden" }, h("div", {}, "Erase ALL story progress, data chips and Endless records?"), h("div", { class: "small" }, "Settings are kept. This cannot be undone."), h("div", { class: "menu row", style: { marginTop: "6px" } }, h("button", { class: "danger", onclick: () => { game.save.reset(); game.audio.play("uiBack"); game.toast("PROGRESS RESET"); game.show("main"); } }, "YES, ERASE"), cancelBtn));
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "SETTINGS"),
      h(
        "div",
        { class: "panel" },
        h(
          "div",
          { class: "settings" },
          ...slider("master", "Master volume"),
          ...slider("music", "Music volume"),
          ...slider("sfx", "Effects volume"),
          ...seg("muted", "Sound", [[false, "ON"], [true, "MUTED"]]),
          ...seg("screenShake", "Screen shake", [[true, "ON"], [false, "OFF"]]),
          ...seg("graphics", "Graphics", [["high", "HIGH"], ["medium", "MEDIUM"], ["low", "LOW"]]),
          ...seg("touch", "Touch controls", [["auto", "AUTO"], ["on", "ON"], ["off", "OFF"]]),
          h("label", {}, "COMFORT"),
          h("span", {}),
          h("span", {}),
          ...segComfort("flashing", "Flashing effects", [[true, "ON"], [false, "OFF"]]),
          ...segComfort("reducedMotion", "Reduced motion", [["auto", "AUTO"], ["on", "ON"], ["off", "OFF"]]),
          ...segComfort("haptics", "Haptics (touch)", [[true, "ON"], [false, "OFF"]]),
          h("label", {}, "Display"),
          h("div", { class: "seg" }, h("button", { onclick: () => game.toggleFullscreen() }, document.fullscreenElement ? "EXIT FULLSCREEN" : "FULLSCREEN")),
          h("span", {}),
          h("label", {}, "ASSIST (STORY)"),
          h("span", {}),
          h("span", {}),
          ...segAssist("speed", "Game speed", [[1, "100%"], [0.85, "85%"], [0.7, "70%"]]),
          ...segAssist("hearts", "Extra hearts", [[0, "+0"], [2, "+2"], [4, "+4"]]),
          ...segAssist("flips", "Gravity flips", [[false, "STANDARD"], [true, "INFINITE"]]),
          ...segAssist("invincible", "Damage", [[false, "STANDARD"], [true, "NO DAMAGE"]])
        )
      ),
      h("div", { class: "small" }, "Graphics: HIGH adds scanlines, distortion and weather; LOW halves particles. If the frame rate drops, quality steps down automatically — picking a setting yourself turns that off."),
      h("div", { class: "small" }, "Comfort: flashing effects and screen shake follow Reduced motion until you choose each one yourself. Haptics pulse on damage, death, checkpoints and boss phases — touch devices only."),
      h("div", { class: "small" }, "Assist applies to Story mode only (Time Trial, Boss Rush, Boss Training, Echo Trials, Overdrive and Endless are never assisted). Assisted runs finish levels and unlock progress, but mastery goals and S-stamps are earned in unassisted runs."),
      from === "pause" ? null : (resetBtn = h("button", { class: "danger", onclick: () => { confirmBox.classList.remove("hidden"); cancelBtn.focus(); } }, "RESET PROGRESS")),
      confirmBox,
      h("div", { class: "menu row" }, h("button", { onclick: back }, "BACK"))
    ),
    back: () => (confirmBox.classList.contains("hidden") ? back() : closeConfirm()),
  };
}

export function controlsScreen(game, from = "main") {
  const back = () => (from === "pause" ? game.show("pause") : game.show("main"));
  const grid = h("div", { class: "binds" });
  let waiting = null;
  const render = () => {
    const refocus = captureFocus(grid);
    grid.innerHTML = "";
    grid.append(h("span", { class: "small" }, "ACTION"), h("span", { class: "small" }, "PRIMARY"), h("span", { class: "small" }, "ALTERNATE"));
    for (const a of ACTIONS) {
      const keys = game.input.bindings[a] || [];
      grid.append(h("span", {}, ACTION_LABELS[a]));
      for (const slot of [0, 1]) {
        const isWait = waiting && waiting.a === a && waiting.slot === slot;
        grid.append(
          h(
            "button",
            {
              class: isWait ? "wait" : "",
              onclick: () => {
                waiting = { a, slot };
                render();
                game.input.captureNext = (code) => {
                  waiting = null;
                  if (code !== "Escape" || a === "pause") game.rebind(a, slot, code);
                  render();
                };
              },
            },
            isWait ? "PRESS KEY" : keyLabel(keys[slot])
          )
        );
      }
    }
    refocus();
  };
  render();
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "CONTROLS"),
      h("div", { class: "panel scroll" }, grid),
      h("div", { class: "small" }, "Click a key slot, then press the new key. Gamepad: A jump · X attack · Y shot · B dash · LB gravity · RB grapple · triggers sprint."),
      h("div", { class: "small" }, "The moves, the loop and the modes are explained in HOW TO PLAY (main menu)."),
      h(
        "div",
        { class: "menu row" },
        h(
          "button",
          {
            onclick: () => {
              game.input.setBindings(structuredClone(DEFAULT_BINDINGS));
              game.renderer.bindings = game.input.bindings;
              game.save.data.settings.bindings = null;
              game.save.save();
              render();
              game.audio.play("uiSelect");
            },
          },
          "RESET TO DEFAULT"
        ),
        h("button", { onclick: back }, "BACK")
      )
    ),
    back: () => {
      if (game.input.captureNext) return;
      back();
    },
  };
}

/*
 * HOW TO PLAY (Round 4, Slice R4-6): the help surface the audit found
 * buried inside CONTROLS — the advanced combat kit, the crystal/chip
 * economy and the mastery goals were three 8px paragraphs under the
 * rebinding grid, with no pointer to them from anywhere. The screen
 * carries those topics as headed sections; CONTROLS is back to
 * rebinding plus the gamepad line. Every key name runs through
 * swapKeyNames (§9.2), the same binding-aware path the terminals and
 * dialogue use, so the text names the keys the player actually has.
 * The wording follows the game's own teaching terminals (the 1-1
 * melee brief, the 2-3 shot brief) and the mode screens' own lines —
 * no mechanic is described here that the code does not ship.
 */
export function howToPlayScreen(game) {
  const line = (text) => h("div", { class: "small" }, swapKeyNames(text, game.input.bindings));
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "HOW TO PLAY"),
      h(
        "div",
        { class: "panel scroll" },
        h("h3", {}, "MOVES & TECHNIQUES"),
        line("Move with A/D, jump with SPACE and hold SHIFT to sprint. Kai earns the rest of the kit as the story unfolds — double jump, the gravity flip, dash, the energy shot and the grapple — and each one is taught where it is earned."),
        line("Press G to reverse gravity: one flip per airtime, and touching a surface re-arms it. Press F to dash. Press E to fire the grapple and reel with UP/DOWN."),
        line("Press J to strike — aim with UP/DOWN, or hold DOWN in mid-air to stab down and bounce off enemies. Three strikes in a row without taking a hit lands a heavy finisher."),
        line("Press K to fire an energy shot — aim it with the direction you hold, even straight up, and keep K held to charge a piercing bolt. Shots drain energy, which recharges over time."),
        h("h3", {}, "THE LOOP"),
        line("Every crystal you collect is banked for life — spend them in the UPGRADE CACHE (main menu) on new looks for Kai: palettes, trail styles and HUD themes. Nothing in the Cache changes gameplay."),
        line("Data chips hide in the levels — some guarded, some sealed in vaults. They decrypt fragments of the NOVA archive; read them in DATA CHIPS (main menu)."),
        line("Every level tracks five mastery goals: UNTOUCHED (take no damage), FLAWLESS (no deaths), SPEEDSTER (clear under par time), CRYSTAL CLEAR (collect every crystal) and FULL RECOVERY (recover every data chip). Clear a level with an S rank to stamp it gold on the world map."),
        h("h3", {}, "MODES IN BRIEF"),
        line("TIME TRIAL — race the clock on any unlocked level. Medals: gold at par, silver and bronze behind it."),
        line("BOSS RUSH — all three bosses back to back on a single life pool, with a small refill between fights. Fall, and the run ends."),
        line("BOSS TRAINING — practise any boss you have already beaten in the story, as often as you like."),
        line("ENDLESS SURVIVAL — run as far as you can through generated chunks and climb the board. The DAILY RUN gives everyone the same layout each day."),
        line("OVERDRIVE (NG+) — the whole story again with every ability from the start, every hazard running 25% faster, and enemies at the same tempo (hunters quicker, soldiers and sentries firing again sooner; aim warnings unchanged). Unlocks when the story is complete."),
        line("ECHO TRIALS — three gauntlets waiting past the story: flip precision, hazard tempo and a combat arena, each with its own medals. Unlocks when the story is complete.")
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("main") }, "BACK"))
    ),
    back: () => game.show("main"),
  };
}

export function creditsScreen(game) {
  return {
    el: h(
      "div",
      { class: "screen solid credits" },
      h("h2", {}, "CREDITS"),
      h(
        "div",
        { class: "panel" },
        h("p", {}, h("b", {}, "GRAVITY BREAK")),
        h("p", { class: "small" }, "Design, code, pixel art, music and sound: generated procedurally in plain JavaScript — no external assets, libraries or fonts."),
        h("p", {}, "Rendering: HTML5 Canvas 2D at 480×270"),
        h("p", {}, "Audio: Web Audio API synthesizer & sequencer"),
        h("p", {}, "Story: Kai, ECHO and the fall of NOVA Corporation"),
        h("p", { class: "small" }, "Thanks for playing.")
      ),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("main") }, "BACK"))
    ),
    back: () => game.show("main"),
  };
}

export function pauseScreen(game) {
  const s = game.scene;
  const label = s.endless ? "ENDLESS RUN" : `${s.def.id} ${s.def.name}`;
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "PAUSED"),
      h("div", { class: "small" }, label),
      h(
        "div",
        { class: "menu" },
        h("button", { onclick: () => game.resume() }, "RESUME"),
        h("button", { onclick: () => game.restart() }, s.endless ? "NEW RUN" : "RESTART LEVEL"),
        h("button", { onclick: () => game.show("settings", "pause") }, "SETTINGS"),
        h("button", { onclick: () => game.show("controls", "pause") }, "CONTROLS"),
        h("button", { class: "danger", onclick: () => game.quitToMenu() }, "QUIT TO MENU")
      )
    ),
    back: () => game.resume(),
  };
}

export function resultsScreen(game, r) {
  const def = getLevel(r.levelId);
  const best = game.save.data.progress.completed[r.levelId];
  const next = game.nextLevelId;
  // Mastery goals for this run (Pass 5, §5.4): what this run earned, what
  // the level still offers, and which of them were first-time earns.
  // Assisted runs (Slice R3-1) earn none — the rows below then show only
  // what earlier unassisted runs banked, and the note under the rank
  // says why.
  const runGoals = r.assist ? [] : masteryFor(r);
  const keptGoals = best && Array.isArray(best.mastery) ? best.mastery : [];
  const goalRows = MASTERY_GOALS.filter((g) => g.id !== "crystals" || r.crystalsTotal > 0).filter((g) => g.id !== "chips" || r.chipsTotal > 0);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, def.boss ? "BOSS DEFEATED" : "LEVEL COMPLETE"),
      h("div", { class: "small" }, `${def.id} ${def.name}`),
      h("div", { class: "bigrank" }, r.rank),
      r.stampEarned ? h("div", { class: "small", style: { color: "#ffcc33" } }, "★ FIRST S-RANK — STAMP SEALED ON THE WORLD MAP") : null,
      r.assist ? h("div", { class: "small", style: { color: "#ffcc33" } }, "ASSISTED RUN — MASTERY AND STAMPS ARE EARNED IN UNASSISTED RUNS") : null,
      h(
        "div",
        { class: "stats" },
        h("span", {}, "TIME"),
        h("span", {}, formatTime(r.time) + (best && best.bestTime === r.time ? "  NEW BEST" : "")),
        h("span", {}, "CRYSTALS"),
        h("span", {}, `${r.crystals} / ${r.crystalsTotal}`),
        h("span", {}, "DATA CHIPS"),
        h("span", {}, `${r.chips.length} / ${r.chipsTotal}`),
        h("span", {}, "DEATHS"),
        h("span", {}, String(r.deaths)),
        h("span", {}, "ENEMIES"),
        h("span", {}, String(r.kills))
      ),
      h(
        "div",
        { class: "goals" },
        h("div", { class: "small", style: { color: "#ffcc33" } }, `MASTERY ${keptGoals.length}/${goalRows.length}`),
        ...goalRows.map((g) =>
          h(
            "div",
            { class: "goal" + (runGoals.includes(g.id) ? " got" : "") },
            h("span", {}, runGoals.includes(g.id) ? "✓" : keptGoals.includes(g.id) ? "✓" : "·"),
            h("span", {}, g.label + (g.id === "speed" ? ` (${formatTime(PAR_TIMES[r.levelId])})` : "")),
            h("span", { class: "small" }, (r.newMastery || []).includes(g.id) ? "NEW!" : runGoals.includes(g.id) ? "" : g.hint)
          )
        )
      ),
      // Round 4, Slice R4-2: MAIN MENU alongside RETRY / NEXT / STORY
      // MENU — story results were the only results screen without a
      // direct main-menu exit; every mode results screen has one.
      h("div", { class: "menu row" }, next ? h("button", { onclick: () => game.startLevel(next) }, "NEXT LEVEL") : null, h("button", { onclick: () => game.startLevel(r.levelId) }, "RETRY"), h("button", { onclick: () => game.show("story") }, "STORY MENU"), h("button", { onclick: () => game.show("main") }, "MAIN MENU"))
    ),
    back: () => game.show("story"),
  };
}

export function gameOverScreen(game, data) {
  // A daily run (Pass 6, §7.4) submits to today's board instead of the
  // all-time one; everything else about the screen is shared.
  const daily = data.daily || null;
  const board = () => (daily ? game.save.dailyBoard(daily) : game.save.data.endless.leaderboard);
  const qualifies = daily ? game.save.qualifiesDaily(data.score, daily) : game.save.qualifies(data.score);
  // Read the pre-run best now, before anything on this screen can update it:
  // "NEW HIGH SCORE" is only honest when this run actually beat it. Making
  // the top-10 board (qualifies) is a weaker claim and gets its own label.
  const newHigh = daily ? game.save.isNewDailyBest(data.score, daily) : game.save.isNewHighScore(data.score);
  const boardWrap = h("div", { class: "panel" }, leaderboard(board()));
  let submitted = false;
  const name = h("input", { class: "name", maxlength: 8, value: game.lastName || "KAI", "aria-label": "Your name" });
  const submit = () => {
    if (submitted) return;
    submitted = true;
    game.lastName = name.value;
    const rank = daily ? game.save.addDailyScore(name.value, data.score, data.distance, daily) : game.save.addEndlessScore(name.value, data.score, data.distance);
    boardWrap.innerHTML = "";
    boardWrap.appendChild(leaderboard(board(), rank - 1));
    entry.classList.add("hidden");
    game.audio.play("uiSelect");
  };
  // What SAVE actually does was unclear (play-test feedback): submit() is
  // the only call that puts this run on the board, but RUN AGAIN / MENU /
  // Back all auto-submit on the way out — so the form's real choice is just
  // the name the run is saved under. The note under the heading says so,
  // and the button is labelled for what it saves.
  const entry = h(
    "div",
    { class: qualifies ? "" : "hidden" },
    h("div", { class: "small", style: { color: "#ffcc33" } }, newHigh ? "NEW HIGH SCORE — ENTER YOUR NAME" : "TOP 10 SCORE — ENTER YOUR NAME"),
    h("div", { class: "small" }, "YOUR SCORE IS SAVED WHEN YOU LEAVE THIS SCREEN — THIS BOX ONLY SETS THE NAME ON THE BOARD."),
    name,
    " ",
    h("button", { onclick: submit }, "SAVE NAME")
  );
  name.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") submit();
  });
  if (!qualifies && !daily) {
    game.save.data.endless.runs++;
    game.save.data.endless.bestDistance = Math.max(game.save.data.endless.bestDistance, data.distance);
    game.save.save();
  }
  setTimeout(() => {
    if (qualifies) {
      name.focus();
      name.select();
    }
  }, 50);
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "RUN OVER"),
      daily ? h("div", { class: "small", style: { color: "#ffcc33" } }, `DAILY RUN · ${daily}`) : null,
      h("div", { class: "stats" }, h("span", {}, "SCORE"), h("span", {}, String(data.score)), h("span", {}, "DISTANCE"), h("span", {}, `${data.distance}m`)),
      entry,
      boardWrap,
      h(
        "div",
        { class: "menu row" },
        h("button", { onclick: () => { if (qualifies) submit(); game.startEndless(!!daily); } }, "RUN AGAIN"),
        h("button", { onclick: () => { if (qualifies) submit(); game.show("endless"); } }, "MENU")
      )
    ),
    back: () => {
      if (qualifies) submit();
      game.show("endless");
    },
  };
}

export function victoryScreen(game) {
  const st = game.save.data.stats;
  const P = game.save.data.progress;
  return {
    el: h(
      "div",
      { class: "screen solid credits" },
      h("div", { class: "title" }, "THE END"),
      h("div", { class: "subtitle" }, "GRAVITY RESTORED · NEON CITY SURVIVES"),
      h(
        "div",
        { class: "stats" },
        h("span", {}, "TOTAL TIME"),
        h("span", {}, formatTime(st.playTime)),
        h("span", {}, "TOTAL DEATHS"),
        h("span", {}, String(st.deaths)),
        h("span", {}, "CRYSTALS"),
        h("span", {}, String(st.crystals)),
        h("span", {}, "DATA CHIPS"),
        h("span", {}, String(P.chips.length))
      ),
      h("div", { class: "small" }, "Endless Survival is waiting. Every level can be replayed for a better rank."),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.show("endless") }, "ENDLESS MODE"), h("button", { onclick: () => game.show("main") }, "MAIN MENU"))
    ),
    back: () => game.show("main"),
  };
}
