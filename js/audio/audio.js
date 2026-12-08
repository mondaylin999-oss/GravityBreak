/*
 * Web Audio engine: every sound effect and music track is synthesized at runtime (no audio files).
 * Nothing is created until unlock() is called from a user gesture, so the browser never blocks
 * autoplay and the game is silent until the player interacts.
 */

const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

// SFX recipes: osc type, start/end frequency, duration, volume, optional noise mix / second tone.
const SFX = {
  jump: { type: "square", f0: 300, f1: 620, dur: 0.09, vol: 0.18 },
  doubleJump: { type: "square", f0: 500, f1: 980, dur: 0.12, vol: 0.18, f2: 1200 },
  wallJump: { type: "square", f0: 260, f1: 700, dur: 0.1, vol: 0.18 },
  land: { type: "triangle", f0: 140, f1: 60, dur: 0.08, vol: 0.25, noise: 0.3 },
  dash: { type: "sawtooth", f0: 900, f1: 200, dur: 0.16, vol: 0.14, noise: 0.5 },
  slide: { noiseOnly: true, dur: 0.22, vol: 0.12, filter: 1800 },
  wallRun: { type: "square", f0: 200, f1: 420, dur: 0.12, vol: 0.1 },
  grab: { type: "triangle", f0: 500, f1: 380, dur: 0.05, vol: 0.2 },
  climb: { type: "triangle", f0: 380, f1: 600, dur: 0.08, vol: 0.18 },
  gravity: { type: "sine", f0: 180, f1: 900, dur: 0.22, vol: 0.25, f2: 450 },
  flipReady: { type: "sine", f0: 660, f1: 990, dur: 0.07, vol: 0.1 },
  deny: { type: "square", f0: 160, f1: 120, dur: 0.1, vol: 0.12 },
  melee: { noiseOnly: true, dur: 0.08, vol: 0.18, filter: 4200 },
  comboFinisher: { type: "square", f0: 180, f1: 70, dur: 0.18, vol: 0.25, noise: 0.5 },
  shot: { type: "sawtooth", f0: 1200, f1: 400, dur: 0.12, vol: 0.13 },
  chargedShot: { type: "sawtooth", f0: 300, f1: 1800, dur: 0.25, vol: 0.2, f2: 2400 },
  hit: { type: "square", f0: 220, f1: 90, dur: 0.08, vol: 0.22, noise: 0.4 },
  clang: { type: "square", f0: 1400, f1: 1300, dur: 0.07, vol: 0.12, f2: 2100 },
  deflect: { type: "triangle", f0: 1600, f1: 900, dur: 0.08, vol: 0.15 },
  explode: { noiseOnly: true, dur: 0.4, vol: 0.32, filter: 900, sweep: 120 },
  hurt: { type: "sawtooth", f0: 420, f1: 120, dur: 0.2, vol: 0.22 },
  death: { type: "sawtooth", f0: 500, f1: 40, dur: 0.8, vol: 0.25, noise: 0.3 },
  crystal: { type: "sine", f0: 1320, f1: 1760, dur: 0.08, vol: 0.14, f2: 2640 },
  chip: { arp: [72, 76, 79, 84], step: 0.06, type: "square", vol: 0.12 },
  upgrade: { arp: [60, 64, 67, 72, 76, 79, 84], step: 0.07, type: "square", vol: 0.14 },
  checkpoint: { arp: [67, 71, 74], step: 0.08, type: "triangle", vol: 0.18 },
  levelComplete: { arp: [60, 64, 67, 72, 67, 72, 76], step: 0.1, type: "square", vol: 0.14 },
  victory: { arp: [72, 71, 72, 76, 79, 84], step: 0.12, type: "square", vol: 0.14 },
  respawn: { type: "sine", f0: 200, f1: 800, dur: 0.3, vol: 0.18 },
  warp: { type: "sine", f0: 900, f1: 300, dur: 0.18, vol: 0.15 },
  fall: { type: "triangle", f0: 700, f1: 120, dur: 0.35, vol: 0.15 },
  break: { noiseOnly: true, dur: 0.2, vol: 0.28, filter: 2200, sweep: 500 },
  crash: { noiseOnly: true, dur: 0.22, vol: 0.18, filter: 1200, sweep: 300 },
  enemyShot: { type: "square", f0: 900, f1: 500, dur: 0.08, vol: 0.1 },
  droneDive: { type: "sawtooth", f0: 300, f1: 900, dur: 0.2, vol: 0.08 },
  pounce: { type: "square", f0: 180, f1: 360, dur: 0.12, vol: 0.12 },
  charge: { type: "sine", f0: 200, f1: 700, dur: 0.6, vol: 0.12 },
  pulse: { type: "sine", f0: 900, f1: 120, dur: 0.35, vol: 0.2 },
  zap: { noiseOnly: true, dur: 0.15, vol: 0.18, filter: 6000 },
  gun: { noiseOnly: true, dur: 0.05, vol: 0.14, filter: 3000 },
  lockOn: { arp: [84, 84, 84], step: 0.09, type: "square", vol: 0.08 },
  alarm: { arp: [76, 72, 76, 72], step: 0.1, type: "square", vol: 0.1 },
  laser: { type: "sawtooth", f0: 1800, f1: 1500, dur: 0.9, vol: 0.09 },
  slam: { type: "triangle", f0: 120, f1: 30, dur: 0.35, vol: 0.4, noise: 0.5 },
  mechStep: { type: "triangle", f0: 90, f1: 50, dur: 0.06, vol: 0.15 },
  mechJump: { type: "sawtooth", f0: 120, f1: 300, dur: 0.3, vol: 0.12 },
  bossHit: { type: "square", f0: 300, f1: 120, dur: 0.1, vol: 0.22, noise: 0.3 },
  bossPhase: { type: "sawtooth", f0: 120, f1: 60, dur: 0.7, vol: 0.25, f2: 90 },
  bossRoar: { type: "sawtooth", f0: 95, f1: 42, dur: 0.8, vol: 0.3, noise: 0.6, f2: 58 },
  bossDeath: { type: "sawtooth", f0: 400, f1: 30, dur: 2.0, vol: 0.3, noise: 0.5 },
  // Evolution Pass 9 (§8.4): the low-HP heartbeat — a lub-dub pair of
  // low sine thumps (the `beats` offsets), paced by the scene at ~1.05 s
  // while the player is at 1 HP, matching the vignette's pulse.
  heartbeat: { type: "sine", f0: 64, f1: 36, dur: 0.14, vol: 0.42, beats: [0, 0.26] },
  teleport: { type: "sine", f0: 1500, f1: 300, dur: 0.25, vol: 0.14 },
  orb: { type: "sine", f0: 600, f1: 300, dur: 0.15, vol: 0.14 },
  tick: { type: "square", f0: 1800, f1: 1800, dur: 0.02, vol: 0.05 },
  shieldUp: { type: "sine", f0: 300, f1: 1200, dur: 0.4, vol: 0.15 },
  grapple: { type: "square", f0: 1000, f1: 1600, dur: 0.06, vol: 0.12 },
  release: { type: "triangle", f0: 800, f1: 500, dur: 0.06, vol: 0.1 },
  uiMove: { type: "square", f0: 880, f1: 880, dur: 0.03, vol: 0.07 },
  uiSelect: { type: "square", f0: 660, f1: 1320, dur: 0.08, vol: 0.1 },
  uiBack: { type: "square", f0: 660, f1: 330, dur: 0.08, vol: 0.1 },
  text: { type: "square", f0: 1100, f1: 1100, dur: 0.015, vol: 0.04 },
  uiHover: { type: "triangle", f0: 1250, f1: 1400, dur: 0.025, vol: 0.05 },
  uiClick: { type: "square", f0: 520, f1: 1040, dur: 0.06, vol: 0.09, f2: 1560 },
  step: { type: "triangle", f0: 130, f1: 70, dur: 0.045, vol: 0.09, noise: 0.5 },
  stepMetal: { type: "square", f0: 260, f1: 180, dur: 0.03, vol: 0.05, noise: 0.4 },
  wallSlide: { noiseOnly: true, dur: 0.11, vol: 0.06, filter: 3200, sweep: 1800 },
  rotor: { noiseOnly: true, dur: 0.06, vol: 0.07, filter: 420, sweep: 180 },
  levelStart: { arp: [55, 62, 67, 74, 79], step: 0.07, type: "square", vol: 0.12 },
  bossIntro: { arp: [40, 40, 43, 46, 52], step: 0.16, type: "sawtooth", vol: 0.16 },
  worldIntro: { type: "sine", f0: 120, f1: 1400, dur: 0.6, vol: 0.14, noise: 0.25 },
};

