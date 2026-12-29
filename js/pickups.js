// Pickups: medkits, ammo, weapon crates. Magnetised toward the player.

import { G } from './state.js';
import { WEAPONS, COLORS } from './const.js';
import { rand, dist2, swapRemove, weightedPick } from './utils.js';
import { freeSpot } from './world.js';
import { audio } from './audio.js';
import { healPlayer } from './harm.js';
import { giveAmmo } from './player.js';
import { shockwave, burst } from './fx.js';
import { toast } from './ui.js';

export const PICKUP_KINDS = {
  medkit: { color: '#46e07a', icon: '+', r: 15, life: 45, label: 'MEDKIT' },
  ammo: { color: '#ffcb3d', icon: '≡', r: 14, life: 45, label: 'AMMO' },
  weapon: { color: '#4fd1ff', icon: '▣', r: 16, life: 75, label: 'WEAPON' },
};

export function spawnPickup(kind, x, y) {
  const k = PICKUP_KINDS[kind];
  if (!k) return null;
  const it = {
    kind, x, y, r: k.r, life: k.life, max: k.life, bob: rand(Math.PI * 2),
    vx: rand(60, -60), vy: rand(60, -60), weapon: null, pulled: false,
  };
  if (kind === 'weapon') {
    const p = G.player;
    const unowned = Object.keys(WEAPONS).filter((w) => w !== 'pistol' && !(p && p.owned[w]));
    it.weapon = unowned.length ? unowned[Math.floor(Math.random() * unowned.length)]
      : weightedPick(Object.keys(WEAPONS).filter((w) => w !== 'pistol').map((w) => [w, 1]));
  }
  G.pickups.push(it);
  return it;
}

export function dropFromKill(z) {
  const p = G.player;
  if (!p) return;
  const t = p.stats.pickupLuck;
  const roll = Math.random();
  const hpFrac = p.hp / p.maxHp;
  if (roll < 0.035 + t * 0.5 + (hpFrac < 0.4 ? 0.05 : 0)) spawnPickup('medkit', z.x, z.y);
  else if (roll < 0.075 + t * 0.5) spawnPickup('ammo', z.x, z.y);
}

export function scatterPickups(n, kinds = ['medkit', 'ammo', 'weapon']) {
  const p = G.player;
  for (let i = 0; i < n; i++) {
    const s = freeSpot(200, p ? p.x : 0, p ? p.y : 0, 22);
    spawnPickup(kinds[i % kinds.length], s.x, s.y);
  }
}

export function updatePickups(dt) {
  const p = G.player;
  if (!p) return;
  const magnet = 92 * p.stats.magnet;
  for (let i = G.pickups.length - 1; i >= 0; i--) {
    const it = G.pickups[i];
    it.life -= dt;
    it.bob += dt * 4;
    it.x += it.vx * dt;
    it.y += it.vy * dt;
    it.vx *= 1 - Math.min(1, 6 * dt);
    it.vy *= 1 - Math.min(1, 6 * dt);

    const d2 = dist2(it.x, it.y, p.x, p.y);
    const pullR = magnet + it.r + p.r;
    if (d2 < pullR * pullR) {
      const d = Math.sqrt(d2) || 1;
      const k = 1 - d / pullR;
      it.x += ((p.x - it.x) / d) * (240 + 460 * k) * dt;
      it.y += ((p.y - it.y) / d) * (240 + 460 * k) * dt;
      it.pulled = true;
    }
    if (d2 < (p.r + it.r) * (p.r + it.r)) {
      collect(it);
      swapRemove(G.pickups, i);
      continue;
    }
    if (it.life <= 0) swapRemove(G.pickups, i);
  }
}

export function collect(it) {
  const p = G.player;
  if (it.kind === 'medkit') {
    healPlayer(32);
    G.score += 20;
    toast('MEDKIT +32');
    audio.pickup(true);
    burst(it.x, it.y, 14, { color: COLORS.hp, speedMax: 220, lifeMax: 0.5, sizeMax: 4 });
    shockwave(it.x, it.y, 46, '#59f29a');
  } else if (it.kind === 'ammo') {
    for (const k of Object.keys(p.gear)) giveAmmo(p, k, WEAPONS[k].mag * 2);
    toast('AMMO RESUPPLIED');
    audio.pickup(true);
    burst(it.x, it.y, 12, { color: COLORS.accent2, speedMax: 200, lifeMax: 0.5, sizeMax: 3.5 });
  } else if (it.kind === 'weapon') {
    const id = it.weapon;
    const fresh = !p.owned[id];
    p.owned[id] = true;
    giveAmmo(p, id, fresh ? WEAPONS[id].mag * 3 : WEAPONS[id].mag * 2);
    p.weapon = id;
    p.reloadT = 0;
    G.score += 40;
    toast(fresh ? `LOCKED ON: ${WEAPONS[id].name}` : `${WEAPONS[id].name} RESUPPLIED`);
    audio.levelup();
    burst(it.x, it.y, 20, { color: COLORS.xp, speedMax: 260, lifeMax: 0.6, sizeMax: 4 });
    shockwave(it.x, it.y, 70, '#4fd1ff');
  }
}
