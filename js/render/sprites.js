import { makeCanvas, ctx2d, fromAscii, outlined, pline, prect } from "./canvas.js";

/*
 * Procedural pixel-art sprites (all original). Characters are drawn from a small skeletal "pose rig"
 * onto tiny canvases pixel-by-pixel, then given a dark outline — so every animation frame is real
 * pixel art without shipping image files. Frames are generated once at startup and cached.
 */

const OUT = "#07040f";

export const PAL = {
  kai: {
    skin: "#f0c09a",
    skinShade: "#c98d6c",
    hair: "#4b2d7f",
    hairHi: "#7a52c7",
    visor: "#55ffff",
    jacket: "#1f3f6e",
    jacketHi: "#2f64a8",
    jacketBack: "#162c4f",
    trim: "#55ffff",
    pants: "#2a2440",
    pantsBack: "#1b1730",
    boots: "#0f0c1a",
    scarf: "#ff4fd8",
    scarfDark: "#b02a95",
    device: "#55ffff",
    hand: "#f0c09a",
  },
  soldier: {
    skin: "#3a3f55",
    skinShade: "#2a2e3d",
    hair: "#2a2e3d",
    hairHi: "#545b78",
    visor: "#ff3355",
    jacket: "#5a5f78",
    jacketHi: "#7e86a6",
    jacketBack: "#3e4257",
    trim: "#ffcc33",
    pants: "#30344a",
    pantsBack: "#23263a",
    boots: "#141622",
    scarf: null,
    device: "#ff3355",
    hand: "#3a3f55",
  },
  // Burst-fire soldier (Pass 7): rust-red armour, amber visor, cyan trim —
  // readable as "the dangerous soldier" at a glance against the base grey-blue.
  soldierBurst: {
    skin: "#3a3f55",
    skinShade: "#2a2e3d",
    hair: "#2a2e3d",
    hairHi: "#545b78",
    visor: "#ffcc33",
    jacket: "#7a2e35",
    jacketHi: "#a8553f",
    jacketBack: "#4a2126",
    trim: "#55ffff",
    pants: "#3a2a33",
    pantsBack: "#2a1e26",
    boots: "#141622",
    scarf: null,
    device: "#ffcc33",
    hand: "#3a3f55",
  },
};

/* ------------------------------------------------------------------ pose rig */
function limb(x, y, a1, l1, a2, l2) {
  const kx = x + Math.sin(a1) * l1;
  const ky = y + Math.cos(a1) * l1;
  const fx = kx + Math.sin(a1 + a2) * l2;
  const fy = ky + Math.cos(a1 + a2) * l2;
  return { kx, ky, fx, fy };
}