// Per-character dialogue voices (synthesized syllable blips).
const VOICES = {
  ECHO: { type: "sine", pitch: 880, jitter: 0.25, bend: 1.15, dur: 0.05, vol: 0.09 },
  KAI: { type: "square", pitch: 330, jitter: 0.2, bend: 0.92, dur: 0.045, vol: 0.06 },
  "DIRECTOR VANCE": { type: "sawtooth", pitch: 150, jitter: 0.12, bend: 0.85, dur: 0.06, vol: 0.07 },
  "GRAVITY WARDEN": { type: "sawtooth", pitch: 95, jitter: 0.05, bend: 1, dur: 0.07, vol: 0.08, noise: 0.4 },
  "SINGULARITY CORE": { type: "sine", pitch: 70, jitter: 0.08, bend: 1.4, dur: 0.09, vol: 0.12, noise: 0.5 },
  default: { type: "triangle", pitch: 500, jitter: 0.2, bend: 1, dur: 0.045, vol: 0.06 },
};

// Music: tempo, root note, chord progression (semitone offsets), arpeggio pattern, drum pattern.
// d: K = kick, S = snare, h = hat, . = rest (16 steps per bar)
const TRACKS = {
  menu: { bpm: 96, root: 45, prog: [[0, 3, 7], [-4, 0, 3], [-2, 2, 5], [-5, -2, 2]], arp: [0, 1, 2, 1, 2, 1, 0, 2], drums: "K.......S.......", lead: 0.05, wave: "triangle" },
  city: { bpm: 124, root: 45, prog: [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], arp: [0, 2, 1, 2, 0, 2, 1, 2], drums: "K.h.S.h.K.hKS.h.", lead: 0.06, wave: "square" },
  lab: { bpm: 112, root: 43, prog: [[0, 3, 7], [1, 5, 8], [-2, 2, 5], [0, 3, 7]], arp: [0, 1, 2, 3, 2, 1, 0, 1], drums: "K...h...S...h.h.", lead: 0.05, wave: "triangle" },
  collapse: { bpm: 140, root: 40, prog: [[0, 3, 7], [0, 3, 8], [-2, 2, 5], [-4, 0, 3]], arp: [0, 2, 0, 1, 0, 2, 1, 2], drums: "K.hKS.h.K.hKS.hh", lead: 0.06, wave: "sawtooth" },
  inferno: { bpm: 132, root: 38, prog: [[0, 3, 6], [0, 3, 7], [-1, 3, 6], [-3, 0, 4]], arp: [0, 0, 1, 2, 0, 0, 2, 1], drums: "K.KhS.h.K.KhS.hS", lead: 0.05, wave: "sawtooth" },
  core: { bpm: 104, root: 41, prog: [[0, 4, 7], [-1, 3, 6], [-3, 0, 4], [-5, -1, 2]], arp: [0, 1, 2, 3, 2, 3, 1, 2], drums: "K.....h.S.....h.", lead: 0.06, wave: "triangle" },
  boss: { bpm: 150, root: 40, prog: [[0, 3, 7], [1, 4, 8], [0, 3, 7], [-1, 2, 6]], arp: [0, 2, 1, 2, 0, 2, 1, 3], drums: "KhKhShKhKhKhShSh", lead: 0.06, wave: "square" },
  endless: { bpm: 136, root: 45, prog: [[0, 3, 7], [3, 7, 10], [-2, 2, 5], [-4, 0, 3]], arp: [0, 1, 2, 1, 0, 2, 1, 2], drums: "K.hKS.hhK.hKS.hS", lead: 0.06, wave: "square" },
  victory: { bpm: 100, root: 48, prog: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [0, 4, 7]], arp: [0, 1, 2, 1, 2, 1, 0, 1], drums: "K.......S.......", lead: 0.06, wave: "triangle" },
  scar: { bpm: 92, root: 48, prog: [[0, 4, 7], [5, 9, 12], [-2, 2, 7], [0, 4, 7]], arp: [0, 1, 2, 1, 0, 2, 1, 2], drums: "K.......S.......", lead: 0.05, wave: "triangle" },
};

