// 3D shot resolution. Pure maths, no three.js import — so it runs (and is tested) headless.
//
// Convention: the sim lives on the XZ ground plane (world units), Y is up in metres.
// world (x, y)  ->  3D (x * S, height, y * S)

import { G } from './state.js';
import { VIEW3D, ZTYPES } from './const.js';
import { world, solidObstacle } from './world.js';
import { hitSpheres, PART_PRIORITY } from './models3d.js';
import { clamp } from './utils.js';

const S = VIEW3D.S;
// metres of tolerance for treating overlapping zone volumes as one hit surface

/**
 * Is a point inside a hit volume from hitSpheres? Shared by the tests and the renderer so
 * there is exactly one definition of "inside the body".
 */
export function insideVolume(p, v) {
  return Math.abs(p[0] - v.c[0]) <= v.h[0] && Math.abs(p[1] - v.c[1]) <= v.h[1] && Math.abs(p[2] - v.c[2]) <= v.h[2];
}

/** Distance from a ray to a volume's centre axis, used to rank overlapping zones. */
export function volumeHitT(ox, oy, oz, dx, dy, dz, v, at) {
  return rayBox(
    ox - at[0], oy - at[1], oz - at[2], dx, dy, dz,
    [v.c[0] - v.h[0], v.c[1] - v.h[1], v.c[2] - v.h[2]],
    [v.c[0] + v.h[0], v.c[1] + v.h[1], v.c[2] + v.h[2]]
  );
}

/** The torso volume aim assist should pull toward (never horns or spikes). */
function chestAnchor(z) {
  const hs = hitSpheres(z);
  const chest = hs.find((h) => h.key === 'chest');
  return chest ? chest.c : hs[0].c;
}

export const toMetres = (u) => u * S;
export const toWorld = (m) => m / S;

/** Ray vs sphere. Returns the forward distance along the ray or -1. */
export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r) {
  const px = cx - ox, py = cy - oy, pz = cz - oz;
  const tca = px * dx + py * dy + pz * dz;
  const d2 = px * px + py * py + pz * pz - tca * tca;
  const r2 = r * r;
  if (d2 > r2) return -1;
  const thc = Math.sqrt(r2 - d2);
  const t0 = tca - thc;
  if (t0 > 0) return t0;
  return tca + thc > 0 ? 0 : -1;   // started inside
}

/** Ray vs axis-aligned box (slab method). Returns entry distance or -1. */
export function rayBox(ox, oy, oz, dx, dy, dz, min, max) {
  let tmin = 0, tmax = Infinity;
  const o = [ox, oy, oz], d = [dx, dy, dz];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-8) {
      if (o[i] < min[i] || o[i] > max[i]) return -1;
      continue;
    }
    let t1 = (min[i] - o[i]) / d[i];
    let t2 = (max[i] - o[i]) / d[i];
    if (t1 > t2) { const q = t1; t1 = t2; t2 = q; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  return tmin > 0 ? tmin : -1;
}

const _boxes = [];
let _boxesFor = -1;

// The cache cannot key on the array length alone: destroying a barrel flips `dead` without
// removing it, so the length is unchanged and the shot would keep bouncing off shrapnel.
// Keying on the count of *live solid* props catches that in one cheap pass.
function liveSolidCount() {
  let n = 0;
  for (const o of world.obstacles) if (!o.dead && solidObstacle(o)) n++;
  return n;
}

function obstacleBoxes() {
  const sig = world.obstacles.length * 1000 + liveSolidCount();
  if (_boxesFor === sig && _boxes.length) return _boxes;
  _boxes.length = 0;
  for (const o of world.obstacles) {
    if (o.dead || !solidObstacle(o)) continue;
    const h = VIEW3D.heights[o.kind] ?? 1;
    _boxes.push({
      o,
      min: [o.x * S, 0, o.y * S],
      max: [(o.x + o.w) * S, h, (o.y + o.h) * S],
    });
  }
  _boxesFor = sig;
  return _boxes;
}

export function invalidateObstacleCache() { _boxesFor = -1; }

/**
 * Resolve one hitscan shot.
 * @returns {{hit:string, point:number[], dist:number, zombie?:object, part?:object,
 *            obstacle?:object, tracers:number[]}}
 */
