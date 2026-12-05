import test from "node:test";
import assert from "node:assert/strict";
import { SFX_NAMES, TRACK_NAMES, VOICE_NAMES, AudioSystem } from "../js/audio/audio.js";
import { LEVELS } from "../js/levels/levelManager.js";

test("every sound the game requests has a recipe", () => {
  const needed = ["uiHover", "uiClick", "uiMove", "uiSelect", "uiBack", "step", "stepMetal", "wallSlide", "rotor", "levelStart", "bossIntro", "worldIntro", "jump", "doubleJump", "land", "dash", "slide", "gravity", "melee", "shot", "chargedShot", "comboFinisher", "hurt", "death", "bossPhase", "bossRoar"];
  for (const n of needed) assert.ok(SFX_NAMES.includes(n), n);
  for (const t of ["menu", "city", "lab", "collapse", "inferno", "core", "boss", "endless", "victory"]) assert.ok(TRACK_NAMES.includes(t), t);
});

test("every dialogue speaker has a distinct voice", () => {
  const speakers = new Set(LEVELS.flatMap((l) => [...(l.intro || []), ...(l.outro || [])].map((d) => d.who)));
  for (const w of speakers) assert.ok(VOICE_NAMES.includes(w), w);
});

test("audio stays silent and safe before unlock (no AudioContext created)", () => {
  const a = new AudioSystem();
  a.play("jump");
  a.voice("ECHO");
  a.playMusic("menu");
  assert.equal(a.ctx, null);
  assert.equal(a.wanted, "menu");
});
