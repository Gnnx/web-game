// Budget checks for the first-person renderer. This cannot measure GPU fill rate, but it can
// measure everything this repo controls per frame: the CPU cost of simulation + hitscan + scene
// sync + HUD overlay, the amount of work handed to the GPU (lights are a per-fragment cost in a
// forward renderer, and a material flagged dirty forces a program-cache rebuild and uniform
// re-upload), and whether the adaptive-quality ladder actually reacts when frames run late.
//
//   node test/perf.mjs [seed] [zombies]

import { installBrowserStub, seedRandom } from './browser-stub.mjs';
import { register } from 'node:module';

register('./three-hooks.mjs', import.meta.url);

const tick = () => new Promise((r) => setTimeout(r, 0));
const stub = installBrowserStub();
const seed = Number(process.argv[2] || 11);
const N = Number(process.argv[3] || 40);
Math.random = seedRandom(seed);

const { boot } = await import('../js/main.js');
const { G } = await import('../js/state.js');
const { VIEW3D } = await import('../js/const.js');
const { spawnZombie } = await import('../js/zombies.js');
const { angleTo } = await import('../js/utils.js');
const { drawHudOverlay } = await import('../js/render.js');
const { hitSpheres } = await import('../js/models3d.js');
const { uploads, rendererLog, alloc } = await import('./fake-three.mjs');

const problems = [];
const fail = (m) => { problems.push(m); console.log('FAIL ' + m); };
const ok = (c, m) => { if (!c) fail(m); };

const tick2 = () => new Promise((r) => setTimeout(r, 0));
const api = boot(stub.canvas);
for (let i = 0; i < 400 && !api.r3d && !api.viewFailed; i++) { await tick2(); stub.flush(1); }
if (!api.r3d) { console.log('no 3D module available in this environment — skipping perf budget'); process.exit(0); }
const r3d = api.r3d;

api.startRun();
G.view = '3d';
const p = G.player;
p.x = 1300; p.y = 900;

// a dense, actively shooting horde plus the fx a real fight produces
G.zombies.length = 0;
for (let i = 0; i < N; i++) {
  const kinds = ['walker', 'runner', 'spitter', 'boomer'];
  const z = spawnZombie(kinds[i % kinds.length], {});
  const a = (i / N) * Math.PI * 2;
  z.x = p.x + Math.cos(a) * (120 + (i % 7) * 40);
  z.y = p.y + Math.sin(a) * (120 + (i % 7) * 40);
  z.spawnT = 0;
  z.hp = 1e6;                                     // survive the fight so density stays constant
}
api.input.keys.add('KeyJ');
p.gear[p.weapon].reserve = 1e9;
p.gear[p.weapon].mag = 1e6;

// ---------------------------------------------------------------- 1. CPU per frame
const budget = { sim: 0, render: 0, hud: 0 };
const FRAMES = 240;
const t0 = process.hrtime.bigint();
for (let f = 0; f < FRAMES; f++) {
  const t = G.zombies[f % G.zombies.length];
  if (t) {
    G.look.yaw = angleTo(p.x, p.y, t.x, t.y);
    G.look.pitch = 0;
    p.aim = G.look.yaw;
  }
  const a = process.hrtime.bigint();
  api.step(1 / 60);
  const b = process.hrtime.bigint();
  budget.sim += Number(b - a);
  r3d.renderFrame(1 / 60, G.look);
  const c = process.hrtime.bigint();
  budget.render += Number(c - b);
  drawHudOverlay(stub.canvas.getContext('2d'), 1280, 720, 1 / 60);
  budget.hud += Number(process.hrtime.bigint() - c);
}
const totalMs = Number(process.hrtime.bigint() - t0) / 1e6 / FRAMES;
const per = (ns) => (ns / 1e6 / FRAMES).toFixed(3);
console.log(`frames=${FRAMES} zombies=${G.zombies.length}`);
console.log(`  sim+combat   ${per(budget.sim)} ms/frame`);
console.log(`  scene sync   ${per(budget.render)} ms/frame`);
console.log(`  hud canvas   ${per(budget.hud)} ms/frame`);
console.log(`  wall clock   ${totalMs.toFixed(3)} ms/frame  ≈ ${(1000 / totalMs).toFixed(0)} fps headless`);
const LIMIT = Number(process.env.LIMIT || 4.0);
ok(totalMs < LIMIT, `per-frame CPU cost ${totalMs.toFixed(2)} ms exceeds the ${LIMIT} ms budget with ${G.zombies.length} zombies`);
const hitLimit = Number(process.env.HIT_LIMIT || 1.6);
ok(budget.sim / 1e6 / FRAMES < hitLimit, `simulation+hitscan alone costs ${(budget.sim / 1e6 / FRAMES).toFixed(2)} ms/frame (budget ${hitLimit})`);