export function castShot(origin, dir, opts = {}) {
  const ox = origin[0], oy = origin[1], oz = origin[2];
  let [dx, dy, dz] = dir;
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len; dy /= len; dz /= len;

  // Aim assist: an angular cone in radians. Only near-misses are guided, so a shot
  // aimed at open space never teleports onto a body. Distance-aware preference:
  // the closest body inside the cone wins.
  const assist = opts.assist || 0;
  if (assist > 0) {
    let best = null, bestScore = Infinity;
    for (const z of G.zombies) {
      if (z.dead) continue;
      const c = chestAnchor(z);
      const ax = z.x * S + c[0] - ox, ay = c[1] - oy, az = z.y * S + c[2] - oz;
      const t = ax * dx + ay * dy + az * dz;   // forward distance to the projection
      if (t <= 0.5 || t > (opts.range || 90)) continue;
      const len = Math.hypot(ax, ay, az) || 1;
      const cos = t / len;
      const ang = Math.acos(Math.min(1, cos));
      if (ang > assist) continue;
      const score = t * (1 + ang / assist);
      if (score < bestScore) { bestScore = score; best = { x: z.x * S + c[0], y: c[1], z: z.y * S + c[2], t }; }
    }
    if (best) {
      const ax = best.x - ox, ay = best.y - oy, az = best.z - oz;
      const al = Math.hypot(ax, ay, az) || 1;
      const w = 0.75;                          // guide, don't snap
      dx = dx * (1 - w) + (ax / al) * w;
      dy = dy * (1 - w) + (ay / al) * w;
      dz = dz * (1 - w) + (az / al) * w;
      const nl = Math.hypot(dx, dy, dz) || 1;
      dx /= nl; dy /= nl; dz /= nl;
    }
  }

  const range = opts.range || 90;
  // world geometry first (you cannot shoot through a wall)
  let wallT = range, wallBox = null;
  for (const b of obstacleBoxes()) {
    const t = rayBox(ox, oy, oz, dx, dy, dz, b.min, b.max);
    if (t > -1 && t < wallT) { wallT = t; wallBox = b; }
  }

  // Then bodies, in two stages.
  //
  // 1) Which body: the nearest *surface* along the ray, so a zombie standing in front of another
  //    one absorbs the shot.
  // 2) Which part: at close range the zone volumes overlap along the ray (a steep up-close ray to
  //    the skull passes through the thighs first), so nearest-surface alone would credit legs for
  //    a shot aimed dead at the head. Instead credit the volume the ray is actually pointing into,
  //    measured by how closely its centre aligns with the ray. That is also what the player
  //    perceives, and it stops a grazed torso from being upgraded into a free headshot.
  let bestT = Infinity, bestZ = null;
  const cands = [];
  for (const z of G.zombies) {
    if (z.dead) continue;
    const zx = z.x * S, zz = z.y * S;
    for (const hs of hitSpheres(z)) {
      const t = volumeHitT(ox, oy, oz, dx, dy, dz, hs, [zx, 0, zz]);
      if (t < 0 || t >= wallT) continue;
      if (t < bestT) { bestT = t; bestZ = z; }
      cands.push({ z, hs, t, cx: zx + hs.c[0], cy: hs.c[1], cz: zz + hs.c[2] });
    }
  }

  if (bestZ) {
    // Rank by how squarely the ray points into each candidate volume; zone priority only decides
    // genuine ties (sub-degree differences), so aiming at the legs never reads as a chest shot.
    const TIE = 0.02;                                    // radians of ambiguity treated as equal aim
    let bestPart = null, bestAng = Infinity, bestPri = -1;
    for (const c of cands) {
      if (c.z !== bestZ) continue;
      const vx = c.cx - ox, vy = c.cy - oy, vz = c.cz - oz;
      const l = Math.hypot(vx, vy, vz) || 1;
      const ang = Math.acos(Math.min(1, Math.max(-1, (vx * dx + vy * dy + vz * dz) / l)));
      const pri = PART_PRIORITY[c.hs.key];
      if (ang < bestAng - TIE || (ang <= bestAng + TIE && pri > bestPri)) {
        bestAng = ang; bestPri = pri; bestPart = c.hs;
      }
    }
    const point = [ox + dx * bestT, oy + dy * bestT, oz + dz * bestT];
    return { hit: 'zombie', point, dist: bestT, zombie: bestZ, part: bestPart, dir: [dx, dy, dz] };
  }
  if (wallBox) {
    const point = [ox + dx * wallT, oy + dy * wallT, oz + dz * wallT];
    return { hit: 'world', point, dist: wallT, obstacle: wallBox.o, dir: [dx, dy, dz] };
  }
  return { hit: 'air', point: [ox + dx * range, oy + dy * range, oz + dz * range], dist: range, dir: [dx, dy, dz] };
}

// Three's camera looks down its local -Z, while the sim's `aim` angle uses the
// convention dir = (cos aim, sin aim) on the (x, z) plane. These two helpers keep the
// renderer, the hitscan and the offscreen markers agreeing on that mapping.

/** Camera yaw for three.js given a sim aim angle. */
export const cameraYaw = (aim) => -aim - Math.PI / 2;

/**
 * Yaw for a *model* whose front faces its own local +Z (zombies, props). Three builds that
 * forward as (sin 0, cos 0), so to point along the sim direction (cos a, sin a) we need
 * theta = pi/2 - a. Keeping this next to cameraYaw stops the two conventions drifting apart.
 */
export const modelYaw = (dirX, dirZ) => Math.PI / 2 - Math.atan2(dirZ, dirX);

/** World-space view direction (metres) for a sim aim angle + pitch. */
export function viewDir(aim, pitch = 0) {
  const cp = Math.cos(pitch);
  return [Math.cos(aim) * cp, Math.sin(pitch), Math.sin(aim) * cp];
}

/** Where the muzzle of the viewmodel sits, in metres, for a given camera pose. */
export function muzzlePoint(camPos, yaw, pitch, side = 0.16) {
  const fx = -Math.sin(yaw) * Math.cos(pitch);
  const fy = Math.sin(pitch);
  const fz = -Math.cos(yaw) * Math.cos(pitch);
  // right vector = forward x up
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  return [
    camPos[0] + fx * 0.55 + rx * side,
    camPos[1] + fy * 0.55 - 0.16,
    camPos[2] + fz * 0.55 + rz * side,
  ];
}

/** Is a world-space point (sim units, plus height in metres) in front of the camera? */
export function inFront(camPos, yaw, pitch, x, y, h) {
  const dx = x * S - camPos[0], dy = h - camPos[1], dz = y * S - camPos[2];
  const fx = -Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch);
  return dx * fx + dy * fy + dz * fz > 0;
}

export function clampPitch(p) { return clamp(p, -VIEW3D.pitchLimit, VIEW3D.pitchLimit); }

export { ZTYPES };
