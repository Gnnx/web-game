// The "it doesn't feel right" regressions: does the mouse turn the view the way it should, does it
// turn it *at all* without pointer lock, and does W mean "into the screen"?
//
// These drive the real animation-frame loop (stub.flush) rather than re-implementing the maths in
// the test — the v0.2.0 bugs lived in main.js's integration between input and camera, so a test
// that recomputes the formula would have passed with the game still broken.
//
//   node test/feel.mjs

import { installBrowserStub, seedRandom } from './browser-stub.mjs';
import { register } from 'node:module';

register('./three-hooks.mjs', import.meta.url);

const tick = () => new Promise((r) => setTimeout(r, 0));
const stub = installBrowserStub();
const seed = Number(process.env.FEEL_SEED || 7);
Math.random = seedRandom(seed);

const { boot } = await import('../js/main.js');
const { G } = await import('../js/state.js');
const { VIEW3D } = await import('../js/const.js');
const { normAngle } = await import('../js/utils.js');

const problems = [];
const fail = (m) => { problems.push(m); console.log('FAIL ' + m); };
const ok = (c, m) => { if (!c) fail(m); };

const api = boot(stub.canvas);
const gl = stub.registry.gl;
for (let i = 0; i < 400 && !api.r3d && !api.viewFailed; i++) { await tick(); stub.flush(1); }
ok(!!api.r3d, '3D module should come up in the harness');
if (!api.r3d) { console.log(`${problems.length} PROBLEM(S)`); process.exit(1); }
const r3d = api.r3d;
const cam = r3d.R3.camera;

api.startRun();
G.view = '3d';
stub.flush(3);
const p = G.player;
const input = api.input;

// ---------------------------------------------------------------- geometry helpers

// The camera looks down its own -Z axis. Read straight out of the world matrix so the assertions
// are about what is actually rendered, not about the yaw variable the code happens to keep.
function camForward() {
  cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;
  return { x: -e[8], y: -e[9], z: -e[10] };
}
const dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross3 = (a, b) => ({
  x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x,
});
const rightOf = (f) => cross3(f, { x: 0, y: 1, z: 0 });   // camera right = forward x world up
function reset() {
  G.zombies.length = 0;
  p.x = 1300; p.y = 900; p.vx = 0; p.vy = 0;
  p.dashT = 0; p.dashCd = 0;
  G.look.pitch = 0;
  stub.flush(2);
}

// ------------------------------------------------- 1. horizontal look must not be mirrored
//
// viewDir(yaw) = (cos yaw, sin yaw) on the XZ ground plane, and the camera is built from it, so
// yaw must *increase* when the mouse goes right: turning right is rotating the view direction
// toward forward x up. v0.2.0 subtracted, which mirrored every turn.
reset();
input.locked = true;
G.look.yaw = 0;
stub.flush(2);
{
  const f0 = camForward();
  ok(dot3(f0, { x: 1, y: 0, z: 0 }) > 0.99, `yaw 0 should face +x, got ${JSON.stringify(f0)}`);
  const r0 = rightOf(f0);
  window.dispatchEvent({ type: 'mousemove', movementX: 40, movementY: 0 });
  stub.flush(1);
  const f1 = camForward();
  ok(dot3(f1, r0) > 0.005,
    `mouse right must turn the camera right, got ${dot3(f1, r0).toFixed(4)} along the old right vector`);
  ok(normAngle(G.look.yaw - 0) > 0, `mouse right must increase yaw, got ${G.look.yaw}`);
  ok(Math.abs(cross3(f0, f1).y) > 0.005 && cross3(f0, f1).y < 0,
    'a rightward turn has a negative cross-product Y; this is the mirror-image signature');

  window.dispatchEvent({ type: 'mousemove', movementX: -80, movementY: 0 });
  stub.flush(1);
  const f2 = camForward();
  ok(dot3(cross3(f1, f2), { x: 0, y: 1, z: 0 }) > 0.005, 'mouse left must turn the camera left');
  ok(normAngle(G.look.yaw) < 0.02, `a left move should come back near the start, got ${G.look.yaw}`);
}
input.locked = false;
// (no blur event here on purpose: a window blur pauses the run, which is correct behaviour and
// would stop every later section from reaching the loop)

