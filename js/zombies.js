// Zombie types, spawning and flocking AI.

import { G } from './state.js';
import { ZTYPES, MAX_ZOMBIES } from './const.js';
import { TAU, clamp, rand, angleTo, dist2, pick, swapRemove } from './utils.js';
import { collideCircle, freeSpot, ringSpot, solidAt, world } from './world.js';
import { cam, shake } from './camera.js';
import { bloodSplat, dust, particle, shockwave } from './fx.js';
import { audio } from './audio.js';
import { damageZombie, hurtPlayer, killZombie } from './harm.js';

let uid = 1;
const tmpNear = [];
const PLAYER_PAD = 4;

export function waveHpScale(wave) {
  return 1 + (wave - 1) * 0.16 + Math.pow(Math.max(0, wave - 8), 1.35) * 0.05;
}

export function spawnZombie(type, opts = {}) {
  if (G.zombies.length >= MAX_ZOMBIES) return null;
  const t = ZTYPES[type];
  if (!t) return null;
  const p = G.player;
  let x, y;
  if (opts.x != null) {
    x = opts.x; y = opts.y;
  } else {
    const spot = spawnRingPoint(p ? p.x : world.w / 2, p ? p.y : world.h / 2, Math.max(cam.w, cam.h) * 0.6);
    x = spot.x; y = spot.y;
  }
  const buff = opts.buff ?? 1;
  const z = {
    id: uid++,
    type,
    x, y, vx: 0, vy: 0,
    r: t.radius * (opts.big ? 1.25 : 1),
    hp: Math.round(t.hp * waveHpScale(G.wave) * buff),
    maxHp: 1,
    speed: rand(t.speed[1], t.speed[0]) * (opts.fast ? 1.25 : 1) * (1 + Math.min(0.3, G.wave * 0.011)),
    dmg: t.dmg * (1 + Math.min(0.9, G.wave * 0.03)),
    attackT: rand(0.6),
    wobble: rand(TAU),
    jitter: rand(TAU),
    phase: rand(TAU),
    flash: 0,
    burn: 0,
    burnDps: 0,
    slow: 0,
    aggro: 0,
    dead: false,
    buff,
    charging: 0,
    chargeA: 0,
    hunt: false,
    stuckT: 0,
    lastD: 0,
    checkT: rand(0.5),
    roarT: rand(4, 1),
    spawnT: 0.35,
    target: null,
  };
  z.maxHp = z.hp;
  collideCircle(z);
  G.zombies.push(z);
  if (t.boss) {
    shockwave(z.x, z.y, 220, '#ff6b6b');
    audio.vocal('roar');
    G.flash = 0.3;
    shake(12);
  } else {
    dust(z.x, z.y, 2);
  }
  return z;
}

function spawnRingPoint(px, py, minR) {
  for (let i = 0; i < 40; i++) {
    const a = rand(TAU);
    const r = rand(minR * 1.6, minR);
    const x = clamp(px + Math.cos(a) * r, 130, world.w - 130);
    const y = clamp(py + Math.sin(a) * r, 130, world.h - 130);
    let ok = true;
    for (const o of world.obstacles) {
      if (o.dead) continue;
      if (x > o.x - 26 && x < o.x + o.w + 26 && y > o.y - 26 && y < o.y + o.h + 26) { ok = false; break; }
    }
    if (ok) return { x, y };
  }
  return freeSpot(minR, px, py, 24);
}

// ------------------------------------------------------------------- update

