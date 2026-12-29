// Proves the 3D shot maths without a GPU: hitboxes, headshots, wall occlusion,
// nearest-wins ordering, aim assist, and the shared model/hitbox proportions.
//
//   node test/raycast.mjs [seed]

import { installBrowserStub, seedRandom } from './browser-stub.mjs';

installBrowserStub();
Math.random = seedRandom(Number(process.argv[2] || 7));

const { G } = await import('../js/state.js');
const { VIEW3D, ZTYPES } = await import('../js/const.js');
const { buildWorld, world } = await import('../js/world.js');
const { spawnPlayer } = await import('../js/player.js');
const { spawnZombie } = await import('../js/zombies.js');
const { zombieParts, bodyScale, hitSpheres } = await import('../js/models3d.js');
const { castShot, raySphere, rayBox, rayCapsule, insideVolume, muzzlePoint, clampPitch, invalidateObstacleCache } = await import('../js/combat3d.js');

const S = VIEW3D.S;
const eye = VIEW3D.eye;
/** The eight local corners of a posed box part (three's default XYZ euler order). */
function corners(part) {
  const [hx, hy, hz] = [part.size[0] / 2, part.size[1] / 2, part.size[2] / 2];
  const [ax, ay, az] = part.rot || [0, 0, 0];
  const C = Math.cos, Sn = Math.sin;
  const out = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    let v = [sx * hx, sy * hy, sz * hz];
    v = [v[0], v[1] * C(ax) - v[2] * Sn(ax), v[1] * Sn(ax) + v[2] * C(ax)];
    v = [v[0] * C(ay) + v[2] * Sn(ay), v[1], -v[0] * Sn(ay) + v[2] * C(ay)];
    v = [v[0] * C(az) - v[1] * Sn(az), v[0] * Sn(az) + v[1] * C(az), v[2]];
    out.push([v[0] + part.pos[0], v[1] + part.pos[1], v[2] + part.pos[2]]);
  }
  return out;
}

const fails = [];
const ok = (c, m) => { if (!c) fails.push(m); };

buildWorld();
const p = spawnPlayer();
p.x = 1300; p.y = 900; p.aim = 0;
G.zombies.length = 0;
// keep a clear firing lane until the occlusion case needs cover
world.obstacles = world.obstacles.filter((o) => o.kind === 'wall' && (o.w > 500 || o.h > 500));
invalidateObstacleCache();

const origin = [p.x * S, eye, p.y * S];
const put = (type, dist, offset = 0) => {
  const z = spawnZombie(type, {});
  z.x = p.x + dist / S; z.y = p.y + offset / S; z.vx = 0; z.vy = 0; z.spawnT = 0;
  return z;
};
const dirAt = (z, sphere) => {
  const tx = z.x * S + sphere.c[0], ty = sphere.c[1], tz = z.y * S + sphere.c[2];
  const d = [tx - origin[0], ty - origin[1], tz - origin[2]];
  const l = Math.hypot(...d) || 1;
  return d.map((v) => v / l);
};
const sphereOf = (z, key) => hitSpheres(z).find((h) => h.key === key);
const shootAt = (z, key) => castShot(origin, dirAt(z, sphereOf(z, key)), { range: 90 });

// ---- body shots ----
const target = put('walker', 6);
const chest = shootAt(target, 'chest');
ok(chest.hit === 'zombie', `chest shot should hit, got ${chest.hit}`);
ok(chest.zombie === target, 'hit must resolve to the target zombie');
ok(chest.dist > 5.2 && chest.dist < 6.05, `impact should be at the near surface of a body 6 m away, got ${chest.dist.toFixed(2)}`);
ok(chest.part.key === 'chest' || chest.part.key === 'core', `expected a body part, got ${chest.part.key}`);

