// The only module that needs a GPU is js/render3d.js, and until this file existed it had never
// been *executed* — not once. This harness loads the real vendored three.js with only
// THREE.WebGLRenderer replaced (see test/fake-three.mjs), so scene graph construction, instanced
// buffer writes, parenting, pooling and disposal all run for real, while no GL context is needed.
//
// It is deliberately the only test that imports render3d.js, and it runs the same code path a
// browser hits: boot() -> enable3D() -> init() -> renderFrame() many times -> dispose().
//
//   node test/render3d.mjs [seed]

import { installBrowserStub, seedRandom } from './browser-stub.mjs';
import { register } from 'node:module';

register('./three-hooks.mjs', import.meta.url);

// captured before the stub replaces it with a no-op: boot() awaits the lazy import chain
const tick = () => new Promise((r) => setTimeout(r, 0));
const stub = installBrowserStub();
const seed = Number(process.argv[2] || 5);
Math.random = seedRandom(seed);

const { rendererLog } = await import('./fake-three.mjs');
const { boot } = await import('../js/main.js');
const { G } = await import('../js/state.js');
const { VIEW3D } = await import('../js/const.js');
const { spawnZombie } = await import('../js/zombies.js');

const problems = [];
const fail = (m) => { problems.push(m); console.log('FAIL ' + m); };

const api = boot(stub.canvas);
// boot() lazily imports render3d.js, which evaluates the whole vendored three.js build; that
// spans an unknown number of event-loop turns, so wait on the outcome rather than a tick count.
for (let i = 0; i < 200 && !api.r3d && !api.viewFailed; i++) await tick();

let r3d = api.r3d;
if (!r3d) {
  fail(`first-person mode never initialised (viewFailed=${api.viewFailed})`);
  if (problems.length) { console.log(`${problems.length} PROBLEM(S)`); process.exit(1); }
}
if (api.viewFailed) fail('the fake renderer should satisfy webglAvailable(), so enable3D must succeed');
if (G.view !== '3d') fail(`main.js should adopt 3D once init() succeeds, view=${G.view}`);

const renderer = rendererLog.created[0];
if (!renderer) fail('init() must construct exactly one WebGLRenderer');
if (rendererLog.created.length !== 1) fail(`one renderer expected, got ${rendererLog.created.length}`);
if (!(renderer.params.antialias === true && renderer.params.alpha === false)) {
  fail('the renderer should be created opaque with antialiasing for a first-person view');
}
if (!(renderer.pixelRatio <= (VIEW3D.maxPixelRatio ?? 1.75) + 1e-9)) {
  fail(`devicePixelRatio must be clamped for fill-rate, got ${renderer.pixelRatio}`);
}

await tick();
await tick();

api.startRun();
G.view = '3d';
G.look.yaw = 0; G.look.pitch = 0;
const p = G.player;
p.x = 1300; p.y = 900;

/** Walk the live scene graph and prove nothing has gone NaN, which is how three.js "loses" objects. */
function auditScene(label) {
  const last = renderer.renderCalls[renderer.renderCalls.length - 1];
  if (!last) { fail(`${label}: renderFrame() never called renderer.render`); return null; }
  let seen = 0, visible = 0, bad = 0;
  const check = (o) => {
    seen++;
    if (o.visible) visible++;
    const pos = o.position, rot = o.rotation, sc = o.scale;
    if (pos && !(Number.isFinite(pos.x + pos.y + pos.z))) bad++;
    if (rot && !(Number.isFinite(rot.x + rot.y + rot.z))) bad++;
    if (sc && !(Number.isFinite(sc.x + sc.y + sc.z) && sc.x > 0 && sc.y > 0 && sc.z > 0)) bad++;
    if (o.isInstancedMesh && o.instanceMatrix) {
      const a = o.instanceMatrix.array;
      for (let i = 0; i < a.length; i += 4) {
        if (!Number.isFinite(a[i] + a[i + 1] + a[i + 2] + a[i + 3])) { bad++; break; }
      }
    }
    for (const c of o.children) check(c);
  };
  check(last.scene);
  if (bad) fail(`${label}: ${bad} scene objects with non-finite transforms`);
  return { seen, visible };
}

