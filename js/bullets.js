// Player bullets: swept collision, pierce, splash, lifesteal.

import { G } from './state.js';
import { ZTYPES } from './const.js';
import { clamp, dist2, swapRemove } from './utils.js';
import { blocksBullet, world } from './world.js';
import { bloodSplat, particle, sparkBurst, burst } from './fx.js';
import { audio } from './audio.js';
import { damageZombie, explode, healPlayer } from './harm.js';

const near = [];

/**
 * Bullet-vs-propaganda rules, shared by the 2D projectile loop and the 3D hitscan path so
 * barrels and props behave identically in both modes.
 */
export function hitObstacle(b, obs, at) {
  const x = at ? at[0] : b.x;
  const y = at ? at[1] : b.y;
  if (obs.kind === 'barrel') {
    obs.hp -= b.dmg;
    burst(x, y, 5, { color: '#ffd166', speedMax: 200, lifeMax: 0.3, sizeMax: 3, kind: 'spark' });
    if (obs.hp <= 0) {
      obs.dead = true;
      explode(obs.x + obs.w / 2, obs.y + obs.h / 2, 122, 52, { color: '#ff9f1c' });
    } else {
      audio.hit(0.7);
    }
  } else {
    sparkBurst(x, y, b.a, obs.kind === 'car' ? '#9fb4c7' : '#c9b28a');
    audio.hit(0.5);
  }
}

/**
 * Bullet-vs-zombie rules: damage, splash, burn, lifesteal, pierce bookkeeping.
 * Returns true when the bullet is spent and should be removed.
 */
export function hitZombie(b, z, at) {
  const x = at ? at[0] : b.x;
  const y = at ? at[1] : b.y;
  // the 3D hitscan path pre-multiplies damage by the body-part bonus and flags headshots
  // as crits, so it reuses this exact rule set rather than duplicating it
  damageZombie(z, b.dmg, { angle: b.a, knock: b.knock, crit: b.crit });

  if (b.explosive || b.splash) {
    explode(x, y, b.splash || 78, b.splash ? b.dmg * 0.85 : b.dmg * 0.6, { color: '#ff9f1c' });
    return true;
  }
  if (b.burn > 0) {
    z.burn = Math.max(z.burn, 2.2);
    z.burnDps = Math.max(z.burnDps || 0, b.burn * 6);
  }
  const pl = G.player;
  if (pl && pl.stats.lifesteal > 0 && z.dead) healPlayer(pl.stats.lifesteal);

  b.hitsLeft--;
  if (b.hitsLeft <= 0) {
    bloodSplat(x, y, b.a, 4, z.type === 'spitter' ? '#9b5de5' : '#8f1417');
    return true;
  }
  return false;
}

// did the swept segment hit a circle?
function segHitsCircle(x0, y0, x1, y1, cx, cy, r) {
  const dx = x1 - x0, dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((cx - x0) * dx + (cy - y0) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  return dist2(x0 + dx * t, y0 + dy * t, cx, cy) <= r * r;
}

export function updateBullets(dt) {
  const p = G.player;
  const grid = G.grid;

  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i];
    b.life -= dt;
    b.px = b.x;
    b.py = b.y;
    b.x += Math.cos(b.a) * b.sp * dt;
    b.y += Math.sin(b.a) * b.sp * dt;

    if (b.life <= 0 || b.x < 20 || b.y < 20 || b.x > world.w - 20 || b.y > world.h - 20) {
      swapRemove(G.bullets, i);
      continue;
    }

    // --- geometry ---
    const obs = blocksBullet(b.x, b.y);
    if (obs) {
      hitObstacle(b, obs);
      swapRemove(G.bullets, i);
      continue;
    }

    // --- zombies ---
    const mx = (b.px + b.x) / 2, my = (b.py + b.y) / 2;
    const half = Math.hypot(b.x - b.px, b.y - b.py) / 2;
    const candidates = grid.near(mx, my, half + 50, near);
    let gone = false;

    for (let n = 0; n < candidates.length; n++) {
      const z = candidates[n];
      if (z.dead || b.hitIds.includes(z.id)) continue;
      if (!segHitsCircle(b.px, b.py, b.x, b.y, z.x, z.y, z.r + 3)) continue;

      b.hitIds.push(z.id);
      if (hitZombie(b, z)) {
        gone = true;
        break;
      }
    }

    if (gone) { swapRemove(G.bullets, i); continue; }
    if (Math.random() < dt * 8) {
      particle(b.x, b.y, { vx: 0, vy: 0, life: 0.13, size: 2.2, color: b.color, kind: 'dot', drag: 6 });
    }
  }
}
