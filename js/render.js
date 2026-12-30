// Canvas renderer. All art is drawn procedurally: no image assets, instant load.

import { G } from './state.js';
import { COLORS, ZTYPES, WEAPONS, PLAYER } from './const.js';
import { cam } from './camera.js';
import { world, ensurePattern } from './world.js';
import { TAU, clamp, roundRect } from './utils.js';
import { drawHud } from './hud.js';

let W = 0, H = 0;
let touchInput = null;

export function setTouchInput(i) { touchInput = i; }

export function render(ctx, cssW, cssH, dt) {
  W = cssW; H = cssH;
  const camX = Math.round(cam.x + cam.ox);
  const camY = Math.round(cam.y + cam.oy);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, cssW, cssH);

  ctx.save();
  ctx.translate(-camX, -camY);

  drawFloor(ctx, camX, camY, cssW, cssH);
  drawDecals(ctx, camX, camY, cssW, cssH);
  drawCorpses(ctx, camX, camY, cssW, cssH);
  drawObstacles(ctx, camX, camY, cssW, cssH);
  drawPickups(ctx);
  drawZombieBullets(ctx);
  drawZombies(ctx, camX, camY, cssW, cssH);
  if (G.player) drawPlayer(ctx, G.player);
  drawBullets(ctx);
  drawParticles(ctx);
  drawDamageTexts(ctx);
  drawOffscreenMarkers(ctx, camX, camY, cssW, cssH);

  ctx.restore();

  drawOverlays(ctx, dt);
  if (touchInput) drawTouchSticks(ctx, touchInput);
  drawHud(ctx, cssW, cssH);
}

// ------------------------------------------------------------------ terrain

function drawFloor(ctx, camX, camY, w, h) {
  const pat = ensurePattern(ctx);
  ctx.fillStyle = pat || COLORS.floorA;
  ctx.fillRect(camX, camY, w, h);

  // outside the arena: darker void
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  if (camX < 0) ctx.fillRect(camX, camY, -camX, h);
  if (camX + w > world.w) ctx.fillRect(world.w, camY, camX + w - world.w, h);
  if (camY < 0) ctx.fillRect(camX, camY, w, -camY);
  if (camY + h > world.h) ctx.fillRect(camX, world.h, w, camY + h - world.h);
}

function visible(x, y, r, camX, camY, w, h) {
  return x + r > camX && x - r < camX + w && y + r > camY && y - r < camY + h;
}

