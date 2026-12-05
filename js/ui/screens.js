import { h } from "./dom.js";
import { WORLDS, levelsOfWorld, getLevel } from "../levels/levelManager.js";
import { ACTIONS, ACTION_LABELS, keyLabel, DEFAULT_BINDINGS } from "../input/input.js";
import { formatTime } from "../render/renderer.js";
import { MAP_NODES } from "../render/worldmap.js";

/*
 * Menu screens. Each builder returns { el, back? } where `back` is what ESC does on that screen.
 * Every button here performs a real action — nothing is decorative.
 */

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
        h("button", { onclick: () => game.show("endless") }, "ENDLESS SURVIVAL"),
        h("button", { onclick: () => game.show("settings") }, "SETTINGS"),
        h("button", { onclick: () => game.show("controls") }, "CONTROLS"),
        h("button", { onclick: () => game.show("credits") }, "CREDITS")
      ),
      game.save.persistent ? null : h("div", { class: "small", style: { color: "#ffcc33" } }, "Storage is unavailable — progress will last only for this session."),
      game.save.recovered ? h("div", { class: "small", style: { color: "#ffcc33" } }, "Your save data was unreadable and has been reset.") : null,
      h("div", { class: "small" }, `v1.0 · ${save.progress.chips.length} data chips found`)
    ),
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
    meta.append(
      h("span", { class: "w" }, `WORLD ${world.id} · ${world.name}${def.boss ? " · BOSS" : ""}`),
      open
        ? done
          ? h("span", {}, "RANK ", h("b", { class: "rank" }, done.bestRank), `  ·  BEST ${formatTime(done.bestTime)}  ·  ◆ ${done.crystals}/${done.crystalsTotal}  ·  CHIPS ${chipsFound}/${chipsTotal}`)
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
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, "ENDLESS SURVIVAL"),
      h("div", { class: "small" }, "Run as far as you can. Every chunk is generated and checked to be passable. Stay unhurt to raise your multiplier (up to x5)."),
      h("div", { class: "panel" }, leaderboard(E.leaderboard)),
      h("div", { class: "small" }, `Best distance ${E.bestDistance}m · ${E.runs} runs`),
      h("div", { class: "menu row" }, h("button", { onclick: () => game.startEndless() }, "START RUN"), h("button", { onclick: () => game.show("main") }, "BACK"))
    ),
    back: () => game.show("main"),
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
  const seg = (key, label, options) => {
    const wrap = h("div", { class: "seg" });
    const render = () => {
      wrap.innerHTML = "";
      for (const [v, text] of options)
        wrap.appendChild(
          h(
            "button",
            {
              class: S[key] === v ? "on" : "",
              onclick: () => {
                S[key] = v;
                game.applySettings();
                game.save.save();
                game.audio.play("uiSelect");
                render();
              },
            },
            text
          )
        );
    };
    render();
    return [h("label", {}, label), wrap, h("span", {})];
  };
  const confirmBox = h("div", { class: "confirm hidden" }, h("div", {}, "Erase ALL story progress, data chips and Endless records?"), h("div", { class: "small" }, "Settings are kept. This cannot be undone."), h("div", { class: "menu row", style: { marginTop: "6px" } }, h("button", { class: "danger", onclick: () => { game.save.reset(); game.audio.play("uiBack"); game.toast("PROGRESS RESET"); game.show("main"); } }, "YES, ERASE"), h("button", { onclick: () => confirmBox.classList.add("hidden") }, "CANCEL")));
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
          h("label", {}, "Display"),
          h("div", { class: "seg" }, h("button", { onclick: () => game.toggleFullscreen() }, document.fullscreenElement ? "EXIT FULLSCREEN" : "FULLSCREEN")),
          h("span", {})
        )
      ),
      h("div", { class: "small" }, "Graphics: HIGH adds scanlines, distortion and weather; LOW halves particles. If the frame rate drops, quality steps down automatically — picking a setting yourself turns that off."),
      from === "pause" ? null : h("button", { class: "danger", onclick: () => confirmBox.classList.remove("hidden") }, "RESET PROGRESS"),
      confirmBox,
      h("div", { class: "menu row" }, h("button", { onclick: back }, "BACK"))
    ),
    back: () => (confirmBox.classList.contains("hidden") ? back() : confirmBox.classList.add("hidden")),
  };
}

export function controlsScreen(game, from = "main") {
  const back = () => (from === "pause" ? game.show("pause") : game.show("main"));
  const grid = h("div", { class: "binds" });
  let waiting = null;
  const render = () => {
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
  };
  render();
  return {
    el: h(
      "div",
      { class: "screen solid" },
      h("h2", {}, "CONTROLS"),
      h("div", { class: "panel scroll" }, grid),
      h("div", { class: "small" }, "Click a key slot, then press the new key. Gamepad: A jump · X attack · Y shot · B dash · LB gravity · RB grapple · triggers sprint."),
      h("div", { class: "small" }, "Aim melee and shots with ↑, or ↓ in mid-air — a down-stab bounces off enemies. Land 3 melee hits in a row (without taking damage) for a finisher. Hold the shot button after firing to charge a piercing bolt."),
      h(
        "div",
        { class: "menu row" },
        h(
          "button",
          {
            onclick: () => {
              game.input.setBindings(structuredClone(DEFAULT_BINDINGS));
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
  return {
    el: h(
      "div",
      { class: "screen dim" },
      h("h2", {}, def.boss ? "BOSS DEFEATED" : "LEVEL COMPLETE"),
      h("div", { class: "small" }, `${def.id} ${def.name}`),
      h("div", { class: "bigrank" }, r.rank),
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
      h("div", { class: "menu row" }, next ? h("button", { onclick: () => game.startLevel(next) }, "NEXT LEVEL") : null, h("button", { onclick: () => game.startLevel(r.levelId) }, "RETRY"), h("button", { onclick: () => game.show("story") }, "STORY MENU"))
    ),
    back: () => game.show("story"),
  };
}

export function gameOverScreen(game, data) {
  const qualifies = game.save.qualifies(data.score);
  // Read the pre-run best now, before anything on this screen can update it:
  // "NEW HIGH SCORE" is only honest when this run actually beat it. Making
  // the top-10 board (qualifies) is a weaker claim and gets its own label.
  const newHigh = game.save.isNewHighScore(data.score);
  const boardWrap = h("div", { class: "panel" }, leaderboard(game.save.data.endless.leaderboard));
  let submitted = false;
  const name = h("input", { class: "name", maxlength: 8, value: game.lastName || "KAI", "aria-label": "Your name" });
  const submit = () => {
    if (submitted) return;
    submitted = true;
    game.lastName = name.value;
    const rank = game.save.addEndlessScore(name.value, data.score, data.distance);
    boardWrap.innerHTML = "";
    boardWrap.appendChild(leaderboard(game.save.data.endless.leaderboard, rank - 1));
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
  if (!qualifies) {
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
      h("div", { class: "stats" }, h("span", {}, "SCORE"), h("span", {}, String(data.score)), h("span", {}, "DISTANCE"), h("span", {}, `${data.distance}m`)),
      entry,
      boardWrap,
      h(
        "div",
        { class: "menu row" },
        h("button", { onclick: () => { if (qualifies) submit(); game.startEndless(); } }, "RUN AGAIN"),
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