// ---- headshots ----
const head = shootAt(target, 'head');
ok(head.hit === 'zombie' && head.part.key === 'head', `aiming at the head must register as head, got ${head.part && head.part.key}`);
ok(head.part.mult > 2, `headshot multiplier should exceed 2x, got ${head.part.mult}`);
ok(head.dist > 5 && head.dist < 6.6, `head impact should also land at ~6 m, got ${head.dist.toFixed(2)}`);

// ---- leg shots are weaker ----
// From straight ahead, eye height cannot reach the legs: the torso sphere is nearer, which is
// the right answer. An oblique angle exposes them, so test the zone that way.
const oblique = put('walker', 7, 4.5);
const legHits = hitSpheres(oblique)
  .filter((h) => h.key === 'legs')
  .map((h) => castShot(origin, dirAt(oblique, h), { range: 90 }));
ok(legHits.some((r) => r.hit === 'zombie'), 'a leg should be shootable from an oblique angle');
const leg = legHits.find((r) => r.hit === 'zombie' && r.part.key === 'legs');
ok(!!leg, `an oblique leg shot must register as legs, got ${legHits.map((r) => r.hit + '/' + (r.part && r.part.key)).join(' ')}`);
ok(leg.part.mult < 1, `legs should do reduced damage, got ${leg.part.mult}`);
G.zombies.length = 0;
put('walker', 6);

// ---- a miss into the sky ----
const d0 = dirAt(target, sphereOf(target, 'head'));
const sky = castShot(origin, [d0[0], d0[1] + 0.6, d0[2]], { range: 90 });
ok(sky.hit === 'air', `an elevated shot should miss everything, got ${sky.hit}`);

// ---- occlusion: cover between muzzle and zombie eats the bullet ----
G.zombies.length = 0;                 // the 6 m target would otherwise be the nearest hit
const behind = put('walker', 12);
const cover = { x: p.x + 6 / S - 12, y: p.y - 12, w: 24, h: 24, kind: 'wall', dead: false, hp: 1, maxHp: 1, seed: 0 };
world.obstacles.push(cover);
invalidateObstacleCache();
const blocked = shootAt(behind, 'chest');
ok(blocked.hit === 'world', `full-height cover should stop the shot, got ${blocked.hit}`);
ok(blocked.obstacle === cover, 'the blocker must be reported so impact fx land on it');
ok(Math.abs(blocked.dist - 5.4) < 1.2, `impact should land on the cover face (~5.4 m), got ${blocked.dist.toFixed(2)}`);

// destroying cover must open the lane immediately, without the obstacle array changing length
cover.dead = true;
const reopened = shootAt(behind, 'chest');
ok(reopened.hit === 'zombie', `a destroyed barrier must stop blocking shots, got ${reopened.hit}`);
cover.dead = false;

// Height-aware occlusion: a 1 m crate is cover you can see over while standing, so it must
// NOT eat the shot — while the same box raised to chest height must. That is the whole reason
// rays test against box tops instead of a 2D footprint.
world.obstacles.length = 0;                    // drop the tall wall before testing the crate
invalidateObstacleCache();
const crate = { x: p.x + 6 / S - 12, y: p.y - 12, w: 24, h: 24, kind: 'crate', dead: false, hp: 1, maxHp: 1, seed: 0 };
world.obstacles.push(crate);
const savedH = VIEW3D.heights.crate;
// knee-high cover does not interrupt a shot at the legs of a zombie 12 m away; the same box
// raised to chest height does. Only a height-aware ray can tell those apart, which is the
// point of casting in 3D instead of testing a 2D footprint.
VIEW3D.heights.crate = 0.4;
invalidateObstacleCache();
const overCrate = shootAt(behind, 'legs');
ok(overCrate.hit === 'zombie', `a shot should clear 40 cm of knee-high cover, got ${overCrate.hit}`);
VIEW3D.heights.crate = 1.7;
invalidateObstacleCache();
const intoCrate = shootAt(behind, 'legs');
ok(intoCrate.hit === 'world' && intoCrate.obstacle === crate, `the same shot must be eaten by chest-high cover, got ${intoCrate.hit}`);
VIEW3D.heights.crate = savedH;
world.obstacles.length = 0;
invalidateObstacleCache();

