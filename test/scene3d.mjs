// Builds the whole 3D scene graph in Node (no GL context is needed to construct it) and
// asserts geometry, transforms, resource sharing and the camera/aim angle convention.
//
//   node test/scene3d.mjs [seed]

import { installBrowserStub, seedRandom } from './browser-stub.mjs';

installBrowserStub();
Math.random = seedRandom(Number(process.argv[2] || 5));

const THREE = await import('../js/vendor/three.module.min.js');
const { VIEW3D, ZTYPES, WEAPONS } = await import('../js/const.js');
const { buildArena, buildZombie, animateZombie, buildPickup, buildViewModel, to3 } = await import('../js/scene3d.js');
const { cameraYaw, viewDir, muzzlePoint, insideVolume } = await import('../js/combat3d.js');
const { zombieParts, hitSpheres } = await import('../js/models3d.js');

const fails = [];
const ok = (c, m) => { if (!c) fails.push(m); };
const S = VIEW3D.S;

/** The eight local corners of a posed box part (three's default XYZ euler order). */
function corners(p) {
  const [hx, hy, hz] = [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
  const [ax, ay, az] = p.rot || [0, 0, 0];
  const C = Math.cos, Sn = Math.sin;
  const out = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    let v = [sx * hx, sy * hy, sz * hz];
    v = [v[0], v[1] * C(ax) - v[2] * Sn(ax), v[1] * Sn(ax) + v[2] * C(ax)];
    v = [v[0] * C(ay) + v[2] * Sn(ay), v[1], -v[0] * Sn(ay) + v[2] * C(ay)];
    v = [v[0] * C(az) - v[1] * Sn(az), v[0] * Sn(az) + v[1] * C(az), v[2]];
    out.push([v[0] + p.pos[0], v[1] + p.pos[1], v[2] + p.pos[2]]);
  }
  return out;
}

// ---------------------------------------------------------------- 1. arena
const scene = new THREE.Scene();
const fakeWorld = { w: 2600, h: 1800 };
const obstacles = [
  { x: 0, y: 0, w: 2600, h: 90, kind: 'wall', dead: false, seed: 0.4 },
  { x: 400, y: 400, w: 60, h: 60, kind: 'crate', dead: false, seed: 0.92 },
  { x: 800, y: 400, w: 34, h: 34, kind: 'barrel', dead: false, seed: 0.5 },
  { x: 1200, y: 600, w: 180, h: 82, kind: 'car', dead: false, seed: 0.5 },
  { x: 1500, y: 900, w: 200, h: 14, kind: 'fence', dead: false, seed: 0.5 },
  { x: 2000, y: 300, w: 24, h: 24, kind: 'barrel', dead: true, seed: 0.5 },
];
const arena = buildArena(scene, obstacles, fakeWorld);
ok(arena && arena.group, 'buildArena must return a group');
ok(scene.children.includes(arena.group), 'arena group must be attached to the scene');
ok(arena.lamps.length === 6, `expected 6 lamps, got ${arena.lamps.length}`);

const meshes = [];
arena.group.traverse((o) => { if (o.isMesh) meshes.push(o); });
ok(meshes.length >= 8, `arena should contain cover meshes, got ${meshes.length}`);
ok(meshes.every((m) => Number.isFinite(m.position.x + m.position.y + m.position.z)), 'arena mesh positions must be finite');
ok(meshes.every((m) => m.scale.x > 0 && m.scale.y > 0 && m.scale.z > 0), 'no arena mesh may have a zero/negative scale');

const crate = meshes.find((m) => m.userData.type === 'crate');
ok(crate, 'crate mesh missing');
const [cx, cz] = to3(430, 430);
ok(Math.abs(crate.position.x - cx) < 1e-6 && Math.abs(crate.position.z - cz) < 1e-6,
  `crate should map sim (430,430) -> metres (${cx},${cz}), got (${crate.position.x.toFixed(2)},${crate.position.z.toFixed(2)})`);
ok(Math.abs(crate.scale.y - VIEW3D.heights.crate) < 1e-6, 'crate height should follow the tunable');
ok(crate.rotation.y !== 0, 'crates should be jitter-rotated so the arena does not look tiled');

const barrelMeshes = meshes.filter((m) => m.userData.type === 'barrel');
ok(barrelMeshes.length === 2, `the live barrel is body + rim, got ${barrelMeshes.length}`);
ok(!meshes.some((m) => m.userData.obstacle && m.userData.obstacle.dead), 'no mesh may reference a destroyed obstacle');

