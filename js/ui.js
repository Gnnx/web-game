// DOM overlays: menu, upgrade picker, pause, game over, banners, touch hints.

import { G } from './state.js';
import { fmtTime } from './utils.js';
import { RARITY, UPGRADES } from './upgrades.js';

let els = {};
let handlers = {};
let bannerTimer = 0;

export function initUI(h) {
  handlers = h;
  const $ = (id) => document.getElementById(id);
  els = {
    menu: $('menu'),
    cards: $('cards'),
    cardWrap: $('card-wrap'),
    pause: $('pause'),
    over: $('over'),
    banner: $('banner'),
    bannerMain: $('banner-main'),
    bannerSub: $('banner-sub'),
    best: $('best-score'),
    finalStats: $('final-stats'),
    toast: $('toast'),
    mute: $('mute-btn'),
    owned: $('owned-list'),
  };

  const click = (el, fn) => el && el.addEventListener('click', (e) => {
    e.preventDefault();
    if (el && typeof el.blur === 'function') el.blur();
    fn();
  });
  click($('start-btn'), () => handlers.onStart());
  click($('play-again'), () => handlers.onStart());
  click($('resume-btn'), () => handlers.onResume && handlers.onResume());
  click($('quit-btn'), () => handlers.onQuit && handlers.onQuit());
  click($('pause-btn'), () => handlers.onPauseToggle && handlers.onPauseToggle());
  click(els.mute, () => handlers.onMute && handlers.onMute());
}

export function setMuteIcon(muted) {
  if (els.mute) els.mute.textContent = muted ? '🔇' : '🔊';
}

export function showMenu() {
  show(els.menu, true);
  show(els.cards, false);
  show(els.over, false);
  show(els.pause, false);
  if (els.best) els.best.textContent = G.best.toLocaleString();
}

export function hideMenu() { show(els.menu, false); }

export function showPause(on) {
  show(els.pause, on);
  const p = G.player;
  if (on && p && els.owned) {
    els.owned.innerHTML = Object.keys(p.upgrades)
      .map((id) => {
        const u = UPGRADES.find((x) => x.id === id);
        return `<li><span>${u ? u.icon + ' ' + u.name : id}</span><b>${p.upgrades[id]}</b></li>`;
      })
      .join('') || '<li class="dim">no upgrades yet</li>';
  }
}

export function showGameOver({ score, wave, kills, time, best, newBest, weapon, level }) {
  show(els.over, true);
  if (els.finalStats) {
    els.finalStats.innerHTML = `
      <div class="fs"><span>SCORE</span><b>${score.toLocaleString()}</b></div>
      <div class="fs"><span>WAVE</span><b>${wave}</b></div>
      <div class="fs"><span>KILLS</span><b>${kills}</b></div>
      <div class="fs"><span>LEVEL</span><b>${level}</b></div>
      <div class="fs"><span>SURVIVED</span><b>${fmtTime(time)}</b></div>
      <div class="fs"><span>BEST</span><b>${best.toLocaleString()}</b></div>
      ${newBest ? '<div class="newbest">NEW RECORD</div>' : ''}`;
  }
  const t = els.over.querySelector('.over-title');
  if (t) t.textContent = newBest ? 'RECORD RUN' : 'YOU DIED';
  if (newBest) els.over.classList.add('record');
  else els.over.classList.remove('record');
}

export function showCards(choices) {
  if (!els.cardWrap) return;
  els.cardWrap.innerHTML = '';
  choices.forEach((u, i) => {
    const tier = (G.player && G.player.upgrades[u.id]) || 0;
    const card = document.createElement('button');
    card.className = `card r-${u.rarity}`;
    card.dataset.id = u.id;
    card.innerHTML = `
      <div class="card-key">${i + 1}</div>
      <div class="card-icon">${u.icon}</div>
      <div class="card-name">${u.name}</div>
      <div class="card-desc">${u.desc}</div>
      <div class="card-foot">
        <span class="tag">${RARITY[u.rarity].label}</span>
        <span class="tier">${tier ? `LV ${tier} → ${tier + 1}` : 'LV 0 → 1'}${u.max < 99 ? ` / ${u.max}` : ''}</span>
      </div>`;
    card.addEventListener('click', (e) => {
      if (e.currentTarget && e.currentTarget.blur) e.currentTarget.blur();
      if (handlers.onPick) handlers.onPick(u.id);
    });
    els.cardWrap.appendChild(card);
  });
  show(els.cards, true);
}

export function hideCards() { show(els.cards, false); }

export function banner(main, sub = '', cls = '', ms = 1800) {
  if (!els.banner) return;
  els.bannerMain.textContent = main;
  els.bannerSub.textContent = sub;
  els.banner.className = `banner show ${cls}`;
  bannerTimer = ms / 1000;
}

export function hideBanner() {
  if (els.banner) els.banner.className = 'banner';
  bannerTimer = 0;
}

export function toast(msg) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.remove('show'), 1400);
}

export function tickUI(dt) {
  if (bannerTimer > 0) {
    bannerTimer -= dt;
    if (bannerTimer <= 0 && els.banner) els.banner.className = 'banner';
  }
}

export function setIntermissionLabel(text) {
  const el = document.getElementById('intermission');
  if (el) el.textContent = text;
}

function show(el, on) {
  if (!el) return;
  el.classList.toggle('show', on);
  el.setAttribute('aria-hidden', on ? 'false' : 'true');
}
