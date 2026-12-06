// Global tuning constants. All distances are in pixels, times in seconds.
export const TILE = 16;
export const VIEW_W = 480; // internal render resolution (16:9)
export const VIEW_H = 270;
export const FIXED_DT = 1 / 120; // physics step

export const PHYS = {
  gravity: 920,
  maxFall: 390,
  runSpeed: 112,
  sprintSpeed: 172,
  groundAccel: 1150,
  groundDecel: 1400,
  airAccel: 780,
  airDecel: 320,
  jumpVel: 312, // ≈ 3.3 tiles
  doubleJumpVel: 272, // ≈ 2.5 tiles
  jumpCutFactor: 0.45,
  // Evolution Pass 1 — asymmetric gravity curve (Celeste-style): the rise
  // keeps base gravity, the apex band (|vy| < apexBand) floats at a
  // fraction of it, and the fall is heavier so descents snap instead of
  // drifting. Holding DOWN while falling fast-falls even harder.
  fallGravityMult: 1.55,
  apexGravityMult: 0.5,
  apexBand: 55,
  fastFallMult: 2.3,
  fastFallMax: 540,
  coyoteTime: 0.1,
  jumpBuffer: 0.12,
  wallSlideMax: 72,
  wallJumpX: 175,
  wallJumpY: 285,
  wallJumpLock: 0.16,
  wallRunSpeed: 215,
  wallRunTime: 0.28,
  dashSpeed: 340,
  dashTime: 0.16,
  pogoVel: 300, // Evolution Pass 3: down-stab bounce off an enemy (relative to g)
  dashCooldown: 0.65,
  slideTime: 0.5,
  slideFriction: 260,
  slideMinSpeed: 60,
  grappleRange: 128,
  grappleSwingAccel: 380,
  zeroGAccel: 420,
  zeroGMax: 120,
  flipCooldown: 0.22,
  // Evolution Pass 2 — momentum flips: a gravity flip keeps this fraction
  // of vy (was a hardcoded 0.35 in onGravityChanged), so falling fast and
  // flipping slingshots instead of braking. Rationed by Player.flipsLeft:
  // one flip per airtime, refreshed by ground/ceiling contact.
  // Factor tuned against the bots (see EVOLUTION_PASS_2.md): the plan's
  // 0.85 made 3-2's gunship-chase survival line collapse (16 px margins
  // with unlimited flips; no line found in 1.5M search expansions once the
  // flip budget applied, and 0.75 still failed at the 250k cap). At 0.70
  // the line is back to healthy margins (56 px) and every other check in
  // the battery is unchanged — still double the old 0.35 preservation.
  flipMomentum: 0.7,
  // Evolution Pass 9 — gravity wells (§3.4): a "well" zone pulls the
  // airborne player toward its centre at this acceleration (px/s²),
  // bending jump arcs and flip lines without ever forcing a direction
  // (own flips stay legal inside a well, unlike the forcing zones).
  // Strength budget (all px/s²): base gravity 920, apex-band gravity
  // 460, air control 780. At 440 the pull bends every arc but beats
  // none of them — it can never hold a player hovering against even
  // the halved apex gravity, and steering out always wins. A zone may
  // override it with its own `pull`.
  wellPull: 440,
};

export const PLAYER = {
  w: 10,
  h: 22,
  slideH: 12,
  maxHp: 5,
  maxEnergy: 100,
  energyRegen: 16,
  shotCost: 20,
  iframes: 1.0,
  hurtLock: 0.22,
  meleeCooldown: 0.28,
  meleeTime: 0.16,
  shotCooldown: 0.32,
  // Evolution Pass 3 — combat depth (§2.2/§2.3): a melee chain of three
  // landed hits inside comboWindow ends in a 2-damage finisher; holding
  // shot for chargeTime fires a piercing 3-damage bolt (chargedShotCost)
  // instead of just the tap shot. Both are tuned against the combat bot:
  // the window is generous vs the 0.28 s melee cooldown, and the charge
  // fires automatically at full so the bots' tap-to-fire input (which
  // never reports a release) keeps working unchanged.
  comboWindow: 0.6,
  comboFinisherDmg: 2,
  chargeTime: 0.5,
  chargedShotCost: 40,
  chargedShotDmg: 3,
};

// Evolution Pass 4 — boss presentation & impact feedback (§6.1/§6.2/
// §8.2/§8.3). All purely presentational: the phase-change beat reuses the
// same timeScale service hitstop already uses (no input lock, no AI
// pause, no balance constant touched), and the camera impulse is a
// render-only offset that never enters the simulation.
export const CINE = {
  phaseSlowScale: 0.3, // timeScale during a boss phase-change beat
  phaseSlowTime: 0.6, // seconds the slow-mo lasts (real time)
  phaseShowTime: 1.5, // seconds the letterbox + phase banner stays up (real time)
  letterboxH: 26, // px height of each letterbox bar at full extension
};

export const CAMERA = {
  landKickImpact: 260, // landing impact (px/s) where the camera impulse starts
  landKickFull: 540, // impact at which the impulse maxes out (the fast-fall cap)
  landKickMax: 3, // px of camera nudge toward the floor at the hardest landing
  landKickDecay: 9, // exponential decay rate (1/s) of the impulse
};

/** Abilities in unlock order. Story progression grants them; Endless grants all. */
export const ABILITIES = ["move", "jump", "sprint", "wall", "slide", "melee", "doubleJump", "dash", "gravity", "shot", "grapple"];
export const ALL_ABILITIES = Object.freeze([...ABILITIES]);