function drawRig(g, P, pal, opts = {}) {
  const ox = 14;
  const oy = 28;
  const hipX = ox + (P.hipX || 0);
  const hipY = oy - 10 + (P.crouch || 0) + (P.bob || 0);
  const lean = P.lean || 0;
  const neckX = hipX + lean;
  const neckY = hipY - 8 + (P.torsoDrop || 0);
  const shX = neckX;
  const shY = neckY + 1;

  // scarf trails behind the neck
  if (pal.scarf) {
    const len = P.scarfLen ?? 6;
    for (let i = 0; i < len; i++) {
      const sx = neckX - 1 - i;
      const sy = neckY + 1 + Math.round(Math.sin((P.t || 0) * 10 + i * 0.9) * (i / len) * 1.5 + (P.scarfLift || 0) * (i / len));
      prect(g, sx, sy, 1, i < 2 ? 2 : 1, i % 3 === 2 ? pal.scarfDark : pal.scarf);
    }
  }
  // back limbs (darker)
  const lb = limb(hipX - 1, hipY, P.hipB, 5, P.kneeB, 5);
  pline(g, hipX - 1, hipY, lb.kx, lb.ky, pal.pantsBack, 2);
  pline(g, lb.kx, lb.ky, lb.fx, lb.fy, pal.pantsBack, 2);
  prect(g, lb.fx - 1, lb.fy - 1, 3, 2, pal.boots);
  const ab = limb(shX - 1, shY, P.shB, 4, P.elB, 4);
  pline(g, shX - 1, shY, ab.kx, ab.ky, pal.jacketBack, 2);
  pline(g, ab.kx, ab.ky, ab.fx, ab.fy, pal.skinShade, 2);

  // torso
  pline(g, hipX, hipY - 1, neckX, neckY + 2, pal.jacket, 5);
  pline(g, hipX + 1, hipY - 1, neckX + 1, neckY + 2, pal.jacketHi, 1);
  pline(g, hipX - 2, hipY, hipX + 2, hipY, pal.trim, 1);
  if (opts.armor) prect(g, neckX - 2, neckY + 2, 4, 2, pal.trim);

  // head
  const hx = Math.round(neckX - 3 + lean * 0.3);
  const hy = Math.round(neckY - 7);
  prect(g, hx, hy, 6, 6, pal.skin);
  prect(g, hx, hy + 5, 6, 1, pal.skinShade);
  prect(g, hx - 1, hy - 1, 7, 2, pal.hair);
  prect(g, hx - 1, hy, 2, 4, pal.hair);
  prect(g, hx + 1, hy - 1, 3, 1, pal.hairHi);
  if (opts.helmet) {
    prect(g, hx - 1, hy - 1, 8, 3, pal.jacket);
    prect(g, hx - 1, hy - 1, 8, 1, pal.jacketHi);
  }
  prect(g, hx + 2, hy + 2, 4, 2, pal.visor);
  prect(g, hx + 5, hy + 2, 1, 1, "#ffffff");

  // front leg + arm
  const lf = limb(hipX + 1, hipY, P.hipF, 5, P.kneeF, 5);
  pline(g, hipX + 1, hipY, lf.kx, lf.ky, pal.pants, 2);
  pline(g, lf.kx, lf.ky, lf.fx, lf.fy, pal.pants, 2);
  prect(g, lf.fx - 1, lf.fy - 1, 3, 2, pal.boots);
  prect(g, lf.fx + 1, lf.fy, 1, 1, pal.trim);
  const af = limb(shX + 1, shY, P.shF, 4, P.elF, 4);
  pline(g, shX + 1, shY, af.kx, af.ky, pal.jacketHi, 2);
  pline(g, af.kx, af.ky, af.fx, af.fy, pal.hand, 2);
  prect(g, Math.round(af.kx + (af.fx - af.kx) * 0.6), Math.round(af.ky + (af.fy - af.ky) * 0.6), 1, 1, pal.device);
  if (opts.gun) {
    pline(g, af.fx, af.fy, af.fx + 6, af.fy, "#1b1d29", 2);
    prect(g, af.fx + 5, af.fy - 1, 1, 1, pal.visor);
  }
}

