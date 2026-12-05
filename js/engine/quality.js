/*
 * Adaptive graphics quality.
 *
 * The shell measures FPS once a second; this controller turns that stream
 * into conservative quality steps so a weak device sheds effects (scanlines,
 * distortion, particles) instead of dropping into slow motion.
 *
 * Rules (all thresholds in ADAPTIVE_QUALITY):
 *  - Sustained FPS below `downFps` for `downAfterSec` steps quality down one
 *    level at a time, never below "low".
 *  - Sustained FPS above `upFps` for `upAfterSec` may step quality back up,
 *    one level per check window, never above the player's chosen setting.
 *  - FPS between the two thresholds is a dead band: both timers reset, so
 *    borderline performance causes no oscillation.
 *  - After any change, `cooldownSec` must elapse before the next one.
 *  - `setUserQuality()` records an explicit Settings choice: it becomes the
 *    level and the cap, and auto-adjustment is disabled for the rest of the
 *    session — the player's explicit choice always wins.
 *
 * Pure logic, no DOM: the shell feeds it FPS samples, Node tests drive it
 * directly.
 */

export const QUALITY_ORDER = ["low", "medium", "high"];

export const ADAPTIVE_QUALITY = {
  downFps: 45, // average FPS below this counts as "struggling"
  upFps: 57, // average FPS above this counts as "comfortably fast"
  downAfterSec: 3, // struggling this long -> step down
  upAfterSec: 12, // fast this long -> may step up (deliberately slower)
  cooldownSec: 5, // minimum gap between any two adjustments
};

const idx = (q) => Math.max(0, QUALITY_ORDER.indexOf(q));

export class AdaptiveQuality {
  constructor(userQuality = "high", config = ADAPTIVE_QUALITY) {
    this.cfg = config;
    this.cap = QUALITY_ORDER[idx(userQuality)]; // never adjust above this
    this.level = this.cap; // current effective quality
    this.auto = true; // disabled for the session by an explicit user choice
    this.lowTime = 0; // seconds spent continuously below downFps
    this.highTime = 0; // seconds spent continuously above upFps
    this.cooldown = 0; // seconds until another adjustment is allowed
  }

  /** The player picked a quality in Settings: honour it and stop adapting. */
  setUserQuality(q) {
    this.cap = QUALITY_ORDER[idx(q)];
    this.level = this.cap;
    this.auto = false;
    this.lowTime = 0;
    this.highTime = 0;
    this.cooldown = 0;
  }

  /**
   * Feed one FPS measurement covering `dtSec` seconds.
   * Returns the new quality level if it changed, otherwise null.
   */
  sample(fps, dtSec) {
    if (!this.auto || !(dtSec > 0)) return null;
    this.cooldown = Math.max(0, this.cooldown - dtSec);
    if (fps < this.cfg.downFps) {
      this.lowTime += dtSec;
      this.highTime = 0;
    } else if (fps > this.cfg.upFps) {
      this.highTime += dtSec;
      this.lowTime = 0;
    } else {
      this.lowTime = 0;
      this.highTime = 0;
    }
    if (this.cooldown > 0) return null;
    const i = idx(this.level);
    if (this.lowTime >= this.cfg.downAfterSec && i > 0) {
      this.level = QUALITY_ORDER[i - 1];
      this.lowTime = 0;
      this.cooldown = this.cfg.cooldownSec;
      return this.level;
    }
    if (this.highTime >= this.cfg.upAfterSec && i < idx(this.cap)) {
      this.level = QUALITY_ORDER[i + 1];
      this.highTime = 0;
      this.cooldown = this.cfg.cooldownSec;
      return this.level;
    }
    return null;
  }
}
