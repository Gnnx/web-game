// Wave director: budget-based spawning, boss waves, intermissions, anti-stall pressure.
//
// Two things make waves legible in first person:
//   1. each wave has a *kind* with its own composition, tempo and pressure curve, so wave 4
//      (a sprinter mob) feels different from wave 4 (a slow siege of boomers);
//   2. in 3D mode a wave arrives through 1-3 breaches on the arena perimeter, so the horde
//      visibly pours in from a direction the player can prepare for.

import { G } from './state.js';
import { SPAWN_TABLE, WEAPONS, MAX_ZOMBIES, VIEW3D } from './const.js';
import { rand, weightedPick, TAU, clamp } from './utils.js';
import { spawnZombie } from './zombies.js';
import { world } from './world.js';
import { scatterPickups } from './pickups.js';
import { giveAmmo } from './player.js';
import { damageZombie, healPlayer } from './harm.js';
import { audio } from './audio.js';
import { shake } from './camera.js';
import { dust } from './fx.js';

const COST = { walker: 1, runner: 1.2, spitter: 2.2, boomer: 2.4, brute: 5, boss: 30 };

/**
 * Tempo + composition archetypes. `gap` is seconds between spawns; a low gap with a big
 * budget reads as a single crushing wave, a high gap as a drip of nasty things.
 */
export const WAVE_KINDS = {
  swarm:    { label: 'HORDE',      tag: 'they come everywhere',   gap: 1.0,  bursts: [3, 7], mix: { walker: 8, runner: 2 }, pressure: 1.0 },
  sprint:   { label: 'PACK HUNT',  tag: 'fast ones — keep moving', gap: 0.7,  bursts: [2, 5], mix: { runner: 7, walker: 2 }, pressure: 1.15 },
  siege:    { label: 'SIEGE',      tag: 'heavy units inbound',    gap: 1.9,  bursts: [1, 2], mix: { brute: 4, walker: 4, boomer: 2 }, pressure: 1.1 },
  toxic:    { label: 'CONTAGION',  tag: 'spitters and boomers',   gap: 1.5,  bursts: [1, 3], mix: { spitter: 5, boomer: 4, walker: 2 }, pressure: 1.05 },
  attrition:{ label: 'ATTRITION',  tag: 'they will not stop coming', gap: 0.9, bursts: [2, 4], mix: { walker: 6, runner: 3, spitter: 2, brute: 1 }, pressure: 1.25 },
};
const KIND_ORDER = ['swarm', 'sprint', 'toxic', 'siege', 'attrition'];

/** Deterministic per-wave archetype, reshuffled by difficulty so late waves mix it up. */
export function waveKind(wave) {
  if (wave % 5 === 0) return 'boss';
  // the early waves stay simple: the player has one pistol and no room to reposition yet
  if (wave === 1) return 'swarm';
  if (wave === 2) return 'swarm';
  if (wave === 3) return 'sprint';
  if (wave === 4) return 'sprint';
  const pool = KIND_ORDER.slice();
  // after wave 6 the director leans on the denser archetypes
  if (wave > 6) pool.push('attrition', 'siege');
  if (wave > 10) pool.push('sprint', 'toxic');
  return pool[(wave * 7 + Math.floor(wave / 3)) % pool.length];
}

/**
 * Blend the wave archetype with the difficulty table. The archetype sets the *character* of
 * the wave, but a type can never appear before the table unlocks it — otherwise wave 2 turns
 * into a boomer wall, which is how the first version of this director killed every test run.
 */
export function mixForWave(wave) {
  let base = SPAWN_TABLE[0].mix;
  for (const row of SPAWN_TABLE) if (wave >= row.wave) base = row.mix;
  const kind = WAVE_KINDS[waveKind(wave)];
  if (!kind) return base;

  const mix = {};
  for (const [type, weight] of Object.entries(kind.mix)) {
    const unlock = unlockWaveOf(type);
    if (unlock == null || wave < unlock) continue;      // not unlocked yet
    mix[type] = weight * (0.55 + 0.45 * Math.min(1, (wave - unlock) / 4));
  }
  // top up with the table's staples so an archetype never collapses to an empty mix
  for (const [type, weight] of Object.entries(base)) {
    if (!(type in mix)) mix[type] = weight * 0.7;
    else mix[type] += weight * 0.25;
  }
  return mix;
}