// ------------------------------------------------- 2. no GPU churn in steady state
// damage numbers are the worst case for the sprite pool, so fill it before measuring
for (let i = 0; i < 40; i++) {
  G.dmgTexts.push({
    x: p.x + i, y: p.y + i, value: 100 + i, color: i % 2 ? '#ff6b6b' : '#ffffff',
    life: 0.6, max: 0.9,
  });
}
uploads.material = 0; uploads.texture = 0;
const alloc0 = { ...alloc };
const MF = 120;
for (let f = 0; f < MF; f++) {
  for (const t of G.dmgTexts) { t.life = Math.max(0.05, t.life - 0.002); }
  r3d.renderFrame(1 / 60, G.look);
}
const matPer = uploads.material / MF, texPer = uploads.texture / MF;
console.log(`  per frame: ${matPer.toFixed(2)} material re-uploads, ${texPer.toFixed(2)} texture re-uploads, ` +
  `${((alloc.Vector3 - alloc0.Vector3) / MF).toFixed(2)} Vector3`);
ok(matPer <= 0.05, `a frame should not flag materials dirty (got ${matPer.toFixed(2)}/frame): each write rebuilds the program key and re-uploads uniforms`);
ok(texPer === 0, `no texture should be re-uploaded per frame (got ${texPer}/frame): the digit atlas is static`);
ok(alloc.Vector3 === alloc0.Vector3, 'the frame loop must not allocate Vector3s');
ok(alloc.Matrix4 === alloc0.Matrix4, 'the frame loop must not allocate Matrix4s');
ok(alloc.Quaternion === alloc0.Quaternion, 'the frame loop must not allocate Quaternions');

// --------------------------------------------------- 3. the light budget is enforced
// Every light is evaluated for every fragment of every lit material, so the count is a cost per
// pixel on screen. This is what turned a laptop iGPU into ~5 fps at 1080p.
function visibleLights() {
  const out = [];
  r3d.R3.scene.traverse((o) => { if (o.isLight && o.visible) out.push(o); });
  return out;
}
for (let f = 0; f < 90; f++) r3d.renderFrame(1 / 60, G.look);
const vl = visibleLights();
const vp = vl.filter((l) => l.isPointLight);
console.log(`  lights in the render state: ${vl.length} (${vp.length} point)`);
ok(vp.length <= 3, `the point-light pool must be capped (got ${vp.length} active)`);
ok(vp.length === r3d.R3.arena.lampLights.length,
  'the pool size must not change mid-run: adding or removing a light recompiles every lit shader');
ok(r3d.R3.arena.lampLights.length < r3d.R3.arena.lamps.length,
  'there must be fewer lights than lamp posts');
ok(vl.some((l) => l.isHemisphereLight) && vl.some((l) => l.isDirectionalLight),
  'the arena still needs its ambient + key light so the pool reduction does not darken it');

