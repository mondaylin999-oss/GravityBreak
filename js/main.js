import { FIXED_DT, VIEW_W, VIEW_H } from "./config.js";
import { AdaptiveQuality } from "./engine/quality.js";
import { GameScene } from "./game/scene.js";
import { Renderer, formatTime } from "./render/renderer.js";
import { AudioSystem, musicIntensity } from "./audio/audio.js";
import { Input, keyLabel, swapKeyNames } from "./input/input.js";
import { TouchPressTracker } from "./input/touchButtons.js";
import { TouchStick } from "./input/touchStick.js";
import { SaveManager } from "./save.js";
import { effectiveReducedMotion, effectiveToggle, hapticFor, tryVibrate } from "./comfort.js";
import { getLevel, nextLevelId, WORLDS, levelsOfWorld } from "./levels/levelManager.js";
import * as Screens from "./ui/screens.js";
import { drawWorldMap, pathBetween, MAP_NODES } from "./render/worldmap.js";
import { parseLevel } from "./levels/format.js";
import { LEVELS } from "./levels/levelManager.js";
import { PAR_TIMES } from "./meta.js";
import { RUSH_LEVELS, RUSH_REFILL, rushNext, dailySeedFor, todayKey, trialPar, echoMedalFor } from "./modes.js";

/*
 * Game shell: owns the loop, the current scene, menus, dialogue and persistence.
 * Simulation runs at a fixed 120 Hz timestep (accumulator); rendering happens once per animation frame.
 */

const ABILITY_TEXT = {
  doubleJump: ["DOUBLE JUMP", "PRESS JUMP AGAIN IN MID-AIR"],
  dash: ["DASH", "PRESS F TO DASH - FAST BURST ON GROUND OR IN AIR"],
  gravity: ["GRAVITY SWITCH", "PRESS G TO REVERSE GRAVITY"],
  shot: ["ENERGY SHOT", "PRESS K TO FIRE - COSTS ENERGY"],
  grapple: ["GRAPPLE", "PRESS E NEAR A GLOWING ANCHOR"],
};

const MUSIC_FOR_WORLD = { 1: "city", 2: "lab", 3: "collapse", 4: "inferno", 5: "core", 6: "scar" };

// Particle spawn multiplier while reduced-flash effects are in force
// (Fix Pass 10): bursts still read, but at a quarter of their size.
const REDUCED_FX_PARTICLE_SCALE = 0.25;