function unlockWaveOf(type) {
  for (const row of SPAWN_TABLE) if (row.mix[type]) return row.wave;
  return null;
}

/** Roughly "how many zombie-lives" a wave is worth. */
export function waveBudget(wave) {
  const kind = WAVE_KINDS[waveKind(wave)];
  // the pressure curve only bites from wave 5 on, once upgrades have started landing
  const p = wave >= 5 ? (kind?.pressure ?? 1) : 1;
  return Math.round((8 + wave * 3.4 + Math.pow(wave, 1.55)) * p);
}

/**
 * How many of one type arrive per beat. Archetypes are allowed to clump only once the player
 * has a real gun and some upgrades; waves 1-2 stay as gentle as the original pacing.
 */
function burstRange(kind, wave) {
  const [lo, hi] = kind?.bursts ?? [1, 3];
  if (wave <= 2) return [1, 2];
  if (wave <= 4) return [Math.min(2, lo), Math.min(4, hi)];
  const grow = Math.floor((wave - 5) / 4);
  return [lo, hi + grow];
}

// ------------------------------------------------------------- breaches

/** 1-3 compass sectors (radians, arena-relative) this wave attacks through. */
export function pickBreaches(wave) {
  const n = wave >= 8 ? 3 : wave >= 4 ? 2 : 1;
  const base = (wave * 1.37) % TAU;
  const out = [];
  for (let i = 0; i < n; i++) out.push((base + (i * TAU) / n + rand(0.5, -0.5) + TAU) % TAU);
  return out;
}

/** A point on the arena edge, biased to the given heading, that is clear of geometry. */
export function breachSpot(angle, playerX, playerY) {
  const w = world.w, h = world.h, m = 130;
  const cx = w / 2, cy = h / 2;
  // intersect the ray from the arena centre with the boundary rectangle
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const tx = dx > 0 ? (w - m - cx) / dx : (-m - cx) / dx;
  const ty = dy > 0 ? (h - m - cy) / dy : (-m - cy) / dy;
  const t = Math.min(Math.abs(tx), Math.abs(ty));
  let x = cx + dx * t + rand(240, -240);
  let y = cy + dy * t + rand(240, -240);
  x = Math.max(m, Math.min(w - m, x));
  y = Math.max(m, Math.min(h - m, y));
  // never drop one on top of the player
  if (playerX != null && Math.hypot(x - playerX, y - playerY) < 340) {
    x = w - x; y = h - y;
  }
  if (blockedAt(x, y, 26)) {
    for (let i = 0; i < 12; i++) {
      const nx = Math.max(m, Math.min(w - m, x + rand(200, -200)));
      const ny = Math.max(m, Math.min(h - m, y + rand(200, -200)));
      if (!blockedAt(nx, ny, 26)) return { x: nx, y: ny };
    }
  }
  return { x, y };
}

function blockedAt(x, y, r) {
  for (const o of world.obstacles) {
    if (o.dead) continue;
    if (x > o.x - r && x < o.x + o.w + r && y > o.y - r && y < o.y + o.h + r) return true;
  }
  return false;
}

// --------------------------------------------------------------- starting