// ------------------------------------------------- 2. vertical look must stay standard
reset();
input.locked = true;
{
  const f0 = camForward();
  window.dispatchEvent({ type: 'mousemove', movementX: 0, movementY: 40 });
  stub.flush(1);
  const f1 = camForward();
  ok(f1.y < f0.y - 0.005, `mouse down must look down (world Y), got ${f0.y} -> ${f1.y}`);
  window.dispatchEvent({ type: 'mousemove', movementX: 0, movementY: 80 });
  stub.flush(1);
  window.dispatchEvent({ type: 'mousemove', movementX: 0, movementY: 80 });
  stub.flush(1);
  ok(G.look.pitch >= -VIEW3D.pitchLimit - 1e-9, 'pitch must stay clamped at the limit');
  ok(G.look.pitch < 0, `looking down must be negative pitch, got ${G.look.pitch}`);
  const f2 = camForward();
  ok(Math.abs(f2.y) <= VIEW3D.pitchLimit + 0.05, 'the camera must not flip over the horizon');
}
input.locked = false;
ok(G.mode === 'playing', `sanity: the run should still be live before the movement tests, got ${G.mode}`);

// ------------------------------------------- 3. W is the direction you are looking
reset();
input.keys.add('KeyW');
for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.7, -2.2]) {
  G.look.yaw = yaw;
  stub.flush(1);                       // let aim follow the view
  const x0 = p.x, y0 = p.y;
  stub.flush(18);
  const dx = p.x - x0, dy = p.y - y0;
  const m = Math.hypot(dx, dy);
  ok(m > 1, `W should move the player at yaw ${yaw.toFixed(2)}, got ${m}`);
  const fwd = { x: Math.cos(yaw), y: Math.sin(yaw) };
  const align = (dx * fwd.x + dy * fwd.y) / (m || 1);
  ok(align > 0.95,
    `at yaw ${yaw.toFixed(2)} W must walk into the screen: alignment ${align.toFixed(3)}`);
  p.x = 1300; p.y = 900; p.vx = 0; p.vy = 0;
}
input.keys.delete('KeyW');

// facing 180 degrees must not reverse the keys — the exact complaint
{
  G.look.yaw = Math.PI;
  stub.flush(1);
  const x0 = p.x;
  input.keys.add('KeyW');
  stub.flush(18);
  input.keys.delete('KeyW');
  ok(p.x - x0 < -1, `looking west, W must walk west, got dx=${(p.x - x0).toFixed(1)}`);
}

// ---------------------------------------------------- 4. A/D strafe, not turn
{
  G.look.yaw = 0;
  stub.flush(1);
  const x0 = p.x, y0 = p.y;
  input.keys.add('KeyD');
  stub.flush(18);
  input.keys.delete('KeyD');
  const dx = p.x - x0, dy = p.y - y0;
  const m = Math.hypot(dx, dy);
  ok(m > 1, 'D should strafe');
  ok(dy > 0 && Math.abs(dx) < Math.abs(dy) * 0.35,
    `facing +x, D must strafe toward +y (screen right), got ${dx.toFixed(1)},${dy.toFixed(1)}`);
  p.x = 1300; p.y = 900; p.vx = 0; p.vy = 0;
  const x1 = p.x, y1 = p.y;
  input.keys.add('KeyA');
  stub.flush(18);
  input.keys.delete('KeyA');
  ok(p.y - y1 < -1 && Math.abs(p.x - x1) < Math.abs(p.y - y1), 'A must strafe the other way');
}

// ------------------------------------------------------- 5. dash follows the view
{
  G.look.yaw = Math.PI / 2;
  p.dashCd = 0; p.dashT = 0;
  const y0 = p.y;
  input.keys.add('KeyW');
  window.dispatchEvent({ type: 'keydown', code: 'Space' });
  stub.flush(1);
  window.dispatchEvent({ type: 'keyup', code: 'Space' });
  input.keys.delete('KeyW');
  stub.flush(6);
  ok(p.dashT > 0 || p.y - y0 > 1, 'a dash should have started');
  ok(p.y - y0 > 1, `facing +y, the dash must go +y, got dy=${(p.y - y0).toFixed(1)}`);
  p.dashT = 0;
}

// ------------------------------------------- 6. top-down movement stays screen-relative
{
  G.view = '2d';
  input.threeD = false;
  p.x = 1300; p.y = 900; p.vx = 0; p.vy = 0;
  p.aim = Math.PI;                     // aiming backwards must not change how the keys feel
  const x0 = p.x, y0 = p.y;
  input.keys.add('KeyW');
  stub.flush(18);
  input.keys.delete('KeyW');
  ok(p.y - y0 < -1 && Math.abs(p.x - x0) < Math.abs(p.y - y0),
    `top-down W must still walk up the screen, got ${p.x - x0},${p.y - y0}`);
  G.view = '3d';
  input.threeD = true;
}