// ---- nearest body wins ----
const near = put('runner', 4);
put('runner', 10);
const first = shootAt(G.zombies[G.zombies.length - 1], 'chest');
ok(first.hit === 'zombie' && first.zombie === near, `closest body must be hit, got ${first.zombie && first.zombie.type}`);

// ---- primitive maths ----
ok(raySphere(0, 0, 0, 0, 0, -1, 0, 0, -5, 1) === 4, 'raySphere entry distance');
ok(raySphere(0, 0, 0, 0, 0, -1, 2, 0, -5, 1) === -1, 'raySphere must miss an offset sphere');
ok(rayBox(0, 0, 0, 0, 0, -1, [-1, -1, -6], [1, 1, -4]) === 4, 'rayBox slab entry');
ok(rayBox(0, 0, 0, 1, 0, 0, [-1, -1, -6], [1, 1, -4]) === -1, 'rayBox must reject a parallel miss');
ok(clampPitch(9) === VIEW3D.pitchLimit && clampPitch(-9) === -VIEW3D.pitchLimit, 'pitch clamp');

const mz = muzzlePoint([0, eye, 0], 0, 0);
ok(mz.every(Number.isFinite) && mz[2] < 0, 'muzzle point must be finite and in front (-Z)');
ok(Math.abs(mz[1] - (eye - 0.16)) < 0.02, 'muzzle should hang just below eye level');

// ---- models: hitboxes must cover the silhouette without smothering the head ----
const PRIORITY = { head: 3, chest: 2, core: 1, legs: 0 };
for (const type of Object.keys(ZTYPES)) {
  const z = { type, r: ZTYPES[type].radius };
  const layout = zombieParts(type, z.r);
  const R = layout.R;
  const all = [...layout.parts, ...layout.extras];
  const top = Math.max(...all.map((q) => q.pos[1] + q.size[1] / 2));
  ok(layout.height > 1.1 && layout.height < 7.5, `${type} height ${layout.height.toFixed(2)} m out of range`);
  for (const part of all) {
    ok(part.size.every((v) => v > 0.02), `${type}/${part.key} degenerate size`);
    ok(part.pos.every(Number.isFinite) && part.pos[1] - part.size[1] / 2 > -0.06, `${type}/${part.key} sinks through the floor`);
  }
  const hs = hitSpheres(z);
  ok(hs[0].key === 'head', `hitSpheres must lead with the head zone, got ${hs[0].key}`);
  // head/chest/legs must exist or a shot at that region flies through. `core` is optional: it
  // is only populated when a part's centre lands in that band, and the boxes tile the body so
  // there is no gap to fill otherwise.
  for (const zone of ['head', 'chest', 'legs']) ok(hs.some((h) => h.key === zone), `${type} has no ${zone} volume`);
  ok(hs.every((h) => PRIORITY[h.key] != null), `${type} uses an unknown damage zone`);
  ok(hs[0].key === 'head', `${type} volumes must be sorted head-first`);
  const body = [0, 1, 2].map((ax) => Math.max(...all.map((q) => Math.abs(q.pos[ax]) + q.size[ax] / 2)));
  for (const h of hs) {
    ok(h.h.every((v) => v > 0.02 && Number.isFinite(v)), `${type}/${h.key} degenerate volume`);
    ok(h.r > 0.02, `${type}/${h.key} broad-phase radius too small`);
    ok(h.c.every((v) => Number.isFinite(v)), `${type}/${h.key} volume centre not finite`);
    // tightness: the volume is the part's own box plus an 8% inflate, and must stay inside it
    for (const ax of [0, 1, 2]) {
      // 1.08 inflate plus the pose-aware half-extents of a rotated box (the boomer's sac and a
      // brute's shoulders are tilted) accounts for the slack beyond the part's own extent
      ok(Math.abs(h.c[ax]) + h.h[ax] <= body[ax] * 1.3 + 0.03,
        `${type}/${h.key} volume sprawls on axis ${ax} (${(Math.abs(h.c[ax]) + h.h[ax]).toFixed(2)} vs ${body[ax].toFixed(2)} m of body)`);
    }
    ok(h.c[1] - h.h[1] >= -0.15, `${type}/${h.key} hitbox dips under the floor`);
    ok(h.c[1] + h.h[1] <= top + 0.15, `${type}/${h.key} hitbox floats above the model (top ${top.toFixed(2)} vs ${(h.c[1] + h.h[1]).toFixed(2)})`);
  }
  // the head must stay the small, precise target
  const headR = Math.max(...hs.filter((h) => h.key === 'head').map((h) => h.h[1]));
  const chestR = Math.max(...hs.filter((h) => h.key === 'chest').map((h) => h.h[1]));
  ok(headR < chestR, `${type} head volume (${headR.toFixed(2)}) should be smaller than the torso (${chestR.toFixed(2)})`);
  // every visible corner inside some volume (the invariant scene3d.mjs also proves)
  let loose = 0;
  for (const part of all) {
    for (const c of corners(part)) {
      if (!hs.some((h) => insideVolume(c, h))) loose++;
    }
  }
  ok(loose === 0, `${type}: ${loose} visible corners fall outside every hitbox`);
}