export function startWave(wave) {
  G.wave = wave;
  G.bossWave = wave % 5 === 0;
  G.spawnQueue = [];

  const kindKey = waveKind(wave);
  const kind = WAVE_KINDS[kindKey];
  G.waveKind = kindKey;
  G.breaches = pickBreaches(wave);
  G.waveBreach = G.breaches[0];

  let budget = waveBudget(wave) * (G.bossWave ? 0.7 : 1);
  const mix = mixForWave(wave);
  let entries = Object.keys(mix).map((k) => [k, mix[k]]);
  let t = 0;
  let guard = 0;
  const spacing = Math.max(0.3, (kind?.gap ?? Math.max(0.34, 1.05 - wave * 0.045)) * Math.max(0.55, 1 - wave * 0.02));
  const [bMin, bMax] = burstRange(kind, wave);

  while (budget > 0.5 && G.spawnQueue.length < 240 && guard++ < 4000) {
    const type = weightedPick(entries);
    if (!type) break;
    const unit = COST[type] ?? 1;
    // the archetype decides whether this wave arrives in a crowd or in ones and twos
    let burst = type === 'walker' || type === 'runner' ? Math.floor(rand(bMax + 1, bMin)) : 1;
    burst = Math.max(1, Math.min(burst, Math.floor(budget / unit) || 0));
    if (burst < 1) {
      entries = entries.filter((e) => e[0] !== type);
      if (!entries.length) break;
      continue;
    }
    const breach = G.breaches[(t * 3.1) % G.breaches.length | 0];
    for (let i = 0; i < burst; i++) {
      G.spawnQueue.push({
        type,
        t: t + i * 0.16,
        elite: Math.random() < Math.min(0.22, wave * 0.013),
        breach,
      });
    }
    budget -= unit * burst;
    t += spacing * rand(1.5, 0.7);
  }

  if (G.bossWave) {
    const at = G.breaches[0];
    G.spawnQueue.push({ type: 'boss', t: 2.2, elite: false, breach: at });
    G.spawnQueue.push({ type: 'brute', t: 4, elite: true, breach: at });
  }
  G.spawnQueue.sort((a, b) => a.t - b.t);

  G.spawnTimer = 0;
  G.waveStartTime = G.time;
  G.converged = false;
  G.waveActive = true;
  G.waveTotal = G.spawnQueue.length;

  audio.waveStart(wave);
  scatterPickups(wave % 3 === 0 ? 3 : 2, wave % 4 === 0 ? ['medkit', 'weapon', 'ammo'] : ['medkit', 'ammo', 'ammo']);
  if (G.bossWave) shake(10);
  say(
    G.bossWave ? `WAVE ${wave} · BOSS` : `WAVE ${wave} · ${kind?.label ?? 'HORDE'}`,
    G.bossWave ? 'something huge is coming' : `${G.spawnQueue.length} hostiles · ${G.breaches.length} breach${G.breaches.length > 1 ? 'es' : ''}`,
    G.bossWave ? 'boss' : '',
    2200
  );
}

export function updateWaves(dt) {
  if (!G.waveActive) {
    G.intermission -= dt;
    if (G.intermission <= 0) startWave(G.wave + 1);
    return;
  }

  // --- pressure valve: stragglers that nobody is fighting converge on the player ---
  const remaining = G.zombies.length + G.spawnQueue.length;
  const sinceKill = G.time - Math.max(G.lastKillTime || 0, G.waveStartTime || 0);
  const stalled = sinceKill > 10;
  const dragging = G.time - (G.waveStartTime || 0) > 45;
  if (remaining <= 8 && remaining > 0 && (stalled || dragging)) {
    for (const z of G.zombies) {
      if (!z.hunt) {
        z.hunt = true;
        z.target = null;
      }
    }
    if (!G.converged) {
      G.converged = true;
      say('CONVERGENCE', 'the horde knows where you are', 'boss', 1800);
    }
  }
  // A wave must never turn into a hunt for a zombie that is wedged behind geometry: in first
  // person the player has no good way to finish it and the run stalls. So the leftovers are
  // brought back into play first (their damage is preserved, so nothing the player did is
  // wasted), and only removed outright if that still produced nothing.
  if (!G.spawnQueue.length && remaining <= 8 && remaining > 0) {
    if (sinceKill > 15) {
      for (const z of G.zombies) {
        if (z.type === 'boss' || z.pulled) continue;
        z.pulled = true;
        pullStraggler(z, G.player);
      }
    }
    if (sinceKill > 40) {
      for (const z of G.zombies.slice()) if (z.type !== 'boss') despawnStraggler(z);
    }
  }
  if (!G.spawnQueue.length && G.time - (G.waveStartTime || 0) > 75) {
    for (const z of G.zombies.slice()) if (z.type !== 'boss') despawnStraggler(z);
  }

  G.spawnTimer += dt;
  let spawned = 0;
  while (
    G.spawnQueue.length && G.spawnQueue[0].t <= G.spawnTimer &&
    G.zombies.length < MAX_ZOMBIES && spawned < 8
  ) {
    const s = G.spawnQueue.shift();
    const opts = {};
    if (s.elite) Object.assign(opts, { buff: 1.75, big: s.type !== 'boss' && s.type !== 'runner' });
    // 3D hordes must arrive from the perimeter so the player can see them coming;
    // 2D keeps the tight ring spawn, which frames better on a small top-down viewport.
    if (G.view === '3d' && s.breach != null) {
      const p = G.player;
      const spot = breachSpot(s.breach, p ? p.x : null, p ? p.y : null);
      opts.x = spot.x;
      opts.y = spot.y;
    }
    spawnZombie(s.type, opts);
    spawned++;
  }

  if (!G.spawnQueue.length && !G.zombies.length) completeWave();
}

