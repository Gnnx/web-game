// Visual effect pools: particles, blood decals, floating numbers, corpses.
// Everything here is write-only state that render.js consumes.

import { G } from './state.js';
import { MAX_PARTICLES, MAX_DECALS, COLORS } from './const.js';
import { rand, TAU, swapRemove } from './utils.js';

function push(list, item, cap) {
  if (list.length >= cap) list.shift();
  list.push(item);
  return item;
}

export function particle(x, y, opts = {}) {
  return push(G.particles, {
    x, y,
    vx: opts.vx ?? rand(120, -120),
    vy: opts.vy ?? rand(120, -120),
    life: opts.life ?? rand(0.6, 0.25),
    max: opts.life ?? 0.6,
    size: opts.size ?? rand(3.4, 1.4),
    color: opts.color ?? '#fff',
    drag: opts.drag ?? 3.2,
    grav: opts.grav ?? 0,
    // vertical axis, only interpreted by the 3D renderer
    h: opts.h ?? 0.7,
    vh: opts.vh ?? 0,
    g: opts.g ?? 0,
    kind: opts.kind ?? 'dot', // dot | line | ring | smoke | spark
    rot: opts.rot ?? rand(TAU),
    spin: opts.spin ?? rand(6, -6),
    grow: opts.grow ?? 0,
  }, MAX_PARTICLES);
}

export function burst(x, y, n, opts = {}) {
  for (let i = 0; i < n; i++) {
    const a = opts.angle != null ? opts.angle + rand(opts.arc ?? 0.9, -(opts.arc ?? 0.9)) : rand(TAU);
    const sp = rand(opts.speedMax ?? 260, opts.speedMin ?? 60);
    particle(x, y, {
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: rand(opts.lifeMax ?? 0.5, opts.lifeMin ?? 0.16),
      size: rand(opts.sizeMax ?? 3.6, opts.sizeMin ?? 1.2),
      color: opts.color ?? '#ffdd77',
      drag: opts.drag ?? 3.4,
      kind: opts.kind ?? 'dot',
      grav: opts.grav ?? 0,
      h: (opts.h ?? 0.8) + rand(0.35, -0.35),
      vh: opts.vh ?? (opts.grav ? -rand(1.5, 0.2) : rand(1.2, -1.2)),
      g: opts.g ?? (opts.grav ? -11 : 0),
    });
  }
}

export function muzzleFlash(x, y, angle, color = '#ffd166', scale = 1) {
  particle(x, y, {
    vx: Math.cos(angle) * 40 * scale, vy: Math.sin(angle) * 40 * scale,
    life: 0.07, size: 11 * scale, color, kind: 'ring', drag: 10,
  });
  burst(x + Math.cos(angle) * 12, y + Math.sin(angle) * 12, 4, {
    angle, arc: 0.5, speedMin: 120, speedMax: 420, color, lifeMax: 0.18, sizeMax: 2.6, kind: 'spark',
  });
}

export function bloodSplat(x, y, angle, amount = 8, color = COLORS.blood, h) {
  burst(x, y, amount, {
    angle, arc: 1.0, speedMin: 90, speedMax: 430, color, lifeMax: 0.55, sizeMax: 4.4, kind: 'dot', drag: 4.5,
    h, grav: h != null ? 1 : 0, vh: h != null ? undefined : undefined,
  });
  if (Math.random() < 0.75) decal(x, y, rand(15, 7), color, 0.5);
}

export function gib(x, y, color, skin) {
  for (let i = 0; i < 7; i++) {
    const a = rand(TAU);
    particle(x, y, {
      vx: Math.cos(a) * rand(340, 120), vy: Math.sin(a) * rand(340, 120),
      life: rand(0.9, 0.4), size: rand(6, 2.5), color: i % 2 ? color : skin, kind: 'dot', drag: 3.2,
      h: rand(1.1, 0.4), vh: rand(4.5, 1.2), g: -13,
    });
  }
  decal(x, y, rand(30, 18), COLORS.bloodDark, 0.6);
  decal(x + rand(24, -24), y + rand(24, -24), rand(14, 8), COLORS.blood, 0.5);
}