function drawDecals(ctx, camX, camY, w, h) {
  for (const d of G.decals) {
    if (!visible(d.x, d.y, d.r * 2, camX, camY, w, h)) continue;
    const a = d.alpha * clamp(d.life / 4, 0, 1);
    if (a <= 0.01) continue;
    ctx.globalAlpha = a;
    ctx.fillStyle = d.color;
    for (const b of d.blobs) {
      ctx.beginPath();
      ctx.ellipse(d.x + b.dx, d.y + b.dy, b.r, b.r * 0.72, d.rot, 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawCorpses(ctx, camX, camY, w, h) {
  for (const c of G.corpses) {
    if (!visible(c.x, c.y, c.r * 2, camX, camY, w, h)) continue;
    const a = clamp(c.life / 3, 0, 1) * 0.85;
    const t = ZTYPES[c.type];
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.angle);
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(2, 3, c.r * 1.05, c.r * 0.7, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = t.body;
    ctx.beginPath(); ctx.ellipse(0, 0, c.r, c.r * 0.62, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = t.skin;
    ctx.beginPath(); ctx.arc(c.r * 0.65, 0, c.r * 0.42, 0, TAU); ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawObstacles(ctx, camX, camY, w, h) {
  for (const o of world.obstacles) {
    if (o.dead) continue;
    if (!visible(o.x + o.w / 2, o.y + o.h / 2, Math.max(o.w, o.h), camX, camY, w, h)) continue;
    const { x, y } = o;
    if (o.kind === 'barrel') {
      const cx = x + o.w / 2, cy = y + o.h / 2;
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath(); ctx.ellipse(cx + 4, cy + 5, o.w * 0.52, o.w * 0.42, 0, 0, TAU); ctx.fill();
      const g = ctx.createRadialGradient(cx - 5, cy - 6, 2, cx, cy, o.w * 0.6);
      g.addColorStop(0, '#d1543a');
      g.addColorStop(1, '#5d2318');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, o.w * 0.5, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, o.w * 0.33, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#ffcb3d';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(cx, cy, o.w * 0.44, -0.6, 1.2); ctx.stroke();
      ctx.fillStyle = '#ffe08a';
      ctx.font = 'bold 13px ui-monospace, monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('!', cx, cy + 1);
      continue;
    }
    if (o.kind === 'car') { drawCar(ctx, o); continue; }
    if (o.kind === 'fence') { drawFence(ctx, o); continue; }

    // walls & crates share a beveled-box routine
    const isWall = o.kind === 'wall';
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(x + 5, y + 7, o.w, o.h);
    const g = ctx.createLinearGradient(x, y, x, y + o.h);
    if (isWall) { g.addColorStop(0, '#404a55'); g.addColorStop(1, '#232a32'); }
    else { g.addColorStop(0, '#7d5c34'); g.addColorStop(1, '#4a3520'); }
    ctx.fillStyle = g;
    ctx.fillRect(x, y, o.w, o.h);
    ctx.strokeStyle = isWall ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, o.w - 2, o.h - 2);
    if (!isWall) {
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.moveTo(x + 4, y + 4); ctx.lineTo(x + o.w - 4, y + o.h - 4);
      ctx.moveTo(x + o.w - 4, y + 4); ctx.lineTo(x + 4, y + o.h - 4);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(x + 3, y + 3, o.w - 6, 5);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      for (let sx = x + 12; sx < x + o.w - 6; sx += 26) ctx.fillRect(sx, y + 2, 2, o.h - 4);
    }
  }
}

function drawCar(ctx, o) {
  const { x, y, w, h } = o;
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  roundRect(ctx, x + 5, y + 8, w, h, 12); ctx.fill();
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, '#4d5c6b');
  g.addColorStop(0.5, '#38434f');
  g.addColorStop(1, '#242c35');
  ctx.fillStyle = g;
  roundRect(ctx, x, y, w, h, 12); ctx.fill();
  ctx.fillStyle = 'rgba(20,30,40,0.85)';
  roundRect(ctx, x + w * 0.22, y + h * 0.16, w * 0.5, h * 0.68, 7); ctx.fill();
  ctx.fillStyle = 'rgba(150,190,220,0.16)';
  roundRect(ctx, x + w * 0.25, y + h * 0.2, w * 0.2, h * 0.6, 5); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  roundRect(ctx, x + 1, y + 1, w - 2, h - 2, 12); ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(x + 4, y - 3, 14, 4);
  ctx.fillRect(x + w - 18, y - 3, 14, 4);
}

function drawFence(ctx, o) {
  const { x, y, w, h } = o;
  ctx.strokeStyle = 'rgba(150,170,190,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (w > h) {
    for (let i = x + 4; i < x + w; i += 9) { ctx.moveTo(i, y); ctx.lineTo(i, y + h); }
    ctx.moveTo(x, y + 3); ctx.lineTo(x + w, y + 3);
    ctx.moveTo(x, y + h - 3); ctx.lineTo(x + w, y + h - 3);
  } else {
    for (let i = y + 4; i < y + h; i += 9) { ctx.moveTo(x, i); ctx.lineTo(x + w, i); }
    ctx.moveTo(x + 3, y); ctx.lineTo(x + 3, y + h);
    ctx.moveTo(x + w - 3, y); ctx.lineTo(x + w - 3, y + h);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(90,110,130,0.9)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (w > h) { ctx.moveTo(x, y + h / 2); ctx.lineTo(x + w, y + h / 2); }
  else { ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w / 2, y + h); }
  ctx.stroke();
}

// ------------------------------------------------------------------ entities

function drawPickups(ctx) {
  for (const it of G.pickups) {
    const bob = Math.sin(it.bob) * 3;
    const blink = it.life < 4 && Math.floor(it.life * 8) % 2 === 0;
    if (blink) continue;
    const col = it.kind === 'medkit' ? '#46e07a' : it.kind === 'ammo' ? '#ffcb3d' : '#4fd1ff';
    ctx.save();
    ctx.translate(it.x, it.y + bob);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath(); ctx.ellipse(0, it.r * 0.9 - bob, it.r * 0.8, it.r * 0.35, 0, 0, TAU); ctx.fill();
    ctx.shadowColor = col;
    ctx.shadowBlur = 14;
    ctx.fillStyle = 'rgba(10,14,18,0.9)';
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.5;
    roundRect(ctx, -it.r, -it.r, it.r * 2, it.r * 2, 5);
    ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = col;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (it.kind === 'medkit') {
      ctx.fillRect(-2.5, -8, 5, 16);
      ctx.fillRect(-8, -2.5, 16, 5);
    } else if (it.kind === 'ammo') {
      ctx.fillRect(-7, -7, 3.5, 14);
      ctx.fillRect(-1.7, -7, 3.5, 14);
      ctx.fillRect(3.6, -7, 3.5, 14);
    } else {
      ctx.font = 'bold 15px ui-monospace, monospace';
      ctx.fillText(it.weapon ? WEAPONS[it.weapon].name.split(' ')[0][0] : 'W', 0, 1);
    }
    ctx.restore();
  }
}

function capsule(ctx, x1, y1, x2, y2, r) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineWidth = r * 2;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function drawZombies(ctx, camX, camY, w, h) {
  for (const z of G.zombies) {
    if (z.dead) continue;
    const t = ZTYPES[z.type];
    if (!visible(z.x, z.y, z.r * 2.2, camX, camY, w, h)) continue;
    const face = Math.atan2(z.vy, z.vx);
    const moving = Math.hypot(z.vx, z.vy);
    const swing = Math.sin(z.phase * (z.type === 'runner' ? 2.6 : 1.7)) * clamp(moving / 90, 0.2, 1);
    const elite = z.buff > 1;

    ctx.save();
    ctx.translate(z.x, z.y);

    // ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath(); ctx.ellipse(3, 5, z.r * 1.02, z.r * 0.78, 0, 0, TAU); ctx.fill();

    ctx.rotate(face);
    const bodyCol = z.flash > 0 ? '#ffffff' : t.body;
    const skinCol = z.flash > 0 ? '#ffe9e9' : t.skin;

    // arms reaching forward
    ctx.strokeStyle = bodyCol;
    ctx.lineCap = 'round';
    const reach = z.r * (1.5 + (z.type === 'runner' ? 0.25 : 0));
    capsule(ctx, z.r * 0.25, -z.r * 0.55, reach, -z.r * 0.5 + swing * z.r * 0.5, z.r * 0.24);
    capsule(ctx, z.r * 0.25, z.r * 0.55, reach * 0.94, z.r * 0.5 - swing * z.r * 0.5, z.r * 0.24);
    ctx.strokeStyle = skinCol;
    capsule(ctx, reach * 0.72, -z.r * 0.5 + swing * z.r * 0.5, reach, -z.r * 0.5 + swing * z.r * 0.5, z.r * 0.19);
    capsule(ctx, reach * 0.72, z.r * 0.5 - swing * z.r * 0.5, reach * 0.94, z.r * 0.5 - swing * z.r * 0.5, z.r * 0.19);

    // legs
    ctx.strokeStyle = shade(bodyCol, -0.25);
    capsule(ctx, -z.r * 0.2, -z.r * 0.4, -z.r * 0.9, -z.r * 0.4 - swing * z.r * 0.35, z.r * 0.22);
    capsule(ctx, -z.r * 0.2, z.r * 0.4, -z.r * 0.9, z.r * 0.4 + swing * z.r * 0.35, z.r * 0.22);

    // torso
    ctx.fillStyle = bodyCol;
    ctx.beginPath();
    ctx.ellipse(0, 0, z.r * (z.type === 'brute' || t.boss ? 1.05 : 0.95), z.r * (z.type === 'boomer' ? 1.0 : 0.8), 0, 0, TAU);
    ctx.fill();
    // torn jacket shading
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(-z.r * 0.25, z.r * 0.2, z.r * 0.55, z.r * 0.42, 0.4, 0, TAU);
    ctx.fill();

    if (z.type === 'boomer') {
      const pulse = 0.5 + 0.5 * Math.sin(z.phase * 2.4);
      ctx.strokeStyle = `rgba(190,255,120,${0.25 + pulse * 0.4})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, z.r * (0.7 + pulse * 0.25), 0, TAU); ctx.stroke();
    }
    if (z.type === 'spitter') {
      ctx.fillStyle = '#7b4fb0';
      for (let i = 0; i < 3; i++) {
        const a = -0.9 + i * 0.9;
        ctx.beginPath(); ctx.arc(Math.cos(a) * z.r * 0.5, Math.sin(a) * z.r * 0.7, z.r * 0.22, 0, TAU); ctx.fill();
      }
    }
    if (t.boss) {
      ctx.strokeStyle = '#ff5a5a';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, z.r * 1.18, -0.5, 0.5); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, z.r * 1.18, Math.PI - 0.5, Math.PI + 0.5); ctx.stroke();
    }
    if (elite && !t.boss) {
      ctx.strokeStyle = 'rgba(255,203,61,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, z.r * 1.12, 0, TAU); ctx.stroke();
    }

    // head
    ctx.fillStyle = skinCol;
    ctx.beginPath(); ctx.arc(z.r * 0.42, 0, z.r * 0.46, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath(); ctx.arc(z.r * 0.5, 0, z.r * 0.3, 0, TAU); ctx.fill();
    // eyes
    ctx.fillStyle = z.flash > 0 ? '#fff' : t.boss ? '#ffec6b' : elite ? '#ffd166' : '#ff5a5a';
    ctx.beginPath(); ctx.arc(z.r * 0.62, -z.r * 0.17, z.r * 0.1, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(z.r * 0.62, z.r * 0.17, z.r * 0.1, 0, TAU); ctx.fill();

    if (z.spawnT > 0) {
      ctx.globalAlpha = clamp(z.spawnT / 0.35, 0, 1);
      ctx.strokeStyle = '#9be564';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, z.r * (1.4 - z.spawnT), 0, TAU); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // burn overlay
    if (z.burn > 0) {
      ctx.save();
      ctx.globalAlpha = 0.55 + 0.25 * Math.sin(G.time * 22);
      ctx.fillStyle = '#ff9f1c';
      ctx.beginPath(); ctx.ellipse(z.x, z.y - z.r * 0.4, z.r * 0.7, z.r * 0.95, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // elite / boss health bar
    if ((elite || t.boss) && z.hp < z.maxHp) {
      const bw = z.r * 2.2;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(z.x - bw / 2, z.y - z.r - 12, bw, 4);
      ctx.fillStyle = t.boss ? '#ff5a5a' : '#ffcb3d';
      ctx.fillRect(z.x - bw / 2, z.y - z.r - 12, bw * clamp(z.hp / z.maxHp, 0, 1), 4);
    }
  }
}

function drawPlayer(ctx, p) {
  const a = p.aim;
  const bob = Math.sin(p.walk * 6) * (Math.hypot(p.vx, p.vy) > 20 ? 1.6 : 0.4);
  ctx.save();
  ctx.translate(p.x, p.y);

  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath(); ctx.ellipse(3, 6, p.r * 1.05, p.r * 0.8, 0, 0, TAU); ctx.fill();

  // dash ghost
  if (p.dashT > 0) {
    ctx.globalAlpha = 0.35;
    for (let i = 1; i <= 3; i++) {
      ctx.fillStyle = '#7fd8ff';
      ctx.beginPath();
      ctx.arc(-Math.cos(p.dashA) * i * 12, -Math.sin(p.dashA) * i * 12, p.r * (1 - i * 0.22), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  ctx.rotate(a);
  // legs
  ctx.strokeStyle = '#2a3742';
  const step = Math.sin(p.walk * 9) * 5;
  capsule(ctx, -2, -6, -10, -6 + step * 0.3, 4.6);
  capsule(ctx, -2, 6, -10, 6 - step * 0.3, 4.6);

  // back arm + gun
  const w = WEAPONS[p.weapon];
  const rec = p.recoil;
  ctx.strokeStyle = '#3f4f5e';
  capsule(ctx, 2, -7, 12 - rec, -7, 4);
  ctx.fillStyle = '#1c242c';
  roundRect(ctx, 6 - rec, -4.5, 20, 9, 3); ctx.fill();
  ctx.fillStyle = '#0f151b';
  roundRect(ctx, 20 - rec, -2.2, 8, 4.4, 2); ctx.fill();
  ctx.fillStyle = w.color;
  ctx.fillRect(26 - rec, -1, 3, 2);

  // torso
  const g = ctx.createLinearGradient(-p.r, -p.r, p.r, p.r);
  g.addColorStop(0, p.hitFlash > 0 ? '#ff6b6b' : '#3d5a45');
  g.addColorStop(1, p.hitFlash > 0 ? '#c92f2f' : '#28402f');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(0, bob * 0.2, p.r * 0.96, p.r * 0.86, 0, 0, TAU); ctx.fill();
  // vest
  ctx.fillStyle = '#1f2b22';
  ctx.beginPath(); ctx.ellipse(-1, 0, p.r * 0.62, p.r * 0.66, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(-p.r * 0.5, -2, p.r, 1.6);

  // front arm
  ctx.strokeStyle = '#4a6b52';
  capsule(ctx, 3, 6, 13 - rec, 4, 4);

  // head + cap
  ctx.fillStyle = '#c9a27b';
  ctx.beginPath(); ctx.arc(p.r * 0.28, bob * 0.3, p.r * 0.44, 0, TAU); ctx.fill();
  ctx.fillStyle = '#243040';
  ctx.beginPath(); ctx.arc(p.r * 0.24, bob * 0.3, p.r * 0.44, Math.PI * 0.15, Math.PI * 0.95); ctx.fill();
  ctx.fillStyle = '#7fd8ff';
  ctx.beginPath(); ctx.arc(p.r * 0.5, bob * 0.3, 2.2, 0, TAU); ctx.fill();

  // muzzle flash
  if (p.muzzleT > 0) {
    ctx.globalAlpha = clamp(p.muzzleT / 0.06, 0, 1);
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.moveTo(28 - rec, 0);
    ctx.lineTo(40, -7); ctx.lineTo(46, 0); ctx.lineTo(40, 7);
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // reload ring
  if (p.reloadT > 0) {
    const total = w.reload;
    const k = 1 - p.reloadT / total;
    ctx.strokeStyle = 'rgba(255,203,61,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 12, -Math.PI / 2, -Math.PI / 2 + TAU * k);
    ctx.stroke();
  }
  // invuln shimmer
  if (p.invuln > 0 && p.dashT <= 0) {
    ctx.strokeStyle = `rgba(180,230,255,${0.25 + 0.35 * Math.sin(G.time * 30)})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 6, 0, TAU); ctx.stroke();
  }
}

function drawBullets(ctx) {
  for (const b of G.bullets) {
    const x2 = b.x - Math.cos(b.a) * b.len;
    const y2 = b.y - Math.sin(b.a) * b.len;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = b.w;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.95;
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = b.w * 2.4;
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(b.x - Math.cos(b.a) * b.len * 2.2, b.y - Math.sin(b.a) * b.len * 2.2); ctx.stroke();
    ctx.globalAlpha = 1;
    if (b.splash) {
      ctx.fillStyle = '#6bff8f';
      ctx.beginPath(); ctx.arc(b.x, b.y, 4.5, 0, TAU); ctx.fill();
    }
  }
}

function drawZombieBullets(ctx) {
  for (const b of G.zbullets) {
    const r = b.r + Math.sin(G.time * 18 + b.wob) * 1.5;
    const g = ctx.createRadialGradient(b.x, b.y, 1, b.x, b.y, r * 1.7);
    g.addColorStop(0, '#e7ffd1');
    g.addColorStop(0.45, '#9be564');
    g.addColorStop(1, 'rgba(120,200,60,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(b.x, b.y, r * 1.7, 0, TAU); ctx.fill();
  }
}

function drawParticles(ctx) {
  for (const p of G.particles) {
    const k = clamp(p.life / p.max, 0, 1);
    ctx.globalAlpha = p.kind === 'smoke' ? k * 0.5 : k;
    if (p.kind === 'ring') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1, 3 * k);
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1, p.size), 0, TAU); ctx.stroke();
    } else if (p.kind === 'spark') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1, p.size * 0.5);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.02, p.y - p.vy * 0.02);
      ctx.stroke();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.5, p.size * (p.kind === 'smoke' ? 1 : k)), 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawDamageTexts(ctx) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const t of G.dmgTexts) {
    const k = clamp(t.life / t.max, 0, 1);
    ctx.globalAlpha = k;
    ctx.font = `bold ${Math.round(t.size * (0.85 + k * 0.25))}px ui-monospace, "SFMono-Regular", Menlo, monospace`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.strokeText(t.text, t.x, t.y);
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, t.x, t.y);
  }
  ctx.globalAlpha = 1;
}