/**
 * Relocate a straggler to clear ground near the player, keeping its health. A zombie stuck behind
 * a wall is otherwise unfinishable, which is how a wave can hang forever.
 */
function pullStraggler(z, p) {
  if (!p || p.dead) return false;
  const m = 130;
  const a0 = rand(TAU, 0);
  for (let i = 0; i < 18; i++) {
    const ang = a0 + (i * TAU) / 18;
    const d = rand(470, 250);
    const x = clamp(p.x + Math.cos(ang) * d, m, world.w - m);
    const y = clamp(p.y + Math.sin(ang) * d, m, world.h - m);
    if (blockedAt(x, y, z.r + 14)) continue;
    dust(z.x, z.y, 6);
    z.x = x; z.y = y; z.vx = 0; z.vy = 0;
    z.hunt = true; z.target = null; z.stuckT = 0; z.spawnT = 0.25;
    dust(z.x, z.y, 6);
    return true;
  }
  return false;
}

/**
 * Take a stuck straggler out of the wave without crediting the player: it must not award score,
 * XP or a kill, or a stalled wave silently becomes a farming loop.
 */
function despawnStraggler(z) {
  if (!z || z.dead) return;
  z.dead = true;
  z.despawned = true;
  const i = G.zombies.indexOf(z);
  if (i >= 0) G.zombies.splice(i, 1);
  dust(z.x, z.y, 8);
}

export function completeWave() {
  G.waveActive = false;
  G.intermission = 5.5;
  const p = G.player;
  const bonus = 120 * G.wave;
  G.score += bonus;
  G.lastWaveBonus = bonus;
  if (p) {
    if (p.stats.waveHeal > 0) healPlayer(p.stats.waveHeal);
    for (const k of Object.keys(p.gear)) giveAmmo(p, k, WEAPONS[k].mag);
  }
  audio.levelup();
  say(`WAVE ${G.wave} CLEAR`, `+${bonus} bonus · ${Math.ceil(G.intermission)}s to regroup`, 'big', 2400);
}

export function resetWaves() {
  G.spawnQueue.length = 0;
  G.waveActive = false;
  G.intermission = 0;
  G.wave = 0;
  G.waveTotal = 0;
  G.spawnTimer = 0;
  G.bossWave = false;
  G.converged = false;
  G.waveKind = 'swarm';
  G.breaches = [];
  G.headshots = 0;
  G.lastWaveBonus = 0;
  G.waveStartTime = 0;
  if (G.tracers) G.tracers.length = 0;
}

// Banners live in the DOM (ui.js). main.js installs this hook; no-op in tests.
function say(a, b, c, d) {
  if (typeof globalThis.__dzBanner === 'function') globalThis.__dzBanner(a, b, c, d);
}
