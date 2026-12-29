// Wave director: budget-based spawning, boss waves, intermissions, anti-stall pressure.

import { G } from './state.js';
import { SPAWN_TABLE, WEAPONS, MAX_ZOMBIES } from './const.js';
import { rand, weightedPick } from './utils.js';
import { spawnZombie } from './zombies.js';
import { scatterPickups } from './pickups.js';
import { giveAmmo } from './player.js';
import { damageZombie, healPlayer } from './harm.js';
import { audio } from './audio.js';
import { shake } from './camera.js';

const COST = { walker: 1, runner: 1.2, spitter: 2.2, boomer: 2.4, brute: 5, boss: 30 };

export function mixForWave(wave) {
  let mix = SPAWN_TABLE[0].mix;
  for (const row of SPAWN_TABLE) if (wave >= row.wave) mix = row.mix;
  return mix;
}

/** Roughly "how many zombie-lives" a wave is worth. */
export function waveBudget(wave) {
  return Math.round(8 + wave * 3.4 + Math.pow(wave, 1.55));
}

export function startWave(wave) {
  G.wave = wave;
  G.bossWave = wave % 5 === 0;
  G.spawnQueue = [];

  let budget = waveBudget(wave) * (G.bossWave ? 0.7 : 1);
  const mix = mixForWave(wave);
  let entries = Object.keys(mix).map((k) => [k, mix[k]]);
  let t = 0;
  let guard = 0;
  const spacing = Math.max(0.34, 1.05 - wave * 0.045);

  while (budget > 0.5 && G.spawnQueue.length < 240 && guard++ < 4000) {
    const type = weightedPick(entries);
    if (!type) break;
    const unit = COST[type] ?? 1;
    let burst = type === 'walker' || type === 'runner' ? 1 + Math.floor(rand(3.2)) : 1;
    burst = Math.max(1, Math.min(burst, Math.floor(budget / unit) || 0));
    if (burst < 1) {
      entries = entries.filter((e) => e[0] !== type);
      if (!entries.length) break;
      continue;
    }
    for (let i = 0; i < burst; i++) {
      G.spawnQueue.push({ type, t: t + i * 0.16, elite: Math.random() < Math.min(0.22, wave * 0.013) });
    }
    budget -= unit * burst;
    t += spacing * rand(1.5, 0.7);
  }

  if (G.bossWave) {
    G.spawnQueue.push({ type: 'boss', t: 2.2, elite: false });
    G.spawnQueue.push({ type: 'brute', t: 4, elite: true });
  }
  G.spawnQueue.sort((a, b) => a.t - b.t);

  G.spawnTimer = 0;
  G.waveStartTime = G.time;
  G.converged = false;
  G.lastKillTime = G.time;
  G.waveActive = true;
  G.waveTotal = G.spawnQueue.length;

  audio.waveStart(wave);
  scatterPickups(wave % 3 === 0 ? 3 : 2, wave % 4 === 0 ? ['medkit', 'weapon', 'ammo'] : ['medkit', 'ammo', 'ammo']);
  if (G.bossWave) shake(10);
  say(`WAVE ${wave}`, G.bossWave ? 'something huge is coming' : `${G.spawnQueue.length} hostiles inbound`, G.bossWave ? 'boss' : '', 2000);
}

export function updateWaves(dt) {
  if (!G.waveActive) {
    G.intermission -= dt;
    if (G.intermission <= 0) startWave(G.wave + 1);
    return;
  }

  // --- pressure valve: stragglers that nobody is fighting converge on the player ---
  const remaining = G.zombies.length + G.spawnQueue.length;
  const stalled = G.time - (G.lastKillTime || 0) > 5;
  const dragging = G.time - (G.waveStartTime || 0) > 60;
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
  // hard stop: no wave may ever outlast its time budget
  if (!G.spawnQueue.length && G.time - (G.waveStartTime || 0) > 90) {
    for (const z of G.zombies) if (z.type !== 'boss') damageZombie(z, 1e9, { showNumbers: false });
  }

  G.spawnTimer += dt;
  let spawned = 0;
  while (
    G.spawnQueue.length && G.spawnQueue[0].t <= G.spawnTimer &&
    G.zombies.length < MAX_ZOMBIES && spawned < 8
  ) {
    const s = G.spawnQueue.shift();
    spawnZombie(s.type, s.elite ? { buff: 1.75, big: s.type !== 'boss' && s.type !== 'runner' } : {});
    spawned++;
  }

  if (!G.spawnQueue.length && !G.zombies.length) completeWave();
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
  G.lastWaveBonus = 0;
  G.waveStartTime = 0;
}

// Banners live in the DOM (ui.js). main.js installs this hook; no-op in tests.
function say(a, b, c, d) {
  if (typeof globalThis.__dzBanner === 'function') globalThis.__dzBanner(a, b, c, d);
}