// ---- aim assist: an angular cone guides near-misses, and ignores real misses ----
G.zombies.length = 0;                     // isolate: no other bodies in the firing lane
const assisted = put('walker', 20);
// The target is along +X, so Z is the horizontal-perpendicular axis: the stacked
// hit spheres are all centred at x=0, so a sideways offset misses every one of them.
const base = dirAt(assisted, sphereOf(assisted, 'chest'));
const normalize = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
// Derive the test angles from the real body, so retuning hitboxes cannot silently turn this
// case into a tautology. The target lies along +X, so Z is the sideways axis.
const grazeAng = (sphereOf(assisted, 'chest').r + 0.35) / 20;
const rotateZ = (d, ang) => normalize([d[0], d[1], d[2] + ang]);
const graze = rotateZ(base, grazeAng);
const wild = rotateZ(base, grazeAng * 8);
ok(castShot(origin, graze, { range: 90, assist: 0 }).hit !== 'zombie',
  `setup: a ${(grazeAng * 1000).toFixed(0)} mrad graze must miss unassisted`);
ok(castShot(origin, graze, { range: 90, assist: grazeAng * 1.6 }).hit === 'zombie',
  'a cone slightly wider than the graze should guide it onto the body');
ok(castShot(origin, wild, { range: 90, assist: grazeAng * 1.6 }).hit !== 'zombie',
  'aim assist must not teleport a clearly-missing shot');

// ---- stress: nothing may throw or produce NaN ----
for (let i = 0; i < 38; i++) put(['walker', 'runner', 'spitter', 'boomer', 'brute'][i % 5], 3 + i * 0.6, (i % 7) - 3);
let hits = 0;
for (let i = 0; i < 5000; i++) {
  const yaw = Math.random() * Math.PI * 2;
  const pitch = (Math.random() - 0.5) * 1.2;
  const cp = Math.cos(pitch);
  const s = castShot(origin, [Math.cos(yaw) * cp, Math.sin(pitch), Math.sin(yaw) * cp],
    { range: 90, assist: 0.03 });
  if (!Number.isFinite(s.dist) || !s.point.every(Number.isFinite)) { ok(false, 'castShot returned non-finite values'); break; }
  if (s.hit === 'zombie') hits++;
}
ok(hits > 40, `5000 random sweeps should land some hits, got ${hits}`);

console.log(`raycast: ${hits} hits / 5000 shots across ${G.zombies.length} bodies`);
if (fails.length) {
  console.log(`${fails.length} FAILURE(S):`);
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('raycast ok ✅');
