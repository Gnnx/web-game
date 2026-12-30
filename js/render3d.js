// WebGL renderer for first-person mode. Everything here is presentation: it reads game state
// and writes to the GPU, and never mutates gameplay.
//
// Design constraints that shape this file:
//  - No shadow maps, no post-processing: a horde of 60 must hold 60 fps on integrated GPUs.
//  - Particles/tracers/damage numbers are pooled and reused; nothing allocates per frame.
//  - If WebGL is unavailable, init() reports false and main.js keeps the 2D renderer.

import * as THREE from './vendor/three.module.min.js';
import { G } from './state.js';
import { VIEW3D, ZTYPES, WEAPONS, COLORS } from './const.js';
import { world } from './world.js';
import { cam, decayShake } from './camera.js';
import { buildZombie, animateZombie, buildPickup, buildViewModel, buildArena } from './scene3d.js';
import { cameraYaw } from './combat3d.js';
import { muzzleFrom } from './shoot3d.js';
import { clamp, lerp } from './utils.js';

const S = VIEW3D.S;
const MAX_PARTICLES = 620;
const MAX_BLOOD_QUADS = 48;

export const R3 = {
  ok: false,
  renderer: null, scene: null, camera: null, hud: null,
  arena: null,
  fps: 60,
};

let canvas = null;
let zombies = new Map();        // zombie id -> Group
let pickups = new Map();        // pickup obj -> Group
let corpses = [];               // {group, t, mat[]}
let partMesh, partGeo, partMat;
let tracerMesh, tracerGeo;
let digitPool = [], digitTex = null;
let vmGroup = null, vmWeapon = null, vmRecoil = 0, vmSway = [0, 0];
let bloodPool = [];
let zbullets = [];
let fogBase = null;
let shakeT = 0;

/**
 * Adaptive quality. Nothing measured headless can predict a player's GPU, so the renderer watches
 * the frame times it is actually given and buys back performance with pixels first, lights second.
 * A tier change is the only moment the light count moves, because adding or removing a light
 * rebuilds every lit material's shader: that one hitch is worth paying for, but paying it once per
 * cooldown instead of every frame. Hence a fixed pool that only changes size here, plus a cooldown
 * in both directions so the ladder cannot hunt around a threshold.
 */
const TIERS = [
  { pr: 1.75, lights: 3 },   // 0: everything
  { pr: 1.2, lights: 3 },    // 1: fewer pixels, same look
  { pr: 1.0, lights: 2 },    // 2: native pixels, one lamp
  { pr: 0.75, lights: 2 },   // 3: render below native
  { pr: 0.6, lights: 1 },    // 4: survival
];
const quality = { tier: 0, lights: TIERS[0].lights, pr: TIERS[0].pr, locked: false, avg: 0, frames: 0, cool: 0 };

function applyQuality() {
  const t = TIERS[quality.tier];
  quality.lights = t.lights;
  quality.pr = t.pr;
  const dpr = Math.min(window.devicePixelRatio || 1, VIEW3D.maxPixelRatio ?? 1.75, t.pr);
  R3.renderer.setPixelRatio(dpr);
  resize();
}

/** @returns {boolean} true when the tier changed (the caller can skip a frame of new work) */
function autoQuality(dt) {
  if (quality.locked || VIEW3D.autoQuality === false) return false;
  quality.frames++;
  if (quality.frames < 45) return false;            // ignore load/compile hitching
  const d = Math.min(Math.max(dt, 0), 0.25);
  quality.avg += (d - quality.avg) * (quality.avg ? 0.06 : 1);
  if (quality.cool > 0) { quality.cool -= d; return false; }
  let next = quality.tier;
  if (quality.avg > 0.024) next = quality.tier + 1;         // under ~42 fps: shed work
  else if (quality.avg < 0.0132) next = quality.tier - 1;   // over ~75 fps: give it back
  if (next === quality.tier || next < 0 || next >= TIERS.length) return false;
  const down = next > quality.tier;
  quality.tier = next;
  quality.cool = down ? 2.5 : 6;                            // climb back slowly
  quality.avg = 0;
  applyQuality();
  return true;
}

