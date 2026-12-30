// Camera: viewport, follow logic, shake, and the screen<->world bridge used for aiming.

import { world } from './world.js';
import { clamp, rand } from './utils.js';

export const cam = {
  x: 0, y: 0, w: 960, h: 600, shake: 0, ox: 0, oy: 0, zoom: 1,
};

// Live offset used to convert pointer screen coords into world coords.
export const camOffset = { x: 0, y: 0 };

export function setViewport(w, h) {
  cam.w = w;
  cam.h = h;
}

export function screenToWorld(sx, sy) {
  return { x: sx + cam.x, y: sy + cam.y };
}

export function worldToScreenX(x) { return x - cam.x; }
export function worldToScreenY(y) { return y - cam.y; }

export function shake(amount) {
  cam.shake = Math.min(26, cam.shake + amount);
}

export function followCamera(p, dt, lead = 0.07) {
  const tx = p.x + clamp(p.vx, -260, 260) * lead - cam.w / 2;
  const ty = p.y + clamp(p.vy, -260, 260) * lead - cam.h / 2;
  cam.x = world.w > cam.w ? clamp(tx, 0, world.w - cam.w) : (world.w - cam.w) / 2;
  cam.y = world.h > cam.h ? clamp(ty, 0, world.h - cam.h) : (world.h - cam.h) / 2;
  cam.shake = Math.max(0, cam.shake - dt * 42);
  const s = cam.shake;
  cam.ox = rand(s, -s);
  cam.oy = rand(s, -s);
  camOffset.x = cam.x;
  camOffset.y = cam.y;
}

/** Standalone shake decay, for modes that do not use followCamera. */
export function decayShake(dt) {
  cam.shake = Math.max(0, cam.shake - dt * 42);
  return cam.shake;
}

export function isVisible(x, y, pad = 90) {
  return x > cam.x - pad && x < cam.x + cam.w + pad && y > cam.y - pad && y < cam.y + cam.h + pad;
}
