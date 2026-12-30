// One source of truth for zombie proportions.
//
// The renderer builds its meshes from `zombieParts`, and the hitscan raycaster derives its
// head/chest/core/leg volumes from *the same layout*. That guarantees the rule that matters
// in a first-person shooter: if you can see the body, you can shoot it.

import { ZTYPES, VIEW3D } from './const.js';

const S = VIEW3D.S;   // world unit -> metres
const K = 0.5;        // collision radius -> body scale (keeps a walker ~1.85 m tall)

export function bodyScale(z) {
  const t = ZTYPES[z.type];
  return (z.r || t.radius) * S * K;
}

/**
 * Part layout for a zombie in its local space: x = side, y = up, z = forward (metres).
 * `pivot` marks where a limb hangs from so the renderer can rotate around shoulders/hips.
 * `rot` is a static pose applied once at build time (three's default XYZ euler order).
 */
export function zombieParts(type, r) {
  const t = ZTYPES[type];
  const R = (r || t.radius) * S * K;
  const tall = t.boss ? 0.92 : 1;

  // Silhouette is the only reliable way to read a threat type at a glance in first person,
  // so each kind carries distinguishing mass rather than just bigger numbers.
  const torsoW = type === 'brute' ? 2.5 : t.boss ? 2.7 : type === 'boomer' ? 2.3 : type === 'runner' ? 1.45 : 1.7;
  const torsoD = type === 'brute' ? 1.35 : t.boss ? 1.3 : type === 'boomer' ? 1.5 : 1.05;
  const armL = type === 'brute' ? 2.4 : t.boss ? 2.2 : type === 'runner' ? 2.4 : 2.1;

  const parts = [
    { key: 'torso', size: [torsoW * R, 2.4 * R, torsoD * R], pos: [0, 2.5 * R * tall, 0], skin: false },
    { key: 'head', size: [0.95 * R, 0.95 * R, 0.95 * R], pos: [0, 4.25 * R * tall, 0.1 * R], skin: true },
    { key: 'armL', size: [0.45 * R, 0.45 * R, armL * R], pos: [-(torsoW / 2 + 0.28) * R, 3.1 * R * tall, 0.75 * R], pivot: [-(torsoW / 2 + 0.28) * R, 3.9 * R * tall, 0], skin: false },
    { key: 'armR', size: [0.45 * R, 0.45 * R, armL * R], pos: [(torsoW / 2 + 0.28) * R, 3.1 * R * tall, 0.75 * R], pivot: [(torsoW / 2 + 0.28) * R, 3.9 * R * tall, 0], skin: false },
    { key: 'legL', size: [0.6 * R, 2.1 * R, 0.6 * R], pos: [-0.5 * R, 1.05 * R, 0], pivot: [-0.5 * R, 2.15 * R, 0], skin: false },
    { key: 'legR', size: [0.6 * R, 2.1 * R, 0.6 * R], pos: [0.5 * R, 1.05 * R, 0], pivot: [0.5 * R, 2.15 * R, 0], skin: false },
  ];

  const extras = [];
  if (type === 'runner') {
    extras.push({ key: 'spine', size: [0.45 * R, 0.45 * R, 1.6 * R], pos: [0, 3.5 * R, -1.05 * R], rot: [0.45, 0, 0] });
    extras.push({ key: 'clawL', size: [0.3 * R, 0.3 * R, 0.8 * R], pos: [-0.85 * R, 2.6 * R, 1.5 * R], rot: [0.2, 0, 0] });
    extras.push({ key: 'clawR', size: [0.3 * R, 0.3 * R, 0.8 * R], pos: [0.85 * R, 2.6 * R, 1.5 * R], rot: [0.2, 0, 0] });
  }
  if (type === 'brute') {
    extras.push({ key: 'shoulderL', size: [0.9 * R, 1.0 * R, 1.7 * R], pos: [-1.55 * R, 3.55 * R, 0], rot: [0, 0, -0.14] });
    extras.push({ key: 'shoulderR', size: [0.9 * R, 1.0 * R, 1.7 * R], pos: [1.55 * R, 3.55 * R, 0], rot: [0, 0, 0.14] });
    extras.push({ key: 'hump', size: [2.1 * R, 1.1 * R, 1.1 * R], pos: [0, 3.7 * R, -1.05 * R], rot: [-0.25, 0, 0] });
    extras.push({ key: 'tuskL', size: [0.28 * R, 0.75 * R, 0.28 * R], pos: [-0.5 * R, 4.5 * R, 0.62 * R], rot: [0.45, 0, 0] });
    extras.push({ key: 'tuskR', size: [0.28 * R, 0.75 * R, 0.28 * R], pos: [0.5 * R, 4.5 * R, 0.62 * R], rot: [0.45, 0, 0] });
  }
  if (type === 'boomer') {
    extras.push({ key: 'sac', size: [2.9 * R, 2.7 * R, 2.1 * R], pos: [0, 2.4 * R, -0.95 * R], rot: [0.12, 0, 0] });
    extras.push({ key: 'blisterA', size: [0.8 * R, 0.8 * R, 0.8 * R], pos: [-1.3 * R, 3.3 * R, 0.5 * R] });
    extras.push({ key: 'blisterB', size: [0.7 * R, 0.7 * R, 0.7 * R], pos: [1.35 * R, 2.1 * R, 0.6 * R] });
    extras.push({ key: 'blisterC', size: [0.6 * R, 0.6 * R, 0.6 * R], pos: [0.3 * R, 4.15 * R, -1.35 * R] });
  }
  if (type === 'spitter') {
    extras.push({ key: 'sac', size: [0.8 * R, 0.8 * R, 0.8 * R], pos: [-1.15 * R, 2.9 * R, -0.4 * R] });
    extras.push({ key: 'sac', size: [0.7 * R, 0.7 * R, 0.7 * R], pos: [1.2 * R, 2.6 * R, -0.5 * R] });
    extras.push({ key: 'maw', size: [1.0 * R, 0.55 * R, 0.7 * R], pos: [0, 3.95 * R, 0.7 * R] });
  }
  if (t.boss) {
    extras.push({ key: 'hornL', size: [0.45 * R, 1.4 * R, 0.45 * R], pos: [-1.05 * R, 5.0 * R * tall, 0.1 * R], rot: [0.2, 0, -0.35] });
    extras.push({ key: 'hornR', size: [0.45 * R, 1.4 * R, 0.45 * R], pos: [1.05 * R, 5.0 * R * tall, 0.1 * R], rot: [0.2, 0, 0.35] });
    extras.push({ key: 'spikeA', size: [0.45 * R, 1.3 * R, 0.45 * R], pos: [0, 4.4 * R * tall, -1.5 * R], rot: [-0.45, 0, 0] });
    extras.push({ key: 'spikeB', size: [0.4 * R, 1.1 * R, 0.4 * R], pos: [-1.1 * R, 4.2 * R * tall, -1.35 * R], rot: [-0.35, 0, -0.3] });
    extras.push({ key: 'spikeC', size: [0.4 * R, 1.1 * R, 0.4 * R], pos: [1.1 * R, 4.2 * R * tall, -1.35 * R], rot: [-0.35, 0, 0.3] });
  }

  return { R, tall, height: 4.725 * R * tall, parts, extras };
}

