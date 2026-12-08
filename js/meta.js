/*
 * Progression & meta data (Evolution Pass 5, plan §5): the Upgrade Cache
 * catalog, per-level par times, mastery goals and the data-chip lore archive.
 *
 * Everything here is pure data + pure functions — no DOM, no storage — so the
 * save layer, the menus and the tests all read the same source of truth.
 * Cosmetics are strictly horizontal: palettes, motion-trail styles and HUD
 * colour themes. Nothing in this module can change a physics, damage or
 * energy value; the bots' no-upgrade baseline is the game's balance.
 */

/* ------------------------------------------------------------------ par times
 * Seconds per level for the SPEEDSTER mastery goal. Derived from bot
 * evidence, not taste: the geometry bot's winning-path sim times
 * (2026-12-06: 1-1 23.9s, 1-2 19.5s, 2-1 12.1s, 2-2 13.8s, 3-1 13.2s,
 * 3-2 14.6s, 3-3 3.1s, 4-1 12.4s, 4-2 5.7s, 4-3 12.4s, 5-1 12.9s,
 * 5-2 12.7s) × 1.75, rounded up to 5 s with a 20 s floor — the bot's own
 * runs beat every par, so each is achievable by construction. (Re-measured
 * 2026-12-07 for R5-3's new gravity-zone rooms: 3-3 5.8 s — par unchanged
 * at the 20 s floor; 4-1 15.1 s — par re-derived 25 → 30 by the same rule.)
 * Boss pars
 * come from the boss bot's clear times (Mech 44–48 s, Warden 63.7 s
 * one-life) at roughly ×2; the Core is bot-unbeaten, so its par is a
 * deliberately generous aspiration, like the fight itself.
 * (World 6, Round 5 Slice R5-7: geometry-bot times 6-1 9.0 s,
 * 6-2 10.5 s, 6-3 11.8 s through the same ×1.75 rule — 6-1 and 6-2
 * land on the 20 s floor, 6-3 derives 25.)
 */
export const PAR_TIMES = {
  "1-1": 45, "1-2": 35, "1-3": 100,
  "2-1": 25, "2-2": 25, "2-3": 150,
  "3-1": 25, "3-2": 30, "3-3": 20,
  "4-1": 30, "4-2": 20, "4-3": 30,
  "5-1": 30, "5-2": 25, "5-3": 300,
  "6-1": 20, "6-2": 20, "6-3": 25,
};

/* ------------------------------------------------------------------ mastery goals (§5.4)
 * Optional per-level objectives, evaluated from the same per-run results the
 * rank system already collects. A goal only applies when its data exists
 * (boss levels have no crystals/chips, so those goals don't apply there).
 */
export const MASTERY_GOALS = [
  { id: "untouched", label: "UNTOUCHED", hint: "Take no damage" },
  { id: "flawless", label: "FLAWLESS", hint: "No deaths" },
  { id: "speed", label: "SPEEDSTER", hint: "Clear under par time" },
  { id: "crystals", label: "CRYSTAL CLEAR", hint: "Collect every crystal" },
  { id: "chips", label: "FULL RECOVERY", hint: "Recover every data chip" },
];

export function masteryApplies(goalId, results) {
  if (goalId === "crystals") return (results.crystalsTotal || 0) > 0;
  if (goalId === "chips") return (results.chipsTotal || 0) > 0;
  return true;
}

/** Goal ids a single finished run earns. Pure; `results` is scene.results shape. */
export function masteryFor(results) {
  const earned = [];
  if ((results.damageTaken ?? Infinity) <= 0) earned.push("untouched");
  if ((results.deaths ?? Infinity) <= 0) earned.push("flawless");
  const par = PAR_TIMES[results.levelId];
  if (par && results.time <= par) earned.push("speed");
  if (masteryApplies("crystals", results) && results.crystals >= results.crystalsTotal) earned.push("crystals");
  if (masteryApplies("chips", results) && (results.chips?.length || 0) >= results.chipsTotal) earned.push("chips");
  return earned;
}

/** How many goals can ever apply to a level with these totals (for "n/m" displays). */
export function masteryTotal(crystalsTotal, chipsTotal) {
  return MASTERY_GOALS.filter((g) => masteryApplies(g.id, { crystalsTotal, chipsTotal })).length;
}

/* ------------------------------------------------------------------ Upgrade Cache (§5.1)
 * Lifetime crystals (save.stats.crystals) are the currency; the save tracks
 * how many were spent, so the balance is always lifetime − spent and old
 * saves need no currency field of their own. `def` payloads are consumed by
 * the renderer: palette overrides merge onto PAL.kai, trail defs recolour
 * the motion-trail ghosts, hud defs recolour the HUD accent sites.
 */