export function getQuality() { return { ...quality, tiers: TIERS.length }; }
/** lock the ladder from the outside (settings UI, or a device known to be fast) */
export function setQualityLock(on, tier) {
  quality.locked = !!on;
  if (tier !== undefined && R3.ok) {
    quality.tier = Math.max(0, Math.min(TIERS.length - 1, tier | 0));
    applyQuality();
  }
}
const tmpMat = new THREE.Matrix4();
const tmpVec = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpColor = new THREE.Color();
// scratch objects for the per-frame sync loops; allocating a Vector3 for every particle, tracer
// or corpse every frame is thousands of short-lived objects and a guaranteed GC hitch
const tmpScale = new THREE.Vector3();
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpMid = new THREE.Vector3();

/**
 * THREE.Color cannot carry alpha and logs a warning every time it is handed an rgba() string
 * (fx.js uses those for particles). The per-instance colour already encodes the fade, so pass the
 * opaque form through instead of letting three reject the alpha on each particle each frame.
 */
const RGBA = /^rgba\(\s*([^,]+,\s*[^,]+,\s*[^,]+)\s*,\s*[\d.]+\s*\)$/;
function cssColor(v) {
  const m = RGBA.exec(String(v == null ? '' : v).trim());
  return m ? `rgb(${m[1]})` : (v || '#ffffff');
}
const AXIS_Z = new THREE.Vector3(0, 0, 1);

// ------------------------------------------------------------------ probing

/** True only if we can actually get a GL context — cheap and side-effect free otherwise. */
export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return false;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch (e) {
    return false;
  }
}

// -------------------------------------------------------------------- init

export function init(target) {
  canvas = target;
  if (!webglAvailable()) return false;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false, powerPreference: 'high-performance', stencil: false,
    });
  } catch (e) {
    return false;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, VIEW3D.maxPixelRatio ?? 1.75, TIERS[0].pr));
  renderer.setClearColor(0x070a0e, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0a0f14, VIEW3D.fogDensity);
  fogBase = VIEW3D.fogDensity;

  const camera = new THREE.PerspectiveCamera(VIEW3D.fov, 1, VIEW3D.near, VIEW3D.far);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // the viewmodel must not be shrunk by the world's near plane clipping oddities, so it
  // lives in its own overlay camera/scene pass
  const hudScene = new THREE.Scene();
  const hudCamera = new THREE.PerspectiveCamera(62, 1, 0.01, 12);
  hudCamera.position.set(0, 0, 0);
  camera.add(hudCamera);
  hudScene.add(buildHudLights());

  R3.renderer = renderer;
  R3.scene = scene;
  R3.camera = camera;
  R3.hud = { scene: hudScene, camera: hudCamera };
  R3.ok = true;

  buildParticleSystems(scene);
  buildBloodDecals(scene);
  buildZbullets(scene);
  R3.arena = buildArena(scene, world.obstacles, { w: world.w, h: world.h });
  buildCorpses(scene);
  resize();
  return true;
}

function buildHudLights() {
  const g = new THREE.Group();
  g.add(new THREE.HemisphereLight(0x8899aa, 0x101418, 1.1));
  const key = new THREE.DirectionalLight(0xfff0d0, 1.5);
  key.position.set(-0.6, 1, 1.2);
  g.add(key);
  const rim = new THREE.DirectionalLight(0x66ccff, 0.7);
  rim.position.set(1, 0.2, -1);
  g.add(rim);
  return g;
}

function buildParticleSystems(scene) {
  partGeo = new THREE.BoxGeometry(1, 1, 1);
  partMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false });
  partMesh = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
  partMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  partMesh.frustumCulled = false;
  partMesh.count = 0;
  partMesh.setColorAt(0, tmpColor);          // allocates instanceColor
  partMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(partMesh);

  tracerGeo = new THREE.BoxGeometry(1, 1, 1);
  const tracerMat = new THREE.MeshBasicMaterial({
    transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  tracerMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, VIEW3D.maxTracers);
  tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  tracerMesh.frustumCulled = false;
  tracerMesh.count = 0;
  tracerMesh.setColorAt(0, tmpColor);
  tracerMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(tracerMesh);

}

function syncZbullets() {
  let i = 0;
  for (const b of G.zbullets) {
    if (i >= zbullets.length) break;
    const m = zbullets[i++];
    m.visible = true;
    m.position.set(b.x * S, 1.15 + Math.sin(G.time * 8 + b.wob) * 0.1, b.y * S);
    const s = b.r * S * 2.2;
    m.scale.set(s, s, s);
    m.material.color.set(b.color || '#9be564');
    m.material.opacity = clamp(b.life, 0.2, 1);
  }
  for (; i < zbullets.length; i++) zbullets[i].visible = false;
}

