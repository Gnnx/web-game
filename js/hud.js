// Canvas HUD: vitals, ammo, wave info, minimap, touch sticks.

import { G } from './state.js';
import { COLORS, WEAPONS } from './const.js';
import { cam } from './camera.js';
import { world } from './world.js';
import { TAU, clamp, fmtTime, roundRect } from './utils.js';

const FONT = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';

export function drawHud(ctx, W, H) {
  const p = G.player;
  if (!p) return;
  ctx.save();
  ctx.textBaseline = 'alphabetic';

  // ---------------- top-left: wave / score ----------------
  const pad = 18;
  ctx.font = `800 30px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillText(`WAVE ${G.wave}`, pad + 2, pad + 30);
  ctx.fillStyle = G.bossWave ? '#ff5a5a' : COLORS.ui;
  ctx.fillText(`WAVE ${G.wave}`, pad, pad + 28);

  ctx.font = `600 14px ${FONT}`;
  ctx.fillStyle = COLORS.uiDim;
  ctx.fillText(`SCORE ${G.score.toLocaleString()}   BEST ${G.best.toLocaleString()}`, pad, pad + 48);
  ctx.fillText(`KILLS ${G.kills}   TIME ${fmtTime(G.runTime)}`, pad, pad + 66);

  if (G.streak > 3) {
    const k = clamp(G.streakTimer / 3, 0, 1);
    ctx.fillStyle = `rgba(255,203,61,${0.55 + k * 0.45})`;
    ctx.font = `800 16px ${FONT}`;
    ctx.fillText(`STREAK x${G.streak}`, pad, pad + 88);
    ctx.fillStyle = 'rgba(255,203,61,0.25)';
    ctx.fillRect(pad, pad + 94, 110 * k, 3);
  }

  // remaining enemies
  const left = G.zombies.length + G.spawnQueue.length;
  if (G.waveActive && left > 0) {
    ctx.textAlign = 'right';
    ctx.font = `700 13px ${FONT}`;
    ctx.fillStyle = COLORS.uiDim;
    ctx.fillText(`${left} HOSTILES`, W - pad, pad + 14);
  }

  // ---------------- bottom-left: health + xp ----------------
  const barW = Math.min(330, W * 0.4);
  const barH = 18;
  const bx = pad, by = H - pad - barH - 40;

  ctx.fillStyle = 'rgba(6,9,12,0.72)';
  roundRect(ctx, bx - 8, by - 26, barW + 16, barH + 62, 8).fill();

  ctx.font = `700 12px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.uiDim;
  ctx.fillText('VITALS', bx, by - 10);
  ctx.textAlign = 'right';
  ctx.fillStyle = COLORS.ui;
  ctx.fillText(`${Math.ceil(p.hp)} / ${Math.round(p.maxHp)}`, bx + barW, by - 10);

  const hpk = clamp(p.hp / p.maxHp, 0, 1);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  roundRect(ctx, bx, by, barW, barH, 5).fill();
  const hg = ctx.createLinearGradient(bx, by, bx + barW, by);
  hg.addColorStop(0, hpk < 0.34 ? '#ff5a5a' : '#3ecf6a');
  hg.addColorStop(1, hpk < 0.34 ? '#a3161d' : '#8ef0a8');
  ctx.fillStyle = hg;
  roundRect(ctx, bx, by, Math.max(2, barW * hpk), barH, 5).fill();
  // segment ticks
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const sx = bx + (barW / 5) * i;
    ctx.beginPath(); ctx.moveTo(sx, by + 3); ctx.lineTo(sx, by + barH - 3); ctx.stroke();
  }

  // xp bar
  const yb = by + barH + 12;
  ctx.textAlign = 'left';
  ctx.font = `700 11px ${FONT}`;
  ctx.fillStyle = COLORS.uiDim;
  ctx.fillText(`LV ${p.level}`, bx, yb + 9);
  const need = p.xpNeed || 1;
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  roundRect(ctx, bx + 42, yb, barW - 42, 9, 4).fill();
  ctx.fillStyle = COLORS.xp;
  roundRect(ctx, bx + 42, yb, Math.max(1, (barW - 42) * clamp(p.xp / need, 0, 1)), 9, 4).fill();

  // ---------------- bottom-right: weapon + dash ----------------
  const w = WEAPONS[p.weapon];
  const g = p.gear[p.weapon];
  const pw = 214, ph = 76;
  const px2 = W - pad - pw, py2 = H - pad - ph;

  ctx.fillStyle = 'rgba(6,9,12,0.72)';
  roundRect(ctx, px2, py2, pw, ph, 8).fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  roundRect(ctx, px2 + 0.5, py2 + 0.5, pw - 1, ph - 1, 8).stroke();

  ctx.textAlign = 'left';
  ctx.font = `800 15px ${FONT}`;
  ctx.fillStyle = w.color;
  ctx.fillText(w.name, px2 + 14, py2 + 24);

  const reserve = g.reserve === Infinity ? '\u221E' : g.reserve;
  ctx.textAlign = 'left';
  ctx.font = `700 26px ${FONT}`;
  ctx.fillStyle = COLORS.ui;
  ctx.fillText(String(g.mag), px2 + 14, py2 + 56);
  ctx.textAlign = 'right';
  ctx.font = `700 16px ${FONT}`;
  ctx.fillText(`/ ${reserve}`, px2 + pw - 14, py2 + 54);

  // mag pips
  const pipW = Math.min(6, (pw - 110) / Math.max(1, w.mag));
  for (let i = 0; i < w.mag; i++) {
    ctx.fillStyle = i < g.mag ? w.color : 'rgba(255,255,255,0.13)';
    ctx.fillRect(px2 + 14 + i * (pipW + 1.5), py2 + 62, pipW, 4);
  }

  if (p.reloadT > 0) {
    ctx.fillStyle = COLORS.accent2;
    ctx.font = `800 12px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText('RELOADING', px2 + pw - 14, py2 + 24);
  } else if (g.mag === 0) {
    ctx.fillStyle = COLORS.hpLow;
    ctx.font = `800 12px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText('NO AMMO', px2 + pw - 14, py2 + 24);
  }

  // owned weapon chips
  const owned = Object.keys(p.owned);
  owned.sort((a, b) => WEAPONS[a].rank - WEAPONS[b].rank);
  owned.forEach((k, i) => {
    const cx = px2 + 14 + i * 16;
    ctx.fillStyle = k === p.weapon ? WEAPONS[k].color : 'rgba(255,255,255,0.2)';
    ctx.fillRect(cx, py2 - 12, 11, 5);
  });
  if (owned.length > 1) {
    ctx.fillStyle = COLORS.uiDim;
    ctx.font = `600 9px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText('Q/E SWAP', px2 + pw - 14, py2 - 6);
  }

  // dash cooldown
  const dReady = 1 - clamp(p.dashCd / (1.25 * p.stats.dashCdMul), 0, 1);
  const dx = px2 - 34, dy = py2 + ph - 26;
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(dx, dy, 15, 0, TAU); ctx.stroke();
  ctx.strokeStyle = dReady >= 1 ? '#7fd8ff' : 'rgba(127,216,255,0.5)';
  ctx.beginPath(); ctx.arc(dx, dy, 15, -Math.PI / 2, -Math.PI / 2 + TAU * dReady); ctx.stroke();
  ctx.fillStyle = dReady >= 1 ? '#7fd8ff' : COLORS.uiDim;
  ctx.font = `800 10px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('DASH', dx, dy + 3);

  // ---------------- minimap ----------------
  drawMinimap(ctx, W, H);

  ctx.restore();
}

