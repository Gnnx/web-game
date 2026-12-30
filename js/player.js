// Player controller: movement, dash, aiming, weapon handling, firing.

import { G } from './state.js';
import { PLAYER, WEAPONS, VIEW3D } from './const.js';
import { resolveShot, aimDir, muzzleFrom } from './shoot3d.js';
import { damp, rand, angleTo, dist2, normAngle } from './utils.js';
import { collideCircle } from './world.js';
import { muzzleFlash, dust, shockwave, burst } from './fx.js';
import { audio } from './audio.js';
import { healPlayer, damageZombie } from './harm.js';
import { camOffset, shake } from './camera.js';

export function baseStats() {
  return {
    dmgMul: 1,
    rofMul: 1,
    speedMul: 1,
    maxHpBonus: 0,
    pierce: 0,
    extraShots: 0,
    spreadMul: 1,
    crit: 0.05,
    critMul: 2,
    knockMul: 1,
    lifesteal: 0,
    explosive: 0,
    burn: 0,
    magnet: 1,
    dashCdMul: 1,
    dashIFrames: 0,
    regen: 0,
    nova: 0,
    ammoMul: 1,
    waveHeal: 0,
    slowAura: 0,
    pickupLuck: 0,
  };
}

export function spawnPlayer() {
  const p = {
    x: 1300, y: 900, vx: 0, vy: 0, r: PLAYER.radius,
    aim: 0, hp: PLAYER.hp, maxHp: PLAYER.hp,
    level: 1, xp: 0, pendingLevels: 0,
    fireCd: 0, reloadT: 0, invuln: 0, hitFlash: 0, dashT: 0, dashCd: 0, dashA: 0,
    walk: 0, recoil: 0, muzzleT: 0, novaT: 0, dead: false, hurtAngle: 0,
    weapon: 'pistol', owned: { pistol: true },
    gear: {},
    stats: baseStats(),
    upgrades: {},
    shots: 0,
  };
  for (const k in WEAPONS) {
    p.gear[k] = { mag: WEAPONS[k].mag, reserve: k === 'pistol' ? Infinity : 0 };
  }
  G.player = p;
  return p;
}

export function weaponOf(p) {
  return WEAPONS[p.weapon];
}

export function unlockWeapon(p, id) {
  if (!WEAPONS[id]) return false;
  p.owned[id] = true;
  giveAmmo(p, id, WEAPONS[id].reserve === Infinity ? 0 : WEAPONS[id].mag * 3);
  switchWeapon(p, id);
  return true;
}

export function switchWeapon(p, id) {
  if (!WEAPONS[id] || !p.owned[id] || p.weapon === id) return false;
  p.weapon = id;
  p.reloadT = 0;
  audio.ui(true);
  return true;
}

export function cycleWeapon(p, dir = 1) {
  const owned = Object.keys(p.owned);
  if (owned.length <= 1) return;
  owned.sort((a, b) => WEAPONS[a].rank - WEAPONS[b].rank);
  const i = owned.indexOf(p.weapon);
  switchWeapon(p, owned[(i + dir + owned.length) % owned.length]);
}

export function giveAmmo(p, id, amount) {
  const g = p.gear[id];
  if (!g || g.reserve === Infinity) return;
  const cap = WEAPONS[id].mag * 8;
  g.reserve = Math.min(cap, g.reserve + Math.max(1, Math.round(amount * p.stats.ammoMul)));
}

function reloadTime(p) {
  return weaponOf(p).reload * (p.stats.rofMul > 1 ? 0.9 : 1);
}

export function startReload(p) {
  const w = weaponOf(p);
  const g = p.gear[p.weapon];
  if (p.reloadT > 0 || g.mag >= w.mag || g.reserve <= 0) return;
  p.reloadT = reloadTime(p);
  audio.ui(false);
}

function finishReload(p) {
  const w = weaponOf(p);
  const g = p.gear[p.weapon];
  const need = w.mag - g.mag;
  const take = g.reserve === Infinity ? need : Math.min(need, g.reserve);
  g.mag += take;
  if (g.reserve !== Infinity) g.reserve -= take;
}

function autoSwap(p) {
  const owned = Object.keys(p.owned).filter((k) => k !== p.weapon && (p.gear[k].mag > 0 || p.gear[k].reserve > 0));
  owned.sort((a, b) => WEAPONS[b].rank - WEAPONS[a].rank);
  if (owned.length) switchWeapon(p, owned[0]);
}

// ------------------------------------------------------------------- firing