function buildZbullets(scene) {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 48; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0x9be564, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    m.visible = false;
    scene.add(m);
    zbullets.push(m);
  }
}

function buildBloodDecals(scene) {
  const geo = new THREE.PlaneGeometry(1, 1);
  for (let i = 0; i < MAX_BLOOD_QUADS; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0x5c0d10, transparent: true, opacity: 0, depthWrite: false,
    }));
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.012 + i * 0.0004;
    m.visible = false;
    scene.add(m);
    bloodPool.push(m);
  }
}

function buildCorpses(scene) {
  R3.corpseRoot = new THREE.Group();
  scene.add(R3.corpseRoot);
}

export function resize() {
  if (!R3.ok) return;
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  R3.renderer.setSize(w, h, false);
  R3.camera.aspect = w / h;
  R3.camera.fov = VIEW3D.fov * (h > w ? 1.12 : 1);   // widen slightly in portrait
  R3.camera.updateProjectionMatrix();
  R3.hud.camera.aspect = w / h;
  R3.hud.camera.updateProjectionMatrix();
}

// ------------------------------------------------------------------- frame

/**
 * Draw one frame.
 * @param {number} dt seconds
 * @param {object} look { yaw, pitch } of the player's camera
 */
export function renderFrame(dt, look) {
  if (!R3.ok) return;
  const p = G.player;
  if (!p) return;

  autoQuality(dt);
  decayShake(dt);
  updateCamera(dt, look, p);
  syncZombies();
  syncPickups(dt);
  syncCorpses(dt);
  syncProps();
  syncParticles();
  syncTracers();
  syncZbullets();
  syncBlood(dt);
  syncViewModel(dt, look, p);
  syncAtmosphere(dt, p);

  R3.renderer.render(R3.scene, R3.camera);
  // overlay pass: the gun, drawn after depth-clear so world geometry never clips it
  R3.renderer.autoClear = false;
  R3.renderer.clearDepth();
  R3.renderer.render(R3.hud.scene, R3.hud.camera);
  R3.renderer.autoClear = true;
}

function updateCamera(dt, look, p) {
  const c = R3.camera;
  const bob = p.walk ? Math.sin(p.walk * 2) * 0.045 * clamp(Math.hypot(p.vx, p.vy) / 260, 0, 1) : 0;
  const side = Math.cos(p.walk * 2 + 1.2) * 0.03 * clamp(Math.hypot(p.vx, p.vy) / 260, 0, 1);

  // camera shake from damage/explosions, in the player's own space
  const sh = cam.shake;
  let sx = 0, sy = 0;
  if (sh > 0.01) {
    shakeT += dt * 34;
    sx = Math.sin(shakeT * 1.7) * sh * 0.02;
    sy = Math.cos(shakeT) * sh * 0.02;
  }
  c.position.set(p.x * S + side, VIEW3D.eye + bob + sy * 0.5, p.y * S);
  c.rotation.set(
    clamp(look.pitch + sy * 0.4, -VIEW3D.pitchLimit, VIEW3D.pitchLimit),
    cameraYaw(look.yaw),
    sx * 0.5
  );
  c.updateMatrixWorld();
  R3.hud.camera.matrixWorld.copy(c.matrixWorld);
  R3.hud.camera.matrixWorldNeedsUpdate = true;
}

// ---------------------------------------------------------------- entities

function syncZombies() {
  const seen = new Set();
  let drawn = 0;
  const eye = R3.camera.position;

  for (const z of G.zombies) {
    if (z.dead) continue;
    seen.add(z.id);
    let g = zombies.get(z.id);

    // cull the far tail of the horde by distance; keep every elite
    const d = Math.hypot(z.x * S - eye.x, z.y * S - eye.z);
    const key = ZTYPES[z.type];
    const important = key.boss || key.elite || z.buff > 1;
    if (d > VIEW3D.cullFar && !important) { if (g) hideZombie(g); continue; }

    if (!g) {
      if (zombies.size + corpses.length >= VIEW3D.maxDrawn) {
        // recycle the farthest existing body rather than growing without bound
        let farId = null, far = -1;
        for (const [id, cand] of zombies) {
          const dd = Math.hypot(cand.position.x - eye.x, cand.position.z - eye.z);
          if (dd > far) { far = dd; farId = id; }
        }
        if (farId != null) { const old = zombies.get(farId); disposeGroup(old); zombies.delete(farId); }
      }
      g = buildZombie(z);
      zombies.set(z.id, g);
      R3.scene.add(g);
    }
    if (g.visible === false) g.visible = true;
    animateZombie(g, z, G.time);
    drawn++;
  }

  // bodies that left the roster: hand them to the corpse pool (killZombie also logs a corpse,
  // so simply drop the live group to avoid double-drawing)
  for (const [id, g] of zombies) {
    if (!seen.has(id)) { disposeGroup(g); zombies.delete(id); }
  }
  R3.drawn = drawn;
}