// ---------------- steady-state frames with a mixed horde
const kinds = ['walker', 'runner', 'spitter', 'boomer', 'boss'];
for (let i = 0; i < 14; i++) {
  const z = spawnZombie(kinds[i % kinds.length], {});
  const a = (i / 14) * Math.PI * 2;
  z.x = p.x + Math.cos(a) * (240 + i * 40);
  z.y = p.y + Math.sin(a) * (240 + i * 40);
  z.spawnT = 0;
}
G.pickups.length = 0;
for (let i = 0; i < 6; i++) {
  const z = spawnZombie('walker', {});
  z.x = p.x + 60 * i; z.y = p.y + 40 * i; z.spawnT = 0;
  z.hp = 1;
}

let minVisible = Infinity, maxVisible = 0;
for (let f = 0; f < 200; f++) {
  const dt = 1 / 60;
  api.step(dt);
  G.look.yaw += 0.02;
  G.look.pitch = Math.sin(f / 17) * 0.5;
  if (f % 11 === 0) api.spawn && api.spawn('walker');
  r3d.renderFrame(dt, G.look);
  if (f % 10 === 0) {
    const a = auditScene(`frame ${f}`);
    if (a) { minVisible = Math.min(minVisible, a.visible); maxVisible = Math.max(maxVisible, a.visible); }
  }
}
auditScene('final');

const callsPerFrame = renderer.renderCalls.length / 200;
if (!(callsPerFrame >= 2)) fail(`each frame should draw the world and the viewmodel pass, got ${callsPerFrame.toFixed(2)} render calls/frame`);
if (minVisible === 0) fail('nothing was ever visible — the camera or the scene graph is broken');

// ---------------- culling must be reversible (hide-only pools are a classic invisible-zombie bug)
const near = spawnZombie('walker', {});
near.x = p.x + 100; near.y = p.y; near.spawnT = 0; near.hp = 1e9;
const far = spawnZombie('walker', {});
far.x = p.x + 4000; far.y = p.y; far.spawnT = 0; far.hp = 1e9;

const frameOf = () => { api.step(1 / 60); r3d.renderFrame(1 / 60, G.look); };
frameOf();
const withBoth = auditScene('cull-1');
// push the near one beyond the cull distance and pull the far one in
const tmpX = near.x, tmpY = near.y;
near.x = far.x; near.y = far.y;
far.x = tmpX; far.y = tmpY;
for (let i = 0; i < 3; i++) frameOf();
const afterSwap = auditScene('cull-2');
if (!withBoth || !afterSwap) fail('scene audit lost its handles');
else if (Math.abs(afterSwap.visible - withBoth.visible) > 2) {
  fail(`hiding a culled zombie must un-hide the one that took its place (${withBoth.visible} -> ${afterSwap.visible} visible)`);
}

// ---------------- the frame loop must not churn maths objects
{
  const { alloc } = await import('./fake-three.mjs');
  const snap = () => ({ ...alloc });
  // (a) steady state: an established horde, nothing being created
  for (const z of G.zombies) z.hp = Math.max(z.hp, 20);
  const a0 = snap();
  for (let f = 0; f < 120; f++) r3d.renderFrame(1 / 60, G.look);
  const a1 = snap();
  const steady = ['Vector3', 'Quaternion', 'Matrix4', 'Color'].map((k) => (a1[k] - a0[k]) / 120);
  console.log(`steady-state allocations/frame with ${G.zombies.length} zombies — ` +
    ['Vector3', 'Quaternion', 'Matrix4', 'Color'].map((k, i) => `${k}:${steady[i].toFixed(2)}`).join(' '));
  if (steady.some((v) => v > 0.5)) {
    fail(`the render loop must not allocate maths objects per frame (${steady.map((v, i) => ['Vector3', 'Quaternion', 'Matrix4', 'Color'][i] + ':' + v.toFixed(2)).join(' ')})`);
  }
  // (b) churn: building a body may allocate, but it must stay cheap and bounded per zombie
  G.zombies.length = 0;
  for (let i = 0; i < 30; i++) {
    const z = spawnZombie(i % 3 === 0 ? 'walker' : i % 3 === 1 ? 'runner' : 'boomer', {});
    z.x = G.player.x + 200 + i * 20; z.y = G.player.y + 60; z.spawnT = 0;
  }
  const b0 = snap();
  for (let f = 0; f < 30; f++) r3d.renderFrame(1 / 60, G.look);
  const b1 = snap();
  const perBody = (b1.Color - b0.Color) / 30;
  console.log(`body build cost — ${perBody.toFixed(1)} Color + ${(b1.Vector3 - b0.Vector3) / 30} Vector3 per zombie`);
  if (perBody > 24) fail(`building one zombie body should reuse materials, costs ${perBody.toFixed(0)} colours`);
}

