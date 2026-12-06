/*
 * Comfort pack (Evolution Round 3, Slice R3-2) — decoupled flash/shake
 * controls, a reduced-motion override, and touch haptics.
 *
 * Design rules (see EVOLUTION_PLAN_R3.md):
 *  - This module is pure data + decisions: no DOM, no imports, so the
 *    save migrator, the shell and the tests all share one definition of
 *    what a legal comfort block is and what each setting means. Values
 *    are clamped to closed sets — a hand-edited or future save can never
 *    smuggle in a bogus reduced-motion mode or a flashing value.
 *  - Flashing effects and screen shake are independent toggles. Each one
 *    follows the OS reduced-motion preference ONLY until the player
 *    chooses it explicitly in Settings (the `chosen` flag, mirroring the
 *    shakeChosen pattern the shell already used for shake): with no
 *    explicit choice and an OS reduced-motion preference, the effect
 *    defaults OFF; an explicit choice (ON or OFF) is always respected.
 *  - Reduced motion itself is an override, not just an OS read: AUTO
 *    defers to the OS query, ON forces reduced motion, OFF forces full
 *    effects. The saved setting is never rewritten, so returning to
 *    AUTO restores the OS behaviour.
 *  - Haptics are shell-owned: the simulation never vibrates. A single
 *    guarded helper is the only `navigator.vibrate` call site in the
 *    game (see the source guard in tests/comfort.test.mjs); the shell
 *    maps scene SFX names to patterns as they drain, so damage, death,
 *    checkpoint and boss-phase events all get a pulse with zero sim
 *    contact. Touch devices only, and only while the setting is ON.
 */

export const REDUCED_MOTION_MODES = ["auto", "on", "off"];

export function defaultComfort() {
  return { flashing: true, reducedMotion: "auto", haptics: true };
}

/** Normalises any raw value into a legal comfort block. */
export function sanitizeComfort(raw) {
  const d = defaultComfort();
  if (!raw || typeof raw !== "object") return d;
  return {
    // Mirrors the screenShake migrate rule (`!== false`): an explicit
    // false is kept, anything else (missing, junk) means ON.
    flashing: raw.flashing !== false,
    reducedMotion: REDUCED_MOTION_MODES.includes(raw.reducedMotion) ? raw.reducedMotion : d.reducedMotion,
    haptics: raw.haptics !== false,
  };
}

/**
 * Reduced motion actually in force: the override wins outright; AUTO
 * defers to the OS `prefers-reduced-motion` query the shell passes in.
 */
export function effectiveReducedMotion(osReduced, mode) {
  if (mode === "on") return true;
  if (mode === "off") return false;
  return !!osReduced;
}

/**
 * One comfort toggle actually in force (screen shake and flashing
 * effects both use this). With an OS reduced-motion preference in
 * force, the toggle defaults OFF until the player picks it explicitly
 * (`chosen`); an explicit choice — ON or OFF — is always respected,
 * and without any reduced-motion pressure the saved value stands.
 */
export function effectiveToggle({ reduced, chosen, saved }) {
  if (chosen || !reduced) return !!saved;
  return false;
}

/**
 * Haptic pattern for a scene SFX name, or null when the sound carries
 * no pulse. Boss phase change is two 40 ms pulses with a 60 ms gap.
 */
export const HAPTIC_PATTERNS = {
  hurt: 30,
  death: 80,
  checkpoint: 15,
  bossPhase: [40, 60, 40],
};

export function hapticFor(sfxName) {
  return Object.prototype.hasOwnProperty.call(HAPTIC_PATTERNS, sfxName) ? HAPTIC_PATTERNS[sfxName] : null;
}

/**
 * The only vibration call in the game. Returns true only when a pulse
 * was actually requested: the setting must be ON, the device must be a
 * touch device, and `navigator.vibrate` must exist. A throwing
 * vibrate implementation is swallowed — haptics must never break play.
 */
export function tryVibrate(nav, { enabled, isTouch }, pattern) {
  if (!enabled || !isTouch || !nav || typeof nav.vibrate !== "function") return false;
  try {
    nav.vibrate(pattern);
    return true;
  } catch {
    return false;
  }
}
