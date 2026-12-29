// Every place damage is applied. Kept import-light (no zombie/player modules) so it
// sits at the bottom of the dependency graph and can be called by anything.

import { G } from './state.js';
import { ZTYPES, XP_GROWTH, XP_BASE, COLORS } from './const.js';
import { bloodSplat, gib, explosionFx, dmgText, corpse, shockwave, dust } from './fx.js';
import { audio } from './audio.js';
import { world } from './world.js';
import { shake } from './camera.js';
import { rand, angleTo, dist2, swapRemove } from './utils.js';

export function xpForLevel(level) {
  return Math.round(XP_BASE * Math.pow(XP_GROWTH, level - 1));
}

export function addXp(n) {
  const p = G.player;
  if (!p || p.dead) return;
  p.xp += n;
  let need = xpForLevel(p.level);
  while (p.xp >= need) {
    p.xp -= need;
    p.level++;
    p.pendingLevels++;
    need = xpForLevel(p.level);
  }
}

export function awardScore(z, mult = 1) {
  const t = ZTYPES[z.type];
  G.lastKillTime = G.time;
  G.score += Math.round(t.score * mult * (1 + Math.min(1, G.streak * 0.02)));
  G.kills++;
  G.streak++;
  G.streakTimer = 3;
  addXp(t.xp);
}

/**
 * Damage a zombie. Returns true if this hit killed it.
 * opts: { angle, knock, crit, source, explosive, burn }
 */
export function damageZombie(z, dmg, opts = {}) {
  if (z.dead) return false;
  const t = ZTYPES[z.type];
  const final = Math.max(1, Math.round(dmg));
  z.hp -= final;
  z.flash = 0.1;
  z.aggro = 1;
  const a = opts.angle ?? angleTo(z.x, z.y, G.player ? G.player.x : z.x, G.player ? G.player.y : z.y);

  if (opts.crit) dmgText(z.x, z.y - t.radius, final, '#ffe66d', 18);
  else if (opts.showNumbers !== false && final > 0) dmgText(z.x, z.y - t.radius, final, '#ffffff', 13);

  bloodSplat(z.x + Math.cos(a) * t.radius * 0.4, z.y + Math.sin(a) * t.radius * 0.4, a,
    opts.crit ? 12 : 6, z.type === 'spitter' ? '#9b5de5' : COLORS.blood);
  if (opts.crit) audio.gib(); else audio.hit(opts.crit ? 1.6 : 1);

  const kb = (opts.knock ?? 120) * (t.knockTake ?? 1) * (opts.knockMul ?? 1);
  if (kb > 0) {
    z.vx += Math.cos(a) * kb;
    z.vy += Math.sin(a) * kb;
  }
  if (opts.burn) { z.burn = Math.max(z.burn ?? 0, 2.6); z.burnDps = opts.burnDps ?? 12; }

  if (z.hp <= 0) { killZombie(z, a); return true; }
  return false;
}

export function killZombie(z, angle = rand(Math.PI * 2)) {
  if (z.dead) return;
  const t = ZTYPES[z.type];
  z.dead = true;
  const bonus = z.buff ? z.buff : 1;
  awardScore(z, bonus);
  gib(z.x, z.y, t.body, t.skin);
  corpse(z.x, z.y, t.radius, z.type, angle);
  dust(z.x, z.y, 3);
  if (t.blast) explode(z.x, z.y, t.blast.r, t.blast.dmg, { color: '#a4bd5a', poison: true });
  if (t.boss) {
    shake(16);
    G.flash = 0.5;
    shockwave(z.x, z.y, 260, '#ff6b6b');
  }
  audio.gib();
}

/** Area damage that hits zombies, the player and destructible barrels. */
export function explode(x, y, r, dmg, opts = {}) {
  explosionFx(x, y, r, opts.color ?? '#ff9f1c');
  audio.explosion();
  shake(Math.min(18, 6 + r / 16));
  const p = G.player;
  if (opts.hurtPlayer !== false && p && !p.dead) {
    const d = Math.sqrt(dist2(x, y, p.x, p.y));
    if (d < r + p.r) {
      const f = 1 - d / (r + p.r);
      hurtPlayer(dmg * f * 0.55, { angle: angleTo(x, y, p.x, p.y) });
    }
  }
  for (const z of G.zombies) {
    if (z.dead) continue;
    const d = Math.sqrt(dist2(x, y, z.x, z.y));
    const zr = d - ZTYPES[z.type].radius;
    if (zr < r) {
      const f = Math.max(0.25, 1 - zr / r);
      damageZombie(z, dmg * f, {
        angle: angleTo(x, y, z.x, z.y), knock: 240 * f, showNumbers: f > 0.5,
      });
      if (z.burn && opts.poison) z.burn = Math.max(z.burn, 1.6);
    }
  }
  // chain-detonate barrels (queued so it stays inside the fixed timestep)
  for (const o of world.obstacles) {
    if (o.dead || o.kind !== 'barrel') continue;
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    if (dist2(cx, cy, x, y) < (r + 20) * (r + 20)) {
      o.dead = true;
      G.timers.push({ t: 0.12, fn: () => explode(cx, cy, 120, 46, { hurtPlayer: true }) });
    }
  }
}

export function updateTimers(dt) {
  for (let i = G.timers.length - 1; i >= 0; i--) {
    const tm = G.timers[i];
    tm.t -= dt;
    if (tm.t <= 0) { swapRemove(G.timers, i); tm.fn(); }
  }
}

export function hurtPlayer(amount, opts = {}) {
  const p = G.player;
  if (!p || p.dead || p.invuln > 0) return false;
  if (p.dashT > 0 && !opts.ignoreDash) return false;
  const dmg = Math.max(1, Math.round(amount));
  p.hp -= dmg;
  p.invuln = 0.45;
  p.hitFlash = 0.4;
  G.flash = Math.min(0.85, 0.24 + dmg / 120);
  shake(5 + dmg * 0.25);
  dmgText(p.x, p.y - 22, `-${dmg}`, COLORS.hpLow, 17);
  bloodSplat(p.x, p.y, opts.angle ?? rand(Math.PI * 2), 8, '#c81d25');
  audio.hurt();
  G.streak = 0;
  if (p.hp <= 0) {
    p.hp = 0;
    p.dead = true;
    explosionFx(p.x, p.y, 60, '#c81d25');
  }
  return true;
}

export function healPlayer(amount) {
  const p = G.player;
  if (!p || p.dead) return;
  const before = p.hp;
  p.hp = Math.min(p.maxHp, p.hp + amount);
  const gained = Math.round(p.hp - before);
  if (gained > 0) {
    dmgText(p.x, p.y - 26, `+${gained}`, COLORS.hp, 16);
    shockwave(p.x, p.y, 40, '#59f29a');
  }
}