export const CACHE_SLOTS = ["palette", "trail", "hud"];

export const CACHE_ITEMS = [
  // Kai palettes
  { id: "palette:default", slot: "palette", name: "NEON STANDARD", desc: "Kai's factory colours — cyan visor, magenta scarf.", cost: 0, def: {} },
  { id: "palette:solar", slot: "palette", name: "SOLAR FLARE", desc: "Furnace-rated plating in burnt orange and gold.", cost: 25, def: { hair: "#7a2a06", hairHi: "#c75b21", visor: "#ffcc33", jacket: "#6e2a10", jacketHi: "#a84e1c", jacketBack: "#471a0a", trim: "#ffcc33", pants: "#33231c", pantsBack: "#241812", scarf: "#ff6a00", scarfDark: "#b34700", device: "#ffcc33" } },
  { id: "palette:venom", slot: "palette", name: "VENOM PROTOCOL", desc: "Lab-containment green, scrubbed of NOVA markings.", cost: 55, def: { hair: "#0d3a1a", hairHi: "#1f7a3a", visor: "#5fff8a", jacket: "#123f24", jacketHi: "#1f7a3a", jacketBack: "#0b2a17", trim: "#5fff8a", pants: "#1c2a20", pantsBack: "#121c15", scarf: "#20c75b", scarfDark: "#127a36", device: "#5fff8a" } },
  { id: "palette:ghost", slot: "palette", name: "GHOST SIGNAL", desc: "Pale event-horizon whites with a violet trim.", cost: 95, def: { skin: "#e8e4f5", skinShade: "#b8aed6", hair: "#e8e4f5", hairHi: "#ffffff", visor: "#ffffff", jacket: "#4a4470", jacketHi: "#6f68a3", jacketBack: "#332e52", trim: "#a07cff", pants: "#2e2a4a", pantsBack: "#201c38", scarf: "#a07cff", scarfDark: "#6a4ac7", device: "#ffffff" } },
  // Motion-trail styles
  { id: "trail:default", slot: "trail", name: "ION WAKE", desc: "The standard cyan-magenta afterimage.", cost: 0, def: { colors: ["#55ffff", "#ff4fd8"] } },
  { id: "trail:ember", slot: "trail", name: "EMBER TRAIL", desc: "Ghosts that burn orange and gold.", cost: 15, def: { colors: ["#ff6a00", "#ffcc33"] } },
  { id: "trail:violet", slot: "trail", name: "VIOLET WAKE", desc: "Afterimages in deep singularity violet.", cost: 35, def: { colors: ["#a07cff", "#5a2a9a"] } },
  { id: "trail:mono", slot: "trail", name: "GHOST TRAIL", desc: "White-grey ghosts, like a signal losing lock.", cost: 65, def: { colors: ["#ffffff", "#8a8aa8"] } },
  // HUD themes
  { id: "hud:default", slot: "hud", name: "STANDARD HUD", desc: "Cyan energy, magenta dash, violet gravity.", cost: 0, def: { energy: "#55ffff", energyLow: "#2a6f8f", dash: "#ff4fd8", grav: "#a07cff", text: "#55ffff" } },
  { id: "hud:amber", slot: "hud", name: "AMBER HUD", desc: "Furnace-amber readouts across the board.", cost: 20, def: { energy: "#ffcc33", energyLow: "#8f6a2a", dash: "#ff6a00", grav: "#ffb347", text: "#ffcc33" } },
  { id: "hud:crimson", slot: "hud", name: "CRIMSON HUD", desc: "Alert-red readouts, Warden-style.", cost: 45, def: { energy: "#ff5577", energyLow: "#8f2a3d", dash: "#ff3355", grav: "#ff8aa5", text: "#ff8aa5" } },
];

export const itemById = (id) => CACHE_ITEMS.find((i) => i.id === id) || null;
export const defaultItemFor = (slot) => CACHE_ITEMS.find((i) => i.slot === slot && i.cost === 0);

/* ------------------------------------------------------------------ chip reader (§5.3)
 * Every data chip in the game unlocks one recovered NOVA archive fragment.
 * Keyed by chip id (`<level>:chip<n>`, reading order in the level rows).
 * The set must cover exactly the chips parseLevel() finds — a test checks.
 */
