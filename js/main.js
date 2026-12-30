// Boot + main loop + game-state machine.

import { G } from './state.js';
import { STEP, VIEW3D } from './const.js';
import { Grid, clamp, normAngle } from './utils.js';
import { buildWorld, world } from './world.js';
import { cam, camOffset, setViewport, followCamera, shake } from './camera.js';
import { clampPitch, invalidateObstacleCache } from './combat3d.js';
import { Input } from './input.js';
import { audio } from './audio.js';
import { spawnPlayer, updatePlayer } from './player.js';
import { updateZombies, updateZombieBullets, spawnZombie } from './zombies.js';
import { updateBullets } from './bullets.js';
import { updatePickups, spawnPickup } from './pickups.js';
import { updateFx, decal } from './fx.js';
import { updateTimers, xpForLevel } from './harm.js';
import { updateWaves, startWave, resetWaves } from './waves.js';
import { rollChoices, applyUpgrade } from './upgrades.js';
import { render, drawHudOverlay, setTouchInput } from './render.js';
import {
  initUI, showMenu, hideMenu, showPause, showGameOver, showCards, hideCards,
  banner, tickUI, setMuteIcon, toast, setIntermissionLabel, hideBanner,
} from './ui.js';

const KEY = 'dz-best-v1';

/**
 * The module auto-boots on import (see the bottom of this file), so a second boot() call — from
 * a test harness, a hot reload, or an embedder — must return the same instance. Without this the
 * page would run two fixed-timestep loops and allocate a second WebGL context.
 */
let instance = null;