// and the pool must actually track the player
{
  const lamps = r3d.R3.arena.lamps;
  const far = lamps.reduce((best, l, i) => {
    const d = Math.hypot(l.x - p.x * VIEW3D.S, l.z - p.y * VIEW3D.S);
    return d > best.d ? { d, i } : best;
  }, { d: -1, i: 0 });
  const near = lamps.reduce((best, l, i) => {
    const d = Math.hypot(l.x - p.x * VIEW3D.S, l.z - p.y * VIEW3D.S);
    return d < best.d ? { d, i } : best;
  }, { d: Infinity, i: 0 });
  p.x = lamps[near.i].x / VIEW3D.S; p.y = lamps[near.i].z / VIEW3D.S;
  for (let f = 0; f < 40; f++) r3d.renderFrame(1 / 60, G.look);
  const lit = r3d.R3.arena.lampLights.filter((l) => l.visible && l.intensity > 0.5);
  ok(lit.length >= 1, 'standing under a lamp, at least one pooled light should be lit');
  ok(lit.some((l) => Math.hypot(l.position.x - lamps[near.i].x, l.position.z - lamps[near.i].z) < 0.6),
    'a pooled light should be parked on the nearest lamp');
  ok(!lit.some((l) => Math.hypot(l.position.x - lamps[far.i].x, l.position.z - lamps[far.i].z) < 0.6
    && l.intensity > 0.5 && lamps.indexOf(lamps[near.i]) !== far.i && far.d > 40),
    'the farthest lamp must not be burning GPU time while the player is at the other end');
}

// ----------------------------------------------------- 4. hitboxes are not rebuilt
{
  const z = G.zombies[0];
  const a = hitSpheres(z), b = hitSpheres(z);
  ok(a === b, 'hitSpheres must return a cached volume list, not rebuild it per call');
  const c0 = a.map((v) => v.c);
  const before = { ...alloc };
  for (let i = 0; i < 500; i++) hitSpheres(z);
  ok(alloc.Vector3 === before.Vector3, 'hitSpheres must not allocate');
  ok(a.every((v, i) => v.c === c0[i]), 'the cached volume centres must not be mutated by the caller');
  VIEW3D.headshotMul += 0.5;
  ok(hitSpheres(z).find((v) => v.key === 'head').mult === VIEW3D.headshotMul,
    'a changed headshot multiplier must reach the cached volumes');
  VIEW3D.headshotMul -= 0.5;
}

// ------------------------------------------------ 5. the quality ladder reacts
// A weak GPU cannot be detected from here, so the renderer has to notice late frames while the
// player is having them and spend fewer pixels. Assert both directions, with no overshoot.
{
  const r = rendererLog.created[rendererLog.created.length - 1];
  const start = r3d.getQuality();
  ok(start.tier === 0, `a fast harness should sit on the top tier, got ${start.tier}`);
  const pr0 = r.pixelRatio;
  for (let f = 0; f < 600; f++) r3d.renderFrame(0.05, G.look);        // a sustained 20 fps
  const low = r3d.getQuality();
  ok(low.tier > 0, `the ladder must step down when frames stay late (tier stayed ${low.tier})`);
  ok(r.pixelRatio < pr0, `stepping down must shrink the drawing buffer: ${pr0} -> ${r.pixelRatio}`);
  const tierAtSlow = low.tier;
  for (let f = 0; f < 4000; f++) r3d.renderFrame(1 / 144, G.look);    // plenty of headroom
  ok(r3d.getQuality().tier < tierAtSlow, 'the ladder must give quality back when frames are cheap');
  ok(r3d.getQuality().tier >= 0 && r3d.getQuality().tier < low.tiers, 'tier must stay in range');
  for (let f = 0; f < 3000; f++) r3d.renderFrame(0.2, G.look);        // a device in real trouble
  ok(r3d.getQuality().tier === r3d.getQuality().tiers - 1,
    `the ladder must bottom out, not wander: got tier ${r3d.getQuality().tier}`);
  ok(r.pixelRatio <= 0.7, `the floor must be low enough to be playable, got ${r.pixelRatio}`);
  r3d.setQualityLock(true, 0);
  for (let f = 0; f < 600; f++) r3d.renderFrame(0.2, G.look);
  ok(r3d.getQuality().tier === 0, 'an explicit lock must stop the ladder from moving');
  r3d.setQualityLock(false);
}

if (problems.length) {
  console.log(`${problems.length} PROBLEM(S)`);
  process.exit(1);
}
console.log('perf ok ✅');