export function updateZombies(dt) {
  const p = G.player;
  const grid = G.grid;
  grid.clear();
  for (const z of G.zombies) grid.insert(z);

  const pr = p ? p.r : 15;
  const px = p ? p.x : -99999;
  const py = p ? p.y : -99999;

  for (let i = G.zombies.length - 1; i >= 0; i--) {
    const z = G.zombies[i];
    if (z.dead) { swapRemove(G.zombies, i); continue; }
    const t = ZTYPES[z.type];
    z.spawnT = Math.max(0, z.spawnT - dt);
    z.flash = Math.max(0, z.flash - dt * 5);
    z.attackT = Math.max(0, z.attackT - dt);
    z.phase += dt * (2 + z.speed / 60);
    z.wobble += dt * 1.6;

    if (z.burn > 0) {
      z.burn -= dt;
      z.hp -= z.burnDps * dt;
      if (Math.random() < dt * 14) {
        particle(z.x + rand(10, -10), z.y + rand(10, -10), {
          vx: rand(20, -20), vy: -rand(80, 30), life: 0.45, size: rand(5, 2),
          color: pick(['#ff9f1c', '#ffd166', '#ff5714']), kind: 'smoke', drag: 2,
        });
      }
      if (z.hp <= 0) { killZombie(z); continue; }
    }

    // ---- steering ----
    let sx = px, sy = py;
    if (!z.hunt && p && !p.dead && dist2(px, py, z.x, z.y) > 620 * 620 && Math.random() < dt * 0.5) {
      z.target = { x: clamp(px + rand(140, -140), 120, world.w - 120), y: clamp(py + rand(140, -140), 120, world.h - 120) };
    }
    if (z.target && dist2(z.x, z.y, px, py) < 460 * 460) z.target = null;
    if (z.target) { sx = z.target.x; sy = z.target.y; }

    let dx = sx - z.x, dy = sy - z.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;

    let speed = z.speed * (z.slow > 0 ? 0.45 : 1) * (z.hunt ? 2.1 : 1);
    if (z.hunt && p && !p.dead) {
      // lunging stragglers: they refuse to be kited
      z.lungeT = (z.lungeT || 0) - dt;
      if (z.lungeT <= 0 && d < 760) {
        z.lungeT = 2.4;
        const la = angleTo(z.x, z.y, px, py);
        z.vx += Math.cos(la) * 520;
        z.vy += Math.sin(la) * 520;
      }
    }
    z.slow = Math.max(0, z.slow - dt);

    if (t.ranged && p && !p.dead) {
      if (d < t.keepDist * 0.8) { dx = -dx; dy = -dy; }
      else if (d < t.keepDist * 1.2) { const nx2 = -dy, ny2 = dx; dx = nx2; dy = ny2; }
      if (d < t.keepDist * 1.6 && z.attackT <= 0 && z.spawnT <= 0) {
        z.attackT = t.attackCd;
        spitZombie(z, angleTo(z.x, z.y, px, py));
      }
    }

    if ((z.type === 'brute' || t.boss) && p && !p.dead) {
      z.charging = Math.max(0, z.charging - dt);
      if (t.boss && z.charging <= 0 && d < 540 && d > 130 && Math.random() < dt * 0.55) {
        z.charging = 0.8;
        z.chargeA = angleTo(z.x, z.y, px, py);
        shockwave(z.x, z.y, 96, '#ff6b6b');
        audio.vocal('roar');
      }
      if (z.charging > 0) {
        dx = Math.cos(z.chargeA); dy = Math.sin(z.chargeA);
        speed *= 3;
      }
    }

    // neighbour separation
    let sepx = 0, sepy = 0;
    const near = grid.near(z.x, z.y, z.r + 36, tmpNear);
    for (let n = 0; n < near.length; n++) {
      const o = near[n];
      if (o === z || o.dead) continue;
      const ox = z.x - o.x, oy = z.y - o.y;
      const mind = z.r + o.r;
      const od2 = ox * ox + oy * oy;
      if (od2 > mind * mind || od2 < 0.0001) continue;
      const od = Math.sqrt(od2);
      const push = (mind - od) / mind;
      sepx += (ox / od) * push;
      sepy += (oy / od) * push;
    }

    const sway = Math.sin(z.wobble * 1.7 + z.jitter) * 0.22;
    let mvx = dx - dy * sway + sepx * 2.6;
    let mvy = dy + dx * sway + sepy * 2.6;
    const ml = Math.hypot(mvx, mvy) || 1;
    mvx = (mvx / ml) * speed;
    mvy = (mvy / ml) * speed;

    const steer = clamp(dt * 6.5, 0, 1);
    z.vx += (mvx - z.vx) * steer;
    z.vy += (mvy - z.vy) * steer;
    z.x += z.vx * dt;
    z.y += z.vy * dt;

    // the player's body blocks zombies
    if (p && !p.dead) {
      const ddx = z.x - px, ddy = z.y - py;
      const mind = z.r + pr;
      const dd = Math.hypot(ddx, ddy);
      if (dd < mind && dd > 0.001) {
        const nx = ddx / dd, ny = ddy / dd;
        z.x += nx * (mind - dd) * 0.7;
        z.y += ny * (mind - dd) * 0.7;
        if (p.dashT > 0) {
          z.vx += nx * 300; z.vy += ny * 300;
          if (z.type !== 'brute' && !t.boss) damageZombie(z, 30, { angle: p.dashA, knock: 280, showNumbers: false });
        }
      }
    }

    collideCircle(z);

    // ---- anti-stall: recycle wedged / hopeless stragglers to the player's perimeter ----
    if (p && !p.dead && z.spawnT <= 0) {
      z.checkT -= dt;
      const d2p = dist2(z.x, z.y, px, py);
      if (z.checkT <= 0) {
        z.checkT = 0.5;
        const closed = z.lastD - d2p;
        if (closed < 20 * 20 && d2p > 260 * 260) z.stuckT++;
        else if (closed > 40 * 40) z.stuckT = 0;
        z.lastD = d2p;
        const wedged = !!solidAt(z.x, z.y);
        if (z.stuckT >= 3 || wedged) {
          recycle(z, px, py);
          z.stuckT = 0;
        }
      }
    }

    // ---- bite ----
    if (p && !p.dead && z.attackT <= 0 && z.spawnT <= 0) {
      const reach = z.r + pr + PLAYER_PAD;
      if (dist2(z.x, z.y, px, py) < reach * reach) {
        z.attackT = t.attackCd;
        const a = angleTo(z.x, z.y, px, py);
        bite(z, a);
      }
    }

    z.roarT -= dt;
    if (z.roarT <= 0) {
      z.roarT = rand(9, 4);
      if (dist2(z.x, z.y, px, py) < 640 * 640) audio.vocal(t.sound);
    }
  }
}