const carParts = meshes.filter((m) => m.userData.type === 'car');
ok(carParts.length === 2, `car should be a body + cabin, got ${carParts.length}`);
ok(carParts.every((m) => m.userData.obstacle && m.userData.obstacle.kind === 'car'), 'car children must stay linked to their sim obstacle');

const fence = meshes.find((m) => m.userData.type === 'fence');
ok(fence && fence.material.transparent, 'fences should render see-through');

const ground = meshes.find((m) => m.geometry.type === 'PlaneGeometry' && m.material.map);
ok(ground, 'textured ground plane missing');
ok(Math.abs(ground.position.x - fakeWorld.w * S / 2) < 1e-6, 'ground must be centred on the arena');
ok(ground.rotation.x < -1.5, 'ground must lie flat');

// Lights that matter for readability, within a hard budget. The bound is a rendering constraint,
// not an art decision: a forward renderer evaluates every light in the scene for every fragment of
// every lit material, so lights are a whole-screen cost regardless of range or intensity. This
// used to be one PointLight per lamp post (6) and first-person could not hold a frame rate on
// integrated GPUs; now the lamps share a small pool that render3d parks on the nearest ones.
const lights = [];
arena.group.traverse((o) => { if (o.isLight) lights.push(o); });
const pointLights = lights.filter((l) => l.isPointLight);
ok(lights.some((l) => l.isHemisphereLight), 'arena needs ambient fill');
ok(lights.some((l) => l.isDirectionalLight), 'arena needs a key directional light');
ok(arena.lamps.length === 6, `the arena should still have 6 lamp posts, got ${arena.lamps.length}`);
ok(pointLights.length >= 1 && pointLights.length <= 3,
  `the point-light pool must stay bounded at <=3, got ${pointLights.length}`);
ok(pointLights.length < arena.lamps.length,
  'lamps must be lit by a pool, not one light per post (each light costs every pixel)');
ok(pointLights.every((l) => l.parent === arena.group),
  'pooled lights must be permanent scene members: adding/removing a light recompiles every lit shader');
ok(pointLights.every((l) => l.isPointLight && l.distance > 0 && l.decay >= 1),
  'pooled lights need finite range and decay so they do not wash out the arena');
ok(arena.lamps.every((l) => Number.isFinite(l.x) && Number.isFinite(l.z) && l.bulb),
  'every lamp needs a position and a bulb mesh for the pool to attach to');

