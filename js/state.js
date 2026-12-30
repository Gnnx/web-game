// Mutable game state shared by all systems. Import-safe: has no imports of its own,
// which keeps the module graph acyclic.

export const G = {
  mode: 'menu', // menu | playing | paused | levelup | gameover
  time: 0,
  runTime: 0,
  timeScale: 1,
  flash: 0,

  wave: 0,
  waveTotal: 0,
  waveActive: false,
  intermission: 0,
  spawnQueue: [],
  spawnTimer: 0,
  bossWave: false,

  score: 0,
  kills: 0,
  streak: 0,
  streakTimer: 0,
  best: 0,

  zombies: [],
  bullets: [],
  zbullets: [],
  particles: [],
  decals: [],
  pickups: [],
  dmgTexts: [],
  corpses: [],
  tracers: [],      // hitscan streaks, 3D mode only
  headshots: 0,

  grid: null,
  stats: { fps: 60, z: 0, b: 0 },
  timers: [], // { t, fn } — deterministic delayed effects (chain detonations etc.)
  player: null,
  levelUps: 0,
};
