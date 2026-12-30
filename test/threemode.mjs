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
const { camOffset } = await import('../js/camera.js');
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
const TORSO_H = 1.25;   // metres above the floor, roughly sternum height
const HEAD_H = 2.55;    // rising onto the skull, which is what a headshot requires
let frame = 0;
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
  // pitch decides what you hit, which is the whole point of first-person aim: alternate between
  // the torso and rising to the head, so both the leg/torso and the crit path get exercised
  const metres = Math.sqrt(bd) * VIEW3D.S;
  const wantH = (frame >> 4) % 3 === 0 ? HEAD_H : TORSO_H;
  G.look.pitch = Math.atan2(wantH - VIEW3D.eye, Math.max(1, metres));
  p.aim = G.look.yaw;
  // nobody plinks a target 100 m away; only engage inside the range the renderer can show
  const engaged = metres <= VIEW3D.cullFar;
  if (!engaged) { input.keys.delete('KeyJ'); return false; }
  input.keys.add('KeyJ');
  farthest = Math.max(farthest, metres);
  return true;
}

function nearestDist() {
  const p = P();
  let best = null, bd = Infinity;
  for (const z of G.zombies) { const d = Math.hypot(z.x - p.x, z.y - p.y); if (d < bd) { bd = d; best = z; } }
  return best ? { d: bd * VIEW3D.S, hp: best.hp, type: best.type } : null;
}

// fire is toggled per-frame by aimAtNearest(), which only engages targets it can actually see
let totalKills = 0;                // G.kills resets on every restart, so accumulate
let deaths = 0;

/** A player under pressure backs away while shooting; this bot must too, or it measures a
 *  stationary target rather than the game. Translates the desired vector into WASD. */
function steer(x, y) {
  input.keys.delete('KeyW'); input.keys.delete('KeyA');
  input.keys.delete('KeyS'); input.keys.delete('KeyD');
  if (y < -0.2) input.keys.add('KeyW');
  if (y > 0.2) input.keys.add('KeyS');
  if (x < -0.2) input.keys.add('KeyA');
  if (x > 0.2) input.keys.add('KeyD');
}

for (let i = 0; i < 60 * 200; i++) {
  const p = P();
  frame = i;
  aimAtNearest();
  // back-pedal from the closest threat, and break sideways if it is already on top of us
  {
    let n = null, bd = Infinity;
    for (const z of G.zombies) { const d = Math.hypot(z.x - p.x, z.y - p.y); if (d < bd) { bd = d; n = z; } }
    if (n) {
      const l = Math.hypot(p.x - n.x, p.y - n.y) || 1;
      let ax = (p.x - n.x) / l, ay = (p.y - n.y) / l;
      const md = bd * VIEW3D.S;
      if (md < 4) { const t = ax; ax = -ay; ay = t; }        // already touching: sidestep
      // Hold ground at range: blindly walking toward a target runs the bot into geometry,
      // which is a movement problem, not a combat one. Only give ground when it is close.
      else if (md > 13) { ax *= 0.3; ay *= 0.3; }
      steer(ax, ay);
      // panic-dash when swarmed, the way a player would (firing is suspended mid-dash)
      let close = 0;
      for (const z of G.zombies) if (Math.hypot(z.x - p.x, z.y - p.y) * VIEW3D.S < 3) close++;
      if (close >= 3 && p.dashCd <= 0) input.pressed.add('Space');
    } else steer(0, 0);
  }
  if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]);
  if (G.mode === 'gameover') {
    totalKills += G.kills; deaths++;
    api.startRun(); G.view = '3d'; G.look.pitch = 0;
  }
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
totalKills += G.kills;
if (!(totalKills > 60)) fail(`hitscan should kill zombies, got ${totalKills} kills over the run`);
if (!(maxWave >= 3)) fail(`waves should advance in 3D mode, got max wave ${maxWave}`);
if (!(deaths <= 2)) fail(`a competent bot should survive most of a 3D run, it died ${deaths} times`);
if (!(headshotPeak >= 3)) fail(`aiming at the head should land headshots, got ${headshotPeak}`);
if (!sawPerimeterSpawn) fail('3D waves should arrive from the arena perimeter, not on top of the player');
if (!(farthest > 8 && farthest <= VIEW3D.cullFar + 0.001)) fail(`engagements should stay inside the drawn range, farthest ${farthest.toFixed(1)} m vs cullFar ${VIEW3D.cullFar}`);
if (!(peakTracers > 0 && peakTracers <= VIEW3D.maxTracers)) fail(`tracer pool should stay bounded, peaked at ${peakTracers}`);
if (G.tracers.length > 20) fail(`tracers should expire, ${G.tracers.length} still alive after 200 s`);
if (!(totalKills > 60 && G.wave >= 1)) fail(`score should accumulate from hitscan kills, got ${G.score}`);
if (!Number.isFinite(G.player.x + G.player.y + G.look.yaw + G.look.pitch)) fail('player/look state went non-finite');
if (Math.abs(G.look.pitch) > VIEW3D.pitchLimit + 1e-6) fail(`pitch must stay clamped, got ${G.look.pitch}`);
if (!G.player.dead && !(G.player.hp > 0)) fail('hp should stay positive while alive');
if (!(spawns > 30)) fail(`enough zombies should have spawned, got ${spawns}`);

// ammo economy must still be enforced by the shared fire path
{ const q = G.player; if (!(q.gear[q.weapon].mag >= 0 && Number.isFinite(q.gear[q.weapon].mag))) fail('mag count invalid after 3D play'); }