function hideZombie(g) { g.visible = false; }

function disposeGroup(g) {
  if (!g) return;
  g.parent?.remove(g);
  const ud = g.userData;
  if (ud) {
    if (ud.mat) ud.mat.dispose();
    if (ud.fleshMat) ud.fleshMat.dispose();
    if (ud.parts) {
      for (const k of Object.keys(ud.parts)) {
        const m = ud.parts[k];
        const arr = Array.isArray(m) ? m : [m];
        for (const mesh of arr) if (mesh.material && mesh.material !== ud.mat && mesh.material !== ud.fleshMat) mesh.material.dispose();
      }
    }
  }
  for (const child of g.children) if (child.isMesh && child.material && child.material.dispose && child.material !== ud?.mat) child.material.dispose();
}

function syncPickups(dt) {
  const seen = new Set();
  for (const it of G.pickups) {
    seen.add(it);
    let g = pickups.get(it);
    if (!g) {
      g = buildPickup(it.kind);
      pickups.set(it, g);
      R3.scene.add(g);
    }
    const bob = Math.sin(G.time * 2.4 + it.bob) * 0.12;
    g.position.set(it.x * S, 0.55 + bob, it.y * S);
    g.userData.box.rotation.y += dt * 1.4;
    g.userData.box.rotation.x = Math.sin(G.time * 1.7 + it.bob) * 0.2;
    const fade = it.life < 4 ? (Math.sin(G.time * 18) > 0 ? 0.25 : 1) : 1;
    g.userData.mat.opacity = fade;
    g.userData.mat.transparent = fade < 1;
    const pulse = 1 + Math.sin(G.time * 3 + it.bob) * 0.12;
    g.userData.halo.scale.set(pulse, pulse, 1);
    g.userData.halo.material.opacity = 0.25 + 0.25 * Math.sin(G.time * 3 + it.bob);
  }
  for (const [it, g] of pickups) {
    if (!seen.has(it)) { disposeGroup(g); pickups.delete(it); }
  }
}

function syncProps() {
  // obstacles can be destroyed mid-run; hide their meshes without rebuilding the arena
  for (const m of R3.arena.group.children) {
    const o = m.userData.obstacle;
    if (o && o.dead && m.visible) m.visible = false;
  }
}

function syncCorpses(dt) {
  const MAX = 10;
  for (let i = corpses.length - 1; i >= 0; i--) {
    const c = corpses[i];
    c.t += dt;
    const k = clamp(c.t / 0.5, 0, 1);
    c.group.rotation.x = -Math.PI / 2 * k * 0.92;
    c.group.position.y = -0.15 * k;
    const fade = c.t > 6 ? 1 - (c.t - 6) / 3 : 1;
    for (const m of c.mats) { m.opacity = fade; m.transparent = fade < 1; }
    if (c.t > 9) { disposeGroup(c.group); corpses.splice(i, 1); }
  }
  // spawn from the fx corpse log, which the sim already maintains for the 2D renderer
  const seen = G.corpses;
  R3.seenCorpse = R3.seenCorpse || new WeakSet();
  for (const c of seen) {
    if (R3.seenCorpse.has(c)) continue;
    R3.seenCorpse.add(c);
    if (corpses.length >= MAX) { const old = corpses.shift(); disposeGroup(old.group); }
    const g = buildZombie({ id: -1 - corpses.length, type: c.type, r: c.r });
    g.position.set(c.x * S, 0, c.y * S);
    g.rotation.y = -c.angle - Math.PI / 2;
    const mats = [];
    g.traverse((m) => {
      if (m.isMesh && m.material) {
        if (m.material === m.userData?.keep) return;
        const mm = m.material;
        if (!mats.includes(mm)) mats.push(mm);
      }
    });
    R3.corpseRoot.add(g);
    corpses.push({ group: g, t: 0, mats });
  }
}

