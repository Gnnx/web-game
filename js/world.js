// The arena: floor texture, cover geometry and collision queries.

import { WORLD, COLORS } from './const.js';
import { clamp, rand, randInt, circleRect, dist2, pick } from './utils.js';

export const world = {
  w: WORLD.w,
  h: WORLD.h,
  obstacles: [],
  groundCanvas: null,
  pattern: null,
};

export const solidObstacle = (o) => o.kind !== 'fence';

// ---------------------------------------------------------------- generation

export function buildWorld() {
  const obs = [];
  const pad = 90;
  const t = pad;

  const add = (o) => {
    o.hp = o.kind === 'barrel' ? 18 : Infinity;
    o.maxHp = o.hp;
    o.dead = false;
    o.seed = Math.random();
    obs.push(o);
    return o;
  };

  // Perimeter walls keep the fight inside the arena.
  add({ x: 0, y: 0, w: world.w, h: t, kind: 'wall' });
  add({ x: 0, y: world.h - t, w: world.w, h: t, kind: 'wall' });
  add({ x: 0, y: 0, w: t, h: world.h, kind: 'wall' });
  add({ x: world.w - t, y: 0, w: t, h: world.h, kind: 'wall' });

  // Interior structures → rooms, corners and sight lines.
  const buildings = [
    { x: 360, y: 280, w: 340, h: 54 }, { x: 360, y: 280, w: 54, h: 250 },
    { x: 1180, y: 210, w: 54, h: 300 }, { x: 1180, y: 210, w: 330, h: 54 },
    { x: 1880, y: 980, w: 400, h: 54 }, { x: 2226, y: 980, w: 54, h: 270 },
    { x: 520, y: 1160, w: 320, h: 54 }, { x: 520, y: 1358, w: 54, h: 120 },
    { x: 1440, y: 1280, w: 54, h: 280 }, { x: 1440, y: 1506, w: 360, h: 54 },
    { x: 2000, y: 320, w: 54, h: 260 }, { x: 2000, y: 320, w: 300, h: 54 },
    { x: 760, y: 700, w: 240, h: 54 },
  ];
  for (const b of buildings) add({ ...b, kind: 'wall' });

  // Scattered junk: crates, explosive barrels, wrecked cars, chain-link.
  for (let i = 0; i < 40; i++) {
    for (let attempt = 0; attempt < 14; attempt++) {
      const kind = pick(['crate', 'crate', 'barrel', 'barrel', 'car', 'fence']);
      let w, h;
      if (kind === 'crate') { w = h = randInt(44, 72); }
      else if (kind === 'barrel') { w = h = 34; }
      else if (kind === 'car') { w = randInt(150, 205); h = 82; if (Math.random() < 0.5) { const q = w; w = h; h = q; } }
      else { w = randInt(120, 210); h = 14; if (Math.random() < 0.5) { const q = w; w = h; h = q + 70; } }
      const x = rand(world.w - pad * 2 - w, pad + 40);
      const y = rand(world.h - pad * 2 - h, pad + 40);
      // clear the centre spawn pocket
      if (dist2(x + w / 2, y + h / 2, WORLD.w / 2, WORLD.h / 2) < 250 * 250) continue;
      let clear = true;
      for (const o of obs) {
        if (o.kind === 'wall') continue;
        if (x < o.x + o.w + 56 && x + w > o.x - 56 && y < o.y + o.h + 56 && y + h > o.y - 56) { clear = false; break; }
      }
      // also avoid walling off the player's pocket
      if (!clear) continue;
      add({ x, y, w, h, kind });
      break;
    }
  }

  world.obstacles = obs;
  world.groundCanvas = makeGroundTile();
  world.pattern = null;
  return world;
}