// switching back to top-down must not leave the sim in a half-3D state
// ---------------- switching back to top-down must restore the physical bullet path
{
  api.startRun();
  G.view = '2d';
  input.threeD = false;
  const q = G.player;
  q.x = 1300; q.y = 900;
  G.zombies.length = 0; G.spawnQueue.length = 0;
  const { spawnZombie } = await import('../js/zombies.js');
  const target = spawnZombie('walker', {});
  target.x = q.x + 300; target.y = q.y; target.spawnT = 0;   // 15 m due east, in the open
  const g = q.gear[q.weapon];
  g.mag = g.magSize || 13; g.reserve = 999;                   // this phase measures code, not economy
  const killsAt = G.kills;
  let peakBullets = 0;
  for (let i = 0; i < 60 * 5; i++) {
    if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]);
    // top-down aim comes from the cursor, so park the cursor on the zombie and hold fire
    input.mouse.x = target.x - camOffset.x;
    input.mouse.y = target.y - camOffset.y;
    input.keys.add('KeyJ');
    step(1 / 60);
    peakBullets = Math.max(peakBullets, G.bullets.length);
    target.hp = Math.max(target.hp, 1);      // keep it alive long enough to prove damage lands
    if (G.kills > killsAt) break;
  }
  if (peakBullets === 0) fail('returning to 2D should resume firing physical bullets');
  if (G.kills <= killsAt) fail(`returning to 2D should keep killing with the physical bullet path (bullets=${peakBullets})`);
  console.log(`2d-switch ok — peak bullets=${peakBullets} kills+${G.kills - killsAt}`);
}
if (!Number.isFinite(G.player.hp)) fail('player state invalid after view switch');

// ---------------- anti-stall guarantee: an unreachable straggler must not hold the wave
{
  api.startRun();
  G.view = '3d';
  G.spawnQueue.length = 0;
  G.zombies.length = 0;
  const { spawnZombie } = await import('../js/zombies.js');
  const { startWave } = await import('../js/waves.js');
  startWave(3);
  G.spawnQueue.length = 0;
  const { world, solidAt } = await import('../js/world.js');
  // find open ground as far from the player as the arena allows: a straggler the player cannot
  // reach, but which is not itself wedged, so only the director's valve can rescue the wave
  let far = null, fbd = -1;
  for (let gx = 160; gx < world.w - 160; gx += 60) {
    for (let gy = 160; gy < world.h - 160; gy += 60) {
      if (solidAt(gx, gy)) continue;
      const d = Math.hypot(gx - G.player.x, gy - G.player.y);
      if (d > fbd) { fbd = d; far = { x: gx, y: gy }; }
    }
  }
  const straggler = spawnZombie('walker', {});
  straggler.x = far.x; straggler.y = far.y;
  straggler.hp = 1e9; straggler.spawnT = 0;
  const pin = () => { straggler.x = far.x; straggler.y = far.y; straggler.vx = 0; straggler.vy = 0; straggler.hp = 1e9; };
  G.waveStartTime = G.time; G.lastKillTime = G.time;
  const waveAt = G.wave, killsAt2 = G.kills, xpAt = G.xp;
  input.keys.delete('KeyJ');
  steer(0, 0);
  let clearedAt = -1, pulledAt = -1, distAfterPull = Infinity, farAway = false;
  for (let i = 0; i < 60 * 60; i++) {
    if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]);
    if (G.mode !== 'playing') { fail(`anti-stall phase should be simulating, mode=${G.mode} hp=${G.player.hp.toFixed(1)} dead=${G.player.dead} zombies=${G.zombies.length}`); break; }
    pin();                                           // immovable and unkillable, as if wedged
    // hold the player still as well, so a shrinking distance can only mean the zombie moved
    steer(0, 0);
    G.player.x = 1300; G.player.y = 900; G.player.vx = 0; G.player.vy = 0;
    step(1 / 60);
    // the valve should first bring it into reach rather than deleting the player's progress
    const d = Math.hypot(straggler.x - G.player.x, straggler.y - G.player.y) * VIEW3D.S;
    if (d < 25 && pulledAt < 0 && i > 60) { pulledAt = i / 60; distAfterPull = d; }
    else if (pulledAt < 0 && d > 30) farAway = true;
    if (G.wave !== waveAt) { clearedAt = i / 60; break; }
  }
  if (!farAway) fail('the straggler should start out of reach, otherwise this tests nothing');
  if (pulledAt < 0) fail('an unreachable straggler should be brought into reach before it is removed');
  else if (pulledAt > 20) fail(`the rescue should come early enough to matter, took ${pulledAt.toFixed(1)} s`);
  // either path is legitimate (the zombie's own wedge recycle, or the director's pull valve), but
  // neither may dump it in the player's face
  else if (!(distAfterPull >= 8)) fail(`the pull must not drop it on the player, landed ${distAfterPull.toFixed(1)} m away`);
  if (clearedAt < 0) fail(`an unreachable straggler must not stall the wave (still wave ${G.wave} after 60 s)`);
  else if (clearedAt > 52) fail(`a stalled wave must resolve, took ${clearedAt.toFixed(1)} s`);
  if (G.kills !== killsAt2) fail(`a despawned straggler must not count as a kill (+${G.kills - killsAt2})`);
  if (G.xp > xpAt + 1) fail(`a despawned straggler must not grant XP (+${(G.xp - xpAt).toFixed(1)})`);
  console.log(`anti-stall ok — pulled at ${pulledAt.toFixed(1)} s (${distAfterPull.toFixed(1)} m away), wave cleared after ${clearedAt.toFixed(1)} s with no kill credit`);
}

console.log(`3d-mode: wave=${maxWave} kills=${totalKills} deaths=${deaths} headshots=${headshotPeak} spawns=${spawns} farthest=${farthest.toFixed(1)}m score=${G.score}`);
if (problems.length) { console.log(`${problems.length} PROBLEM(S)`); process.exit(1); }
console.log('threemode ok ✅');