export function explosionFx(x, y, r, hue = '#ff9f1c') {
  particle(x, y, { vx: 0, vy: 0, life: 0.34, size: r * 0.5, color: hue, kind: 'ring', drag: 0, grow: r * 2.6 });
  particle(x, y, { vx: 0, vy: 0, life: 0.2, size: r * 0.32, color: '#fff3c4', kind: 'ring', drag: 0, grow: r * 1.8 });
  burst(x, y, 26, { color: hue, speedMax: 520, speedMin: 120, lifeMax: 0.7, sizeMax: 6, kind: 'smoke' });
  burst(x, y, 14, { color: '#ffe08a', speedMax: 700, speedMin: 240, lifeMax: 0.35, sizeMax: 3, kind: 'spark' });
  decal(x, y, r * 0.55, '#120e0b', 0.32);
}

export function shockwave(x, y, r, color = '#8bd6ff') {
  particle(x, y, { vx: 0, vy: 0, life: 0.42, size: 8, color, kind: 'ring', drag: 0, grow: r * 2.4 });
}

export function dust(x, y, n = 4) {
  burst(x, y, n, { color: 'rgba(190,200,210,0.5)', speedMax: 90, speedMin: 20, lifeMax: 0.5, sizeMax: 5, kind: 'smoke' });
}

export function sparkBurst(x, y, angle, color = '#ffd166') {
  burst(x, y, 7, {
    angle: angle + Math.PI, arc: 1.2, color, speedMax: 340, speedMin: 90,
    lifeMax: 0.3, sizeMax: 2.6, kind: 'spark',
  });
  particle(x, y, { vx: 0, vy: 0, life: 0.12, size: 6, color, kind: 'ring', grow: 60, drag: 0 });
}

export function decal(x, y, r, color, alpha = 0.6) {
  push(G.decals, {
    x, y, r, color, alpha,
    life: 14, max: 14,
    rot: rand(TAU),
    blobs: Array.from({ length: 3 }, () => ({ dx: rand(r, -r) * 0.8, dy: rand(r, -r) * 0.8, r: rand(r * 0.6, r * 0.25) })),
  }, MAX_DECALS);
}

export function dmgText(x, y, text, color = '#fff', size = 15) {
  push(G.dmgTexts, {
    x: x + rand(10, -10), y: y - 10, vy: -46, life: 0.75, max: 0.75,
    text: String(text), color, size,
  }, 90);
}

export function corpse(x, y, r, type, angle) {
  push(G.corpses, { x, y, r, type, angle, life: 9, max: 9 }, 70);
}

export function updateFx(dt) {
  for (let i = G.tracers.length - 1; i >= 0; i--) {
    G.tracers[i].life -= dt;
    if (G.tracers[i].life <= 0) swapRemove(G.tracers, i);
  }
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i];
    p.life -= dt;
    if (p.life <= 0) { swapRemove(G.particles, i); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += p.grav * dt;
    if (p.vh || p.g) {
      p.h += p.vh * dt;
      p.vh += p.g * dt;
      if (p.h < 0.02) { p.h = 0.02; p.vh *= -0.28; }
    }
    const d = 1 - Math.min(1, p.drag * dt);
    p.vx *= d; p.vy *= d;
    p.rot += p.spin * dt;
    if (p.grow) p.size += p.grow * dt;
  }
  for (let i = G.decals.length - 1; i >= 0; i--) {
    G.decals[i].life -= dt;
    if (G.decals[i].life <= 0) swapRemove(G.decals, i);
  }
  for (let i = G.corpses.length - 1; i >= 0; i--) {
    G.corpses[i].life -= dt;
    if (G.corpses[i].life <= 0) swapRemove(G.corpses, i);
  }
  for (let i = G.dmgTexts.length - 1; i >= 0; i--) {
    const t = G.dmgTexts[i];
    t.life -= dt;
    t.y += t.vy * dt;
    t.vy *= 1 - Math.min(1, 3 * dt);
    if (t.life <= 0) swapRemove(G.dmgTexts, i);
  }
}