function drawOffscreenMarkers(ctx, camX, camY, w, h) {
  const p = G.player;
  if (!p) return;
  let shown = 0;
  for (const z of G.zombies) {
    if (z.dead || shown > 8) continue;
    const t = ZTYPES[z.type];
    if (!(t.boss || z.buff > 1 || t.ranged || z.hunt)) continue;
    if (visible(z.x, z.y, 0, camX, camY, w, h)) continue;
    const cx = camX + w / 2, cy = camY + h / 2;
    const a = Math.atan2(z.y - cy, z.x - cx);
    const rx = (w / 2 - 26) / Math.abs(Math.cos(a));
    const ry = (h / 2 - 26) / Math.abs(Math.sin(a));
    const r = Math.min(rx, ry);
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = t.boss ? '#ff5a5a' : z.buff > 1 ? '#ffcb3d' : '#a97fd6';
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -6); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill();
    ctx.restore();
    shown++;
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- full-screen

/**
 * Draw only the screen-space overlays and the HUD. Used by first-person mode, where the world
 * is rendered by js/render3d.js into a WebGL canvas and the HUD is composited from a
 * transparent 2D canvas stacked above it.
 */
export function drawHudOverlay(ctx, cssW, cssH, dt) {
  W = cssW; H = cssH;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  drawOverlays(ctx, dt);
  if (touchInput) drawTouchSticks(ctx, touchInput);
  drawHud(ctx, cssW, cssH);
}

/** Fallback aim angle when the camera defines it instead of the cursor. */
function aimOf(p) { return p.aim || 0; }

function drawOverlays(ctx, dt) {
  const p = G.player;
  // damage / event flash
  if (G.flash > 0.001) {
    ctx.fillStyle = `rgba(255,60,60,${G.flash * 0.5})`;
    ctx.fillRect(0, 0, W, H);
  }
  // vignette
  if (!render.vig || render.vigW !== W || render.vigH !== H) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.62)');
    render.vig = g; render.vigW = W; render.vigH = H;
  }
  ctx.fillStyle = render.vig;
  ctx.fillRect(0, 0, W, H);
  // low health pulse
  if (p && !p.dead && p.hp / p.maxHp < 0.34) {
    const k = 0.16 + 0.16 * Math.sin(G.time * 7);
    ctx.fillStyle = `rgba(190,20,20,${k * (1 - (p.hp / p.maxHp) / 0.34)})`;
    ctx.fillRect(0, 0, W, H);
  }
  // hit direction hint
  if (p && p.hitFlash > 0 && p.hurtAngle != null) {
    ctx.save();
    ctx.translate(W / 2, H / 2);
    // rotate relative to the view direction, so the arrow means "left of where you're looking"
    ctx.rotate(p.hurtAngle - (G.view === '3d' && G.look ? G.look.yaw : aimOf(p)) + Math.PI);
    ctx.globalAlpha = clamp(p.hitFlash, 0, 1) * 0.8;
    ctx.fillStyle = '#ff4d4d';
    const d = Math.min(W, H) * 0.33;
    ctx.beginPath(); ctx.moveTo(d, 0); ctx.lineTo(d - 26, -18); ctx.lineTo(d - 26, 18); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}

function shade(hex, amt) {
  if (hex[0] !== '#') return hex;
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = clamp(Math.round(r + 255 * amt), 0, 255);
  g = clamp(Math.round(g + 255 * amt), 0, 255);
  b = clamp(Math.round(b + 255 * amt), 0, 255);
  return `rgb(${r},${g},${b})`;
}

function drawTouchSticks(ctx, input) {
  if (!input.touch) return;
  for (const key of ['move', 'aim']) {
    const s = input.sticks[key];
    if (!s.active) continue;
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = key === 'move' ? 'rgba(200,225,255,0.5)' : 'rgba(255,120,110,0.6)';
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(s.cx, s.cy, 46, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(s.cx + s.dx * 34, s.cy + s.dy * 34, 20, 0, TAU);
    ctx.fillStyle = key === 'move' ? 'rgba(200,225,255,0.28)' : 'rgba(255,120,110,0.32)';
    ctx.fill();
    ctx.restore();
  }
}