// ------------------------------------------------------- 2. zombie models
const sharedGeos = new Set();
for (const type of Object.keys(ZTYPES)) {
  const z = {
    id: Math.floor(Math.random() * 1e6), type, r: ZTYPES[type].radius,
    x: 1000, y: 900, vx: 20, vy: -10, phase: 1.2, wobble: 0.4,
    flash: 0, burn: 0, spawnT: 0, buff: 1, hunt: false,
  };
  const layout = zombieParts(type, z.r);
  const R = layout.R;
  const g = buildZombie(z);
  const parts = g.children.filter((c) => c.isMesh);
  ok(parts.length >= 8, `${type} model too sparse: ${parts.length} meshes`);

  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g);
  ok(Number.isFinite(bb.min.x) && !bb.isEmpty(), `${type} model has an empty bounding box`);
  ok(bb.min.y > -0.25, `${type} sinks ${(bb.min.y).toFixed(2)} m below the floor`);
  ok(bb.max.y > 1.1 && bb.max.y < 8, `${type} height ${bb.max.y.toFixed(2)} m implausible`);
  ok(bb.max.x - bb.min.x < 4.3 * R, `${type} model too wide: ${(bb.max.x - bb.min.x).toFixed(2)} m vs ${(4.3 * R).toFixed(2)} m`);
  ok(bb.max.z - bb.min.z < 4.3 * R, `${type} model too deep: ${(bb.max.z - bb.min.z).toFixed(2)} m`);
  if (type === 'walker') ok(layout.extras.length === 0, 'the baseline type should have no extras');
  else ok(layout.extras.length >= 3, `${type} needs distinguishing silhouette parts, got ${layout.extras.length}`);
  for (const m of parts) sharedGeos.add(m.geometry);

  // THE invariant: every corner of every visible box must sit inside a hit sphere,
  // otherwise the player can plainly shoot flesh and the shot registers as a miss.
  const hs = hitSpheres(z);
  const loose = [];
  for (const part of [...layout.parts, ...layout.extras]) {
    for (const c of corners(part)) {
      if (!hs.some((h) => insideVolume(c, h))) {
        loose.push(`${part.key}@(${c.map((v) => v.toFixed(2)).join(',')})`);
      }
    }
  }
  ok(loose.length === 0, `${type}: ${loose.length} visible corners are outside every hitbox, e.g. ${loose[0]}`);

  // animation must stay finite, grounded, and visibly alive
  const restPoses = [];
  for (let i = 0; i < 6; i++) {
    z.phase += 0.9; z.flash = i === 2 ? 1 : 0; z.burn = i === 3 ? 2 : 0; z.spawnT = i === 4 ? 0.2 : 0;
    animateZombie(g, z, i * 0.1);
    g.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(g);
    ok(Number.isFinite(b2.min.x + b2.max.y), `${type} animate produced NaN`);
    if (z.spawnT <= 0) ok(b2.min.y > -0.35, `${type} animate pushed geometry under the floor`);
    else ok(b2.max.y < bb.max.y, `${type} should still be rising out of the ground`);
    restPoses.push([parts[2].rotation.x, parts[4].rotation.x]);
  }
  ok(new Set(restPoses.map((p) => p.join('/'))).size >= 4, `${type} limbs are not animating`);

  // hit flash must whiten the body and revert
  z.flash = 1; z.burn = 0; z.spawnT = 0;
  animateZombie(g, z, 0);
  const flashed = g.userData.mat.color.clone();
  z.flash = 0;
  animateZombie(g, z, 0);
  const settled = g.userData.mat.color.clone();
  ok(flashed.r > settled.r + 0.2 && flashed.g > settled.g + 0.2, `${type} hit flash did not brighten the body`);
  ok(Math.abs(settled.getHex() - g.userData.base.getHex()) < 2, `${type} color did not revert after the flash`);

  // elite/buffed tints must be distinguishable
  const shadow = g.children.find((c) => c.geometry && c.geometry.type === 'CircleGeometry');
  ok(shadow && shadow.position.y > 0.01 && shadow.position.y < 0.1, 'contact shadow must sit just above the floor');
  ok(Math.abs(g.position.x - z.x * S) < 1e-6 && Math.abs(g.position.z - z.y * S) < 1e-6, 'zombie world→metres mapping broken');
  ok(g.userData.mat.color.getHex() === g.userData.base.getHex(), `${type} body color should match its ZTYPES color`);
}
ok(sharedGeos.size <= 3, `zombie models should share a handful of geometries, got ${sharedGeos.size}`);

// yaw convention: a zombie moving along +X must face away down -Z in three space
{
  const z = { id: 2, type: 'walker', r: 15, x: 100, y: 100, vx: 100, vy: 0, phase: 0, wobble: 0, flash: 0, burn: 0, spawnT: 0, buff: 1 };
  const g = buildZombie(z);
  animateZombie(g, z, 0);
  g.updateMatrixWorld(true);
  // A zombie walking along +X must face +Z-local -> world +X; the model's front is +Z.
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion);
  ok(Math.hypot(fwd.x - 1, fwd.y, fwd.z) < 1e-5, `+X motion should face world +X, got (${fwd.x.toFixed(2)},${fwd.z.toFixed(2)})`);
  z.vx = 0; z.vy = 100;
  animateZombie(g, z, 0);
  g.updateMatrixWorld(true);
  const fwd2 = new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion);
  ok(Math.hypot(fwd2.x, fwd2.y, fwd2.z - 1) < 1e-5, `+Y sim motion should map to +Z in three, got (${fwd2.x.toFixed(2)},${fwd2.z.toFixed(2)})`);
  z.vx = -60; z.vy = 60;
  animateZombie(g, z, 0);
  g.updateMatrixWorld(true);
  const fwd3 = new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion).normalize();
  ok(Math.hypot(fwd3.x + 0.70710678, fwd3.y, fwd3.z - 0.70710678) < 1e-5, `diagonal motion should face (-x,+z), got (${fwd3.x.toFixed(2)},${fwd3.z.toFixed(2)})`);
}

// ------------------------------------------------------------ 3. props
for (const kind of ['medkit', 'ammo', 'weapon']) {
  const g = buildPickup(kind);
  ok(g.children.length >= 2, `${kind} pickup incomplete`);
  ok(g.children.every((c) => !c.isMesh || (c.scale.x >= 0 && Number.isFinite(c.position.y))), `${kind} pickup transform invalid`);
  const box = g.children.find((c) => c.geometry && c.geometry.type === 'BoxGeometry');
  ok(box, `${kind} pickup needs a body`);
}
for (const id of Object.keys(WEAPONS)) {
  const vm = buildViewModel(id);
  const parts = vm.children.filter((c) => c.isMesh);
  ok(parts.length >= 5, `${id} viewmodel too simple: ${parts.length}`);
  ok(vm.userData.bodyLen > 0.2, `${id} viewmodel length invalid`);
  ok(vm.userData.flash.position.z < -vm.userData.bodyLen * 0.9, `${id} muzzle flash must sit at the muzzle`);
  ok(vm.userData.flash.material.blending === THREE.AdditiveBlending, `${id} muzzle flash should be additive`);
  // the gun must point down -Z like the camera does
  const barrel = parts.reduce((a, b) => (b.position.z < a.position.z ? b : a));
  ok(barrel.position.z < 0, `${id} viewmodel must extend forward (-Z)`);
}