// ---------------------------------------------------------------------- fx

function syncParticles() {
  const list = G.particles;
  const n = Math.min(list.length, MAX_PARTICLES);
  let k = 0;
  for (let i = list.length - n; i < list.length; i++) {
    const p = list[i];
    const t = clamp(p.life / p.max, 0, 1);
    if (t <= 0) continue;
    const size = (p.size * S) * (p.grow ? 1 + p.grow * (1 - t) * 0.02 : 1);
    const h = p.h ?? 0.6;
    let sx = size, sy = size, sz = size;
    if (p.kind === 'line') sx = size * 2.2;
    else if (p.kind === 'ring') { sx = sz = size * 3; sy = size * 0.35; }
    else if (p.kind === 'smoke') { sx = sy = sz = size * (2 + (1 - t) * 3); }
    tmpVec.set(p.x * S, Math.max(0.02, h), p.y * S);
    tmpQuat.setFromAxisAngle(AXIS_Z, p.rot || 0);
    tmpScale.set(sx, sy, sz);
    tmpMat.compose(tmpVec, tmpQuat, tmpScale);
    partMesh.setMatrixAt(k, tmpMat);
    tmpColor.set(cssColor(p.color));
    if (p.kind === 'smoke') tmpColor.multiplyScalar(0.6);
    tmpColor.multiplyScalar(0.35 + t * 0.9);
    partMesh.setColorAt(k, tmpColor);
    k++;
  }
  partMesh.count = k;
  partMesh.instanceMatrix.needsUpdate = true;
  if (partMesh.instanceColor) partMesh.instanceColor.needsUpdate = true;

  // floating damage numbers: billboarded digit sprites, pooled and shared-textured
  syncDamageTexts();
}

function makeDigitTextures() {
  if (digitTex) return digitTex;
  const out = [];
  for (let d = 0; d <= 9; d++) {
    const c = document.createElement('canvas');
    c.width = 40; c.height = 56;
    const g = c.getContext('2d');
    g.font = 'bold 44px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,0.95)';
    g.shadowBlur = 8;
    g.fillStyle = '#ffffff';
    g.fillText(String(d), 20, 30);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    out.push(tex);
  }
  digitTex = out;
  return out;
}

function syncDamageTexts() {
  const texes = makeDigitTextures();
  let need = 0;
  for (const t of G.dmgTexts) need += Math.min(4, String(Math.round(t.value ?? t.text)).length);
  while (digitPool.length < need) {
    // The map has to exist at construction time. Assigning `.map` to a material that had none
    // changes the program cache key, and the obvious workaround — `material.needsUpdate = true`
    // per sprite per frame — makes three.js rebuild that key and re-upload the uniforms dozens of
    // times a second, which reads as stutter on a weak GPU.
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texes[0], transparent: true, depthWrite: false, depthTest: false,
    }));
    spr.visible = false;
    R3.scene.add(spr);
    digitPool.push(spr);
  }
  let i = 0;
  for (const t of G.dmgTexts) {
    const raw = String(t.value != null ? t.value : t.text);
    const digits = raw.replace(/[^0-9]/g, '').slice(0, 4) || '1';
    const alpha = clamp(t.life / t.max, 0, 1);
    const dist = Math.hypot(t.x * S - R3.camera.position.x, t.y * S - R3.camera.position.z);
    const scale = clamp(dist * 0.055, 0.16, 0.62);
    const h = 0.9 + (1 - alpha) * 0.5;
    const total = digits.length;
    for (let d = 0; d < total; d++) {
      const spr = digitPool[i++];
      if (!spr) break;
      spr.visible = true;
      spr.material.map = texes[+digits[d]];
      spr.material.opacity = alpha;
      spr.material.color.set(t.color || '#ffffff');
      spr.scale.set(scale * 0.62, scale, 1);
      spr.position.set(
        t.x * S + (d - (total - 1) / 2) * scale * 0.5,
        h,
        t.y * S
      );
    }
  }
  for (; i < digitPool.length; i++) digitPool[i].visible = false;
}

