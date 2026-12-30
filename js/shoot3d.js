// Hitscan round resolution for first-person mode.
//
// A rifle round crosses this arena in ~10 ms, so a visible projectile adds nothing; a ray
// does, though, let the shot respect *pitch*, which is what makes a headshot aimable.
//
// This module only decides **where a round lands**. The damage rules themselves are the
// shared hitZombie/hitObstacle functions from bullets.js, and js/player.js still owns ammo,
// cooldowns, recoil, audio and the upgrade math, so 2D and 3D cannot drift apart.

import { G } from './state.js';
import { VIEW3D } from './const.js';
import { castShot } from './combat3d.js';
import { hitZombie, hitObstacle } from './bullets.js';
import { particle, dmgText, decal, bloodSplat } from './fx.js';
import { rand } from './utils.js';
import { audio } from './audio.js';

const S = VIEW3D.S;
const toSim = (m) => m / S;

/**
 * Resolve one pellet as an instantaneous ray.
 * @param {number[]} origin camera position in metres
 * @param {number[]} dir    unit view direction (yaw *and* pitch)
 * @param {object}   spec   { dmg, knock, pierce, crit, explosive, splash, burn, color, range }
 * @returns {object|null} shot summary, for tracers and the hit marker
 */
export function resolveShot(origin, dir, spec) {
  // rays leave the eye so the crosshair is truthful; tracers start at the gun barrel
  const muzzle = spec.muzzle || origin;
  const shot = castShot(origin, dir, { range: spec.range, assist: VIEW3D.aimAssist });
  const b = {
    x: toSim(shot.point[0]),
    y: toSim(shot.point[2]),
    a: Math.atan2(dir[2], dir[0]),
    dmg: spec.dmg,
    knock: spec.knock,
    pierce: spec.pierce,
    hitsLeft: (spec.pierce || 0) + 1,
    hitIds: [],
    crit: spec.crit,
    explosive: spec.explosive,
    splash: spec.splash,
    burn: spec.burn,
    color: spec.color,
    life: 0,
  };

  const out = { hit: shot.hit, point: shot.point, dist: shot.dist, part: shot.part, zombie: shot.zombie, spent: true };

  if (shot.hit === 'zombie' && shot.zombie) {
    b.hitIds.push(shot.zombie.id);
    const part = shot.part;
    let dmg = spec.dmg;
    let head = false;
    if (part) {
      if (part.key === 'head') head = true;
      else if (part.key === 'legs') dmg = Math.max(dmg * 0.85, dmg * part.mult);
      else dmg *= part.mult;
    }
    b.dmg = Math.max(1, Math.round(dmg));
    if (head) {
      b.crit = true;
      b.knock *= 1.5;
      G.headshots = (G.headshots || 0) + 1;
      audio.hit(2.4);
      dmgText(b.x, b.y + 24, 'HEADSHOT', '#ffe66d', 19);
      // the reticle lives in the DOM, so the view layer is told through the event hook
      if (G.onEvent) G.onEvent('headshot', { x: b.x, y: b.y, zone: part ? part.key : 'head' });
    }
    hitZombie(b, shot.zombie, [b.x, b.y, shot.point[1]]);
    // impact splash at the true height, so blood arcs off a headshot differently to a leg shot
    particle(b.x, b.y, {
      vx: dir[0] * 30, vy: dir[2] * 30, life: 0.18, size: 6, color: spec.color,
      kind: 'ring', h: shot.point[1], drag: 6, grow: 30,
    });
    out.zombie = shot.zombie;
    out.part = part;
    out.head = head;
  } else if (shot.obstacle) {
    hitObstacle(b, shot.obstacle, [b.x, b.y]);
    if (shot.obstacle.kind !== 'barrel') decal(b.x, b.y, rand(7, 3), '#14181d', 0.4);
  } else {
    out.spent = false;   // shot everything and kept flying
  }

  G.tracers.push({
    x1: toSim(muzzle[0]), y1: toSim(muzzle[2]), h1: muzzle[1],
    x2: b.x, y2: b.y, h2: shot.point[1],
    life: VIEW3D.tracerLife, max: VIEW3D.tracerLife,
    color: spec.color, width: spec.splash ? 3 : 1.4,
  });
  if (G.tracers.length > VIEW3D.maxTracers) G.tracers.shift();
  return out;
}

/**
 * Build a view direction from sim yaw + pitch. Kept here so the renderer, the shot and the
 * test suite all agree on one convention.
 */
export function aimDir(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [Math.cos(yaw) * cp, Math.sin(pitch), Math.sin(yaw) * cp];
}

/** Muzzle position: slightly right/below the eye, forward along the view axis. */
export function muzzleFrom(origin, yaw, pitch) {
  const d = aimDir(yaw, pitch);
  const r = [d[2], 0, -d[0]];
  const rl = Math.hypot(r[0], r[2]) || 1;
  return [
    origin[0] + (r[0] / rl) * VIEW3D.muzzleRight + d[0] * VIEW3D.muzzleFwd,
    origin[1] - VIEW3D.muzzleDown + d[1] * VIEW3D.muzzleFwd,
    origin[2] + (r[2] / rl) * VIEW3D.muzzleRight + d[2] * VIEW3D.muzzleFwd,
  ];
}

export { bloodSplat };