// ---------------------------------------------------------------- hitboxes

const ZONES = ['head', 'chest', 'core', 'legs'];
const ZMULT = { head: () => VIEW3D.headshotMul, chest: () => 1.15, core: () => 1, legs: () => 0.7 };

/** Zone priority for part selection: a ray that clips both head and chest is a headshot. */
export const PART_PRIORITY = { head: 3, chest: 2, core: 1, legs: 0 };

/** Which damage zone a part belongs to, by its centre height. */
function zoneOf(y, R, tall) {
  if (y >= 3.95 * R * tall) return 'head';
  if (y >= 2.2 * R * tall) return 'chest';
  if (y >= 1.35 * R) return 'core';
  return 'legs';
}

/** AABB half-extents of a box after its XYZ euler pose, so the hit volume is pose-aware. */
function halfExtent(size, rot = [0, 0, 0]) {
  const [ax, ay, az] = rot;
  const C = Math.cos, Sn = Math.sin;
  const m = [
    [C(ay) * C(az), Sn(ax) * Sn(ay) * C(az) - C(ax) * Sn(az), C(ax) * Sn(ay) * C(az) + Sn(ax) * Sn(az)],
    [C(ay) * Sn(az), Sn(ax) * Sn(ay) * Sn(az) + C(ax) * C(az), C(ax) * Sn(ay) * Sn(az) - Sn(ax) * C(az)],
    [-Sn(ay), Sn(ax) * C(ay), C(ax) * C(ay)],
  ];
  const h = [size[0] / 2, size[1] / 2, size[2] / 2];
  return [0, 1, 2].map((i) => Math.abs(m[i][0]) * h[0] + Math.abs(m[i][1]) * h[1] + Math.abs(m[i][2]) * h[2]);
}

/**
 * Damage volumes, derived from the model layout: every box in the silhouette gets a sphere,
 * and long thin boxes (arms, legs, horns) get one near each end so a ray cannot slip past the
 * limb between two gaps.
 *
 * Collapsing a zone into one sphere is what breaks a boss: the head zone also holds horns and
 * back-spikes, so the single sphere wide enough to cover them leaves a hole straight through
 * the skull. Per-part spheres cannot have that hole.
 *
 * Sorted head-first, then chest, core, legs.
 */
// The volumes only depend on (type, radius), and the parts never move relative to the body, so
// building them per call was pure waste: ~8 objects plus a sort per zombie per shot, which is
// exactly the kind of garbage that turns into stutter on a laptop. Cached per shape; the damage
// multipliers are the one part that can change at runtime (headshot upgrades), so they are
// refreshed when, and only when, they actually differ.
const hitCache = new Map();

export function hitSpheres(z) {
  const ck = `${z.type}|${z.r}`;
  const hm = VIEW3D.headshotMul;
  const cached = hitCache.get(ck);
  if (cached && cached._headMul === hm) return cached;

  const L = zombieParts(z.type, z.r);
  const { R, tall } = L;
  const out = [];

  // One volume per part, matching the part's own shape: these models are boxes, so the
  // hitboxes are boxes. That is provably containing (a box contains its corners by definition)
  // *and* tight, which no sphere can manage for a flat-sided body — a torso 1.7R wide and 2.4R
  // tall needs a 1.57R bounding sphere, which spills past the hips and steals leg shots, while
  // an ellipse can never reach a rectangle's corners at all. The 8% inflate removes the grazing
  // ties where a shot lands exactly on a surface and reads as a miss.
  for (const p of [...L.parts, ...L.extras]) {
    const key = zoneOf(p.pos[1], R, tall);
    const h = halfExtent(p.size, p.rot);
    out.push({
      key,
      c: [p.pos[0], p.pos[1], p.pos[2]],
      h: [h[0] * 1.08, h[1] * 1.08, h[2] * 1.08],
      r: Math.max(h[0], h[1], h[2]) * 1.08,        // broad-phase radius
      mult: ZMULT[key](),
      dmg: 1,
    });
  }

  out.sort((a, b) => PART_PRIORITY[b.key] - PART_PRIORITY[a.key]);
  out._headMul = hm;
  hitCache.set(ck, out);
  return out;
}