export class AudioSystem {
  constructor() {
    this.ctx = null;
    this.settings = { master: 0.8, music: 0.6, sfx: 0.8, muted: false };
    this.track = null;
    this.wanted = null;
    this.step = 0;
    this.nextTime = 0;
    this.timer = null;
    this.lastPlay = {};
    // Evolution Pass 9 (§8.5): music intensity layer — an extra
    // percussion voice routed through its own gain node, crossfaded by
    // setIntensity(). Stored pre-unlock like `wanted`, applied on unlock.
    this.intensity = 0;
    this.intensityGain = null;
  }

  get unlocked() {
    return !!this.ctx;
  }

  /** Must be called from a user gesture (click / keydown / touch). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const c = this.ctx;
    this.comp = c.createDynamicsCompressor();
    this.master = c.createGain();
    this.musicGain = c.createGain();
    this.sfxGain = c.createGain();
    // §8.5: the intensity layer feeds the music bus through its own
    // gain, so the layer can crossfade without touching the track.
    this.intensityGain = c.createGain();
    this.intensityGain.gain.value = this.intensity * 0.85;
    this.intensityGain.connect(this.musicGain);
    this.musicGain.connect(this.master);
    this.sfxGain.connect(this.master);
    this.master.connect(this.comp);
    this.comp.connect(c.destination);
    const len = c.sampleRate;
    this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.applySettings(this.settings);
    if (this.wanted) this.playMusic(this.wanted, true);
  }

  applySettings(s) {
    this.settings = { ...this.settings, ...s };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.master, t, 0.02);
    this.musicGain.gain.setTargetAtTime(this.settings.music * 0.5, t, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfx, t, 0.02);
  }

  play(name) {
    const r = SFX[name];
    if (!r || !this.ctx || this.settings.muted) return;
    const c = this.ctx;
    const now = c.currentTime;
    // avoid stacking the same sound many times in one frame
    if (this.lastPlay[name] && now - this.lastPlay[name] < 0.03) return;
    this.lastPlay[name] = now;
    if (r.arp) {
      r.arp.forEach((n, i) => this.tone(r.type, NOTE(n), NOTE(n), r.step * 1.4, r.vol, now + i * r.step, this.sfxGain));
      return;
    }
    if (r.beats) {
      // Multi-thump recipes (the §8.4 heartbeat): the same tone struck
      // again at each offset in `beats` (seconds from the first).
      for (const off of r.beats) {
        this.tone(r.type, r.f0, r.f1, r.dur, r.vol, now + off, this.sfxGain);
        if (r.f2) this.tone("sine", r.f2, r.f2 * 0.8, r.dur, r.vol * 0.4, now + off, this.sfxGain);
        if (r.noise) this.noise(now + off, r.dur, r.vol * r.noise, 2000, 300, this.sfxGain);
      }
      return;
    }
    if (r.noiseOnly) {
      this.noise(now, r.dur, r.vol, r.filter, r.sweep, this.sfxGain);
      return;
    }
    this.tone(r.type, r.f0, r.f1, r.dur, r.vol, now, this.sfxGain);
    if (r.f2) this.tone("sine", r.f2, r.f2 * 0.8, r.dur, r.vol * 0.4, now, this.sfxGain);
    if (r.noise) this.noise(now, r.dur, r.vol * r.noise, 2000, 300, this.sfxGain);
  }

  tone(type, f0, f1, dur, vol, t, out) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  noise(t, dur, vol, freq = 2000, sweep = 0, out) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(freq, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(out);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.02);
  }

  /** Dialogue "voice": a short syllable blip whose timbre and pitch depend on who is speaking. */
  voice(who) {
    if (!this.ctx || this.settings.muted) return;
    const v = VOICES[who] || VOICES.default;
    const now = this.ctx.currentTime;
    const f = v.pitch * (1 + (Math.random() - 0.5) * v.jitter);
    this.tone(v.type, f, f * v.bend, v.dur, v.vol, now, this.sfxGain);
    if (v.noise) this.noise(now, v.dur, v.vol * v.noise, 1600, 400, this.sfxGain);
  }