function syncTracers() {
  let k = 0;
  for (const t of G.tracers) {
    if (k >= VIEW3D.maxTracers) break;
    const a = tmpA.set(t.x1 * S, t.h1, t.y1 * S);
    const b = tmpB.set(t.x2 * S, t.h2, t.y2 * S);
    const dirv = tmpDir.subVectors(b, a);
    const len = dirv.length();
    if (len < 0.001) continue;
    const alpha = clamp(t.life / t.max, 0, 1);
    const w = (t.width || 1.4) * 0.012 * alpha;
    dirv.divideScalar(len);                       // normalize without allocating
    tmpQuat.setFromUnitVectors(AXIS_Z, dirv);
    tmpMat.compose(
      tmpMid.addVectors(a, b).multiplyScalar(0.5),
      tmpQuat,
      tmpScale.set(w, w, len)
    );
    tracerMesh.setMatrixAt(k, tmpMat);
    tmpColor.set(cssColor(t.color) ).multiplyScalar(alpha);
    tracerMesh.setColorAt(k, tmpColor);
    k++;
  }
  tracerMesh.count = k;
  tracerMesh.instanceMatrix.needsUpdate = true;
  if (tracerMesh.instanceColor) tracerMesh.instanceColor.needsUpdate = true;
}

function syncBlood() {
  let i = 0;
  for (const d of G.decals) {
    if (i >= MAX_BLOOD_QUADS) break;
    const m = bloodPool[i++];
    const a = clamp(d.life / d.max, 0, 1) * d.alpha;
    m.visible = a > 0.02;
    if (!m.visible) continue;
    m.position.set(d.x * S, 0.012 + i * 0.0004, d.y * S);
    m.scale.set(d.r * S * 2.4, d.r * S * 2.4, 1);
    m.rotation.z = d.rot;
    m.material.opacity = a * 0.8;
    m.material.color.set(d.color || COLORS.blood);
  }
  for (; i < bloodPool.length; i++) bloodPool[i].visible = false;
}

// --------------------------------------------------------------- viewmodel

function syncViewModel(dt, look, p) {
  const w = WEAPONS[p.weapon];
  if (!w) return;
  if (vmWeapon !== w.id) {
    if (vmGroup) { R3.hud.scene.remove(vmGroup); disposeGroup(vmGroup); }
    vmGroup = buildViewModel(w.id);
    vmGroup.position.set(0.2, -0.22, -0.42);
    R3.hud.scene.add(vmGroup);
    vmWeapon = w.id;
    vmRecoil = 0;
  }
  if (!vmGroup) return;

  const speed = Math.hypot(p.vx, p.vy) / 260;
  vmSway[0] = lerp(vmSway[0], clamp(-look.dy || 0, -0.05, 0.05) + Math.cos(p.walk * 2) * 0.012 * speed, 0.18);
  vmSway[1] = lerp(vmSway[1], clamp(-look.dx || 0, -0.05, 0.05) + Math.sin(p.walk * 4) * 0.014 * speed, 0.18);
  vmRecoil = lerp(vmRecoil, 0, 1 - Math.exp(-14 * dt));

  const reload = p.reloadT > 0 ? clamp(1 - Math.abs(p.reloadT - (w.reload || 1) / 2) / ((w.reload || 1) / 2), 0, 1) : 0;
  const g = vmGroup;
  g.position.set(0.2 + vmSway[0], -0.22 + vmSway[1] - reload * 0.16, -0.42 + vmRecoil * 0.12);
  g.rotation.set(-vmRecoil * 1.1 - reload * 0.9, vmSway[0] * 2.2, reload * 0.5 + (p.recoil ? -0.05 : 0));

  const flash = g.userData.flash;
  if (p.muzzleT > 0) {
    vmRecoil = Math.min(1, vmRecoil + (w.id === 'shotgun' || w.id === 'launcher' ? 0.85 : 0.42));
    flash.material.opacity = clamp(p.muzzleT / 0.06, 0, 1);
    flash.scale.setScalar(0.8 + Math.random() * 0.7);
    flash.rotation.z = Math.random() * Math.PI;
    flash.lookAt(0, 0, 0);
  } else if (flash.material.opacity > 0) {
    flash.material.opacity = Math.max(0, flash.material.opacity - dt * 14);
  }

  // low ammo: tint the weapon so a glance reads the state without looking at the HUD
  const gear = p.gear?.[w.id];
  if (gear && gear.mag <= Math.max(1, Math.ceil((w.mag || 1) * 0.2))) {
    g.userData.accent.color.set(0xff5a5a);
  } else {
    g.userData.accent.color.set(cssColor(w.color));
  }
}