function makeGroundTile() {
  const size = 256;
  if (typeof document === 'undefined' || !document.createElement) return null;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  g.fillStyle = COLORS.floorA;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 1500; i++) {
    const a = rand(0.07, 0.015);
    g.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 2.2})`;
    const s = rand(3, 1);
    g.fillRect(rand(size), rand(size), s, s);
  }
  g.strokeStyle = 'rgba(0,0,0,0.4)';
  g.lineWidth = 3;
  g.strokeRect(1, 1, size - 2, size - 2);
  g.strokeStyle = 'rgba(255,255,255,0.035)';
  g.lineWidth = 1;
  g.strokeRect(4, 4, size - 8, size - 8);
  g.strokeStyle = 'rgba(0,0,0,0.3)';
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    let x = rand(size), y = rand(size);
    g.moveTo(x, y);
    for (let s = 0; s < 4; s++) { x += rand(48, -48); y += rand(48, -48); g.lineTo(x, y); }
    g.lineWidth = rand(2.2, 0.6);
    g.stroke();
  }
  return c;
}

export function ensurePattern(ctx) {
  if (!world.groundCanvas) return null;
  if (!world.pattern) {
    try {
      world.pattern = ctx.createPattern(world.groundCanvas, 'repeat');
    } catch {
      world.pattern = null;
    }
  }
  return world.pattern;
}

// ---------------------------------------------------------------- collision

export function solidAt(x, y) {
  for (const o of world.obstacles) {
    if (o.dead || !solidObstacle(o)) continue;
    if (x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) return o;
  }
  return null;
}

export function blocksBullet(x, y) {
  for (const o of world.obstacles) {
    if (o.dead || !solidObstacle(o)) continue;
    if (x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) return o;
  }
  return null;
}

// Push a circle {x,y,r} out of every solid obstacle; also clamps to the arena.
export function collideCircle(e) {
  let hit = false;
  for (const o of world.obstacles) {
    if (o.dead || !solidObstacle(o)) continue;
    // cheap reject
    if (e.x < o.x - e.r - 4 || e.x > o.x + o.w + e.r + 4 || e.y < o.y - e.r - 4 || e.y > o.y + o.h + e.r + 4) continue;
    const h = circleRect(e.x, e.y, e.r, o);
    if (h) {
      e.x += h.nx * h.depth;
      e.y += h.ny * h.depth;
      hit = true;
    }
  }
  const lo = 92 + e.r, hiX = world.w - 92 - e.r, hiY = world.h - 92 - e.r;
  if (e.x < lo) { e.x = lo; hit = true; }
  if (e.x > hiX) { e.x = hiX; hit = true; }
  if (e.y < lo) { e.y = lo; hit = true; }
  if (e.y > hiY) { e.y = hiY; hit = true; }
  return hit;
}

// A clear point on the ring [rMin..rMax] around (px,py) — used to recycle stragglers.
export function ringSpot(px, py, rMin, rMax) {
  for (let i = 0; i < 30; i++) {
    const a = rand(Math.PI * 2);
    const r = rand(rMax, rMin);
    const x = clamp(px + Math.cos(a) * r, 130, world.w - 130);
    const y = clamp(py + Math.sin(a) * r, 130, world.h - 130);
    let ok = true;
    for (const o of world.obstacles) {
      if (o.dead) continue;
      if (circleRect(x, y, 22, o)) { ok = false; break; }
    }
    if (ok) return { x, y, a };
  }
  return { x: clamp(px + rMax, 130, world.w - 130), y: clamp(py, 130, world.h - 130), a: 0 };
}

export function freeSpot(minDistFromPlayer = 320, px = WORLD.w / 2, py = WORLD.h / 2, r = 26) {
  for (let i = 0; i < 80; i++) {
    const x = rand(world.w - 160, 130);
    const y = rand(world.h - 160, 130);
    if (dist2(x, y, px, py) < minDistFromPlayer * minDistFromPlayer) continue;
    let clear = true;
    for (const o of world.obstacles) {
      if (o.dead) continue;
      if (circleRect(x, y, r, o)) { clear = false; break; }
    }
    if (clear) return { x, y };
  }
  return { x: clamp(px + rand(420, -420), 160, world.w - 160), y: clamp(py + rand(420, -420), 160, world.h - 160) };
}