export function boot(canvas) {
  if (instance && (!canvas || instance.canvas === canvas)) return instance;
  const ctx = canvas.getContext('2d', { alpha: false });
  const input = new Input(canvas);

  // ---- 3D / 2D view management -------------------------------------------------
  // three.js is ~690 KB of vendored ES module. It is imported lazily so the top-down mode
  // never pays for it, and so a machine without WebGL simply keeps the canvas renderer
  // instead of failing at boot.
  let r3d = null;
  let gl3d = null;              // the WebGL canvas
  const canGL = typeof document !== 'undefined';
  let viewFailed = false;
  // Start in the mode that is guaranteed to work; 3D is only adopted once it has actually
  // initialised. Otherwise the simulation would run a few frames believing it is first-person
  // with no renderer and no pointer lock behind it.
  G.view = '2d';
  G.look = { yaw: 0, pitch: 0, dx: 0, dy: 0 };

  const viewBtn = document.getElementById('view-btn');
  const reticle = document.getElementById('reticle');
  let reticleT = 0;
  const pulseReticle = () => {
    if (!reticle) return;
    reticle.classList.add('hit');
    clearTimeout(reticleT);
    reticleT = setTimeout(() => reticle.classList.remove('hit'), 130);
  };
  // shoot3d reports a headshot through this hook, which keeps the combat maths free of the DOM
  G.onEvent = (type) => { if (type === 'headshot') pulseReticle(); };
  const hudCanvas = document.getElementById('hud');
  const hudCtx = hudCanvas && hudCanvas.getContext ? hudCanvas.getContext('2d') : null;

  // Pointer lock is a bonus, not a precondition. Losing it used to pause the run, which turned a
  // browser refusal (or one press of Escape) into a trap: the game resumed without the cursor,
  // and the only way to ask for it again was the view toggle. Now the hint just reappears —
  // looking and firing keep working through the drag path in input.js, and the next click or
  // keypress recaptures the pointer automatically.
  input.onLockChange = (locked) => {
    document.body.classList.toggle('locked', locked);
    if (reticle) reticle.classList.toggle('unlocked', !locked);
    const hint = document.getElementById('lock-hint');
    if (hint) hint.classList.toggle('show', !locked && G.view === '3d' && G.mode === 'playing' && !input.touch);
  };

  function readPref(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  }
  function writePref(key, value) {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  }

  function applyViewClass() {
    const on = G.view === '3d' && !viewFailed;
    document.body.classList.toggle('view-3d', on);
    document.body.classList.toggle('paused', G.mode === 'paused');
    if (viewBtn) {
      viewBtn.textContent = on ? '2D' : '3D';
      viewBtn.title = on ? 'Switch to top-down (V)' : viewFailed ? 'WebGL unavailable on this device' : 'Switch to first-person (V)';
      viewBtn.disabled = !on && viewFailed;
    }
    if (reticle) reticle.classList.toggle('hide', !on || G.mode !== 'playing');
  }

  // enable3D must be safe to call from several places at once (boot reads the stored preference
  // and setView can run in the same tick). Without the in-flight guard each caller awaited the
  // import independently and built its own WebGLRenderer, leaking a GL context per duplicate.
  let enabling = null;
  function enable3D() {
    if (r3d && r3d.R3 && r3d.R3.ok) return Promise.resolve(true);
    // a disposed renderer (tab context lost, or an explicit teardown) must not be treated as live
    r3d = null;
    if (viewFailed || !canGL) return Promise.resolve(false);
    if (enabling) return enabling;
    enabling = _enable3D().finally(() => { enabling = null; });
    return enabling;
  }

  async function _enable3D() {
    try {
      const mod = await import('./render3d.js');
      if (!mod.webglAvailable()) { viewFailed = true; return false; }
      if (!gl3d) {
        gl3d = document.getElementById('gl');
        if (!gl3d) { viewFailed = true; return false; }
      }
      sizeGL();
      if (!mod.init(gl3d)) { viewFailed = true; return false; }
      r3d = mod;
      rebuildArena();
      input.setSurface(gl3d);
      return true;
    } catch (e) {
      console.warn('3D unavailable, staying in top-down mode:', e && e.message);
      viewFailed = true;
      return false;
    }
  }

  function sizeGL() {
    const d = clamp(window.devicePixelRatio || 1, 1, 2);
    // deliberately NOT sizing gl3d here: renderer.setSize() owns that canvas' drawing buffer, and
    // resizing the element behind three.js would leave its viewport cached at the old dimensions.
    // render3d.resize() runs right after this in resize().
    // the HUD overlay shares the display-buffer resolution so text stays crisp
    if (hudCanvas) {
      hudCanvas.width = Math.round(cssW * d);
      hudCanvas.height = Math.round(cssH * d);
      if (hudCtx) hudCtx.setTransform(d, 0, 0, d, 0, 0);
    }
  }

  function rebuildArena() {
    if (!r3d || !r3d.R3.arena) return;
    r3d.R3.scene.remove(r3d.R3.arena.group);
    r3d.R3.arena = r3d.buildArena(r3d.R3.scene, world.obstacles, { w: world.w, h: world.h });
  }

  function setView(next) {
    if (next === G.view) return;
    if (next === '3d') {
      enable3D().then((ok) => {
        if (!ok) { toast('3D not available here'); G.view = '2d'; applyViewClass(); return; }
        G.view = '3d';
        input.threeD = true;
        input.wantLock = G.mode === 'playing' && !input.touch;
        writePref('dz-view', '3d');
        applyViewClass();
        resize();
        if (!input.touch && G.mode === 'playing') input.requestLock();
        toast('first-person');
      });
      return;
    }
    G.view = '2d';
    input.threeD = false;
    input.wantLock = false;
    input.exitLock();
    input.setSurface(canvas);
    writePref('dz-view', '2d');
    applyViewClass();
    resize();
    toast('top-down');
  }
  setTouchInput(input);
  G.grid = new Grid(96);
  G.best = readBest();

  buildWorld();
  seedMenuScene();

  let cssW = 0, cssH = 0, dpr = 1;

  function resize() {
    dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    cssW = Math.max(320, canvas.clientWidth || window.innerWidth);
    cssH = Math.max(240, canvas.clientHeight || window.innerHeight);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    setViewport(cssW, cssH);
    input.view.w = cssW;
    input.view.h = cssH;
    sizeGL();
    if (r3d) r3d.resize();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  resize();

  globalThis.__dzBanner = (m, sub, cls, ms) => banner(m, sub, cls, ms);
  initUI({
    onStart: () => { audio.resume(); blurActive(); startRun(); },
    onResume: () => togglePause(),
    onPauseToggle: () => togglePause(),
    onQuit: () => { hidePauseToMenu(); },
    onPick: (id) => pickUpgrade(id),
    onMute: () => {
      audio.resume();
      const m = !audio.muted;
      audio.setMuted(m);
      setMuteIcon(m);
      toast(m ? 'sound off' : 'sound on');
    },
  });
  try { setMuted(localStorage.getItem('dz-muted') === '1'); } catch { /* ignore */ }
  showMenu();
  input.threeD = false;
  if (readPref('dz-view', '3d') === '3d') {
    enable3D().then((ok) => {
      if (ok) { G.view = '3d'; input.threeD = true; }
      applyViewClass();
      resize();
      // three.js loads asynchronously, so a player who was already in the middle of a run has no
      // idea that first-person only just came up — ask for the cursor as soon as it is legal
      if (ok && G.mode === 'playing' && !input.touch) { input.wantLock = true; input.requestLock(); }
    });
  }
  applyViewClass();
  if (viewBtn) viewBtn.addEventListener('click', () => { audio.resume(); setView(G.view === '3d' ? '2d' : '3d'); });

  // ------------------------------------------------------------- key handling
  window.addEventListener('keydown', (e) => {
    audio.resume();
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (G.mode === 'playing' || G.mode === 'paused') togglePause();
    }
    if (e.code === 'KeyV') {
      setView(G.view === '3d' ? '2d' : '3d');
    }
    if (e.code === 'KeyM') {
      const m = !audio.muted;
      audio.setMuted(m);
      setMuteIcon(m);
    }
    if (G.mode === 'levelup' && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
      const idx = Number(e.code.slice(-1)) - 1;
      const card = document.querySelectorAll('#card-wrap .card')[idx];
      if (card) pickUpgrade(card.dataset.id);
    }
    if ((e.code === 'Enter' || e.code === 'Space') && (G.mode === 'menu' || G.mode === 'gameover')) {
      blurActive();
      startRun();
    }
  });
  canvas.addEventListener('pointerdown', () => audio.resume());
  window.addEventListener('blur', () => { if (G.mode === 'playing') togglePause(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && G.mode === 'playing') togglePause();
  });

  // ---------------------------------------------------------------- run flow
  function startRun() {
    buildWorld();
    invalidateObstacleCache();
    rebuildArena();
    G.look.yaw = G.player ? G.player.aim : 0;
    G.look.pitch = 0;
    const p = spawnPlayer();
    const over = typeof document !== 'undefined' ? document.getElementById('over') : null;
    if (over) over.classList.remove('show');
    G.zombies.length = 0;
    G.bullets.length = 0;
    G.zbullets.length = 0;
    G.pickups.length = 0;
    G.particles.length = 0;
    G.decals.length = 0;
    G.corpses.length = 0;
    G.dmgTexts.length = 0;
    G.tracers.length = 0;
    G.timers.length = 0;
    resetWaves();
    G.score = 0; G.kills = 0; G.streak = 0; G.streakTimer = 0; G.runTime = 0;
    G.flash = 0; G.timeScale = 1; G.deathT = 0; G.levelUpChoices = null;
    G.headshots = 0;
    G.mode = 'playing';
    hideMenu(); hideCards(); showPause(false);
    startWave(1);
    // a little starting loot so the first wave has cover and options
    dropStarterLoot();
    audio.intensity = 1;
    // still inside the click that started the run: the only moment the browser is guaranteed to
    // hand over the mouse, so first-person is controllable on the very first frame
    if (G.view === '3d' && !input.touch) { input.wantLock = true; input.requestLock(); }
  }

  function dropStarterLoot() {
    const p = G.player;
    const kinds = ['weapon', 'medkit', 'ammo', 'ammo', 'medkit'];
    for (let i = 0; i < kinds.length; i++) {
      const a = (i / kinds.length) * Math.PI * 2 + 0.4;
      spawnPickup(kinds[i], p.x + Math.cos(a) * 165, p.y + Math.sin(a) * 165);
    }
  }

  function togglePause() {
    if (G.mode === 'playing') { G.mode = 'paused'; showPause(true); audio.ui(false); }
    else if (G.mode === 'paused') {
      G.mode = 'playing'; showPause(false); audio.ui(true);
      if (G.view === '3d' && !input.touch) { input.wantLock = true; input.requestLock(); }
    }
  }

  function hidePauseToMenu() {
    input.exitLock();
    showPause(false);
    hideCards();
    audio.stopMusic();
    G.mode = 'menu';
    G.timeScale = 1;
    G.deathT = 0;
    seedMenuScene();
    showMenu();
  }

  function pickUpgrade(id) {
    if (G.mode !== 'levelup') return;
    applyUpgrade(id);
    audio.levelup();
    const p = G.player;
    p.pendingLevels--;
    if (p.pendingLevels > 0) {
      showCards(rollChoices(3));
    } else {
      hideCards();
      G.levelUpChoices = null;
      if (G.mode === 'levelup') {
        G.mode = 'playing';
        if (G.view === '3d' && !input.touch) { input.wantLock = true; input.requestLock(); }
      }
    }
  }

  function setMuted(m) { audio.setMuted(m); setMuteIcon(m); }

  function openLevelUp() {
    input.exitLock();
    G.mode = 'levelup';
    const choices = rollChoices(3);
    G.levelUpChoices = choices.map((c) => c.id);
    if (!choices.length) { G.mode = 'playing'; G.player.pendingLevels = 0; return; }
    showCards(choices);
    audio.levelup();
    shake(4);
  }

  function gameOver() {
    input.exitLock();
    hideCards();
    audio.stopMusic();
    const p = G.player;
    const newBest = G.score > G.best;
    if (newBest) { G.best = G.score; writeBest(G.best); }
    G.mode = 'gameover';
    audio.gameOver();
    showGameOver({
      score: G.score, wave: G.wave, kills: G.kills, time: G.runTime,
      best: G.best, newBest, level: p.level, weapon: p.weapon,
    });
  }

  // ------------------------------------------------------------- menu scene
  function seedMenuScene() {
    const p = spawnPlayer();
    p.invuln = Infinity;
    p.maxHp = 1e9; p.hp = 1e9;
    G.zombies.length = 0;
    G.pickups.length = 0;
    G.bullets.length = 0;
    G.decals.length = 0;
    G.corpses.length = 0;
    for (let i = 0; i < 26; i++) {
      const z = spawnZombie(i % 7 === 0 ? 'runner' : i % 11 === 0 ? 'brute' : 'walker', { buff: 1 });
      if (z) z.target = { x: world.w / 2, y: world.h / 2 };
    }
    for (let i = 0; i < 40; i++) {
      decal(world.w / 2 + (Math.random() - 0.5) * 900, world.h / 2 + (Math.random() - 0.5) * 620,
        20 + Math.random() * 22, '#5c0d10', 0.4);
    }
    G.wave = 0;
    G.kills = 0;
    G.score = 0;
    G.runTime = 0;
  }

  // ------------------------------------------------------------------- step
  function step(dt) {
    G.time += dt;
    tickUI(dt);

    if (G.mode === 'menu') {
      menuStep(dt);
      return;
    }
    if (G.mode === 'paused') return;

    const scale = G.timeScale;
    const sdt = dt * scale;
    const p = G.player;
    if (!p) return;

    G.runTime += sdt;
    p.xpNeed = xpForLevel(p.level);

    if (G.mode === 'levelup') {
      // world frozen behind the cards, fx still settle
      updateFx(sdt * 0.25);
      followCamera(p, sdt);
      return;
    }

    // menu-style ghost aim is replaced by real input
    updatePlayer(p, sdt, input);
    updateWaves(sdt);
    updateZombies(sdt);
    updateBullets(sdt);
    updateZombieBullets(sdt);
    updatePickups(sdt);
    updateTimers(sdt);
    updateFx(sdt);

    G.streakTimer -= sdt;
    if (G.streakTimer <= 0 && G.streak > 0) G.streak = 0;
    G.flash = Math.max(0, G.flash - dt * 2.6);

    // chem trail slow aura
    if (p.stats.slowAura > 0) {
      const r = 190 + p.stats.slowAura * 20;
      for (const z of G.zombies) {
        const dx = z.x - p.x, dy = z.y - p.y;
        if (dx * dx + dy * dy < r * r) z.slow = 0.2;
      }
    }

    // music intensity
    audio.intensity = Math.min(10, G.wave * 0.6 + G.zombies.length * 0.06);
    audio.tickMusic(dt);

    // intermission label
    if (!G.waveActive && G.mode === 'playing') {
      setIntermissionLabel(`NEXT WAVE IN ${Math.max(1, Math.ceil(G.intermission))}`);
    } else {
      setIntermissionLabel('');
    }

    if (p.pendingLevels > 0 && G.mode === 'playing' && !p.dead) openLevelUp();

    if (p.dead) {
      G.deathT = (G.deathT || 0) + dt;
      G.timeScale = Math.max(0.22, 1 - G.deathT * 1.6);
      if (G.deathT > 1.1 && G.mode === 'playing') {
        G.timeScale = 1;
        gameOver();
      }
    }

    followCamera(p, dt);
    camOffset.x = cam.x;
    camOffset.y = cam.y;
  }

  function menuStep(dt) {
    const p = G.player;
    // wander the "survivor" around the arena; the horde chases him
    p.invuln = Infinity;
    const t = G.time * 0.35;
    p.x = world.w / 2 + Math.cos(t) * 300;
    p.y = world.h / 2 + Math.sin(t * 1.3) * 190;
    p.aim = Math.atan2(Math.cos(t * 1.3) * 190, -Math.sin(t) * 300);
    p.walk += dt * 6;
    G.grid.clear();
    updateZombies(dt);
    updateFx(dt);
    audio.tickMusic(dt * 0.6);
    followCamera(p, dt);
    if (G.zombies.length < 22 && Math.random() < dt * 3) spawnZombie('walker');
  }

  // ------------------------------------------------------------------- loop
  let last = performance.now();
  let acc = 0;
  let raf = 0;
  let fps = 60;
  let lastMode = '';
  let playerRef = null;

  function frame(ts) {
    raf = requestAnimationFrame(frame);
    playerRef = G.player;
    let dt = (ts - last) / 1000;
    last = ts;
    if (dt > 0.25) dt = 0.25;
    fps = fps * 0.92 + (1 / Math.max(dt, 0.0001)) * 0.08;
    G.stats = { fps: Math.round(fps), z: G.zombies.length, b: G.bullets.length + G.zbullets.length };
    acc += dt;
    let guard = 0;
    while (acc >= STEP && guard++ < 5) {
      step(STEP);
      acc -= STEP;
    }
    // mouse-look is sampled once per frame (not per fixed step) so the accumulated deltas are
    // never split or dropped across substeps
    const in3d = G.view === '3d' && !!r3d;
    // the gesture listeners in input.js may only grab the cursor while a run is actually playable:
    // never over the menu, the pause screen or the upgrade cards, where the pointer is needed
    input.wantLock = in3d && G.mode === 'playing' && !input.touch;
    if (in3d && G.mode === 'playing') {
      const l = input.takeLook(VIEW3D.lookSens, VIEW3D.touchLookSens);
      // yaw increases from +x toward +z, and the camera maps that to a right-hand turn
      // (viewDir(yaw) + epsilon turns toward forward x up), so a mouse move to the RIGHT must
      // ADD to yaw. It used to subtract, which made every horizontal turn mirrored.
      // Pitch is the opposite case: viewDir uses +sin(pitch) for world up and the camera rotation
      // uses +rotation.x, so a mouse move DOWN (dy > 0) must SUBTRACT to look down. That one was
      // already correct and must not be flipped along with yaw.
      G.look.yaw = normAngle(G.look.yaw + l.dx);
      G.look.pitch = clampPitch(G.look.pitch - l.dy, VIEW3D.pitchLimit);
      G.look.dx = l.dx; G.look.dy = l.dy;
      if (playerRef) playerRef.aim = G.look.yaw;
    }
    if (in3d) {
      // the 2D camera keeps running: the minimap and the hit-direction arrow read from it
      followCamera(G.player, dt);
      camOffset.x = cam.x;
      camOffset.y = cam.y;
      r3d.renderFrame(dt, G.look);
      if (hudCtx) drawHudOverlay(hudCtx, cssW, cssH, dt);
      if (G.mode !== lastMode) applyViewClass();
    } else {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      render(ctx, cssW, cssH, dt);
      if (G.mode !== lastMode) applyViewClass();
    }
    lastMode = G.mode;
    input.endFrame();
  }

  raf = requestAnimationFrame(frame);

  const api = {
    step, render: () => render(ctx, cssW, cssH), startRun, input, G, resize,
    get r3d() { return r3d; },
    get viewFailed() { return viewFailed; },
    setView,
    // handy for debugging from the console (and driven by test/smoke.mjs)
    pick: pickUpgrade, pause: togglePause, openLevelUp, gameOver, menu: hidePauseToMenu,
    spawn: spawnZombie,
    get size() { return { cssW, cssH, dpr }; },
    canvas,
    destroy() {
      cancelAnimationFrame(raf);
      if (r3d) r3d.dispose();
      r3d = null;
      instance = null;
    },
  };
  window.__dz = api;
  instance = api;
  return api;
}

function blurActive() {
  const a = document.activeElement;
  if (a && typeof a.blur === 'function') a.blur();
}

function readBest() {
  try { return parseInt(localStorage.getItem(KEY) || '0', 10) || 0; } catch { return 0; }
}
function writeBest(v) {
  try { localStorage.setItem(KEY, String(v)); } catch { /* ignore */ }
}

if (typeof document !== 'undefined') {
  const c = document.getElementById('game');
  if (c) boot(c);
}

export { hideBanner };