function recycle(z, px, py) {
  const spot = ringSpot(px, py, 320, 620);
  dust(z.x, z.y, 6);
  z.x = spot.x; z.y = spot.y;
  z.vx = 0; z.vy = 0;
  z.target = null;
  z.hunt = true;
  z.spawnT = 0.3;
  shockwave(z.x, z.y, 40, '#9be564');
  dust(z.x, z.y, 4);
}

function bite(z, angle) {
  const p = G.player;
  if (!p) return;
  const t = ZTYPES[z.type];
  const landed = hurtPlayer(z.dmg, { angle: angle + Math.PI });
  if (landed) {
    p.vx += Math.cos(angle) * 130;
    p.vy += Math.sin(angle) * 130;
  } else {
    particle(p.x + Math.cos(angle) * 16, p.y + Math.sin(angle) * 16, {
      vx: Math.cos(angle) * 60, vy: Math.sin(angle) * 60, life: 0.2, size: 6,
      color: 'rgba(255,255,255,0.55)', kind: 'ring', grow: 40, drag: 4,
    });
    z.vx -= Math.cos(angle) * 120;
    z.vy -= Math.sin(angle) * 120;
  }
  // infected boomers can burst on contact
  if (t.blast && !t.boss && z.hp < z.maxHp * 0.5 && Math.random() < 0.12) killZombie(z, angle);
}

function spitZombie(z, angle) {
  audio.shoot('zacid');
  G.zbullets.push({
    x: z.x + Math.cos(angle) * (z.r + 8), y: z.y + Math.sin(angle) * (z.r + 8),
    a: angle, sp: 330, r: 8, dmg: z.dmg * 0.85, life: 2.8,
    color: '#9be564', wob: rand(TAU),
  });
}

// ---- zombie projectiles (acid) ----
export function updateZombieBullets(dt) {
  const p = G.player;
  for (let i = G.zbullets.length - 1; i >= 0; i--) {
    const b = G.zbullets[i];
    b.life -= dt;
    b.x += Math.cos(b.a) * b.sp * dt;
    b.y += Math.sin(b.a) * b.sp * dt;
    if (Math.random() < dt * 20) {
      particle(b.x, b.y, { vx: rand(30, -30), vy: rand(30, -30), life: 0.3, size: rand(4, 1.5), color: '#6fbf3f', kind: 'dot', drag: 4 });
    }
    let kill = b.life <= 0;
    if (!kill && p && !p.dead) {
      const rr = b.r + p.r;
      if (dist2(b.x, b.y, p.x, p.y) < rr * rr) {
        hurtPlayer(b.dmg, { angle: b.a });
        bloodSplat(b.x, b.y, b.a + Math.PI, 6, '#7fbf3f');
        kill = true;
      }
    }
    if (kill) {
      if (b.life <= 0) {
        particle(b.x, b.y, { vx: 0, vy: 0, life: 0.2, size: b.r, color: '#9be564', kind: 'ring', grow: 40, drag: 0 });
      }
      swapRemove(G.zbullets, i);
    }
  }
}