export function fireWeapon(p, aimAngle) {
  const w = weaponOf(p);
  const g = p.gear[p.weapon];
  if (p.fireCd > 0 || p.reloadT > 0 || p.dashT > 0) return;
  if (g.mag <= 0) {
    if (g.reserve > 0) startReload(p);
    else autoSwap(p);
    return;
  }

  const s = p.stats;
  const shots = Math.max(1, w.pellets + s.extraShots);
  const spread = w.spread * s.spreadMul;
  const critRoll = Math.random() < s.crit;
  const mx = p.x + Math.cos(aimAngle) * (p.r + 17);
  const my = p.y + Math.sin(aimAngle) * (p.r + 17);
  // 3D mode resolves each pellet as a pitch-aware ray instead of a travelling projectile
  const three = G.view === '3d' && G.look;

  for (let i = 0; i < shots; i++) {
    const frac = shots === 1 ? 0 : i / (shots - 1) - 0.5;
    const t = shots === 1 ? rand(spread, -spread) : frac * spread * 2 + rand(spread * 0.4, -spread * 0.4);
    const a = aimAngle + t;
    const dmg = w.dmg * s.dmgMul * (1 - Math.min(0.45, s.extraShots * 0.09)) * (critRoll ? s.critMul : 1);

    if (three) {
      const origin = [p.x * VIEW3D.S, VIEW3D.eye, p.y * VIEW3D.S];
      const dir = aimDir(a, G.look.pitch);
      resolveShot(origin, dir, {
        muzzle: muzzleFrom(origin, a, G.look.pitch),
        dmg: Math.round(dmg),
        knock: w.knock * s.knockMul,
        pierce: w.pierce + s.pierce,
        crit: critRoll,
        explosive: w.id === 'launcher' ? true : s.explosive > 0 && Math.random() < s.explosive,
        splash: w.splash ? w.splash * (1 + s.explosive) : 0,
        burn: s.burn,
        color: critRoll ? '#fff3a3' : w.color,
        range: (w.speed * (w.id === 'dmr' ? 1.15 : 0.75)) * VIEW3D.S,
      });
      continue;
    }

    G.bullets.push({
      x: mx, y: my, px: mx, py: my,
      a, sp: w.speed * rand(1.05, 0.95),
      dmg: Math.round(dmg),
      pierce: w.pierce + s.pierce,
      hitsLeft: w.pierce + s.pierce + 1,
      hitIds: [],
      life: w.id === 'dmr' ? 1.15 : 0.75,
      color: critRoll ? '#fff3a3' : w.color,
      len: w.bulletLen, w: w.bulletW,
      knock: w.knock * s.knockMul,
      crit: critRoll,
      explosive: w.id === 'launcher' ? true : s.explosive > 0 && Math.random() < s.explosive,
      splash: w.splash ? w.splash * (1 + s.explosive) : 0,
      burn: s.burn,
    });
  }

  g.mag--;
  p.shots++;
  p.fireCd = w.interval / s.rofMul;
  p.muzzleT = 0.06;
  p.recoil = Math.min(6, p.recoil + (w.id === 'shotgun' ? 5 : 2));
  p.vx -= Math.cos(aimAngle) * (w.id === 'shotgun' ? 95 : 20);
  p.vy -= Math.sin(aimAngle) * (w.id === 'shotgun' ? 95 : 20);
  muzzleFlash(mx, my, aimAngle, w.color, w.id === 'shotgun' ? 1.6 : 1);
  audio.shoot(w.id);
  shake(w.id === 'shotgun' || w.id === 'launcher' ? 3.4 : w.id === 'dmr' ? 2.2 : 1);
  if (g.mag <= 0) { if (g.reserve > 0) startReload(p); else autoSwap(p); }
}

// ------------------------------------------------------------------ update