function drawMinimap(ctx, W, H) {
  const mw = Math.min(190, Math.max(120, W * 0.16));
  const mh = mw * (world.h / world.w);
  const x = W - mw - 18, y = 34;
  const sx = mw / world.w, sy = mh / world.h;

  ctx.fillStyle = 'rgba(6,9,12,0.7)';
  roundRect(ctx, x - 6, y - 6, mw + 12, mh + 12, 6).fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  roundRect(ctx, x - 6.5, y - 6.5, mw + 13, mh + 13, 6).stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(x, y, mw, mh);

  ctx.fillStyle = 'rgba(160,180,200,0.3)';
  for (const o of world.obstacles) {
    if (o.dead || o.kind === 'wall') continue;
    ctx.fillRect(x + o.x * sx, y + o.y * sy, Math.max(1.5, o.w * sx), Math.max(1.5, o.h * sy));
  }
  // camera view
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.strokeRect(x + cam.x * sx, y + cam.y * sy, cam.w * sx, cam.h * sy);

  for (const it of G.pickups) {
    ctx.fillStyle = it.kind === 'medkit' ? COLORS.hp : it.kind === 'ammo' ? COLORS.accent2 : COLORS.xp;
    ctx.fillRect(x + it.x * sx - 1, y + it.y * sy - 1, 2.5, 2.5);
  }
  for (const z of G.zombies) {
    if (z.dead) continue;
    ctx.fillStyle = z.buff > 1 ? COLORS.accent2 : '#ff5a5a';
    const r = z.type === 'boss' ? 3.5 : 1.8;
    ctx.fillRect(x + z.x * sx - r / 2, y + z.y * sy - r / 2, r, r);
  }
  const p = G.player;
  if (p) {
    ctx.fillStyle = '#eaf6ff';
    ctx.beginPath(); ctx.arc(x + p.x * sx, y + p.y * sy, 2.8, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(234,246,255,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + p.x * sx, y + p.y * sy);
    ctx.lineTo(x + p.x * sx + Math.cos(p.aim) * 7, y + p.y * sy + Math.sin(p.aim) * 7);
    ctx.stroke();
  }
}