const TAU = Math.PI * 2;
function pose(anim, i, n) {
  const p = (i / n) * TAU;
  const s = Math.sin(p);
  const c = Math.cos(p);
  const base = { hipF: 0.1, kneeF: 0, hipB: -0.1, kneeB: 0, shF: 0.15, elF: -0.25, shB: -0.12, elB: -0.2, lean: 0, crouch: 0, bob: 0, t: i * 0.25 };
  switch (anim) {
    case "idle":
      return { ...base, bob: i % 4 < 2 ? 0 : 1, shF: 0.12 + (i % 4 < 2 ? 0 : 0.05) };
    case "walk":
      return { ...base, hipF: s * 0.55, kneeF: -Math.max(0, -s) * 0.9, hipB: -s * 0.55, kneeB: -Math.max(0, s) * 0.9, shF: -s * 0.5, elF: -0.4, shB: s * 0.5, elB: -0.3, bob: Math.abs(c) > 0.7 ? 0 : 1, lean: 1 };
    case "run":
      return { ...base, hipF: s * 0.85, kneeF: -Math.max(0.1, -s) * 1.4, hipB: -s * 0.85, kneeB: -Math.max(0.1, s) * 1.4, shF: -s * 0.9, elF: -1.2, shB: s * 0.9, elB: -1.2, bob: Math.abs(c) > 0.6 ? 0 : 1, lean: 2, scarfLift: -2 };
    case "sprint":
      return { ...base, hipF: s * 1.05, kneeF: -Math.max(0.2, -s) * 1.6, hipB: -s * 1.05, kneeB: -Math.max(0.2, s) * 1.6, shF: -s * 1.1, elF: -1.4, shB: s * 1.1, elB: -1.4, bob: Math.abs(c) > 0.6 ? 0 : 1, lean: 3, scarfLift: -3, scarfLen: 8 };
    case "jump":
      return { ...base, hipF: 0.9, kneeF: -1.3, hipB: -0.2, kneeB: -0.7, shF: 2.4, elF: 0.3, shB: -0.9, elB: -0.4, lean: 1, scarfLift: 2 };
    case "fall":
      return { ...base, hipF: 0.35, kneeF: -0.5, hipB: -0.25, kneeB: -0.3, shF: 2.0 + (i % 2) * 0.15, elF: 0.4, shB: -2.0, elB: -0.3, scarfLift: -3 };
    case "doubleJump":
      return { ...base, hipF: 1.3, kneeF: -2.0, hipB: 1.0, kneeB: -1.9, shF: 1.0, elF: -1.4, shB: 0.8, elB: -1.4, crouch: 1 };
    case "wallSlide":
      return { ...base, hipF: 0.6, kneeF: -1.1, hipB: 0.1, kneeB: -0.4, shF: 0.6, elF: -0.8, shB: -1.8, elB: 0.2, lean: -1, scarfLift: -2 };
    case "wallJump":
      return { ...base, hipF: 1.0, kneeF: -0.6, hipB: -0.8, kneeB: -0.4, shF: 2.6, elF: 0, shB: -1.6, elB: 0, lean: 1, scarfLift: 2 };
    case "wallRun":
      return { ...pose("sprint", i, n), lean: 2 };
    case "dash":
      return { ...base, hipF: 1.0, kneeF: -0.3, hipB: -1.2, kneeB: -0.2, shF: -1.4, elF: 0, shB: -1.6, elB: 0, lean: 5, torsoDrop: 2, crouch: 2, scarfLift: -1, scarfLen: 9 };
    case "slide":
      return { ...base, hipF: 1.45, kneeF: 0, hipB: 0.7, kneeB: -1.7, shF: -0.6, elF: 0.4, shB: -1.3, elB: 0.2, lean: -4, crouch: 6, torsoDrop: 3, scarfLift: -1, scarfLen: 8 };
    case "grapple":
      return { ...base, hipF: 0.5, kneeF: -0.6, hipB: -0.2, kneeB: -0.5, shF: 2.9, elF: 0.1, shB: -0.5, elB: -0.3, scarfLift: -2 };
    case "hang":
      return { ...base, hipF: 0.15, kneeF: -0.2 - (i % 2) * 0.1, hipB: -0.1, kneeB: -0.1, shF: 3.0, elF: 0, shB: 2.9, elB: 0, lean: 1 };
    case "hurt":
      return { ...base, hipF: 0.5, kneeF: -0.4, hipB: -0.4, kneeB: -0.3, shF: 2.2, elF: 0.6, shB: -2.4, elB: -0.6, lean: -3 };
    case "death": {
      const k = n > 1 ? Math.min(1, i / (n - 1)) : 1;
      return { ...base, hipF: 1.4 * k, kneeF: -2.4 * k, hipB: 1.2 * k, kneeB: -2.2 * k, shF: 0.4, elF: -0.8, shB: 0.3, elB: -0.6, crouch: Math.round(7 * k), lean: Math.round(3 * k) };
    }
    case "land":
      return { ...base, hipF: 0.7, kneeF: -1.2, hipB: 0.3, kneeB: -1.0, shF: 0.6, elF: -0.6, shB: -0.4, elB: -0.4, crouch: 3, lean: 1 };
    case "attack": {
      const k = n > 1 ? i / (n - 1) : 0.6;
      return { ...base, hipF: 0.5, kneeF: -0.3, hipB: -0.4, kneeB: -0.2, shF: -0.6 + k * 2.6, elF: 0.2, shB: -0.6, elB: -0.6, lean: 1 + Math.round(k * 2) };
    }
  }
  return base;
}

const FRAMES = {
  idle: 4,
  walk: 8,
  run: 8,
  sprint: 8,
  jump: 1,
  fall: 2,
  doubleJump: 1,
  wallSlide: 1,
  wallJump: 1,
  wallRun: 8,
  dash: 1,
  slide: 1,
  grapple: 1,
  hang: 2,
  hurt: 1,
  death: 5,
  land: 1,
  attack: 4,
};
export const FPS = { idle: 4, walk: 10, run: 14, sprint: 18, wallRun: 18, fall: 8, hang: 3, death: 8, attack: 24 };

