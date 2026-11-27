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
  dashCooldown: 0.65,
  slideTime: 0.5,
  slideFriction: 260,
  slideMinSpeed: 60,
  grappleRange: 128,
  grappleSwingAccel: 380,
  zeroGAccel: 420,
  zeroGMax: 120,
  flipCooldown: 0.22,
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
};

/** Abilities in unlock order. Story progression grants them; Endless grants all. */
export const ABILITIES = ["move", "jump", "sprint", "wall", "slide", "melee", "doubleJump", "dash", "gravity", "shot", "grapple"];
export const ALL_ABILITIES = Object.freeze([...ABILITIES]);