export function updatePlayer(p, dt, input) {
  const s = p.stats;

  // --- aim ---
  if (G.view === '3d' && G.look) {
    // first person: the camera *is* the aim, so yaw/pitch come from mouse-look, not the cursor
    p.aim = G.look.yaw;
  } else {
  const stick = input.sticks.aim;
  if (stick.active && (Math.abs(stick.dx) + Math.abs(stick.dy) > 0.06)) {
    p.aim = Math.atan2(stick.dy, stick.dx);
  } else if (input.touch) {
    const near = nearestZombie(p);
    if (near) p.aim = angleTo(p.x, p.y, near.x, near.y);
  } else {
    const wx = input.mouse.x + camOffset.x;
    const wy = input.mouse.y + camOffset.y;
    p.aim = angleTo(p.x, p.y, wx, wy);
  }
  }
  p.aim = normAngle(p.aim);

  // --- movement ---
  const mv = input.moveAxis;
  const speed = PLAYER.speed * s.speedMul;
  // In top-down the input axes already *are* the world axes (the camera never rotates). In first
  // person they are not: the camera swings with the aim, so W has to mean "walk into the screen"
  // instead of "walk along +x". Without this, turning the view 180 degrees makes the keys run
  // backwards — which is exactly the "controls are inverted" report.
  // forward = (cos aim, sin aim), right = (-sin aim, cos aim) in the y-down sim frame, and the
  // stick reports forward as -y, so the two contributions are:
  let mvx = mv.x, mvy = mv.y;
  if (G.view === '3d') {
    const ca = Math.cos(p.aim), sa = Math.sin(p.aim);
    mvx = -mv.x * sa - mv.y * ca;
    mvy = mv.x * ca - mv.y * sa;
  }
  if (p.dashT > 0) {
    p.dashT -= dt;
    const k = 0.55 + 0.45 * clamp01(p.dashT / PLAYER.dashTime);
    p.vx = Math.cos(p.dashA) * PLAYER.dashSpeed * k;
    p.vy = Math.sin(p.dashA) * PLAYER.dashSpeed * k;
    if (Math.random() < 0.8) dust(p.x, p.y, 1);
  } else {
    p.vx = damp(p.vx, mvx * speed, PLAYER.accel, dt);
    p.vy = damp(p.vy, mvy * speed, PLAYER.accel, dt);
    if (p.reloadT > 0) { p.vx *= 0.93; p.vy *= 0.93; }
  }
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  collideCircle(p);
  p.walk += dt * (2 + Math.hypot(p.vx, p.vy) / 42);

  // --- dash ---
  p.dashCd = Math.max(0, p.dashCd - dt);
  const dashPressed = input.consumePressed('Space') || input.consumePressed('ShiftLeft') || input.consumePressed('ShiftRight');
  if (dashPressed && p.dashCd <= 0 && p.dashT <= 0 && !p.dead) {
    const a = mv.m > 0.15 ? Math.atan2(mvy, mvx) : p.aim;
    p.dashA = a;
    p.dashT = PLAYER.dashTime;
    p.invuln = Math.max(p.invuln, PLAYER.dashInvuln + s.dashIFrames);
    p.dashCd = PLAYER.dashCd * s.dashCdMul;
    shockwave(p.x, p.y, 52, '#bfe9ff');
    burst(p.x, p.y, 12, { color: '#9fd8ff', speedMax: 260, speedMin: 60, lifeMax: 0.4, sizeMax: 3, kind: 'spark' });
    audio.ui(true);
  }
  p.invuln = Math.max(0, p.invuln - dt);
  p.hitFlash = Math.max(0, p.hitFlash - dt * 2.4);
  p.muzzleT = Math.max(0, p.muzzleT - dt);
  p.recoil = damp(p.recoil, 0, 10, dt);

  // --- weapons ---
  p.fireCd = Math.max(0, p.fireCd - dt);
  if (p.reloadT > 0) {
    p.reloadT -= dt;
    if (p.reloadT <= 0) { p.reloadT = 0; finishReload(p); }
  }
  if (input.fireHeld && !p.dead) fireWeapon(p, p.aim);
  if (input.consumePressed('KeyR')) startReload(p);
  if (input.consumePressed('KeyQ')) cycleWeapon(p, -1);
  if (input.consumePressed('KeyE')) cycleWeapon(p, 1);

  // --- passives ---
  if (s.regen > 0 && p.hp < p.maxHp) healPlayer(s.regen * dt);
  if (s.nova > 0) {
    p.novaT -= dt;
    if (p.novaT <= 0) {
      p.novaT = s.nova.every;
      shockwave(p.x, p.y, s.nova.r, '#ff8fa3');
      shake(7);
      audio.explosion();
      for (const z of G.zombies) {
        if (z.dead) continue;
        const rr = s.nova.r + z.r;
        if (dist2(p.x, p.y, z.x, z.y) < rr * rr) {
          damageZombie(z, s.nova.dmg, { angle: angleTo(p.x, p.y, z.x, z.y), knock: 340 });
        }
      }
    }
  }
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function nearestZombie(p, maxD = 900) {
  let best = null, bd = maxD * maxD;
  for (const z of G.zombies) {
    if (z.dead) continue;
    const d = dist2(p.x, p.y, z.x, z.y);
    if (d < bd) { bd = d; best = z; }
  }
  return best;
}