// ---------------- the HUD overlay canvas that composites above the WebGL view
{
  const { strict } = await import('./browser-stub.mjs');
  const { drawHudOverlay } = await import('../js/render.js');
  const hudCanvas = document.getElementById('hud');
  const ctx = hudCanvas.getContext('2d');
  const before = strict.length;
  for (let f = 0; f < 90; f++) {
    api.step(1 / 60);
    r3d.renderFrame(1 / 60, G.look);
    G.look.yaw += 0.05;
    drawHudOverlay(ctx, 1280, 720, 1 / 60);
  }
  if (strict.length > before) {
    fail(`the 3D HUD overlay made ${strict.length - before} invalid canvas calls, first: ${strict[before]}`);
  }
  console.log('hud overlay ok — 90 frames, no invalid canvas ops');
}

// ---------------- pools must not grow without bound under churn
const before = withBoth.seen;
for (let f = 0; f < 400; f++) {
  api.step(1 / 60);
  if (f % 5 === 0) for (const z of G.zombies) z.hp = 0.2;      // constant dying/respawning
  if (G.zombies.length < 6) for (let i = 0; i < 4; i++) { const z = spawnZombie('runner', {}); z.spawnT = 0; }
  r3d.renderFrame(1 / 60, G.look);
}
const after = auditScene('churn');
if (after && after.seen > before + 120) {
  fail(`the scene graph grew under churn (${before} -> ${after.seen} objects); pools are leaking`);
}

// ---------------- resize follows the CSS viewport at a clamped ratio
api.resize();
const w = Math.round(1280 * Math.min(2, VIEW3D.maxPixelRatio ?? 1.75));
if (!(renderer.width > 0 && renderer.height > 0)) fail('resize() must set the drawing-buffer size');
if (renderer.sizeStyle !== false) fail('setSize must not override the CSS layout of the canvas');

// ---------------- noteShot / damage feedback paths
r3d.noteShot && r3d.noteShot();
r3d.renderFrame(1 / 60, G.look);
auditScene('after noteShot');

// ---------------- dispose leaves the module reusable and the 2D view intact
const okBefore = G.view;
r3d.dispose();
if (rendererLog.disposed === 0) fail('dispose() must release the renderer');
api.setView('2d');
if (G.view !== '2d') fail('setView("2d") must restore the top-down mode');
api.setView('3d');
for (let i = 0; i < 200 && G.view !== '3d'; i++) await tick();
if (G.view !== '3d') fail('setView("3d") should re-enable after dispose, view=' + G.view);
else if (rendererLog.created.length < 2) fail('re-enabling 3D should build a fresh renderer');
else {
  // the rebuilt instance must actually draw again
  const n0 = rendererLog.created[rendererLog.created.length - 1].renderCalls.length;
  r3d = api.r3d;
  r3d.renderFrame(1 / 60, G.look);
  const n1 = rendererLog.created[rendererLog.created.length - 1].renderCalls.length;
  if (n1 <= n0) fail('after re-enabling, renderFrame must draw with the new renderer');
}
if (okBefore !== '3d') fail('sanity: view should have been 3d before dispose');

console.log(`render3d: ${renderer.renderCalls.length} render passes, ${withBoth ? withBoth.seen : '?'} scene objects, ` +
  `visible ${minVisible}..${maxVisible}, renders/renderer=${rendererLog.created.length}`);
if (problems.length) { console.log(`${problems.length} PROBLEM(S)`); process.exit(1); }
console.log('render3d ok ✅');