// -------------------------------------- 4. camera / aim / muzzle agreement
for (const aim of [0, Math.PI / 4, Math.PI / 2, -Math.PI / 3, 2.9]) {
  const cam = new THREE.PerspectiveCamera(VIEW3D.fov, 1.6, VIEW3D.near, VIEW3D.far);
  cam.rotation.order = 'YXZ';
  cam.rotation.set(0, cameraYaw(aim), 0);
  cam.updateMatrixWorld(true);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
  const want = viewDir(aim, 0);
  const d = Math.hypot(fwd.x - want[0], fwd.y - want[1], fwd.z - want[2]);
  ok(d < 1e-5, `aim ${aim.toFixed(2)} rad: camera forward ${fwd.toArray().map((v) => v.toFixed(3))} != sim dir ${want.map((v) => v.toFixed(3))}`);
}
for (const pitch of [0.5, -0.8]) {
  const cam = new THREE.PerspectiveCamera(VIEW3D.fov, 1.6, VIEW3D.near, VIEW3D.far);
  cam.rotation.order = 'YXZ';
  cam.rotation.set(pitch, cameraYaw(0.9), 0);
  cam.updateMatrixWorld(true);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
  const want = viewDir(0.9, pitch);
  ok(Math.hypot(fwd.x - want[0], fwd.y - want[1], fwd.z - want[2]) < 1e-5, 'pitched camera/viewDir mismatch');
}
{
  const aim = 1.1, pitch = 0.2, pos = [10, VIEW3D.eye, -4];
  const m = muzzlePoint(pos, cameraYaw(aim), pitch);
  const v = new THREE.Vector3(...viewDir(aim, pitch));
  const toMuzzle = new THREE.Vector3(m[0] - pos[0], m[1] - pos[1], m[2] - pos[2]).normalize();
  // The gun sits low-right in frame, so the tracer origin is deliberately offset from the
  // eye ray; it must still be broadly forward or tracers look detached from the shot.
  ok(toMuzzle.dot(v) > 0.85, `muzzle offset should be roughly on the aim axis, got ${toMuzzle.dot(v).toFixed(3)}`);
  ok(m[1] < pos[1], 'muzzle must sit below eye height');
}

// ---------------------------------------------------- 5. offscreen markers
{
  const cam = new THREE.PerspectiveCamera(VIEW3D.fov, 1.6, VIEW3D.near, VIEW3D.far);
  cam.rotation.order = 'YXZ';
  cam.position.set(20, VIEW3D.eye, 20);
  cam.rotation.set(0, cameraYaw(0), 0);
  cam.updateMatrixWorld(true);
  // aim 0 means the camera looks toward +X; the marker maths depends on getting that right
  const ahead = new THREE.Vector3(25, VIEW3D.eye, 20);
  const v2 = ahead.clone().project(cam);
  ok(Math.abs(v2.x) < 1 && Math.abs(v2.y) < 1 && v2.z < 1, `a target ahead must project inside the frame, got (${v2.x.toFixed(2)},${v2.y.toFixed(2)},${v2.z.toFixed(2)})`);
  const behind = new THREE.Vector3(14, VIEW3D.eye, 20);
  const v = behind.clone().project(cam);
  ok(v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1, 'a target behind the camera must not project inside the frame');
  // straight ahead down the view axis must land dead centre
  const centre = new THREE.Vector3(20 + 4, VIEW3D.eye, 20).project(cam);
  ok(Math.abs(centre.x) < 1e-6 && Math.abs(centre.y) < 1e-6, `the aim axis should project to the crosshair, got (${centre.x.toFixed(3)},${centre.y.toFixed(3)})`);
}

console.log(`scene3d: ${meshes.length} arena meshes, ${lights.length} lights, ${sharedGeos.size} shared geometries, all hitboxes cover their silhouettes`);
if (fails.length) {
  console.log(`${fails.length} FAILURE(S):`);
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('scene3d ok ✅');