  /* ------------------------------------------------- music intensity (§8.5) */
  /**
   * Set the intensity layer's level (0 = absent, 1 = full). The gain
   * ramps with a ~0.35 s time constant, so state changes crossfade
   * instead of switching. Safe before unlock: the level is stored and
   * applied when the graph is built. Repeated calls at the same level
   * are free (no new ramp is scheduled).
   */
  setIntensity(v) {
    const level = Math.max(0, Math.min(1, v));
    if (level === this.intensity) return;
    this.intensity = level;
    if (this.ctx && this.intensityGain) this.intensityGain.gain.setTargetAtTime(level * 0.85, this.ctx.currentTime, 0.35);
  }

  /* ---------------------------------------------------------------- music sequencer */
  playMusic(name, force = false) {
    this.wanted = name;
    if (!this.ctx) return;
    if (this.track && this.track.name === name && !force) return;
    this.track = { name, ...TRACKS[name] };
    this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.08;
    if (!this.timer) this.timer = setInterval(() => this.schedule(), 25);
  }

  stopMusic() {
    this.wanted = null;
    this.track = null;
    // Actually stop the scheduler: without this the 25 ms interval kept
    // waking ~40x/s for the life of the page, early-returning in schedule().
    // playMusic() recreates the interval on demand (it only creates one
    // when this.timer is null), so start -> stop -> start works cleanly.
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  schedule() {
    if (!this.ctx || !this.track) return;
    const tr = this.track;
    const stepDur = 60 / tr.bpm / 4;
    while (this.nextTime < this.ctx.currentTime + 0.15) {
      this.playStep(tr, this.step, this.nextTime, stepDur);
      this.nextTime += stepDur;
      this.step++;
    }
  }

  playStep(tr, step, t, sd) {
    const out = this.musicGain;
    const bar = Math.floor(step / 16) % tr.prog.length;
    const chord = tr.prog[bar];
    const s = step % 16;
    // bass on 8ths
    if (s % 2 === 0) {
      const n = tr.root - 12 + chord[0] + (s % 8 === 6 ? 12 : 0);
      this.tone("triangle", NOTE(n), NOTE(n) * 0.99, sd * 1.8, 0.22, t, out);
    }
    // arpeggio on 16ths
    const idx = tr.arp[s % tr.arp.length];
    const an = tr.root + 12 + chord[idx % chord.length] + (idx >= chord.length ? 12 : 0);
    this.tone(tr.wave, NOTE(an), NOTE(an), sd * 0.9, tr.lead, t, out);
    // pad every bar
    if (s === 0) for (const off of chord) this.tone("sine", NOTE(tr.root + off), NOTE(tr.root + off), sd * 15, 0.05, t, out);
    // drums
    const d = tr.drums[s];
    if (d === "K") this.tone("sine", 150, 40, 0.18, 0.5, t, out);
    else if (d === "S") this.noise(t, 0.12, 0.22, 3500, 900, out);
    else if (d === "h") this.noise(t, 0.03, 0.08, 9000, 0, out);
    // intensity layer (§8.5): off-beat hats, a four-on-the-floor kick
    // and a ghost snare, all through the intensity gain — silent at
    // intensity 0, thickening any track's groove as it rises.
    if (this.intensityGain) {
      const hits = intensityHits(step);
      if (hits.hat) this.noise(t, 0.03, 0.06, 9000, 0, this.intensityGain);
      if (hits.kick) this.tone("sine", 130, 44, 0.14, 0.4, t, this.intensityGain);
      if (hits.ghost) this.noise(t, 0.09, 0.1, 3200, 900, this.intensityGain);
    }
  }
}

/**
 * The §8.5 intensity layer's pattern for one sequencer step: off-beat
 * hats, a kick on every beat, a ghost snare just before the bar turns.
 * Pure, so tests can pin the pattern without an AudioContext.
 */
export function intensityHits(step) {
  const s = ((step % 16) + 16) % 16;
  return { hat: s % 2 === 1, kick: s % 4 === 0, ghost: s === 14 };
}

/**
 * Gameplay → music intensity (§8.5): a live boss fight is full
 * intensity, any nearby live enemy is combat intensity, everything
 * else rests at zero. Pure; main.js feeds it the scene's state.
 */
export function musicIntensity({ boss = false, combat = false } = {}) {
  return boss ? 1 : combat ? 0.6 : 0;
}

export const SFX_NAMES = Object.keys(SFX);
export const VOICE_NAMES = Object.keys(VOICES);
export const TRACK_NAMES = Object.keys(TRACKS);