/** Kick the viewmodel; called by main.js when a shot resolves. */
export function noteShot() {
  vmRecoil = Math.min(1.4, vmRecoil + 0.5);
}

// ------------------------------------------------------------- atmosphere

function syncAtmosphere(dt, p) {
  const fog = R3.scene.fog;
  const hurt = clamp((1 - p.hp / p.maxHp) * 0.6 + (G.flash || 0) * 0.5, 0, 0.9);
  // thicken the fog as the horde grows so late waves feel oppressive without extra lights
  const density = fogBase * (1 + Math.min(1.4, G.zombies.length / 45));
  fog.density = lerp(fog.density, density, 1 - Math.exp(-3 * dt));
  fog.color.setRGB(
    lerp(0.04, 0.16, hurt),
    lerp(0.06, 0.02, hurt),
    lerp(0.08, 0.02, hurt)
  );

  syncLamps(dt, p);
}

// bounded nearest-k scratch, filled once per frame without allocating
const lampBest = new Int32Array(8);
const lampDist = new Float64Array(8);

/**
 * Park the light pool on the lamps the player can actually use.
 *
 * Two reasons this is not just "one light per lamp post": a forward renderer pays for every light
 * on every fragment, so the light count is a whole-screen cost, and the pool size must stay fixed
 * because changing it recompiles the material shaders. A pooled light that changes owner fades out
 * first, so reassignment never teleports a lamp across the arena.
 */
function syncLamps(dt, p) {
  const arena = R3.arena;
  const lights = arena?.lampLights;
  const lamps = arena?.lamps;
  if (!lights || !lights.length || !lamps || !lamps.length) return;
  const k = Math.min(lights.length, lamps.length, quality.lights);
  const px = p.x * S, pz = p.y * S;
  for (let j = 0; j < k; j++) { lampBest[j] = -1; lampDist[j] = Infinity; }
  for (let i = 0; i < lamps.length; i++) {
    const l = lamps[i];
    const d = Math.hypot(l.x - px, l.z - pz);
    let j = k - 1;
    while (j > 0 && d < lampDist[j - 1]) { lampDist[j] = lampDist[j - 1]; lampBest[j] = lampBest[j - 1]; j--; }
    if (d < lampDist[j]) { lampDist[j] = d; lampBest[j] = i; }
  }
  for (let j = 0; j < lights.length; j++) {
    const light = lights[j];
    const lit = j < k;
    const want = lit ? lampBest[j] : -1;
    const cur = light.userData.lamp;
    if (cur !== want && light.intensity > 0.2) {
      light.intensity *= Math.exp(-14 * dt);       // fade the outgoing lamp before it moves
      continue;
    }
    if (want < 0) { light.visible = lit; light.intensity = 0; continue; }
    const l = lamps[want];
    light.visible = true;
    if (cur !== want) {
      light.userData.lamp = want;
      light.position.set(l.x, 4.1, l.z);
    }
    const f = 0.72 + 0.28 * Math.sin(G.time * (5 + l.seed) + l.seed * 9) * (Math.random() < 0.02 ? 0.2 : 1);
    light.intensity = (2.1 * f) * (j === 0 ? 1 : 0.85);
  }
  // the bulb surfaces share one material, so flickering them per lamp was 6 writes to the same
  // colour for 1 visual result; the point lights carry the flicker now
}

// ---------------------------------------------------------------- teardown

export function dispose() {
  if (!R3.ok) return;
  for (const [, g] of zombies) disposeGroup(g);
  zombies.clear();
  for (const [, g] of pickups) disposeGroup(g);
  pickups.clear();
  for (const c of corpses) disposeGroup(c.group);
  corpses.length = 0;
  R3.arena?.group?.traverse((o) => {
    if (o.isMesh) { o.geometry?.dispose?.(); if (o.material?.dispose) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material.dispose(); } }
  });
  partGeo.dispose(); partMat.dispose(); tracerGeo.dispose(); tracerMesh.material.dispose();
  R3.renderer.dispose();
  R3.ok = false;
}

export { S };
export { buildArena } from './scene3d.js';