function rigFrames(pal, opts, anims = FRAMES) {
  const out = {};
  for (const [anim, n] of Object.entries(anims)) {
    out[anim] = [];
    for (let i = 0; i < n; i++) {
      const c = makeCanvas(28, 30);
      drawRig(ctx2d(c), pose(anim, i, n), pal, opts);
      out[anim].push(outlined(c, OUT));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ small sprites (ASCII pixel art) */
const DRONE_A = [
  "aaaa....aaaa",
  "....bbbb....",
  "..cddddddc..",
  ".cdeeeeeedc.",
  "cdeffffffedc",
  "cdef.gg.fedc",
  "cdeffffffedc",
  ".cdeeeeeedc.",
  "..chhhhhhc..",
  "...i....i...",
];
const DRONE_B = ["..aaaaaaaa..", ...DRONE_A.slice(1)];
const DRONE_PAL = { a: "#9aa0b5", b: "#444a5e", c: "#1b1d29", d: "#444a5e", e: "#6b6f82", f: "#2a2e3d", g: "#ff3355", h: "#ff4fd8", i: "#55ffff" };

const HUNTER_A = [
  "......cccccc....",
  ".....cddddddc...",
  "....cdeeeeeedcg.",
  "...cdeeffffedcgg",
  "..cddeeeeeeedcg.",
  ".cddddddddddddc.",
  "cdhhdddddddhhdc.",
  ".c..cdc..cdc..c.",
  "....cdc..cdc....",
  "...cdc....cdc...",
  "...cc......cc...",
];
const HUNTER_B = [
  "......cccccc....",
  ".....cddddddc...",
  "....cdeeeeeedcg.",
  "...cdeeffffedcgg",
  "..cddeeeeeeedcg.",
  ".cddddddddddddc.",
  "cdhhdddddddhhdc.",
  ".c..cdc..cdc..c.",
  "...cdc....cdc...",
  "....cdc..cdc....",
  "....cc....cc....",
];
const HUNTER_CROUCH = [
  "................",
  "................",
  "......cccccc....",
  ".....cddddddc...",
  "....cdeeeeeedcg.",
  "...cdeeffffedcgg",
  "..cddeeeeeeedcg.",
  ".cddddddddddddc.",
  "cdhhdddddddhhdc.",
  ".ccdccdccdccdcc.",
  "..cc..cc..cc....",
];
const HUNTER_PAL = { c: "#1b1d29", d: "#7a3b2e", e: "#a8553f", f: "#ffb347", g: "#ff3355", h: "#ffcc33" };
// Rapid hunter (Pass 7): teal shell and cyan eye against the base rust-red.
const HUNTER_SWIFT_PAL = { c: "#1b1d29", d: "#17594a", e: "#2fa37c", f: "#55ffff", g: "#ff4fd8", h: "#b6ff5e" };

const GUARDIAN = [
  ".....cccccc.....",
  "....cddddddc....",
  "...cdeeeeeedc...",
  "..cdeeffffeedc..",
  "..cdefggggfedc..",
  "..cdefghhgfedc..",
  "..cdefghhgfedc..",
  "..cdefggggfedc..",
  "..cdeeffffeedc..",
  "...cdeeeeeedc...",
  "....cdddddddc...",
  ".cc.cdeeeedc.cc.",
  "cddccdeeeedccddc",
  "cdedcdeeeedcdedc",
  ".cc.cdeeeedc.cc.",
  ".....cdeedc.....",
  "......cddc......",
  ".......cc.......",
];
const GUARDIAN_PAL = { c: "#120a24", d: "#3b2a6b", e: "#5a44a3", f: "#8a6fe0", g: "#c9a7ff", h: "#ffffff" };

// Sentry gun-pod (Round 5, R5-1): a dome turret on a tripod base. The sprite
// is symmetric — direction is told by the tracked laser sight the renderer
// draws while it aims, and by the magenta eye band.
const SENTRY = [
  "......cccc......",
  "....ccddddcc....",
  "...cdeeeeeedc...",
  "..cdeeggggeedc..",
  "..cdeffffffedc..",
  "..cdeffffffedc..",
  "...cdeeeeeedc...",
  "....ccddddcc....",
  "......ceed......",
  ".....cddddc.....",
  "....cddccddc....",
  "...cddc..cddc...",
  "...cdc....cdc...",
  "...cdc....cdc...",
  "..cddc....cddc..",
  "..cdc......cdc..",
  ".cddc......cddc.",
  ".ccc........ccc.",
];
const SENTRY_PAL = { c: "#07040f", d: "#23283a", e: "#4a5064", f: "#ff4fd8", g: "#55ffff" };

const CRYSTAL = ["...a...", "..aba..", ".abcba.", "abcccba", ".abcba.", "..aba..", "...a..."];
const CRYSTAL_PAL = { a: "#2a9fd8", b: "#55ffff", c: "#e6ffff" };
const CHIP = [".a.a.a.a.", "abbbbbbba", ".bcccccb.", "abcdddcba", ".bcdedcb.", "abcdddcba", ".bcccccb.", "abbbbbbba", ".a.a.a.a."];
const CHIP_PAL = { a: "#c9a227", b: "#2a2e3d", c: "#3d7a3d", d: "#ffcc33", e: "#ffffff" };
const HEART = [".aa.aa.", "abbabba", "abbbbba", ".abbba.", "..aba..", "...a..."];
const HEART_PAL = { a: "#07040f", b: "#ff3366" };
const HEART_EMPTY_PAL = { a: "#07040f", b: "#3a2440" };

/** Kai's full frame set in an alternate palette (Upgrade Cache, Pass 5).
 *  Overrides merge onto the base palette; unknown keys are ignored by the rig. */
export function buildKaiFrames(overrides = {}) {
  return rigFrames({ ...PAL.kai, ...overrides }, {});
}

export function buildSprites() {
  const s = {};
  s.kai = rigFrames(PAL.kai, {});
  s.soldier = rigFrames(PAL.soldier, { helmet: true, gun: true, armor: true }, { idle: 4, walk: 8, attack: 1, hurt: 1 });
  s.soldierBurst = rigFrames(PAL.soldierBurst, { helmet: true, gun: true, armor: true }, { idle: 4, walk: 8, attack: 1, hurt: 1 });
  s.drone = [outlined(fromAscii(DRONE_A, DRONE_PAL)), outlined(fromAscii(DRONE_B, DRONE_PAL))];
  s.droneAngry = [DRONE_A, DRONE_B].map((r) => outlined(fromAscii(r, { ...DRONE_PAL, g: "#ffffff", h: "#ff3355" })));
  s.hunter = [outlined(fromAscii(HUNTER_A, HUNTER_PAL)), outlined(fromAscii(HUNTER_B, HUNTER_PAL))];
  s.hunterCrouch = outlined(fromAscii(HUNTER_CROUCH, { ...HUNTER_PAL, f: "#ffffff" }));
  s.hunterSwift = [outlined(fromAscii(HUNTER_A, HUNTER_SWIFT_PAL)), outlined(fromAscii(HUNTER_B, HUNTER_SWIFT_PAL))];
  s.hunterSwiftCrouch = outlined(fromAscii(HUNTER_CROUCH, { ...HUNTER_SWIFT_PAL, f: "#ffffff" }));
  s.guardian = outlined(fromAscii(GUARDIAN, GUARDIAN_PAL));
  s.sentry = outlined(fromAscii(SENTRY, SENTRY_PAL));
  s.crystal = outlined(fromAscii(CRYSTAL, CRYSTAL_PAL));
  s.chip = outlined(fromAscii(CHIP, CHIP_PAL));
  s.heart = fromAscii(HEART, HEART_PAL);
  s.heartEmpty = fromAscii(HEART, HEART_EMPTY_PAL);
  s.mech = buildMech();
  s.warden = buildWarden();
  s.capsule = buildCapsule();
  s.terminal = buildTerminal();
  s.checkpoint = [buildBeacon(false), buildBeacon(true)];
  s.exitGate = [buildGate(false), buildGate(true)];
  s.anchor = buildAnchor();
  s.heli = buildHeli();
  s.debris = buildDebris();
  return s;
}

/* ------------------------------------------------------------------ larger procedural pieces */
function buildMech() {
  // 2 frames x (normal, vent). 48x56 canvas.
  const frames = [];
  for (let f = 0; f < 4; f++) {
    const vent = f >= 2;
    const step = f % 2;
    const c = makeCanvas(48, 56);
    const g = ctx2d(c);
    const dark = "#1b1d29";
    const plate = "#5a5f78";
    const plateHi = "#8e96b8";
    const plateLo = "#3a3e52";
    // legs
    const ly = 38;
    for (const [lx, off] of [[8, step], [30, 1 - step]]) {
      prect(g, lx, ly + off, 10, 14, plateLo);
      prect(g, lx + 1, ly + off, 8, 3, plate);
      prect(g, lx - 2, ly + 12 + off, 14, 4, dark);
      prect(g, lx - 1, ly + 12 + off, 12, 1, plateHi);
    }
    // hip
    prect(g, 8, 34, 32, 6, plateLo);
    // torso
    prect(g, 4, 10, 40, 26, plate);
    prect(g, 4, 10, 40, 3, plateHi);
    prect(g, 4, 33, 40, 3, plateLo);
    for (let i = 0; i < 4; i++) prect(g, 7 + i * 10, 30, 6, 1, dark);
    // reactor
    const core = vent ? "#ffffff" : "#ff6a00";
    prect(g, 16, 15, 16, 12, dark);
    prect(g, 18, 17, 12, 8, vent ? "#ffcc33" : "#7a2a00");
    prect(g, 21, 19, 6, 4, core);
    if (vent) {
      prect(g, 14, 13, 2, 16, "#ffcc33");
      prect(g, 32, 13, 2, 16, "#ffcc33");
    }
    // head
    prect(g, 14, 2, 20, 9, plateLo);
    prect(g, 14, 2, 20, 2, plate);
    prect(g, 17, 5, 14, 3, dark);
    prect(g, 19, 6, 10, 1, "#ff3355");
    // shoulder cannons
    prect(g, 0, 12, 6, 14, plateLo);
    prect(g, 42, 12, 6, 14, plateLo);
    prect(g, 42, 16, 6, 3, dark);
    prect(g, 0, 16, 6, 3, dark);
    // hazard stripes
    for (let i = 0; i < 5; i++) prect(g, 6 + i * 8, 36, 4, 2, "#ffcc33");
    frames.push(outlined(c, OUT));
  }
  return frames;
}

function buildWarden() {
  const frames = [];
  for (let f = 0; f < 2; f++) {
    const c = makeCanvas(32, 32);
    const g = ctx2d(c);
    const open = f === 1;
    g.fillStyle = "#2a1b4d";
    g.beginPath();
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 32; x++) {
        const d = Math.hypot(x - 15.5, y - 15.5);
        if (d < 14 && d > 10) prect(g, x, y, 1, 1, (x + y) % 4 === 0 ? "#5a44a3" : "#3b2a6b");
        else if (d <= 10) prect(g, x, y, 1, 1, d < 6 ? (open ? "#ffffff" : "#c9a7ff") : open ? "#a07cff" : "#2a1b4d");
      }
    // eye slit
    prect(g, 9, 15, 14, 2, open ? "#ff4fd8" : "#a07cff");
    prect(g, 14, 12, 4, 8, open ? "#ff4fd8" : "#5a44a3");
    // fins
    for (const [x, y] of [[15, 0], [15, 29], [0, 15], [29, 15]]) prect(g, x, y, 2, 3, "#c9a7ff");
    frames.push(outlined(c, OUT));
  }
  return frames;
}

function buildCapsule() {
  const frames = [];
  for (let f = 0; f < 4; f++) {
    const c = makeCanvas(14, 18);
    const g = ctx2d(c);
    prect(g, 2, 0, 10, 2, "#9aa0b5");
    prect(g, 2, 16, 10, 2, "#9aa0b5");
    prect(g, 3, 2, 8, 14, "#1b2a44");
    prect(g, 4, 3, 6, 12, f % 2 ? "#55ffff" : "#2fb8d8");
    prect(g, 5, 4 + f, 2, 3, "#ffffff");
    prect(g, 1, 7, 1, 4, "#ff4fd8");
    prect(g, 12, 7, 1, 4, "#ff4fd8");
    frames.push(outlined(c, OUT));
  }
  return frames;
}

function buildTerminal() {
  const c = makeCanvas(16, 16);
  const g = ctx2d(c);
  prect(g, 2, 2, 12, 9, "#2a2e3d");
  prect(g, 3, 3, 10, 7, "#0a2a3a");
  prect(g, 4, 4, 6, 1, "#55ffff");
  prect(g, 4, 6, 8, 1, "#2fb8d8");
  prect(g, 4, 8, 4, 1, "#2fb8d8");
  prect(g, 6, 11, 4, 3, "#444a5e");
  prect(g, 3, 14, 10, 2, "#2a2e3d");
  return outlined(c, OUT);
}

function buildBeacon(active) {
  const c = makeCanvas(12, 32);
  const g = ctx2d(c);
  prect(g, 5, 4, 2, 26, "#6b6f82");
  prect(g, 2, 28, 8, 4, "#2a2e3d");
  prect(g, 3, 0, 6, 6, active ? "#55ff88" : "#444a5e");
  prect(g, 4, 1, 4, 4, active ? "#ccffdd" : "#2a2e3d");
  if (active) for (let i = 0; i < 3; i++) prect(g, 7, 8 + i * 6, 3, 3, "#55ff88");
  return outlined(c, OUT);
}

function buildGate(open) {
  const c = makeCanvas(20, 34);
  const g = ctx2d(c);
  prect(g, 0, 0, 3, 34, "#444a5e");
  prect(g, 17, 0, 3, 34, "#444a5e");
  prect(g, 0, 0, 20, 4, "#6b6f82");
  prect(g, 3, 4, 14, 30, open ? "#0b2b3b" : "#2a0b1b");
  for (let y = 6; y < 34; y += 4) prect(g, 4, y, 12, 1, open ? "#55ffff" : "#ff3355");
  prect(g, 8, 1, 4, 2, open ? "#55ff88" : "#ff3355");
  return outlined(c, OUT);
}

function buildAnchor() {
  const c = makeCanvas(12, 12);
  const g = ctx2d(c);
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 12; x++) {
      const d = Math.hypot(x - 5.5, y - 5.5);
      if (d < 5.5) prect(g, x, y, 1, 1, d < 2 ? "#ffffff" : d < 3.5 ? "#55ffff" : "#2a6f8f");
    }
  return outlined(c, OUT);
}

function buildHeli() {
  const frames = [];
  for (let f = 0; f < 2; f++) {
    const c = makeCanvas(64, 30);
    const g = ctx2d(c);
    // rotor
    prect(g, f ? 4 : 14, 2, f ? 56 : 36, 2, "#9aa0b5");
    prect(g, 30, 4, 4, 4, "#444a5e");
    // body
    prect(g, 16, 8, 30, 14, "#2a2e3d");
    prect(g, 16, 8, 30, 2, "#545b78");
    prect(g, 36, 11, 9, 6, "#ff3355");
    prect(g, 38, 12, 5, 2, "#ffb0c0");
    // tail
    prect(g, 0, 11, 18, 4, "#2a2e3d");
    prect(g, 0, 7, 3, 8, "#444a5e");
    // gun + skids
    prect(g, 40, 21, 8, 3, "#1b1d29");
    prect(g, 18, 25, 26, 1, "#6b6f82");
    prect(g, 22, 22, 1, 3, "#6b6f82");
    prect(g, 38, 22, 1, 3, "#6b6f82");
    // nav light
    prect(g, 1, 6, 2, 2, f ? "#ff3355" : "#55ff88");
    frames.push(outlined(c, OUT));
  }
  return frames;
}

function buildDebris() {
  const c = makeCanvas(14, 14);
  const g = ctx2d(c);
  const pts = ["...aaaaa......", "..abbbbbaa....", ".abbcbbbbba...", "abbbbbbcbbba..", "abcbbbbbbbbba.", "abbbbbcbbbbba.", ".abbbbbbbbbba.", ".abbcbbbbcbba.", "..abbbbbbbba..", "..aabbbbbaa...", "....aaaaa....."];
  const img = fromAscii(pts, { a: "#3a3e52", b: "#6b6f82", c: "#ffb347" });
  g.drawImage(img, 0, 1);
  return outlined(c, OUT);
}

export { OUT };
