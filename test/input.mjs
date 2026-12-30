// The 3D conversion hides #game and shows #gl, so any pointer listener bound to the wrong
// element silently stops working. This checks Input.setSurface actually re-homes them, plus the
// look/fire intents that first-person play depends on.
//
//   node test/input.mjs

import { installBrowserStub } from './browser-stub.mjs';

const stub = installBrowserStub();
const { Input } = await import('../js/input.js');

const problems = [];
const fail = (m) => { problems.push(m); console.log('FAIL ' + m); };
const ok = (c, m) => { if (!c) fail(m); };

function makeSurface(name) {
  const el = document.createElement('canvas');
  el.id = name;
  el.getBoundingClientRect = () => ({ left: 10, top: 5, width: 800, height: 600 });
  let req = 0;
  el.requestPointerLock = () => { req++; return null; };
  el._requests = () => req;
  return el;
}

const top = makeSurface('game');
const gl = makeSurface('gl');
const input = new Input(top);
input.view = { w: 800, h: 600 };

// --- mousedown must land on the current surface, and only that one
top.dispatchEvent({ type: 'mousedown', button: 0, clientX: 110, clientY: 55 });
ok(input.mouse.down === true, 'mousedown on the 2D surface should register');
ok(Math.abs(input.mouse.x - 100) < 1e-6 && Math.abs(input.mouse.y - 50) < 1e-6,
  `mouse position should be surface-relative, got ${input.mouse.x},${input.mouse.y}`);

// --- switch to the GL canvas (what enable3D does)
input.setSurface(gl);
ok(input.canvas === gl, 'setSurface should retarget input.canvas');
top.dispatchEvent({ type: 'mousedown', button: 0, clientX: 400, clientY: 300 });
ok(input.mouse.x === 100, 'the hidden 2D canvas must no longer be read for coordinates');

input.mouse.down = false;
input.threeD = true;                     // set before the first GL click so the lock count is clean
gl.dispatchEvent({ type: 'mousedown', button: 0, clientX: 210, clientY: 105 });
ok(input.mouse.down === true, 'mousedown on the GL surface should register');
ok(Math.abs(input.mouse.x - 200) < 1e-6, `GL-relative x, got ${input.mouse.x}`);

// --- pointer lock is only requested in 3D mode, on a real click (count deltas, the earlier
//     3D-mode click above already requested one)
input.threeD = false;
input.mouse.down = false;
let req0 = gl._requests();
gl.dispatchEvent({ type: 'mousedown', button: 0, clientX: 210, clientY: 105 });
ok(gl._requests() === req0, 'top-down mode must not steal the pointer');
input.threeD = true;
gl.dispatchEvent({ type: 'mousedown', button: 0, clientX: 210, clientY: 105 });
ok(gl._requests() === req0 + 1, `3D mode should request pointer lock on click, got +${gl._requests() - req0}`);

// --- setSurface is idempotent and does not double-bind
const before = input.mouse.x;
input.setSurface(gl);
input.setSurface(gl);
input.mouse.down = false;
gl.dispatchEvent({ type: 'mousedown', button: 0, clientX: 310, clientY: 105 });
ok(input.mouse.x === 300 && before !== input.mouse.x, 're-binding the same surface should be a no-op');

// --- switch back to top-down
input.setSurface(top);
input.mouse.down = false;
gl.dispatchEvent({ type: 'mousedown', button: 0, clientX: 510, clientY: 105 });
ok(input.mouse.x === 300, 'the GL surface should be inert after switching back');
top.dispatchEvent({ type: 'mousedown', button: 0, clientX: 610, clientY: 105 });
ok(input.mouse.x === 600, 'the 2D surface should be live again');

// --- fire intent: locked pointer for 3D, plain button for 2D
input.threeD = true;
input.locked = false;
input.mouse.down = true;
ok(input.fireHeld === false, 'unlocked 3D mouse must not autofire (the cursor is free, e.g. paused)');
input.locked = true;
ok(input.fireHeld === true, 'locked 3D mouse down should mean fire');
input.locked = false;
input.mouse.down = false;
input.keys.add('KeyJ');
ok(input.fireHeld === true, 'keyboard fire should work without pointer lock');
input.keys.delete('KeyJ');

// --- look deltas accumulate between frames and are consumed once
input.look.dx = 0; input.look.dy = 0;
window.dispatchEvent({ type: 'mousemove' });          // must not throw without movementX
input.look.dx += 12; input.look.dy += -4;
const l1 = input.takeLook(0.0022, 0.006);
ok(Math.abs(l1.dx - 12 * 0.0022) < 1e-9, `look sensitivity should scale dx, got ${l1.dx}`);
ok(Math.abs(l1.dy - -4 * 0.0022) < 1e-9, 'look dy should scale the same way');
const l2 = input.takeLook(0.0022, 0.006);
ok(l2.dx === 0 && l2.dy === 0, 'takeLook must drain the accumulator');

// --- touch: right half fires and turns, left half moves
input.setSurface(gl);
input.touch = true;
input.threeD = true;
const t = (id, x, y) => ({ identifier: id, clientX: x + 10, clientY: y + 5 });
input.look.dx = 0; input.look.dy = 0;
gl.dispatchEvent({ type: 'touchstart', changedTouches: [t(1, 600, 300), t(2, 150, 400)], preventDefault() {} });
ok(input.fireButton === true, 'right-half touch should fire');
ok(input.sticks.move.active === true, 'left-half touch should be the move stick');
// the surface rect is offset by (10, 5), so client coords are +10/+5 of surface coords
gl.dispatchEvent({
  type: 'touchmove',
  changedTouches: [{ identifier: 1, clientX: 670, clientY: 265 }, { identifier: 2, clientX: 120, clientY: 400 }],
  preventDefault() {},
});
ok(input.look.dx === 60, `drag-look should accumulate the horizontal delta, got ${input.look.dx}`);
ok(input.look.dy === -40, `drag-look should accumulate the vertical delta, got ${input.look.dy}`);
ok(input.sticks.move.dx < -0.3 && input.sticks.move.dx > -1.001,
  `move stick should push left within unit range, got ${input.sticks.move.dx}`);
ok(input.sticks.aim.dx === 0 && input.sticks.aim.dy === 0,
  'in 3D the aim stick must not produce a move-style vector, only look deltas');
// drag-look must be drained by takeLook with the touch sensitivity
const lt = input.takeLook(0.0022, 0.006);
ok(Math.abs(lt.dx - 60 * 0.006) < 1e-9, `touch look should use sensTouch, got ${lt.dx}`);
gl.dispatchEvent({ type: 'touchend', changedTouches: [t(1, 660, 305)], preventDefault() {} });
ok(input.fireButton === false, 'lifting the aim finger should stop firing');

if (problems.length) { console.log(`${problems.length} PROBLEM(S)`); process.exit(1); }
console.log('input ok ✅');