class Game {
  constructor() {
    this.canvas = document.getElementById("game");
    this.stage = document.getElementById("stage");
    this.screensEl = document.getElementById("screens");
    this.dialogEl = document.getElementById("dialog");
    this.touchEl = document.getElementById("touch");
    this.save = new SaveManager();
    // Round 3, Slice R3-4: the SAVE RECOVERED toast fires once, the first
    // time the player enters gameplay after a recovery (see beginPlay).
    this.recoveredToastShown = false;
    this.audio = new AudioSystem();
    this.input = new Input(window);
    if (this.save.data.settings.bindings) this.input.setBindings(this.save.data.settings.bindings);
    this.renderer = new Renderer(this.canvas);
    // Terminal prompts are drawn by the renderer; it reads the live
    // bindings object so rebinds apply without a reload (§9.2).
    this.renderer.bindings = this.input.bindings;
    this.state = "boot"; // boot | menu | playing | paused | dialog | results
    this.scene = null;
    this.acc = 0;
    this.last = performance.now();
    this.menuCam = 0;
    this.menuTheme = 1;
    this.dialog = null;
    this.seenIntros = new Set(); // level ids whose intro cutscene has played this session
    this.fps = { frames: 0, time: 0, value: 60 };
    // Adaptive quality: steps the effective graphics level down/up with
    // sustained FPS, never above the saved setting. `lastUserGraphics`
    // tracks the saved value so applySettings() can tell an explicit
    // Settings change (which disables adaptation for the session) apart
    // from the boot-time / unrelated-settings calls.
    this.adaptive = new AdaptiveQuality(this.save.data.settings.graphics);
    this.lastUserGraphics = this.save.data.settings.graphics;
    // Reduced motion: if the OS asks for it, screen shake and flashing
    // effects default OFF until the player picks each one themselves in
    // Settings. `lastUserShake` mirrors the adaptive-quality pattern
    // above: a change to the saved value seen by applySettings() is an
    // explicit choice and is always respected (see effectiveShake()).
    // The in-game override (Slice R3-2, settings.comfort.reducedMotion)
    // can force reduced motion ON or OFF outright; AUTO defers to this
    // OS query. The flashing-effects toggle has its own identical
    // tracking (`lastUserFlash` / `fxChosen`), so shake and flashes are
    // no longer welded together.
    this.reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.lastUserShake = this.save.data.settings.screenShake;
    this.shakeChosen = false;
    this.lastUserFlash = this.save.data.settings.comfort.flashing;
    this.fxChosen = false;
    // Graphics-quality particle multiplier; applyEffects() combines it
    // with the reduced-flash multiplier (Fix Pass 10).
    this.particleScale = 1;
    // Debug/QA handle (window.__gb) is opt-in via ?debug only — it must not
    // be exposed on the production site, where it would allow save tampering.
    this.debug = new URLSearchParams(window.location.search).has("debug");
    this.isTouch = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
    this.applySettings();
    this.setupTouch();
    this.setupKeys();
    window.addEventListener("resize", () => this.fit());
    document.addEventListener("fullscreenchange", () => this.fit());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.state === "playing") this.pause();
    });
    // Desktop: clicking another window/app does not hide the tab, so pause on
    // window blur too. pause() itself guards on state, so menus/dialogue are
    // unaffected — this only fires while actually playing.
    window.addEventListener("blur", () => {
      if (this.state === "playing") this.pause();
    });
    this.fit();
    this.show("boot");
    requestAnimationFrame((t) => this.frame(t));
  }

  /* ------------------------------------------------------------------ layout */
  fit() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    let s = Math.min(w / VIEW_W, h / VIEW_H);
    if (s >= 1) s = Math.max(1, Math.floor(s * 4) / 4); // quarter steps keep pixels even-ish
    this.stage.style.transform = `scale(${s})`;
    this.scale = s;
  }

  toggleFullscreen() {
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      // requestFullscreen() may be missing entirely, or may return undefined
      // instead of a Promise (older Safari). Normalise both cases to a
      // Promise so .catch always exists, and a missing method still shows
      // the "not available" toast instead of throwing.
      const request = typeof el.requestFullscreen === "function" ? el.requestFullscreen() : Promise.reject(new Error("Fullscreen not supported"));
      Promise.resolve(request).catch(() => this.toast("FULLSCREEN NOT AVAILABLE"));
    } else document.exitFullscreen();
    setTimeout(() => this.state !== "playing" && this.currentScreenName === "settings" && this.show("settings", this.screenFrom), 150);
  }

  /**
   * Reduced motion actually in force (Slice R3-2): the Settings
   * override wins outright — ON forces it, OFF forces full effects —
   * and AUTO defers to the OS `prefers-reduced-motion` query.
   */
  effectiveReducedMotion() {
    return effectiveReducedMotion(this.reducedMotion, this.save.data.settings.comfort.reducedMotion);
  }

  /**
   * Mirror the reduced-motion decision to the DOM (Round 4, Slice
   * R4-3): the CSS animations (.blink, the title glitch settle) are
   * stilled only by the OS `prefers-reduced-motion` media query,
   * which cannot see the Settings override — a player who forced
   * Reduced motion ON with a motion-friendly OS still got a blinking
   * PRESS ANY KEY. The shell toggles a `reduced-motion` class on the
   * root element from this same decision function, and style.css
   * stills the same animations under that class. Called from
   * applySettings(), so it tracks the Settings control (and the boot
   * state) live. The canvas side is untouched: it already reads
   * effectiveReducedMotion() directly.
   */
  applyReducedMotionClass() {
    document.documentElement.classList.toggle("reduced-motion", this.effectiveReducedMotion());
  }

  /**
   * Screen shake actually in force. With reduced motion in force, shake
   * defaults OFF; an explicit Settings choice (ON or OFF) is always
   * respected. The saved setting itself is never rewritten, so turning
   * reduced motion off at OS level restores it.
   */
  effectiveShake() {
    return effectiveToggle({ reduced: this.effectiveReducedMotion(), chosen: this.shakeChosen, saved: this.save.data.settings.screenShake });
  }

  /**
   * Canvas effects actually in force (Fix Pass 10 — completes the
   * Pass 7 reduced-motion coverage, which handled CSS animation and
   * screen shake but not the canvas effects). Slice R3-2 decouples this
   * from the shake decision: the Settings flashing-effects control is
   * the effects switch now, with its own explicit-choice tracking, so a
   * player can keep shake but damp flashes, or vice versa. With no
   * explicit choice, reduced motion in force turns the heavy effects
   * down. When this is false the renderer skips the gravity distortion,
   * damps its full-screen flashes/strobes, and particle bursts spawn at
   * REDUCED_FX_PARTICLE_SCALE. Small, information-bearing telegraphs
   * (electric-tile warning flicker, player i-frame blink, anomaly
   * warning) are NOT damped — removing them would remove gameplay
   * information, not just decoration.
   */
  effectiveEffects() {
    return effectiveToggle({ reduced: this.effectiveReducedMotion(), chosen: this.fxChosen, saved: this.save.data.settings.comfort.flashing });
  }

  /**
   * Haptics (Slice R3-2): the shell's only vibration call. Touch
   * devices only, and only while the setting is ON; the simulation
   * never vibrates. Delegates the guard to js/comfort.js so the
   * decision is unit-testable without a DOM.
   */
  vibrate(pattern) {
    return tryVibrate(typeof navigator !== "undefined" ? navigator : null, { enabled: this.save.data.settings.comfort.haptics, isTouch: this.isTouch }, pattern);
  }

  /** Push the effective-effects decision to the renderer and scene. */
  applyEffects() {
    const fx = this.effectiveEffects();
    this.renderer.reducedFx = !fx;
    if (this.scene) this.scene.particles.scale = this.particleScale * (fx ? 1 : REDUCED_FX_PARTICLE_SCALE);
  }

  /** Apply an effective graphics quality (renderer tier + particle scale). */
  applyGraphicsQuality(q) {
    this.renderer.setQuality(q);
    this.particleScale = q === "low" ? 0.5 : q === "medium" ? 0.8 : 1;
    this.applyEffects();
  }

  applySettings() {
    const S = this.save.data.settings;
    this.audio.applySettings({ master: S.master, music: S.music, sfx: S.sfx, muted: S.muted });
    // An explicit graphics change in Settings is a manual choice: it
    // becomes the effective quality and disables auto-adjustment for the
    // rest of the session. Other applySettings() calls (boot, volume, …)
    // leave adaptation alone and apply its current level.
    if (S.graphics !== this.lastUserGraphics) {
      this.lastUserGraphics = S.graphics;
      this.adaptive.setUserQuality(S.graphics);
    }
    this.applyGraphicsQuality(this.adaptive.level);
    // An explicit shake change in Settings (the seg control is the only
    // writer of that setting) opts out of the reduced-motion default.
    if (S.screenShake !== this.lastUserShake) {
      this.lastUserShake = S.screenShake;
      this.shakeChosen = true;
    }
    // The flashing-effects choice is tracked the same way, independently
    // of shake (Slice R3-2): picking it opts out of the reduced-motion
    // default for effects only.
    if (S.comfort.flashing !== this.lastUserFlash) {
      this.lastUserFlash = S.comfort.flashing;
      this.fxChosen = true;
    }
    if (this.scene) this.scene.settings.screenShake = this.effectiveShake();
    // The reduced-motion override may have changed too (it is read live
    // by effectiveReducedMotion), so re-push the effects decision after
    // the choices above have been updated.
    this.applyEffects();
    this.applyReducedMotionClass();
    this.applyCosmetics();
    this.updateTouchVisibility();
  }

  /** Pushes the equipped Upgrade Cache cosmetics into the renderer
   *  (Evolution Pass 5, §5.1). Cosmetic only — palette, trail, HUD theme. */
  applyCosmetics() {
    this.renderer.setCosmetics({
      palette: this.save.equippedItem("palette"),
      trail: this.save.equippedItem("trail"),
      hud: this.save.equippedItem("hud"),
    });
  }

  updateTouchVisibility() {
    const S = this.save.data.settings;
    const want = S.touch === "on" || (S.touch === "auto" && this.isTouch);
    const visible = want && this.state === "playing";
    this.touchEl.classList.toggle("hidden", !visible);
    // The renderer moves its bottom HUD text clear of the buttons while
    // they are on screen (see Renderer.drawHud).
    this.renderer.touchHud = visible;
  }

  rebind(action, slot, code) {
    this.save.data.settings.bindings = this.input.rebind(action, slot, code);
    // Input.rebind mutates the bindings object in place, but refresh the
    // renderer's reference anyway in case setBindings swapped it earlier.
    this.renderer.bindings = this.input.bindings;
    this.save.save();
    this.audio.play("uiSelect");
  }

  toast(text) {
    this.renderer.toast(text);
  }

  /* ------------------------------------------------------------------ input wiring */
  setupKeys() {
    window.addEventListener("keydown", (e) => {
      if (this.state === "boot") {
        e.preventDefault();
        this.boot();
        return;
      }
      if (this.input.captureNext) return;
      if (this.state === "dialog") {
        // Dialogue advance follows the player's bindings (AUDIT B10):
        // any key bound to Jump advances, so remapping Jump moves the
        // dialogue key with it. There is no dedicated confirm binding in
        // the remap system, so Enter / NumpadEnter stay as a universal
        // fallback. Final dialogue key set: <Jump bindings> + Enter +
        // NumpadEnter to advance, Escape to skip, click/tap also advance.
        if (e.code === "Escape") this.endDialog();
        else if (e.code === "Enter" || e.code === "NumpadEnter" || (this.input.bindings.jump || []).includes(e.code)) {
          e.preventDefault();
          this.advanceDialog();
        }
        return;
      }
      if (this.state === "menu" || this.state === "paused" || this.state === "results") this.menuKey(e);
    });
    this.dialogEl.addEventListener("click", () => this.advanceDialog());
    // Every menu button gets a hover blip and a click sound (back/cancel buttons sound different).
    let hovered = null;
    this.screensEl.addEventListener("pointerover", (e) => {
      const b = e.target.closest("button");
      if (b && b !== hovered && !b.disabled) {
        hovered = b;
        this.audio.play("uiHover");
      } else if (!b) hovered = null;
    });
    this.screensEl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      const t = b.textContent.trim().toUpperCase();
      this.audio.play(/^(BACK|CANCEL|QUIT|MENU|STORY MENU)/.test(t) ? "uiBack" : "uiClick");
    }, true);
    window.addEventListener("pointerdown", () => this.audio.unlock(), { once: false });
  }

  menuKey(e) {
    if (e.target && e.target.tagName === "INPUT" && e.target.type !== "range") return;
    if (this.currentScreenName === "story" && this.state === "menu") {
      const k = e.code;
      if (["ArrowRight", "KeyD", "ArrowDown", "KeyS"].includes(k)) this.mapStep(1);
      else if (["ArrowLeft", "KeyA", "ArrowUp", "KeyW"].includes(k)) this.mapStep(-1);
      else if (["Enter", "NumpadEnter", "Space", "KeyJ"].includes(k)) this.mapPlay();
      else if (k === "Escape") {
        this.audio.play("uiBack");
        this.show("main");
      } else return;
      e.preventDefault();
      return;
    }
    const screen = this.screensEl.firstElementChild;
    if (!screen) return;
    const buttons = [...screen.querySelectorAll("button:not([disabled])")].filter((b) => b.offsetParent !== null);
    const i = buttons.indexOf(document.activeElement);
    if (["ArrowDown", "ArrowRight", "KeyS"].includes(e.code) && !(e.target?.type === "range" && e.code === "ArrowRight")) {
      if (e.target?.type === "range") return;
      e.preventDefault();
      buttons[(i + 1 + buttons.length) % buttons.length]?.focus();
      this.audio.play("uiMove");
    } else if (["ArrowUp", "ArrowLeft", "KeyW"].includes(e.code)) {
      if (e.target?.type === "range") return;
      e.preventDefault();
      buttons[(i - 1 + buttons.length) % buttons.length]?.focus();
      this.audio.play("uiMove");
    } else if (e.code === "Escape" || (e.code === "KeyP" && this.state === "paused")) {
      e.preventDefault();
      if (this.screenBack) {
        this.audio.play("uiBack");
        this.screenBack();
      }
    } else if (e.code === "Enter" || e.code === "Space") {
      if (document.activeElement && document.activeElement.tagName === "BUTTON") {
        e.preventDefault();
        document.activeElement.click();
      }
    }
  }

  setupTouch() {
    const buttons = new Map();
    for (const b of this.touchEl.querySelectorAll("button[data-act]")) buttons.set(b.dataset.act, b);
    // Presses are tracked by pointer id (AUDIT B8): a press stays bound to
    // its button until that same pointer is released, so a thumb sliding
    // off the button's edge no longer drops the input, and two thumbs on
    // two buttons never interfere. The tracker drives both the "on"
    // highlight and Input's touch set, only on real on/off transitions.
    this.touchPresses = new TouchPressTracker((act, on) => {
      const b = buttons.get(act);
      if (b) b.classList.toggle("on", on);
      this.input.setTouch(act, on);
    });
    for (const [act, b] of buttons) {
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.audio.unlock();
        if (act === "pause") {
          if (this.state === "playing") this.pause();
          return;
        }
        // Capture this pointer to the button: pointerup/pointercancel for
        // it are delivered here even when the thumb has slid off-element.
        // There is deliberately no pointerleave handler anymore — leaving
        // the element must not end a captured press.
        try {
          b.setPointerCapture(e.pointerId);
        } catch {
          /* older browsers: fall back to plain up/cancel on the button */
        }
        this.touchPresses.press(act, e.pointerId);
      });
      const release = (e) => {
        e.preventDefault();
        this.touchPresses.release(act, e.pointerId);
      };
      b.addEventListener("pointerup", release);
      b.addEventListener("pointercancel", release);
      // Fires after pointerup, and on its own if capture is ever lost
      // early; the tracker ignores it once the press is already released.
      b.addEventListener("lostpointercapture", release);
    }
    // Dual-zone movement stick (TideCatcher pattern, TOUCH_STICK.md):
    // a floating two-circle stick in the bottom-left zone replaces the
    // old D-pad cluster and the RUN button. The stick logic is DOM-free
    // (TouchStick) and feeds Input.setTouch exactly like the buttons,
    // so walk/run are the game's real move/sprint actions. The shell
    // only converts pointer coordinates to stage space and paints.
    const zoneEl = this.touchEl.querySelector("#stickZone");
    const stickEl = this.touchEl.querySelector("#stick");
    const knobEl = this.touchEl.querySelector("#stickKnob");
    this.touchStick = new TouchStick((act, on) => this.input.setTouch(act, on));
    const toStage = (e) => {
      const r = this.stage.getBoundingClientRect();
      return { x: (e.clientX - r.left) / this.scale, y: (e.clientY - r.top) / this.scale };
    };
    const paintStick = () => {
      const s = this.touchStick;
      if (!s.active) {
        stickEl.hidden = true;
        stickEl.dataset.zone = "idle";
        knobEl.style.transform = "translate(-50%, -50%)";
        return;
      }
      stickEl.hidden = false;
      stickEl.dataset.zone = s.zone;
      // The stick element is positioned inside the zone; the zone's own
      // offset within the stage converts stage coords to zone coords.
      stickEl.style.left = `${s.originX - zoneEl.offsetLeft}px`;
      stickEl.style.top = `${s.originY - zoneEl.offsetTop}px`;
      knobEl.style.transform = `translate(calc(-50% + ${s.knobX}px), calc(-50% + ${s.knobY}px))`;
    };
    zoneEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.audio.unlock();
      const p = toStage(e);
      if (!this.touchStick.press(e.pointerId, p.x, p.y)) return;
      // Capture to the zone: moves keep arriving even when the thumb
      // slides past the zone's edge, until that same pointer lifts.
      try {
        zoneEl.setPointerCapture(e.pointerId);
      } catch {
        /* older browsers: fall back to plain up/cancel on the zone */
      }
      paintStick();
    });
    zoneEl.addEventListener("pointermove", (e) => {
      const p = toStage(e);
      if (this.touchStick.move(e.pointerId, p.x, p.y)) paintStick();
    });
    const stickRelease = (e) => {
      if (this.touchStick.release(e.pointerId)) paintStick();
    };
    zoneEl.addEventListener("pointerup", stickRelease);
    zoneEl.addEventListener("pointercancel", stickRelease);
    zoneEl.addEventListener("lostpointercapture", stickRelease);
    // Window blur runs Input.clear(), which drops held touch actions;
    // release the tracker too so no button stays lit or stuck afterwards.
    // The stick releases with it, so its thumb can never stick either.
    window.addEventListener("blur", () => {
      this.touchPresses.releaseAll();
      this.touchStick.releaseAll();
      paintStick();
    });
  }

  /* ------------------------------------------------------------------ screens */
  show(name, arg) {
    const builders = {
      boot: Screens.bootScreen,
      main: Screens.mainMenu,
      story: Screens.storyMenu,
      endless: Screens.endlessMenu,
      modes: Screens.modesScreen,
      trial: Screens.trialScreen,
      ngplus: Screens.ngplusScreen,
      ngplusResults: Screens.ngplusResultsScreen,
      trialResults: Screens.trialResultsScreen,
      rushOver: Screens.rushOverScreen,
      rushVictory: Screens.rushVictoryScreen,
      practice: Screens.practiceScreen,
      practiceResults: Screens.practiceResultsScreen,
      practiceOver: Screens.practiceOverScreen,
      echo: Screens.echoScreen,
      echoResults: Screens.echoResultsScreen,
      cache: Screens.cacheScreen,
      chips: Screens.chipReaderScreen,
      settings: Screens.settingsScreen,
      controls: Screens.controlsScreen,
      howto: Screens.howToPlayScreen,
      credits: Screens.creditsScreen,
      pause: Screens.pauseScreen,
      results: Screens.resultsScreen,
      gameOver: Screens.gameOverScreen,
      victory: Screens.victoryScreen,
    };
    const fromPause = arg === "pause";
    const RESULTS_SCREENS = ["results", "gameOver", "trialResults", "rushOver", "rushVictory", "practiceResults", "practiceOver", "echoResults"];
    if (name !== "boot" && name !== "pause" && !fromPause && !RESULTS_SCREENS.includes(name)) {
      if (this.state !== "menu") {
        this.state = "menu";
        this.scene = null;
      }
      this.audio.playMusic(name === "victory" ? "victory" : "menu");
      this.audio.setIntensity(0); // menus rest the §8.5 intensity layer
    }
    if (name === "pause" || fromPause) this.state = "paused";
    if (RESULTS_SCREENS.includes(name)) this.state = "results";
    this.updateTouchVisibility();
    if (name === "story") this.syncMap();
    const scr = builders[name](this, arg);
    this.currentScreenName = name;
    this.screenFrom = arg;
    this.screenBack = scr.back || null;
    this.screensEl.innerHTML = "";
    this.screensEl.appendChild(scr.el);
    const first = scr.el.querySelector("button:not([disabled])");
    if (first && name !== "boot") setTimeout(() => first.focus({ preventScroll: true }), 0);
  }

  hideScreens() {
    this.screensEl.innerHTML = "";
    this.screenBack = null;
    this.currentScreenName = null;
  }

  boot() {
    if (this.state !== "boot") return;
    this.audio.unlock();
    this.audio.play("uiSelect");
    this.state = "menu";
    this.show("main");
  }

  /* ------------------------------------------------------------------ world map */
  mapState() {
    const P = this.save.data.progress;
    if (!this.map) {
      const start = P.unlocked.includes(P.lastLevel) ? P.lastLevel : P.unlocked[P.unlocked.length - 1] || "1-1";
      const n = MAP_NODES[start];
      this.map = { selected: start, at: start, kai: { x: n.x, y: n.y, facing: 1, walking: false }, path: [] };
    }
    return this.map;
  }

  /** After finishing or resetting progress, place Kai on the most recent level. */
  syncMap() {
    const P = this.save.data.progress;
    const m = this.mapState();
    const target = P.unlocked.includes(P.lastLevel) ? P.lastLevel : P.unlocked[P.unlocked.length - 1] || "1-1";
    if (!P.unlocked.includes(m.at) || this.levelId) {
      const from = P.unlocked.includes(m.at) ? m.at : target;
      m.selected = target;
      m.path = pathBetween(from, target).slice(1);
      if (!P.unlocked.includes(m.at)) {
        const n = MAP_NODES[target];
        Object.assign(m.kai, { x: n.x, y: n.y });
        m.path = [];
      }
      m.at = target;
      this.levelId = null;
    }
  }

  chipsInLevel(id) {
    this.chipCounts = this.chipCounts || {};
    if (this.chipCounts[id] === undefined) this.chipCounts[id] = parseLevel(getLevel(id)).chips.length;
    return this.chipCounts[id];
  }

  /** Selects a level on the map; Kai walks there along the path if it is unlocked. */
  mapSelect(id, fromClick = false) {
    const m = this.mapState();
    const P = this.save.data.progress;
    if (!MAP_NODES[id] || id === m.selected) return;
    m.selected = id;
    if (P.unlocked.includes(id)) {
      m.path = pathBetween(m.at, id).slice(1);
      m.at = id;
      this.audio.play("uiMove");
    } else if (fromClick) {
      this.audio.play("deny");
    }
    this.mapUi?.update();
  }

  /**
   * Moves the selection to the previous/next level in map order.
   * Selection may rest on a LOCKED level (Round 4, Slice R4-3):
   * inspecting a locked level's name and unlock condition costs
   * nothing — Kai walks only to unlocked ones (mapSelect guards the
   * path), the story screen's PLAY stays disabled for a locked
   * selection, and mapPlay() still refuses it. The arrows used to
   * cycle unlocked levels only, so a keyboard player could never
   * read what a locked node was; the mouse could, via the node
   * targets (mapSelect has always accepted a locked id).
   */
  mapStep(dir) {
    const m = this.mapState();
    const ids = Object.keys(MAP_NODES);
    const i = ids.indexOf(m.selected);
    const next = ids[Math.min(ids.length - 1, Math.max(0, i + dir))];
    if (next && next !== m.selected) this.mapSelect(next);
    else this.audio.play("deny");
  }

  mapPlay() {
    const m = this.mapState();
    if (!this.save.data.progress.unlocked.includes(m.selected)) {
      this.audio.play("deny");
      return;
    }
    this.startLevel(m.selected);
  }

  renderWorldMap(dt) {
    const m = this.mapState();
    const k = m.kai;
    k.walking = m.path.length > 0;
    if (k.walking) {
      let move = dt * 150;
      while (move > 0 && m.path.length) {
        const t = m.path[0];
        const dx = t.x - k.x;
        const dy = t.y - k.y;
        const d = Math.hypot(dx, dy);
        if (Math.abs(dx) > 0.5) k.facing = Math.sign(dx);
        if (d <= move) {
          k.x = t.x;
          k.y = t.y;
          m.path.shift();
          move -= d;
          if (m.path.length) this.audio.play("step");
        } else {
          k.x += (dx / d) * move;
          k.y += (dy / d) * move;
          move = 0;
        }
      }
    }
    const P = this.save.data.progress;
    const chipsByWorld = {};
    for (const def of LEVELS) {
      const w = (chipsByWorld[def.world] = chipsByWorld[def.world] || { found: 0, total: 0 });
      w.total += this.chipsInLevel(def.id);
    }
    for (const c of P.chips) {
      const w = chipsByWorld[Number(c.split("-")[0])];
      if (w) w.found++;
    }
    drawWorldMap(this.renderer, { unlocked: P.unlocked, completed: P.completed, selected: m.selected, kai: k, chipsByWorld, bosses: LEVELS.filter((d) => d.boss).map((d) => d.id), stamps: this.save.data.meta.stamps }, performance.now() / 1000);
  }

  /* ------------------------------------------------------------------ flow */
  continueStory() {
    const id = this.save.data.progress.lastLevel;
    this.startLevel(this.save.data.progress.unlocked.includes(id) ? id : "1-1");
  }

  startLevel(id) {
    const def = getLevel(id);
    this.sceneKind = "story";
    this.levelId = id;
    this.nextLevelId = nextLevelId(id);
    // Assist (Round 3, Slice R3-1) is passed ONLY here: the trial, rush,
    // practice, NG+, echo-trial and endless constructions below deliberately
    // omit it, so their records and leaderboards are unassisted by
    // construction.
    this.scene = new GameScene({ levelId: id, settings: { screenShake: this.effectiveShake() }, knownChips: this.save.data.progress.chips, assist: this.save.data.settings.assist });
    this.applySettings();
    this.hideScreens();
    this.audio.playMusic(def.boss ? "boss" : MUSIC_FOR_WORLD[def.world]);
    const first = levelsOfWorld(def.world)[0].id === id;
    const w = WORLDS.find((x) => x.id === def.world);
    this.audio.play(first ? "worldIntro" : "uiSelect");
    this.renderer.showBanner(first ? `WORLD ${w.id}: ${w.name}` : def.name, first ? `${def.id} ${def.name}` : `${def.id} · ${w.name}`, 3);
    this.save.data.progress.lastLevel = id;
    this.save.save();
    // Re-entering a level whose intro already played this session (Restart
    // Level, Retry, replaying from the map) skips the cutscene and goes
    // straight to play. First entry still shows it; ESC-skip is unchanged.
    if (this.seenIntros.has(id)) this.beginPlay();
    else {
      this.seenIntros.add(id);
      this.startDialog(def.intro || [], () => this.beginPlay());
    }
  }

  startEndless(daily = false) {
    this.levelId = null;
    this.sceneKind = "endless";
    // Daily runs (Pass 6, §7.4) share one date-derived seed for everyone;
    // casual runs keep their random seed. The scene carries the date key
    // so the game-over screen submits to the right board.
    const dateKey = daily ? todayKey() : null;
    this.scene = new GameScene({ mode: "endless", seed: daily ? dailySeedFor(dateKey) : (Math.random() * 2 ** 32) >>> 0, daily: dateKey, settings: { screenShake: this.effectiveShake() } });
    this.applySettings();
    this.hideScreens();
    this.audio.playMusic("endless");
    this.renderer.showBanner(daily ? "DAILY ENDLESS" : "ENDLESS SURVIVAL", daily ? dateKey : "OUTRUN THE COLLAPSE", 2.5);
    this.beginPlay();
  }

  /* ---------------------------------------------------- modes (Pass 6, §7) */

  /** Time Trial: replay an unlocked level against your best time (or par).
   *  No intro cutscene, no story bookkeeping — the run is recorded only in
   *  the trial table (see SaveManager.recordTrial). */
  startTrial(id) {
    const def = getLevel(id);
    if (!def) return;
    this.sceneKind = "trial";
    this.levelId = id;
    this.nextLevelId = null;
    const best = this.save.data.modes.trial[id]?.best;
    const target = best ?? PAR_TIMES[id];
    this.scene = new GameScene({ levelId: id, trial: { target }, settings: { screenShake: this.effectiveShake() }, knownChips: this.save.data.progress.chips });
    this.applySettings();
    this.hideScreens();
    this.audio.playMusic(def.boss ? "boss" : MUSIC_FOR_WORLD[def.world]);
    this.renderer.showBanner("TIME TRIAL", `${id} ${def.name} · TARGET ${best ? "YOUR BEST" : "PAR"}`, 2.5);
    this.beginPlay();
  }

  /** NG+ / "Overdrive" (Pass 10, §7.3): replay a story level with the full
   *  ability kit and hazards at NG+ tempo. Unlocked by finishing the story
   *  (the screen enforces it). Like a trial, the run records only its mode
   *  entry — story progress, ranks and mastery are untouched. */
  startNgPlus(id) {
    const def = getLevel(id);
    if (!def || !this.save.data.progress.storyComplete) return;
    this.sceneKind = "ngplus";
    this.levelId = id;
    this.nextLevelId = null;
    this.scene = new GameScene({ levelId: id, ngplus: true, settings: { screenShake: this.effectiveShake() }, knownChips: this.save.data.progress.chips });
    this.applySettings();
    this.hideScreens();
    this.audio.playMusic(def.boss ? "boss" : MUSIC_FOR_WORLD[def.world]);
    this.renderer.showBanner("OVERDRIVE — NG+", `${id} ${def.name} · FULL KIT · HAZARDS + ENEMIES +25%`, 2.5);
    this.beginPlay();
  }

  /** Boss Rush: the three boss levels back-to-back on one life pool. */
  startBossRush() {
    this.rushRun = { totalTime: 0 };
    this.startRushScene(0, null);
  }

  startRushScene(index, hpCarry) {
    const id = RUSH_LEVELS[index];
    const def = getLevel(id);
    this.sceneKind = "rush";
    this.levelId = id;
    this.nextLevelId = null;
    this.scene = new GameScene({
      levelId: id,
      rush: { index, carried: this.rushRun.totalTime },
      hp: hpCarry,
      settings: { screenShake: this.effectiveShake() },
      knownChips: this.save.data.progress.chips,
    });
    this.applySettings();
    this.hideScreens();
    this.audio.playMusic("boss");
    this.renderer.showBanner(`BOSS RUSH ${index + 1}/${RUSH_LEVELS.length}`, def.name, 2.5);
    this.beginPlay();
  }

  /** Boss Training (Round 3, Slice R3-3): a standalone refight of a
   *  defeated boss — the level's own scene with the kit for that point in
   *  the game and a fresh HP pool, no life pool, no sequence. Unlocked by
   *  completing the boss's story level (the screen enforces it; this guard
   *  is the second line). Assist is deliberately NOT passed: practice is
   *  a mode, and modes are never assisted. No intro cutscene — straight
   *  to the fight, like a trial. */
  startPractice(id) {
    const def = getLevel(id);
    if (!def || !def.boss || !this.save.data.progress.completed[id]) return;
    this.sceneKind = "practice";
    this.levelId = id;
    this.nextLevelId = null;
    const best = this.save.data.modes.practice[id]?.best ?? 0;
    this.scene = new GameScene({ levelId: id, practice: { levelId: id, best }, settings: { screenShake: this.effectiveShake() }, knownChips: this.save.data.progress.chips });
    this.applySettings();
    this.hideScreens();
    this.audio.playMusic("boss");
    this.renderer.showBanner("BOSS TRAINING", `${id} ${def.name}${best ? ` · BEST ${formatTime(best)}` : ""}`, 2.5);
    this.beginPlay();
  }

  /** ECHO TRIALS (Round 3, Slice R3-6): a post-story gauntlet level —
   *  the level's own scene with the full post-story kit and max HP (the
   *  kit abilitiesForLevel/maxHpForLevel accumulate for a trial id), no
   *  intro cutscene, death respawns at checkpoints like Story. Unlocked
   *  by completing the story (the screen enforces it; this guard is the
   *  second line). Assist is deliberately NOT passed: trials are a mode,
   *  and modes are never assisted. */
  startEchoTrial(id) {
    const def = getLevel(id);
    if (!def || !def.id.startsWith("T-") || !this.save.data.progress.storyComplete) return;
    this.sceneKind = "echo";
    this.levelId = id;
    this.nextLevelId = null;
    const best = this.save.data.modes.echo[id]?.best ?? 0;
    this.scene = new GameScene({ levelId: id, echo: { levelId: id, best }, settings: { screenShake: this.effectiveShake() }, knownChips: this.save.data.progress.chips });
    this.applySettings();
    this.hideScreens();
    this.audio.playMusic(MUSIC_FOR_WORLD[def.world]);
    this.renderer.showBanner("ECHO TRIAL", `${id} ${def.name}${best ? ` · BEST ${formatTime(best)}` : ` · PAR ${formatTime(trialPar(id))}`}`, 2.5);
    this.beginPlay();
  }

  beginPlay(fresh = true) {
    if (this.scene && fresh) this.audio.play(this.scene.boss ? "bossIntro" : "levelStart");
    // Round 3, Slice R3-4: surface a one-time SAVE RECOVERED toast the
    // first time the player enters gameplay after a save recovery.
    // Toasts only render in-scene (Renderer.drawHud), so firing this at
    // boot() would age out unseen behind the DOM menu; beginPlay is the
    // single funnel every mode enters through, and resume() passes
    // fresh=false, so the toast fires exactly once per session.
    if (fresh && this.save.recovered && !this.recoveredToastShown) {
      this.recoveredToastShown = true;
      this.toast("SAVE RECOVERED");
    }
    this.state = "playing";
    this.acc = 0;
    this.input.clear();
    this.updateTouchVisibility();
    this.canvas.focus?.();
  }

  pause() {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.input.clear();
    this.audio.play("uiBack");
    this.show("pause");
  }

  resume() {
    this.hideScreens();
    this.audio.play("uiSelect");
    this.beginPlay(false);
  }

  restart() {
    if (this.sceneKind === "trial") this.startTrial(this.levelId);
    else if (this.sceneKind === "ngplus") this.startNgPlus(this.levelId);
    else if (this.sceneKind === "rush") this.startBossRush();
    else if (this.sceneKind === "practice") this.startPractice(this.levelId);
    else if (this.sceneKind === "echo") this.startEchoTrial(this.levelId);
    else if (this.scene?.endless) this.startEndless(!!this.scene.dailySeed);
    else this.startLevel(this.levelId);
  }

  quitToMenu() {
    this.scene = null;
    if (this.sceneKind === "ngplus") this.show("ngplus");
    else if (this.sceneKind === "rush") this.show("modes");
    else if (this.sceneKind === "practice") this.show("practice");
    else if (this.sceneKind === "echo") this.show("echo");
    else if (this.sceneKind === "endless") this.show("endless");
    else this.show("story");
  }

  /* ------------------------------------------------------------------ dialogue */
  startDialog(lines, done) {
    if (!lines.length) {
      done();
      return;
    }
    this.state = "dialog";
    // Dialogue prompts follow the player's bindings (Evolution Pass 8,
    // §9.2): swap authored default key names for the bound ones, once,
    // before the typewriter starts slicing the text.
    lines = lines.map((l) => ({ ...l, text: swapKeyNames(l.text, this.input.bindings) }));
    this.dialog = { lines, i: 0, shown: 0, done, t: 0 };
    // The hint names the player's actual Jump key (see the dialogue key
    // handling in setupKeys), falling back to the default label.
    const jumpKey = keyLabel((this.input.bindings.jump || [])[0]);
    this.dialogEl.querySelector(".hint").textContent = `${jumpKey} / ENTER / TAP to continue · ESC to skip`;
    this.dialogEl.classList.remove("hidden");
    this.updateTouchVisibility();
    this.renderDialog();
  }

  renderDialog() {
    const d = this.dialog;
    const line = d.lines[d.i];
    const who = this.dialogEl.querySelector(".who");
    who.textContent = line.who;
    who.className = "who " + (line.who === "ECHO" ? "echo" : line.who === "DIRECTOR VANCE" ? "vance" : line.who === "KAI" ? "kai" : "");
    this.dialogEl.querySelector(".text").textContent = line.text.slice(0, Math.floor(d.shown));
  }

  advanceDialog() {
    const d = this.dialog;
    if (!d) return;
    const line = d.lines[d.i];
    if (d.shown < line.text.length) d.shown = line.text.length;
    else {
      d.i++;
      d.shown = 0;
      this.audio.play("uiMove");
      if (d.i >= d.lines.length) return this.endDialog();
    }
    this.renderDialog();
  }

  endDialog() {
    const d = this.dialog;
    this.dialog = null;
    this.dialogEl.classList.add("hidden");
    if (d) d.done();
  }

  updateDialog(dt) {
    const d = this.dialog;
    if (!d) return;
    const line = d.lines[d.i];
    if (d.shown < line.text.length) {
      const before = Math.floor(d.shown);
      d.shown = Math.min(line.text.length, d.shown + dt * 55);
      if (Math.floor(d.shown) !== before) {
        const ch = line.text[before] || " ";
        if (before % 2 === 0 && /[A-Za-z0-9]/.test(ch)) this.audio.voice(line.who);
        this.renderDialog();
      }
    }
  }

  /* ------------------------------------------------------------------ scene events */
  drainScene() {
    const s = this.scene;
    // Music intensity layers (Evolution Pass 9, §8.5): a live boss
    // fight runs the percussion layer at full, any live enemy near the
    // player at combat level, otherwise the layer rests silent. The
    // audio engine crossfades the gain, so this just reports state.
    const bossLive = !!(s.boss && s.bossActive && !s.boss.dead);
    const combatNear = !bossLive && s.enemies.some((e) => !e.dead && Math.abs(e.cx - s.player.cx) < 200 && Math.abs(e.cy - s.player.cy) < 120);
    this.audio.setIntensity(musicIntensity({ boss: bossLive, combat: combatNear }));
    for (const name of s.sfxQueue) {
      this.audio.play(name);
      if (name === "gravity") this.renderer.gravityRipple(s.player.cx, s.player.cy);
      // Haptics (Slice R3-2): damage, death, checkpoint and boss-phase
      // sounds each carry a pulse on touch devices. The shell owns the
      // call — the sim only queues the sound name, as before.
      const pulse = hapticFor(name);
      if (pulse) this.vibrate(pulse);
    }
    s.sfxQueue.length = 0;
    for (const m of s.messages) {
      if (m.type === "toast") this.toast(m.text);
      else if (m.type === "upgrade") {
        const t = ABILITY_TEXT[m.ability] || [m.ability.toUpperCase(), ""];
        this.renderer.showBanner(`${t[0]} ACQUIRED`, this.describeKey(t[1], m.ability), 4);
      } else if (m.type === "bossDefeated") this.renderer.showBanner(`${m.name} DESTROYED`, "THE EXIT IS OPEN", 3);
      else if (m.type === "complete") this.onComplete(m.results);
      else if (m.type === "rushOver") {
        const total = (this.rushRun?.totalTime || 0) + m.time;
        setTimeout(() => this.scene && this.show("rushOver", { beaten: m.beaten, time: total }), 700);
      }
      else if (m.type === "practiceOver") {
        // Boss Training (Round 3, Slice R3-3): the fight is lost — no
        // record, just the time survived and a retry.
        setTimeout(() => this.scene && this.show("practiceOver", { levelId: m.levelId, time: m.time }), 700);
      }
      else if (m.type === "gameOver") setTimeout(() => this.scene && this.show("gameOver", { score: m.score, distance: m.distance, daily: this.scene?.dailySeed || null }), 700);
    }
    s.messages.length = 0;
  }

  /** Swap default key names in tutorial text for the player's current bindings. */
  describeKey(text, ability) {
    const map = { doubleJump: "jump", dash: "dash", gravity: "gravity", shot: "shot", grapple: "grapple" };
    const act = map[ability];
    const code = this.input.bindings[act]?.[0];
    if (!code) return text;
    const label = keyLabel(code);
    return text.replace(/PRESS [A-Z]+ /, `PRESS ${label} `);
  }

  onComplete(results) {
    // Mode completions (Pass 6, §7) never touch story bookkeeping: a trial
    // run records only its trial entry, a rush completion either advances
    // the sequence or banks the clear, a practice clear banks only its
    // practice record (Round 3, Slice R3-3), and an echo-trial clear banks
    // only its trial record (Round 3, Slice R3-6).
    if (results.trial) {
      const rec = this.save.recordTrial(results.levelId, results.time);
      const target = this.scene?.trial?.target ?? results.time;
      setTimeout(() => {
        if (!this.scene || this.scene.results !== results) return;
        this.show("trialResults", { levelId: results.levelId, time: results.time, target, medal: rec.medal, newMedal: rec.newMedal, isBest: rec.isBest });
      }, 900);
      return;
    }
    if (results.ngplus) {
      const rec = this.save.recordNgPlus(results.levelId);
      setTimeout(() => {
        if (!this.scene || this.scene.results !== results) return;
        this.show("ngplusResults", { levelId: results.levelId, time: results.time, rank: results.rank, deaths: results.deaths, clears: rec.clears, total: rec.total, firstClear: rec.firstClear });
      }, 900);
      return;
    }
    if (results.rush) {
      const hpLeft = this.scene ? this.scene.player.hp : 0;
      this.rushRun.totalTime += results.time;
      const nextBoss = rushNext(results.levelId);
      setTimeout(() => {
        if (!this.scene || this.scene.results !== results) return;
        if (nextBoss) {
          const index = RUSH_LEVELS.indexOf(nextBoss);
          this.startRushScene(index, hpLeft + RUSH_REFILL);
          this.toast(`POOL ${hpLeft} HP + ${RUSH_REFILL} REFILL — ${RUSH_LEVELS.length - index} TO GO`);
        } else {
          const rec = this.save.recordRush(this.rushRun.totalTime);
          this.show("rushVictory", { time: this.rushRun.totalTime, isBest: rec.isBest });
        }
      }, 900);
      return;
    }
    if (results.practice) {
      // Boss Training (Round 3, Slice R3-3): the clear banks only its
      // practice record — story bookkeeping is never touched, and there
      // is no outro dialogue or next-level unlock to play.
      const rec = this.save.recordPractice(results.levelId, results.time);
      setTimeout(() => {
        if (!this.scene || this.scene.results !== results) return;
        this.show("practiceResults", { levelId: results.levelId, time: results.time, isBest: rec.isBest, best: rec.best, clears: rec.clears });
      }, 900);
      return;
    }
    if (results.echo) {
      // ECHO TRIALS (Round 3, Slice R3-6): the clear banks only its
      // trial record — story bookkeeping is never touched, and there is
      // no outro dialogue or next-level unlock to play. The medal is
      // judged against the bot-evidenced trial par.
      const rec = this.save.recordEchoTrial(results.levelId, results.time);
      const medal = echoMedalFor(results.levelId, results.time);
      setTimeout(() => {
        if (!this.scene || this.scene.results !== results) return;
        this.show("echoResults", { levelId: results.levelId, time: results.time, isBest: rec.isBest, best: rec.best, clears: rec.clears, medal, par: trialPar(results.levelId) });
      }, 900);
      return;
    }
    const next = nextLevelId(results.levelId);
    // Meta earnings of this run (Pass 5): first-time mastery goals and a
    // possible first-S stamp ride along to the results screen.
    const meta = this.save.completeLevel(results, next);
    results.newMastery = meta.newMastery;
    results.stampEarned = meta.stampEarned;
    const def = getLevel(results.levelId);
    setTimeout(() => {
      if (!this.scene || this.scene.results !== results) return;
      this.startDialog(def.outro || [], () => {
        if (!next) this.show("victory");
        else this.show("results", results);
      });
    }, 900);
  }

  /* ------------------------------------------------------------------ loop */
  frame(t) {
    const dt = Math.min(0.1, (t - this.last) / 1000);
    this.last = t;
    this.input.pollGamepad();
    this.fps.frames++;
    this.fps.time += dt;
    if (this.fps.time >= 1) {
      this.fps.value = this.fps.frames / this.fps.time;
      // Feed the completed measurement window to adaptive quality; a
      // returned level means it stepped, so apply it right away.
      const adjusted = this.adaptive.sample(this.fps.value, this.fps.time);
      this.fps.frames = 0;
      this.fps.time = 0;
      if (adjusted) this.applyGraphicsQuality(adjusted);
    }

    if (this.state === "playing" && this.scene) {
      if (this.input.consume("pause")) this.pause();
      else {
        // Assist game speed (Slice R3-1): the accumulator is scaled, so
        // the 120 Hz simulation and its determinism are untouched — a
        // slowed scene simply takes fewer steps per real second, and
        // scene time (rank/par) stays in comparable game-time.
        this.acc += dt * (this.scene.assist?.speed ?? 1);
        let steps = 0;
        while (this.acc >= FIXED_DT && steps < 14) {
          this.scene.update(FIXED_DT, this.input);
          this.input.endStep();
          this.acc -= FIXED_DT;
          steps++;
        }
        if (steps >= 14) this.acc = 0;
        this.drainScene();
      }
    } else if (this.state === "dialog") {
      this.updateDialog(dt);
      this.input.endStep();
    } else {
      this.input.endStep();
    }

    this.renderer.tick(dt);
    if (this.scene) this.renderer.render(this.scene, { noHud: this.state === "dialog" && this.scene.phase === "play" && this.scene.stats.time === 0 });
    else if (this.currentScreenName === "story") this.renderWorldMap(dt);
    else this.renderMenuBackdrop(dt);
    if (this.debug) window.__gb = this; // handy for debugging / automated QA (?debug only)
    requestAnimationFrame((tt) => this.frame(tt));
  }

  renderMenuBackdrop(dt) {
    this.menuCam += dt * 30;
    const r = this.renderer;
    const { bg } = r.theme(this.menuTheme);
    r.drawBackground(r.g, bg, { x: this.menuCam, y: 0 }, performance.now() / 1000, this.menuTheme);
    r.g.fillStyle = "rgba(7,4,15,0.35)";
    r.g.fillRect(0, 0, VIEW_W, VIEW_H);
    if (this.menuCam > 2400) {
      this.menuCam = 0;
      this.menuTheme = (this.menuTheme % 5) + 1;
    }
  }
}

// Offline support (Fix Pass 14): register the service worker so the
// installed game keeps working with no network connection. Strictly
// best-effort — unsupported browsers, file:// pages and private-mode
// failures must never affect startup, so registration is feature-guarded
// and every failure is swallowed silently.
if ("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
}

window.addEventListener("DOMContentLoaded", () => {
  try {
    new Game();
  } catch (e) {
    document.body.innerHTML = `<pre style="color:#ff3355;padding:20px;font-family:monospace">GRAVITY BREAK failed to start:\n${e && e.stack ? e.stack : e}</pre>`;
    throw e;
  }
});
