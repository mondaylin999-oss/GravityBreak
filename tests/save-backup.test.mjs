import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { SaveManager, SAVE_KEY, SAVE_VERSION } from "../js/save.js";

// Round 3, Slice R3-4 — Save resilience: last-good backup. save() copies
// the currently stored payload to SAVE_KEY + ".bak" (only if it parses)
// before writing the new payload; load() falls back main -> backup ->
// fresh, setting `recovered` (and `recoveredFromBackup` when the backup
// was the source). The .corrupt quarantine stays for the both-copies-bad
// case. Same in-memory storage shim as tests/save.test.mjs.
function mem(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}

/** A real saved payload with real progress (1-2 unlocked, one chip banked). */
function goodPayload() {
  const st = mem();
  const s = new SaveManager(st);
  s.completeLevel({ levelId: "1-1", time: 100, rank: "B", crystals: 5, crystalsTotal: 10, chips: ["1-1:chip0"], deaths: 2, kills: 3 }, "1-2");
  return st.getItem(SAVE_KEY);
}

test("corrupt main + good backup restores the backup's progress", () => {
  const good = goodPayload();
  const st = mem({ [SAVE_KEY]: "{not json", [SAVE_KEY + ".bak"]: good });
  const s = new SaveManager(st);
  assert.ok(s.recovered, "recovered is set when the backup is used");
  assert.ok(s.recoveredFromBackup, "the backup was the source");
  assert.deepEqual(s.data.progress.unlocked, ["1-1", "1-2"]);
  assert.deepEqual(s.data.progress.chips, ["1-1:chip0"]);
  assert.equal(s.data.version, SAVE_VERSION);
});

test("good main ignores the backup", () => {
  const good = goodPayload();
  // The backup claims further progress the main copy never had.
  const further = JSON.parse(good);
  further.progress.unlocked = ["1-1", "1-2", "1-3"];
  const st = mem({ [SAVE_KEY]: good, [SAVE_KEY + ".bak"]: JSON.stringify(further) });
  const s = new SaveManager(st);
  assert.equal(s.recovered, false);
  assert.equal(s.recoveredFromBackup, false);
  assert.deepEqual(s.data.progress.unlocked, ["1-1", "1-2"], "the main copy wins, not the backup");
});

test("both corrupt -> fresh + recovered + quarantine kept", () => {
  const st = mem({ [SAVE_KEY]: "{not json", [SAVE_KEY + ".bak"]: "{also bad" });
  const s = new SaveManager(st);
  assert.ok(s.recovered, "recovered is set when neither copy is usable");
  assert.equal(s.recoveredFromBackup, false, "no backup was restored");
  assert.deepEqual(s.data.progress.unlocked, ["1-1"]);
  assert.equal(st.getItem(SAVE_KEY + ".corrupt"), "{not json", "the bad main payload is quarantined");
});

test("missing main + good backup restores the backup; neither -> fresh, not recovered", () => {
  const good = goodPayload();
  const restored = new SaveManager(mem({ [SAVE_KEY + ".bak"]: good }));
  assert.ok(restored.recovered);
  assert.ok(restored.recoveredFromBackup);
  assert.deepEqual(restored.data.progress.unlocked, ["1-1", "1-2"]);
  const fresh = new SaveManager(mem());
  assert.equal(fresh.recovered, false);
  assert.equal(fresh.recoveredFromBackup, false);
  assert.deepEqual(fresh.data.progress.unlocked, ["1-1"]);
});

test("backup is NOT overwritten by an unparseable payload", () => {
  const good = goodPayload();
  const st = mem({ [SAVE_KEY]: "{not json", [SAVE_KEY + ".bak"]: good });
  const s = new SaveManager(st);
  assert.deepEqual(s.data.progress.unlocked, ["1-1", "1-2"], "backup restored");
  // Saving now must write the restored data to main WITHOUT copying the
  // corrupt stored payload over the good backup.
  s.data.stats.deaths = 99;
  assert.ok(s.save());
  assert.equal(st.getItem(SAVE_KEY + ".bak"), good, "the good backup survives the save");
  assert.equal(JSON.parse(st.getItem(SAVE_KEY)).stats.deaths, 99, "the new payload still lands in main");
});

