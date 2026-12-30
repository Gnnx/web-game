// Central tuning tables + palette. Data only, no imports (safe to import anywhere).

export const WORLD = { w: 2600, h: 1800 };
export const STEP = 1 / 60;

export const COLORS = {
  bg: '#0d1013',
  floorA: '#1b2026',
  floorB: '#171b21',
  floorLine: '#232a31',
  wall: '#2c343c',
  wallTop: '#3b454f',
  blood: '#8f1417',
  bloodDark: '#5c0d10',
  xp: '#4fd1ff',
  hp: '#46e07a',
  hpLow: '#ff4d4d',
  ui: '#e8eef2',
  uiDim: '#8d9aa6',
  accent: '#ff3b30',
  accent2: '#ffcb3d',
};

export const PLAYER = {
  radius: 15,
  speed: 236,
  hp: 110,
  accel: 12, // lerp factor toward target velocity
  friction: 11,
  dashSpeed: 980,
  dashTime: 0.16,
  dashCd: 1.25,
  dashInvuln: 0.28,
  contactPad: 3, // extra gap zombies keep when biting
  iframes: 0.5,
};

export const WEAPONS = {
  pistol: {
    id: 'pistol', name: 'M9 SIDEARM', dmg: 24, interval: 0.17, mag: 13, reserve: Infinity,
    spread: 0.03, speed: 1180, pellets: 1, pierce: 0, knock: 90, reload: 0.85,
    bulletLen: 15, bulletW: 3.2, color: '#ffcb3d', sound: 'pistol', rank: 0,
  },
  smg: {
    id: 'smg', name: 'VIPER SMG', dmg: 13, interval: 0.075, mag: 36, reserve: 220,
    spread: 0.075, speed: 1250, pellets: 1, pierce: 0, knock: 45, reload: 1.15,
    bulletLen: 12, bulletW: 2.6, color: '#7ce0ff', sound: 'smg', rank: 1,
  },
  shotgun: {
    id: 'shotgun', name: 'BREACHER 12G', dmg: 13, interval: 0.72, mag: 6, reserve: 44,
    spread: 0.20, speed: 1020, pellets: 8, pierce: 1, knock: 260, reload: 1.5,
    bulletLen: 10, bulletW: 3, color: '#ffa94d', sound: 'shotgun', rank: 2,
  },
  dmr: {
    id: 'dmr', name: 'LONGSHOT DMR', dmg: 78, interval: 0.42, mag: 9, reserve: 60,
    spread: 0.012, speed: 1900, pellets: 1, pierce: 3, knock: 150, reload: 1.35,
    bulletLen: 26, bulletW: 3.6, color: '#c58bff', sound: 'dmr', rank: 3,
  },
  launcher: {
    id: 'launcher', name: 'THUMPER GL', dmg: 55, interval: 0.95, mag: 3, reserve: 14,
    spread: 0.04, speed: 720, pellets: 1, pierce: 0, knock: 120, reload: 1.8, splash: 118,
    bulletLen: 12, bulletW: 7, color: '#6bff8f', sound: 'launcher', rank: 4,
  },
};

export const ZTYPES = {
  walker: {
    id: 'walker', hp: 46, speed: [58, 82], dmg: 11, radius: 15, xp: 6, score: 25,
    body: '#4d6b3c', skin: '#8fae6b', attackCd: 0.9, knockTake: 1, sound: 'growl',
  },
  runner: {
    id: 'runner', hp: 30, speed: [142, 176], dmg: 9, radius: 12, xp: 8, score: 35,
    body: '#6b4a3c', skin: '#c9915f', attackCd: 0.6, knockTake: 1.5, sound: 'shriek',
  },
  brute: {
    id: 'brute', hp: 340, speed: [42, 54], dmg: 30, radius: 27, xp: 34, score: 160,
    body: '#3f4f5e', skin: '#7f9aab', attackCd: 1.3, knockTake: 0.16, sound: 'roar', elite: true,
  },
  spitter: {
    id: 'spitter', hp: 62, speed: [64, 84], dmg: 14, radius: 15, xp: 16, score: 70,
    body: '#4a3c6b', skin: '#a97fd6', attackCd: 1.6, knockTake: 0.9, sound: 'hiss', ranged: true, keepDist: 250,
  },
  boomer: {
    id: 'boomer', hp: 84, speed: [46, 60], dmg: 16, radius: 21, xp: 20, score: 95,
    body: '#5e6b2f', skin: '#a4bd5a', attackCd: 1.1, knockTake: 0.5, sound: 'growl', blast: { r: 108, dmg: 34 },
  },
  boss: {
    id: 'boss', hp: 2200, speed: [64, 72], dmg: 40, radius: 42, xp: 220, score: 1500,
    body: '#5e2530', skin: '#b8697a', attackCd: 1.4, knockTake: 0.03, sound: 'roar',
    elite: true, boss: true, blast: { r: 150, dmg: 26 },
  },
};

// Wave composition budget: cost -> which types appear as the run escalates.
export const SPAWN_TABLE = [
  { wave: 1, mix: { walker: 1 } },
  { wave: 3, mix: { walker: 3, runner: 1 } },
  { wave: 5, mix: { walker: 4, runner: 2, spitter: 1 } },
  { wave: 7, mix: { walker: 4, runner: 2, spitter: 1, boomer: 1 } },
  { wave: 9, mix: { walker: 3, runner: 3, spitter: 2, boomer: 1, brute: 1 } },
  { wave: 13, mix: { walker: 3, runner: 3, spitter: 2, boomer: 2, brute: 2 } },
];

// ------------------------------------------------------------------- 3D view
export const VIEW3D = {
  S: 0.05,                 // world units (the sim runs in ~px) -> metres
  eye: 1.62,               // camera height
  fov: 76,
  near: 0.05,
  far: 230,
  fogDensity: 0.0135,
  pitchLimit: 1.4,
  lookSens: 0.0023,
  touchLookSens: 0.0055,
  maxDrawn: 60,            // hard cap on animated zombie models
  cullFar: 62,             // metres: bodies this far out are hidden (elites are exempt)
  maxPixelRatio: 1.75,
  aimAssist: 0.035,        // radians of forgiveness around the crosshair
  tracerLife: 0.07,
  maxTracers: 64,
  muzzleRight: 0.14,       // where the barrel sits relative to the eye, metres
  muzzleDown: 0.11,
  muzzleFwd: 0.55,
  heights: { wall: 3.1, crate: 1.0, barrel: 0.95, car: 1.45, fence: 1.3 },
  headshotMul: 2.4,
  rise: 1.4,               // metres zombies climb out of the ground with
  kickPitch: 0.012,
  kickYaw: 0.004,
};


export const XP_BASE = 34;      // xp needed for level 2
export const XP_GROWTH = 1.22;  // geometric growth per level
export const MAX_PARTICLES = 700;
export const MAX_DECALS = 190;
export const MAX_ZOMBIES = 130;