// ------------------------------- 7. mouse look must work with NO pointer lock at all
//
// The report was "the mouse does nothing until I switch to 2D and back". Pointer lock can be
// refused for reasons the game does not control, and in v0.2.0 look deltas were only read while
// locked, so the view was dead until something re-grabbed the cursor.
reset();
ok(input.locked === false, 'this section must run with the pointer NOT locked');
{
  G.look.yaw = 0;
  stub.flush(2);
  const f0 = camForward();
  const r0 = rightOf(f0);
  gl.dispatchEvent({ type: 'mousedown', button: 0, clientX: 600, clientY: 360 });
  window.dispatchEvent({ type: 'mousemove', clientX: 600, clientY: 360, buttons: 1 });
  ok(camForward().x === f0.x, 'pressing without moving must not turn the view');
  window.dispatchEvent({ type: 'mousemove', clientX: 660, clientY: 360, buttons: 1 });
  stub.flush(1);
  const f1 = camForward();
  ok(dot3(f1, r0) > 0.005,
    `dragging right without pointer lock must still turn the view, got ${dot3(f1, r0).toFixed(4)}`);
  ok(normAngle(G.look.yaw) > 0, 'and the yaw should have increased');
  window.dispatchEvent({ type: 'mousemove', clientX: 540, clientY: 360, buttons: 1 });
  stub.flush(1);
  ok(normAngle(G.look.yaw) < 0.02, 'dragging back should return the view');
  window.dispatchEvent({ type: 'mouseup', button: 0 });
}

// ---------------------------------------- 8. firing must not depend on the lock either
{
  reset();
  input.locked = false;
  // Pin the weapon and clear the fire gates: the earlier sections walk the player over the
  // starting loot, which can swap in a slow-firing launcher, and this test needs a shot to go off
  // inside its frame window. What is under assertion is *whether the unlocked button fires at all*.
  p.weapon = 'pistol';
  p.gear.pistol = { mag: 60, reserve: 999 };
  p.fireCd = 0; p.reloadT = 0; p.dashT = 0;
  gl.dispatchEvent({ type: 'mousedown', button: 0, clientX: 600, clientY: 360 });
  ok(input.fireHeld === true, 'the mouse button must fire in 3D without the lock');
  stub.flush(60);
  window.dispatchEvent({ type: 'mouseup', button: 0 });
  ok(p.gear.pistol.mag < 60, `shots must be spent while firing unlocked, mag=${p.gear.pistol.mag}`);
  ok(p.fireCd > 0, 'and the weapon should be on cooldown, proving a shot actually went off');
}

// ------------------------- 9. losing the lock must not pause, and the hint must return
{
  reset();
  input.locked = true;
  document.body.classList.add('locked');
  global.document.pointerLockElement = gl;
  ok(G.mode === 'playing', 'we should be mid-run');
  global.document.pointerLockElement = null;
  global.__dl.emit('pointerlockchange', {});
  stub.flush(1);
  ok(G.mode === 'playing',
    `losing pointer lock must not pause the run (that is the trap), mode=${G.mode}`);
  ok(input.locked === false, 'the input layer should know the lock is gone');
  ok(stub.registry['lock-hint'].classList.contains('show'),
    'the click-to-look hint should come back so the player knows how to recapture');
  ok(input.wantLock === true, 'and the game should still be willing to take the cursor back');

  // the next ordinary keypress recaptures it, with no view toggle involved
  const before = gl.__lockRequests;
  window.dispatchEvent({ type: 'keydown', code: 'KeyW' });
  ok(gl.__lockRequests === before + 1, 'a keypress should re-request the lock on the GL canvas');
  window.dispatchEvent({ type: 'keyup', code: 'KeyW' });
}

// --------------------- 10. the cursor is asked for on the gesture that starts the run
{
  input.wantLock = false;
  input.locked = false;
  G.view = '3d';
  input.threeD = true;
  const before = gl.__lockRequests;
  api.startRun();
  ok(gl.__lockRequests === before + 1,
    'starting a run must request the lock on the WebGL canvas, inside the click that started it');
  ok(input.wantLock === true, 'and wantLock should be on so the next gesture also captures');
  const two = stub.registry.game.__lockRequests;
  ok(two === 0, `the hidden 2D canvas must never be asked for the lock, got ${two}`);
}

// --------------- 11. no gesture, no capture: menus and upgrade cards keep the cursor
{
  G.mode = 'levelup';
  stub.flush(2);
  ok(input.wantLock === false, 'while the upgrade cards are up the pointer must stay free');
  const before = gl.__lockRequests;
  window.dispatchEvent({ type: 'pointerdown' });
  stub.canvas.dispatchEvent({ type: 'mousedown', button: 0, clientX: 100, clientY: 100 });
  ok(gl.__lockRequests === before, 'no pointer-lock request may be made over a modal');
  window.dispatchEvent({ type: 'mouseup', button: 0 });
  G.mode = 'playing';
  stub.flush(2);
  ok(input.wantLock === true, 'back to playing, the mouse may be captured again');
}

if (problems.length) {
  console.log(`${problems.length} PROBLEM(S)`);
  process.exit(1);
}
console.log(`feel ok ✅ (seed ${seed})`);