test("save() writes the backup from the previously stored good payload", () => {
  const st = mem();
  const s = new SaveManager(st);
  s.completeLevel({ levelId: "1-1", time: 100, rank: "B", crystals: 5, crystalsTotal: 10, chips: ["1-1:chip0"], deaths: 2, kills: 3 }, "1-2");
  const first = st.getItem(SAVE_KEY);
  assert.equal(st.getItem(SAVE_KEY + ".bak"), null, "first save has nothing to back up yet");
  // A second save backs up exactly the payload the first save stored.
  s.data.stats.deaths = 7;
  assert.ok(s.save());
  assert.equal(st.getItem(SAVE_KEY + ".bak"), first, "backup is the previously stored payload, byte for byte");
  assert.equal(JSON.parse(st.getItem(SAVE_KEY)).stats.deaths, 7);
  // And a load from that pair still prefers the newer main copy.
  const again = new SaveManager(st);
  assert.equal(again.recovered, false);
  assert.equal(again.data.stats.deaths, 7);
});

test("a corrupt backup alone never poisons a fresh start", () => {
  const st = mem({ [SAVE_KEY + ".bak"]: "{also bad" });
  const s = new SaveManager(st);
  assert.equal(s.recovered, false, "nothing was lost — there was no main copy to recover");
  assert.deepEqual(s.data.progress.unlocked, ["1-1"]);
});

/* ------------------------------------------------------- shell wiring (source guards) */

test("shell wiring: beginPlay surfaces a one-time SAVE RECOVERED toast", () => {
  const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
  assert.equal((main.match(/toast\("SAVE RECOVERED"\)/g) || []).length, 1, "exactly one SAVE RECOVERED toast in the shell");
  const at = main.indexOf("beginPlay(fresh = true)");
  assert.ok(at > 0, "beginPlay exists");
  // The toast lives inside beginPlay (the single funnel every mode enters
  // through) and is guarded one-time per session.
  const body = main.slice(at, main.indexOf("\n  }\n", at));
  assert.ok(body.includes('toast("SAVE RECOVERED")'), "the toast fires from beginPlay, where toasts can actually render");
  assert.ok(body.includes("this.save.recovered"), "the toast is gated on the recovery flag");
  assert.ok(body.includes("this.recoveredToastShown"), "the toast fires once per session");
  assert.ok(body.includes("fresh &&"), "resume() (fresh=false) does not re-fire it");
  assert.ok(main.includes("this.beginPlay(false)"), "resume() still passes fresh=false");
  assert.ok(main.includes("this.recoveredToastShown = false"), "the one-time flag is initialised");
  // No other module toasts about recovery — the shell owns the message.
  const root = new URL("../js/", import.meta.url).pathname;
  const jsFiles = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir)) {
      const p = `${dir}/${f}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".js")) jsFiles.push(p);
    }
  };
  walk(root);
  const others = jsFiles.filter((f) => !f.endsWith("/main.js") && /SAVE RECOVERED/.test(readFileSync(f, "utf8")));
  assert.deepEqual(others, [], "no other module surfaces the recovery toast");
});

test("shell wiring: main menu says recovered-from-backup, not reset, when the backup was used", () => {
  const screens = readFileSync(new URL("../js/ui/screens.js", import.meta.url), "utf8");
  assert.ok(screens.includes("recoveredFromBackup"), "the menu line reads the backup flag");
  assert.ok(screens.includes("Your save was recovered from backup."), "backup restores say recovered");
  assert.ok(screens.includes("Your save data was unreadable and has been reset."), "both-copies-bad still says reset");
});