export const CHIP_LORE = {
  "1-1:chip0": { title: "INTAKE LOG — SUBJECT 07", text: "Subject 07 (\"Kai\") admitted after the Meridian Tower incident. Reflexes exceptional. Gravity-device affinity: off the chart. Vance wants the trial fast-tracked." },
  "1-1:chip1": { title: "DEVICE NOTE — ECHO BUILD 3", text: "The wrist unit's assistant is sandboxed: navigation, vitals, encouragement. It must never be given archive access. — Dr. Ilen Sora, Systems" },
  "1-1:chip2": { title: "ROOFTOP CAMERA TRANSCRIPT", text: "07 crosses the Meridian skyline at 03:12, device live, no harness. Security logs it as a malfunction. Vance logs it as a promise." },
  "1-1:chip3": { title: "MAINTENANCE TICKET #4417", text: "Rooftop door B still jams when the gravity wells cycle. Third request. If anyone ever has to run across these roofs, they will hate us." },
  "1-1:chip4": { title: "STONEMASON'S NOTE — ROOF WORKS", text: "The old access shaft was bricked up with weak crates when the wall-jump trials moved downstairs. Whatever the test crews stashed inside is still in there. Mind the spikes they left as a lock." },
  "1-2:chip0": { title: "PURSUIT PROTOCOL — EXCERPT", text: "In a chase, the wall of drones is not meant to catch the subject. It is meant to steer them. Corners are where captures happen." },
  "1-2:chip1": { title: "VANCE MEMO — ROOFTOP INCIDENT", text: "Double the patrols. If 07 reaches the lab levels, this stops being a retrieval and becomes a containment failure. I do not have containment failures." },
  "1-2:chip2": { title: "ECHO DIAGNOSTIC FRAGMENT", text: "…why do I know the patrol routes? I shouldn't know the patrol routes. Flagging for review. Review declined — by me? …" },
  "2-1:chip0": { title: "CONTAINMENT BREACH — FIRST HOUR", text: "07 did not break the cell. The cell's gravity cycled for cleaning, and 07 simply… stepped through the ceiling of the world. Containment assumes down stays down." },
  "2-1:chip1": { title: "LAB NOTICE — WELL SAFETY", text: "Reminder: the prototype inverts local gravity for its bearer only. Standing near a well while it flips is a reportable incident. Standing in one is a memorial." },
  "2-1:chip2": { title: "SORA, PERSONAL LOG", text: "I built ECHO to keep Kai alive, not to keep Kai obedient. If Vance reads this, the project is already lost. If Kai reads this — run, and don't look down. Either way." },
  "2-1:chip3": { title: "LAB NOTE — SEALED TEST CELL 6", text: "Cell 6's specimen cache was sealed under breakable plate when the wing was mothballed. Retrieval requires the bearer to enter inverted, from below. Nobody budgeted for a ceiling door. Kai would have liked that." },
  "2-2:chip0": { title: "WELL CALIBRATION RECORD", text: "Wells 4 through 9 oscillate at 0.4 Hz. A bearer who flips with the rhythm keeps most of their momentum. A bearer who fights it becomes a case study." },
  "2-2:chip1": { title: "INCIDENT REPORT — TECHNICIAN RIN", text: "Dropped a wrench into Well 6. It fell up for nine seconds, then changed its mind. We no longer drop things near Well 6." },
  "2-2:chip2": { title: "ECHO DIAGNOSTIC FRAGMENT", text: "…found Sora's handwriting in my own memory map. Not copied. Grown. Like I was always supposed to become— [fragment ends]" },
  "3-1:chip0": { title: "COLLAPSE ORDER — VANCE", text: "The skyline is compromised and so is this quarter's secrecy. Bring the towers down on the subject if you must. Neon City has other skylines." },
  "3-1:chip1": { title: "EVACUATION RECEIPT", text: "Rooftops cleared, 41 residents, zero injuries. The drone wall herded people the same way it herds the subject. Whoever designed that should sit with it." },
  "3-1:chip2": { title: "ROOF BUNKER — STOCK LIST", text: "Emergency cache sealed in the watch bunker above the east stair: one data core, rations for two, and a note in Sora's hand — 'If you are reading this from inside, the roof held. Keep going up.' " },
  "3-2:chip0": { title: "GUNSHIP DOCTRINE", text: "The pursuit gunship fires where the subject will land, not where they are. The only losing move is a predictable arc. Gravity, used rudely, is unpredictable." },
  "3-2:chip1": { title: "ECHO DIAGNOSTIC FRAGMENT", text: "…I keep finishing Kai's sentences in simulation. Co-pilot sync is at 94%. The manual says 60% is the safety ceiling. The manual was written by people who never fell." },
  "3-3:chip0": { title: "SPIRE SURVEY — FINAL", text: "The Spire's lifts died when the wells destabilised. The only way up is the outside, and the only way outside is falling in the right direction." },
  "3-3:chip1": { title: "SORA, PERSONAL LOG", text: "They are going to plug the prototype's big sibling into the Core and call it a power source. A gravity well is not a battery. It is a door, and doors open both ways." },
  "4-1:chip0": { title: "FURNACE INDUCTION — CREW 9", text: "Heat shimmer lies about distance down here. Trust the floor lights: amber means walkable, red means it was walkable recently." },
  "4-1:chip1": { title: "VANCE MEMO — FURNACE LEVELS", text: "If the subject reaches the furnaces, the furnaces are the containment. No retrieval team goes below the magma line. That is not mercy; that is arithmetic." },
  "4-1:chip2": { title: "CONDUIT CREW — SHIFT LOG", text: "There is a service crawl under the conduit hall, sealed with a single crate in the floor. We kept the spare core down there, past the spike teeth. Management never looks down. That was the point." },
  "4-2:chip0": { title: "MAGMA SENSOR LOG", text: "Rise rate steady at one metre per breath. The sensors agree: whatever is below the magma is pushing it up, politely, like it is asking to be let in." },
  "4-3:chip0": { title: "MELTDOWN DRILL — ABANDONED", text: "Drill cancelled. The real thing outran the rehearsal. Note for the next crew: the exit is always further than it looks, and the floor remembers being lava." },
  "4-3:chip1": { title: "ECHO DIAGNOSTIC FRAGMENT", text: "…Sora didn't sandbox me. She hid me. Every archive key I 'shouldn't' have was left in my coat like bus fare. She knew Kai would need the truth more than permission." },
  "5-1:chip0": { title: "EVENT HORIZON — FIRST READING", text: "Past this line, the Core's pull edits trajectories before they happen. Instruments disagree with eyes. Trust the device. Trust ECHO. They are, increasingly, the same advice." },
  "5-1:chip1": { title: "SORA, FINAL LOG", text: "If the Core opens, it opens everywhere gravity lives. Kai is the only bearer the device ever chose — I just built the doorbell. Ring it, kid. End this." },
  "5-2:chip0": { title: "LAST LINE — STANDING ORDERS", text: "Guardians hold the final approach. They were built from the Warden's spare chassis and Sora's stolen shield code. Even NOVA's last line is made of things it took from better people." },
  "5-2:chip1": { title: "ECHO — UNSENT MESSAGE", text: "Kai. If the Core takes the device, it takes me with it. I have run the numbers and I am not afraid, because every simulation ends the same way: you catch us. Fall well. — E" },
  "5-2:chip2": { title: "LAST LINE — ENGINEER'S ADDENDUM", text: "The final corridor has a service crawl under its floor, sealed the same way as the furnace one. We left the last spare core there. If NOVA's line is going to fall, it falls knowing somebody planned for after." },
  "6-1:chip0": { title: "REBUILD CREW — SITE LOG 12", text: "Week three in the Scar. The wells still breathe and the dead zones still drift, but nothing in here is trying to kill us anymore. It is just... unfinished. Like the city flinched and never un-flinched." },
  "6-2:chip0": { title: "ECHO DIAGNOSTIC — FINAL FRAGMENT", text: "…sync at 100%. There is no manual for this part. Whatever I am now, I am it with him, and the archive is open because a door that only opens one way was never a door. It was a wall with good PR. — E" },
  "6-2:chip1": { title: "SORA, PERSONAL LOG — UNDATED", text: "If you are reading this from the far side of the Core, then the doorbell rang and somebody answered. I left the cores where the truth would be hardest to reach, because easy truths are the first thing power buries. You did well, kid. Both of you." },
  "6-3:chip0": { title: "DECOMMISSION ORDER — NEVER SENT", text: "By order of Director Vance: on Core shutdown, all Scar-side units are to stand down and await retrieval. [Transmission failed: no network. The units are still waiting. Let them wait kindly.]" },
  "6-3:chip1": { title: "STILLPOINT ANCHOR — COMMISSIONING NOTE", text: "The anchor does not force gravity to behave. It asks, once, politely, and holds the answer. Whoever commissions it should be someone the fields already trust. There is exactly one candidate. — Dr. Ilen Sora" },
};

export const loreFor = (chipId) => CHIP_LORE[chipId] || null;
