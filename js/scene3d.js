// 3D scene graph builders. Deliberately free of WebGLRenderer / GL context so the whole
// arena and every model can be constructed and asserted in Node (see test/scene3d.mjs).
//
// Mapping: sim (x, y) world units -> three (x * S, height, y * S) metres.

import * as THREE from './vendor/three.module.min.js';
import { VIEW3D, ZTYPES, WEAPONS, COLORS } from './const.js';
import { zombieParts } from './models3d.js';
import { modelYaw } from './combat3d.js';
import { clamp } from './utils.js';

const S = VIEW3D.S;
export const to3 = (x, y) => [x * S, y * S];

// ---------------------------------------------------------------- materials

const MAT = {
  floor: null, wall: null, crate: null, car: null, carGlass: null, fence: null,
  barrel: null, barrelTop: null, lamp: null, blood: null,
};

export function makeFloorTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#1a1f25';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 5200; i++) {
    const a = Math.random() * 0.07;
    g.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 2.4})`;
    g.fillRect(Math.random() * size, Math.random() * size, Math.random() * 4 + 1, Math.random() * 4 + 1);
  }
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.lineWidth = 5;
  for (let i = 0; i <= 2; i++) {
    g.beginPath(); g.moveTo((size / 2) * i, 0); g.lineTo((size / 2) * i, size); g.stroke();
    g.beginPath(); g.moveTo(0, (size / 2) * i); g.lineTo(size, (size / 2) * i); g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,0.04)';
  g.lineWidth = 1;
  for (let i = 0; i < 10; i++) {
    g.beginPath();
    let x = Math.random() * size, y = Math.random() * size;
    g.moveTo(x, y);
    for (let s = 0; s < 5; s++) { x += (Math.random() - 0.5) * 90; y += (Math.random() - 0.5) * 90; g.lineTo(x, y); }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(24, 17);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function buildMaterials() {
  if (MAT.floor) return MAT;
  MAT.floor = new THREE.MeshLambertMaterial({ color: 0x2b3239, map: makeFloorTexture() });
  MAT.wall = new THREE.MeshLambertMaterial({ color: 0x424e59 });
  MAT.crate = new THREE.MeshLambertMaterial({ color: 0x6e5230 });
  MAT.car = new THREE.MeshLambertMaterial({ color: 0x39424d });
  MAT.carGlass = new THREE.MeshLambertMaterial({ color: 0x16222c, transparent: true, opacity: 0.85 });
  MAT.fence = new THREE.MeshLambertMaterial({ color: 0x8d9aa6, transparent: true, opacity: 0.55 });
  MAT.barrel = new THREE.MeshLambertMaterial({ color: 0x9c3f28 });
  MAT.barrelTop = new THREE.MeshLambertMaterial({ color: 0xc4553a });
  MAT.lamp = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  MAT.blood = new THREE.MeshBasicMaterial({ color: 0x5c0d10, transparent: true, opacity: 0.55, depthWrite: false });
  return MAT;
}

// -------------------------------------------------------------------- arena

/** Ground + cover geometry + lights, straight from the sim's obstacle list. */
export function buildArena(scene, obstacles, worldSize) {
  buildMaterials();
  const group = new THREE.Group();
  group.name = 'arena';

  const w = worldSize.w * S, h = worldSize.h * S;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(w, h), MAT.floor);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(w / 2, 0, h / 2);
  ground.receiveShadow = false;
  group.add(ground);

  // surrounding void so the eye never sees the edge of the world
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(w * 4, h * 4), new THREE.MeshBasicMaterial({ color: 0x05070a }));
  skirt.rotation.x = -Math.PI / 2;
  skirt.position.set(w / 2, -0.05, h / 2);
  group.add(skirt);

  const shared = {};
  const boxFor = (key, geo) => shared[key] || (shared[key] = geo);
  const tag = (obj, o, type) => {
    obj.traverse((c) => { c.userData.obstacle = o; c.userData.type = type; });
    obj.name = type;
    return obj;
  };

  for (const o of obstacles) {
    if (o.dead) continue;
    const H = VIEW3D.heights[o.kind] ?? 1;
    if (o.kind === 'barrel') {
      const geo = boxFor('barrel', new THREE.CylinderGeometry(0.42, 0.42, 0.95, 10));
      const m = new THREE.Mesh(geo, MAT.barrel);
      m.position.set((o.x + o.w / 2) * S, 0.475, (o.y + o.h / 2) * S);
      tag(m, o, 'barrel');
      group.add(m);
      const rim = new THREE.Mesh(boxFor('barrelRim', new THREE.TorusGeometry(0.42, 0.05, 6, 12)), MAT.barrelTop);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(m.position.x, 0.7, m.position.z);
      tag(rim, o, 'barrel');
      group.add(rim);
      continue;
    }
    if (o.kind === 'car') {
      const g2 = new THREE.Group();
      const body = new THREE.Mesh(boxFor('carBody', new THREE.BoxGeometry(1, 1, 1)), MAT.car);
      body.scale.set(o.w * S, 0.85, o.h * S);
      body.position.y = 0.5;
      g2.add(body);
      const top = new THREE.Mesh(boxFor('carTop', new THREE.BoxGeometry(1, 1, 1)), MAT.carGlass);
      top.scale.set(o.w * S * 0.55, 0.55, o.h * S * 0.8);
      top.position.set(0, 1.05, 0);
      g2.add(top);
      g2.position.set((o.x + o.w / 2) * S, 0, (o.y + o.h / 2) * S);
      tag(g2, o, 'car');
      group.add(g2);
      continue;
    }
    const geo = boxFor(`box-${o.kind}`, new THREE.BoxGeometry(1, 1, 1));
    const mat = o.kind === 'fence' ? MAT.fence : o.kind === 'crate' ? MAT.crate : MAT.wall;
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(o.w * S, H, o.h * S);
    m.position.set((o.x + o.w / 2) * S, H / 2, (o.y + o.h / 2) * S);
    tag(m, o, o.kind);
    if (o.kind === 'crate') {
      m.rotation.y = ((o.seed || 0) - 0.5) * 0.25;
    }
    group.add(m);
  }

  // lighting: cold moonlight + warm flickering lamps for depth
  const hemi = new THREE.HemisphereLight(0x35485c, 0x090c10, 0.75);
  group.add(hemi);
  const dir = new THREE.DirectionalLight(0x9fb8d6, 0.55);
  dir.position.set(w * 0.7, 26, h * 0.3);
  group.add(dir);

  const lampSpots = [
    [0.22, 0.3], [0.72, 0.26], [0.35, 0.72], [0.8, 0.68], [0.5, 0.5], [0.12, 0.55],
  ];
  const lamps = [];
  const postGeo = boxFor('post', new THREE.CylinderGeometry(0.09, 0.12, 4.4, 6));
  const bulbGeo = boxFor('bulb', new THREE.SphereGeometry(0.2, 8, 6));
  for (const [fx, fz] of lampSpots) {
    const x = worldSize.w * S * fx, z = worldSize.h * S * fz;
    const post = new THREE.Mesh(postGeo, MAT.wall);
    post.position.set(x, 2.2, z);
    group.add(post);
    const bulb = new THREE.Mesh(bulbGeo, MAT.lamp);
    bulb.position.set(x, 4.35, z);
    group.add(bulb);
    // NOTE: no light per post. A forward renderer evaluates every light in the scene for every
    // fragment of every lit material, distance and intensity are irrelevant to that cost, so six
    // lamp lights multiplied the whole screen's shading bill by six — the main reason first-person
    // crawled on integrated GPUs. The lamp *geometry* stays; the lighting is a small moving pool.
    lamps.push({ x, z, bulb, seed: Math.random() * 100 });
  }

  // The pool is created once and never resized: adding or removing a light mid-run changes the
  // program cache key and forces a shader recompile, i.e. a stutter exactly when the player is
  // already short on frames. render3d parks these on the lamps nearest the player each frame.
  const lampLights = [];
  const pool = Math.max(1, Math.min(lamps.length, VIEW3D.lampLights ?? 3));
  for (let i = 0; i < pool; i++) {
    const light = new THREE.PointLight(0xffc27a, 0, VIEW3D.lampRange ?? 22, 2);
    const at = lamps[Math.min(i, lamps.length - 1)];
    light.position.set(at.x, 4.1, at.z);
    light.userData.lamp = i;
    group.add(light);
    lampLights.push(light);
  }

  scene.add(group);
  return { group, lamps, lampLights, materials: MAT, shared };
}

// ------------------------------------------------------------------ zombies

// Every zombie part is the same unit box, scaled per part: one geometry for the whole horde.
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const boxGeo = () => UNIT_BOX;
const SHADOW_GEO = new THREE.CircleGeometry(1, 10);
const SHADOW_MAT = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false });
// animateZombie runs for every zombie on every frame, so the colours it blends toward have to be
// constants: constructing two THREE.Color objects per zombie per frame is thousands of allocations
const FLASH_WHITE = new THREE.Color(0xffffff);
const HUNT_EMISSIVE = new THREE.Color(0x5a1414);

/**
 * One group per zombie, six scaled boxes. Materials are per-zombie so a hit can flash the
 * whole body without touching other instances.
 */
export function buildZombie(z) {
  const t = ZTYPES[z.type];
  const layout = zombieParts(z.type, z.r);
  const group = new THREE.Group();
  group.name = `z-${z.id}`;

  const body = new THREE.Color(t.body);
  const skin = new THREE.Color(t.skin);
  const mat = new THREE.MeshLambertMaterial({ color: body.clone(), emissive: 0x000000 });
  const parts = {};

  for (const p of layout.parts) {
    const mesh = new THREE.Mesh(boxGeo(), mat);
    mesh.scale.set(p.size[0], p.size[1], p.size[2]);
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    group.add(mesh);
    parts[p.key] = mesh;
  }
  // one shared flesh material for all extras of this body
  const fleshMat = new THREE.MeshLambertMaterial({ color: skin.clone(), emissive: 0x1a2a08 });
  for (const e of layout.extras) {
    const mesh = new THREE.Mesh(boxGeo(), fleshMat);
    mesh.scale.set(e.size[0], e.size[1], e.size[2]);
    mesh.position.set(e.pos[0], e.pos[1], e.pos[2]);
    if (e.rot) mesh.rotation.set(e.rot[0], e.rot[1], e.rot[2]);
    group.add(mesh);
    parts[e.key] = parts[e.key] ? [].concat(parts[e.key], mesh) : mesh;
  }

  // glowing eyes read at distance through the fog
  const eyeMat = new THREE.MeshBasicMaterial({ color: t.boss ? 0xffec6b : z.buff > 1 ? 0xffd166 : 0xff5a5a });
  const R = layout.R;
  for (const sx of [-1, 1]) {
    const e = new THREE.Mesh(UNIT_BOX, eyeMat);
    e.scale.set(0.16 * R, 0.16 * R, 0.1 * R);
    e.position.set(sx * 0.26 * R, 4.32 * R, 0.58 * R);
    group.add(e);
    parts.eye = parts.eye ? [].concat(parts.eye, e) : e;
  }

  // cheap fake contact shadow (real shadow maps would cost too much here).
  // One shared unit disc, scaled per body, so a horde of 60 reuses a single geometry.
  const shadow = new THREE.Mesh(SHADOW_GEO, SHADOW_MAT);
  const sr = Math.max(0.35, 1.15 * R);
  shadow.scale.set(sr, sr, 1);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  group.add(shadow);

  group.userData = {
    id: z.id, type: z.type, mat, fleshMat, base: body, skin, parts, R,
    height: layout.height, layout,
  };
  return group;
}

const limbSwing = (phase, amp) => Math.sin(phase) * amp;

/** Animate limbs / flash / burn / spawn-rise for one zombie group. */
export function animateZombie(group, z, time) {
  const { parts, mat, base } = group.userData;
  const R = group.userData.R;
  const speed = Math.hypot(z.vx, z.vy);
  const amp = clamp(speed / 90, 0.15, 1) * (z.type === 'runner' ? 0.9 : 0.62);
  const sw = limbSwing(z.phase * (z.type === 'runner' ? 1.5 : 1), amp);

  group.position.set(z.x * S, 0, z.y * S);
  // walk toward whatever they are chasing (modelYaw shares one convention with the camera)
  group.rotation.y = modelYaw(z.vx, z.vy);

  const rise = z.spawnT > 0 ? -(z.spawnT / 0.35) * VIEW3D.rise : 0;
  group.position.y = rise + Math.sin(z.phase * 2) * 0.03 * clamp(speed / 60, 0, 1);

  if (parts.armL) {
    parts.armL.rotation.x = sw * 0.9;
    parts.armR.rotation.x = -sw * 0.7;
    // zombies reach forward, so bias the arms toward the player
    parts.armL.rotation.z = 0.18 + sw * 0.1;
    parts.armR.rotation.z = -0.18 - sw * 0.1;
    parts.armL.position.y = 3.1 * R;
    parts.armR.position.y = 3.1 * R;
  }
  if (parts.legL) {
    parts.legL.rotation.x = -sw * 1.15;
    parts.legR.rotation.x = sw * 1.15;
  }
  if (parts.head) {
    parts.head.rotation.z = Math.sin(z.wobble * 1.3) * 0.16;
    parts.head.rotation.x = 0.12 + Math.sin(z.wobble * 0.7) * 0.08;
  }

  // hit flash + burning glow, both driven through the single shared body material
  const flash = clamp(z.flash * 6, 0, 1);
  const burn = z.burn > 0 ? 0.45 + 0.25 * Math.sin(time * 20) : 0;
  mat.color.copy(base).lerp(FLASH_WHITE, flash * 0.85);
  mat.emissive.setRGB(burn * 0.9, burn * 0.35, burn * 0.05);

  if (z.hunt) mat.emissive.lerp(HUNT_EMISSIVE, 0.5);
  return group;
}

// ------------------------------------------------------------------ pickups

export function buildPickup(kind) {
  buildMaterials();
  const color = kind === 'medkit' ? 0x46e07a : kind === 'ammo' ? 0xffcb3d : 0x4fd1ff;
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color, emissive: new THREE.Color(color).multiplyScalar(0.35) });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat);
  g.add(box);
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.62, 14),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = -0.3;
  g.add(halo);
  if (kind === 'medkit') {
    const crossMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.1), crossMat);
    a.position.z = 0.26; g.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.1), crossMat);
    b.position.z = 0.26; g.add(b);
  }
  g.userData = { kind, mat, box, halo };
  return g;
}

// ---------------------------------------------------------------- weapons

/** First-person weapon view model, built from boxes so it costs nothing to swap. */
export function buildViewModel(weaponId) {
  const w = WEAPONS[weaponId] || WEAPONS.pistol;
  const g = new THREE.Group();
  const metal = new THREE.MeshLambertMaterial({ color: 0x202830 });
  const accent = new THREE.MeshBasicMaterial({ color: new THREE.Color(w.color) });
  const hand = new THREE.MeshLambertMaterial({ color: 0x4a6b52 });

  const bodyLen = { pistol: 0.26, smg: 0.4, shotgun: 0.52, dmr: 0.62, launcher: 0.44 }[w.id] || 0.3;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, bodyLen), metal);
  body.position.set(0, 0, -bodyLen / 2);
  g.add(body);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, bodyLen * 0.7), metal);
  barrel.position.set(0, 0.045, -bodyLen * 0.95);
  g.add(barrel);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.08), metal);
  grip.position.set(0, -0.11, -0.04);
  grip.rotation.x = 0.25;
  g.add(grip);
  const sight = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 0.02), accent);
  sight.position.set(0, 0.075, -bodyLen * 0.8);
  g.add(sight);
  if (w.id === 'shotgun' || w.id === 'launcher') {
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.07, 0.16), hand);
    pump.position.set(0, -0.045, -bodyLen * 0.72);
    g.add(pump);
  }
  const hands = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.1, 0.09), hand);
  hands.position.set(0, -0.14, -0.02);
  g.add(hands);

  const flashGeo = new THREE.PlaneGeometry(0.34, 0.34);
  const flash = new THREE.Mesh(flashGeo, new THREE.MeshBasicMaterial({
    color: 0xffe9a3, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  flash.position.set(0, 0.045, -bodyLen * 1.35);
  g.add(flash);

  g.userData = { weaponId: w.id, bodyLen, flash, metal, accent };
  return g;
}

export { MAT, buildMaterials, clamp, modelYaw };
