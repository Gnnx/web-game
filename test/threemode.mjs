// End-to-end test of first-person *gameplay* with no GPU: the simulation must work while
// js/render3d.js is absent, because that separation is what makes the 3D path testable (and
// what keeps the 2D fallback alive if WebGL is missing).
//
// A scripted "player" turns G.look toward the nearest zombie and holds fire, so this exercises
// the whole chain: mouse-look -> aim -> fireWeapon 3D branch -> resolveShot -> castShot ->
// shared damage rules -> score/kills/xp, plus perimeter wave spawning and tracer lifetimes.
//
//   node test/threemode.mjs [seed]

import { installBrowserStub, seedRandom } from './browser-stub.mjs';

const stub = installBrowserStub();
const seed = Number(process.argv[2] || 2024);
Math.random = seedRandom(seed);

const { boot } = await import('../js/main.js');
const { G } = await import('../js/state.js');
const { VIEW3D } = await import('../js/const.js');
const { angleTo } = await import('../js/utils.js');
const { invalidateObstacleCache } = await import('../js/combat3d.js');

const problems = [];
const fail = (m) => { problems.push(m); console.log('FAIL ' + m); };

const api = boot(stub.canvas);
const input = api.input;

// force the first-person simulation without ever loading the WebGL renderer
G.view = '3d';
input.threeD = false;
G.look.yaw = 0;
G.look.pitch = 0;

api.startRun();
// G.player is a fresh object after every startRun, so always read it through this accessor
const P = () => G.player;

const step = api.step;
let maxWave = 0, peakTracers = 0, headshotPeak = 0, farthest = 0, spawns = 0;
let sawPerimeterSpawn = false;

// aim helper: track the nearest zombie the way a player would
function aimAtNearest() {
  const p = P();
  let best = null, bd = Infinity;
  for (const z of G.zombies) {
    if (z.dead) continue;
    const d = (z.x - p.x) ** 2 + (z.y - p.y) ** 2;
    if (d < bd) { bd = d; best = z; }
  }
  if (!best) return false;
  const want = angleTo(p.x, p.y, best.x, best.y);
  let diff = ((want - G.look.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  G.look.yaw += Math.max(-0.14, Math.min(0.14, diff));       // limited turn rate, like a mouse
  // pitch so the crosshair sits on the torso, which is what makes headshots a real choice
  const metres = Math.sqrt(bd) * VIEW3D.S;
  G.look.pitch = Math.atan2(1.25 - VIEW3D.eye, Math.max(1, metres));
  p.aim = G.look.yaw;
  farthest = Math.max(farthest, metres);
  return true;
}

function nearestDist() {
  const p = P();
  let best = null, bd = Infinity;
  for (const z of G.zombies) { const d = Math.hypot(z.x - p.x, z.y - p.y); if (d < bd) { bd = d; best = z; } }
  return best ? { d: bd * VIEW3D.S, hp: best.hp, type: best.type } : null;
}

input.keys.add('KeyJ');            // fire held

for (let i = 0; i < 60 * 200; i++) {
  const p = P();
  aimAtNearest();
  if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]);
  if (G.mode === 'gameover') { api.startRun(); G.view = '3d'; G.look.yaw = G.player.aim; }
  if (process.env.TRACE && i % 600 === 0) {
    const n = nearestDist();
    console.log(`  t=${(i/60).toFixed(0)}s mode=${G.mode} wave=${G.wave} kills=${G.kills} hs=${G.headshots} alive=${G.zombies.length} queue=${G.spawnQueue.length} hp=${G.player.hp.toFixed(0)} nearest=${n ? n.d.toFixed(1)+'m hp' + n.hp.toFixed(0) + ' ' + n.type : 'none'} mag=${G.player.gear[G.player.weapon].mag} cd=${G.player.fireCd.toFixed(2)}`);
  }
  const before = G.zombies.length;
  step(1 / 60);
  if (G.zombies.length > before) spawns += G.zombies.length - before;
  maxWave = Math.max(maxWave, G.wave);
  peakTracers = Math.max(peakTracers, G.tracers.length);
  headshotPeak = Math.max(headshotPeak, G.headshots || 0);
  for (const z of G.zombies) {
    const d = Math.hypot(z.x - p.x, z.y - p.y) * VIEW3D.S;
    if (d > 20) sawPerimeterSpawn = true;
  }
}

// ---------------- assertions
if (!(G.kills > 40)) fail(`hitscan should kill zombies, got ${G.kills} kills`);
if (!(maxWave >= 3)) fail(`waves should advance in 3D mode, got max wave ${maxWave}`);
if (!(headshotPeak > 0)) fail('torso-aimed fire should occasionally take a head');
if (!sawPerimeterSpawn) fail('3D waves should arrive from the arena perimeter, not on top of the player');
if (!(farthest > 8)) fail(`hordes should be visible at range, farthest engagement ${farthest.toFixed(1)} m`);
if (!(peakTracers > 0 && peakTracers <= VIEW3D.maxTracers)) fail(`tracer pool should stay bounded, peaked at ${peakTracers}`);
if (G.tracers.length > 20) fail(`tracers should expire, ${G.tracers.length} still alive after 200 s`);
if (!(G.score > 500)) fail(`score should accumulate from hitscan kills, got ${G.score}`);
if (!Number.isFinite(G.player.x + G.player.y + G.look.yaw + G.look.pitch)) fail('player/look state went non-finite');
if (Math.abs(G.look.pitch) > VIEW3D.pitchLimit + 1e-6) fail(`pitch must stay clamped, got ${G.look.pitch}`);
if (!G.player.dead && !(G.player.hp > 0)) fail('hp should stay positive while alive');
if (!(spawns > 30)) fail(`enough zombies should have spawned, got ${spawns}`);

// ammo economy must still be enforced by the shared fire path
{ const q = G.player; if (!(q.gear[q.weapon].mag >= 0 && Number.isFinite(q.gear[q.weapon].mag))) fail('mag count invalid after 3D play'); }

// switching back to top-down must not leave the sim in a half-3D state
G.view = '2d';
const killsAt = G.kills;
for (let i = 0; i < 60 * 6; i++) { if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]); step(1 / 60); }
if (G.bullets.length === 0 && G.zombies.length > 0) fail('returning to 2D should resume firing physical bullets');
if (!Number.isFinite(G.player.hp) || G.player.hp > 0 === false && G.player.dead !== true) fail('player state invalid after view switch');
console.log(`2d-switch ok — bullets=${G.bullets.length} kills+${G.kills - killsAt}`);

console.log(`3d-mode: wave=${maxWave} kills=${G.kills} headshots=${headshotPeak} spawns=${spawns} farthest=${farthest.toFixed(1)}m score=${G.score}`);
if (problems.length) { console.log(`${problems.length} PROBLEM(S)`); process.exit(1); }
console.log('threemode ok ✅');
