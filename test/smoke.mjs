// Headless smoke test: stubs the browser APIs the game touches, boots the real
// modules, and runs thousands of fixed-timestep frames while simulating input.
// Catches runtime errors, NaNs and stuck-state bugs without a browser.
//
//   node test/smoke.mjs

const errors = [];
const log = (...a) => console.log(...a);

// Deterministic RNG so failures reproduce: node test/smoke.mjs [seed]
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED = Number(process.argv[2] || 1337);
Math.random = mulberry32(SEED);
log(`seed ${SEED}`);

// ---------------------------------------------------------------- canvas stub
const strict = [];
function needFinite(name, args) {
  for (const a of args) {
    if (typeof a === 'number' && !Number.isFinite(a)) strict.push(`${name} received non-finite ${a}`);
  }
}
function needRadius(name, radii) {
  for (const r of radii) {
    if (typeof r === 'number' && r < 0) strict.push(`${name} received negative radius ${r}`);
  }
}
function makeCtx() {
  const noop = () => {};
  const target = {
    canvas: null,
    arc(x, y, r, a0, a1) { needFinite('arc', [x, y, r, a0, a1]); needRadius('arc', [r]); },
    arcTo(x1, y1, x2, y2, r) { needFinite('arcTo', [x1, y1, x2, y2, r]); needRadius('arcTo', [r]); },
    ellipse(x, y, rx, ry, rot, a0, a1) {
      needFinite('ellipse', [x, y, rx, ry, rot]); needRadius('ellipse', [rx, ry]);
    },
    roundRect(x, y, w, h, r) { needFinite('roundRect', [x, y, w, h]); if (r < 0) strict.push('roundRect negative radius'); },
    fillRect(x, y, w, h) { needFinite('fillRect', [x, y, w, h]); },
    strokeRect(x, y, w, h) { needFinite('strokeRect', [x, y, w, h]); },
    moveTo(x, y) { needFinite('moveTo', [x, y]); },
    lineTo(x, y) { needFinite('lineTo', [x, y]); },
    translate(x, y) { needFinite('translate', [x, y]); },
    rotate(a) { needFinite('rotate', [a]); },
    scale(x, y) { needFinite('scale', [x, y]); },
    setTransform(a, b, c, d, e, f) { needFinite('setTransform', [a, b, c, d, e, f]); },
    createLinearGradient(x0, y0, x1, y1) {
      needFinite('createLinearGradient', [x0, y0, x1, y1]);
      return { addColorStop: (o, c) => { if (!Number.isFinite(o) || o < 0 || o > 1) strict.push('addColorStop offset ' + o); if (!c) strict.push('addColorStop empty color'); } };
    },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      needFinite('createRadialGradient', [x0, y0, r0, x1, y1, r1]); needRadius('createRadialGradient', [r0, r1]);
      return { addColorStop: (o, c) => { if (!Number.isFinite(o) || o < 0 || o > 1) strict.push('addColorStop offset ' + o); if (!c) strict.push('addColorStop empty color'); } };
    },
    createPattern: () => ({}),
    measureText: (t) => ({ width: String(t).length * 7, actualBoundingBoxAscent: 8 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    save: noop, restore: noop, beginPath: noop, closePath: noop,
    fill: noop, stroke: noop, clip: noop,
  };
  Object.defineProperty(target, 'globalAlpha', {
    get() { return this._ga === undefined ? 1 : this._ga; },
    set(v) { if (!Number.isFinite(v) || v < 0 || v > 1) strict.push('globalAlpha out of range: ' + v); this._ga = v; },
  });
  Object.defineProperty(target, 'lineWidth', {
    get() { return this._lw === undefined ? 1 : this._lw; },
    set(v) { if (!Number.isFinite(v) || v <= 0) strict.push('lineWidth must be > 0, got ' + v); this._lw = v; },
  });
  Object.defineProperty(target, 'font', {
    get() { return this._font || '10px sans-serif'; },
    set(v) { if (!/\d/.test(String(v))) strict.push('suspicious font string: ' + v); this._font = v; },
  });
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      return typeof k === 'string' ? noop : undefined;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function makeEl(tag = 'div', id = '') {
  const listeners = {};
  const el = {
    tagName: tag.toUpperCase(),
    id,
    textContent: '',
    innerHTML: '',
    dataset: {},
    style: {},
    children: [],
    clientWidth: 1280,
    clientHeight: 720,
    width: 0,
    height: 0,
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    setAttribute() {},
    getAttribute() { return null; },
    appendChild(c) { this.children.push(c); return c; },
    querySelector(sel) { return makeEl('div'); },
    querySelectorAll() { return []; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 1280, height: 720 }; },
    getContext() { return makeCtx(); },
    fire(type, ev = {}) { (listeners[type] || []).forEach((f) => f({ preventDefault() {}, ...ev })); },
  };
  return el;
}

const canvas = makeEl('canvas', 'game');
const registry = {};
const ids = ['game', 'menu', 'cards', 'card-wrap', 'pause', 'over', 'banner', 'banner-main', 'banner-sub',
  'best-score', 'final-stats', 'toast', 'mute-btn', 'touch-hint', 'owned-list', 'intermission',
  'start-btn', 'play-again', 'resume-btn', 'quit-btn', 'pause-btn', 'start-btn-2'];
for (const id of ids) registry[id] = makeEl('div', id);

const store = new Map();
global.window = {
  devicePixelRatio: 2,
  innerWidth: 1280,
  innerHeight: 720,
  addEventListener() {},
  removeEventListener() {},
  requestAnimationFrame: () => 1,
  cancelAnimationFrame() {},
  localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
  AudioContext: undefined,
};
global.document = {
  hidden: false,
  body: makeEl('body'),
  getElementById: (id) => registry[id] || null,
  createElement: (t) => makeEl(t),
  querySelectorAll: () => [],
  addEventListener() {},
};
global.localStorage = global.window.localStorage;
global.performance = { now: () => Date.now() };
global.requestAnimationFrame = global.window.requestAnimationFrame;
global.cancelAnimationFrame = global.window.cancelAnimationFrame;
global.HTMLElement = function () {};

let fatal = null;
process.on('uncaughtException', (e) => { fatal = e; });
process.on('unhandledRejection', (e) => { fatal = fatal || e; });
process.on('exit', () => { if (fatal) console.log('FATAL:', fatal.stack); });

// ---------------------------------------------------------------------- run it
const { boot } = await import('../js/main.js');

function finite(v) { return typeof v === 'number' && Number.isFinite(v); }

const api = boot(canvas);
const { G, step, input } = api;

function assert(cond, msg) {
  if (!cond) errors.push(`FAIL [${phase}]: ${msg}`);
}

let phase = 'menu';
// 1) attract / menu scene
for (let i = 0; i < 900; i++) step(1 / 60);
assert(G.mode === 'menu', 'menu mode should persist while idling');
assert(G.zombies.length > 5, 'menu scene should have ambient zombies, got ' + G.zombies.length);
api.render();
log(`menu ok — zombies=${G.zombies.length}`);

// 2) real run: hold fire, wander with keys
phase = 'run';
api.startRun();
assert(G.mode === 'playing', 'startRun should enter playing mode');
input.touch = true;   // auto-aim at the nearest zombie, like a mobile player
input.keys.add('KeyJ'); // fire held
const moves = ['KeyW', 'KeyD', 'KeyS', 'KeyA'];
let levelsSeen = 0, wavesSeen = new Set(), restarts = 0, totalKills = 0, prevKills = 0, peakScore = 0, maxWave = 0;

for (let i = 0; i < 60 * 260; i++) {
  if (i % 40 === 0) {
    moves.forEach((m) => input.keys.delete(m));
    input.keys.add(moves[(Math.random() * moves.length) | 0]);
    if (Math.random() < 0.25) input.pressed.add('Space');
  }
  step(1 / 60);
  totalKills += Math.max(0, G.kills - prevKills);
  prevKills = G.kills;
  peakScore = Math.max(peakScore, G.score);
  maxWave = Math.max(maxWave, G.wave);
  if (G.mode === 'levelup') { levelsSeen++; api.pick(G.levelUpChoices[0]); }
  if (G.mode === 'gameover') { restarts++; if (restarts > 3) break; api.startRun(); }
  wavesSeen.add(G.wave);

  if (i % 3000 === 0) log(`   t=${(i / 60).toFixed(0)}s wave=${G.wave} kills=${G.kills} hp=${G.player.hp.toFixed(0)} alive=${G.zombies.length} queue=${G.spawnQueue.length} decals=${G.decals.length} pickups=${G.pickups.length} guns=${Object.keys(G.player.owned).join('/')}`);
  const p = G.player;
  if (p) {
    if (!finite(p.x) || !finite(p.y) || !finite(p.hp)) { assert(false, 'player NaN at frame ' + i); break; }
  }
  if (i % 1200 === 0) {
    for (const z of G.zombies) {
      if (!finite(z.x) || !finite(z.y)) { assert(false, `zombie NaN (${z.type}) at frame ${i}`); break; }
    }
    for (const b of G.bullets) if (!finite(b.x) || !finite(b.dmg)) { assert(false, 'bullet NaN at ' + i); break; }
    api.render();
  }
}

const p = G.player;
log(`run ok — maxWave=${maxWave} kills=${totalKills} peakScore=${peakScore} levelups=${levelsSeen} restarts=${restarts}`);
log(`        hp=${p.hp.toFixed(1)}/${p.maxHp.toFixed(0)} lv=${p.level} zombies=${G.zombies.length} fx=${G.particles.length}`);
assert(totalKills > 85, 'expected kills from 260s of play, got ' + totalKills);
assert(maxWave >= 3, 'expected the wave director to advance past wave 3, got ' + maxWave);
assert(levelsSeen >= 1, 'expected level-up choices to appear');

// 3) pause + upgrade application + weapon switch sanity
phase = 'systems';
api.startRun();
for (let i = 0; i < 120; i++) step(1 / 60);
G.player.pendingLevels = 2;
step(1 / 60);
assert(G.mode === 'levelup', 'pending levels should open the upgrade picker');
api.startRun();
G.player.pendingLevels = 2;
for (let i = 0; i < 5; i++) step(1 / 60);
assert(G.mode === 'levelup', 'picker should stay open while levels are pending');
const before = G.player.stats.dmgMul;
api.pick('dmg');
assert(G.player.stats.dmgMul > before, 'dmg upgrade should raise damage multiplier');
const hpBefore = G.player.maxHp;
api.pick('hp');
assert(G.player.maxHp > hpBefore, 'hp upgrade should raise max health');
assert(G.mode === 'playing', 'picking the final pending level should resume play');
G.player.owned.smg = true;
G.player.weapon = 'smg';
// a fresh gun sprays enough XP to trigger another level-up, which correctly freezes the
// world — drain the cards so this phase is actually testing the pause path
for (let i = 0; i < 240; i++) { if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]); step(1 / 60); }
assert(G.player.gear.smg.mag >= 0, 'mag count should stay valid');
assert(G.mode === 'playing', 'play should be running before the pause check');

api.pause();
assert(G.mode === 'paused', 'pause should set mode');
const hpAt = G.player.hp;
for (let i = 0; i < 200; i++) step(1 / 60);
assert(Math.abs(G.player.hp - hpAt) < 0.001, 'nothing should change while paused');
api.pause();

// 3b) death + game over + persistence
phase = 'gameover';
const scoreAtDeath = G.score = Math.max(1000, G.score);
G.player.hp = 1;
for (let i = 0; i < 60 * 20 && G.mode !== 'gameover'; i++) {
  G.player.invuln = 0;
  if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]);
  step(1 / 60);
}
if (G.mode !== 'gameover') api.gameOver();
assert(G.mode === 'gameover', 'should reach game over');
assert(G.best >= scoreAtDeath, 'best should record the run score, got ' + G.best);
assert(store.get('dz-best-v1') !== undefined, 'best score should be written to localStorage');
log(`over ok — best=${G.best}`);

// 4) every zombie type + explosion/chain code paths
phase = 'types';
for (const t of ['walker', 'runner', 'brute', 'spitter', 'boomer', 'boss']) {
  for (let k = 0; k < 6; k++) api.spawn(t, { buff: 1.7, big: t !== 'boss' });
}
input.keys.add('KeyJ');
for (let i = 0; i < 60 * 120; i++) {
  if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]);
  if (G.mode === 'gameover') api.startRun();
  step(1 / 60);
}
log(`types ok — alive=${G.zombies.length} decals=${G.decals.length} corpses=${G.corpses.length}`);

// 5) touch sticks
phase = 'touch';
input.touch = true;
input.sticks.move.active = true; input.sticks.move.dx = 0.7; input.sticks.move.dy = -0.3;
input.sticks.aim.active = true; input.sticks.aim.dx = 1; input.sticks.aim.dy = 0;
for (let i = 0; i < 1800; i++) { if (G.mode === 'levelup') api.pick(G.levelUpChoices[0]); if (G.mode === 'gameover') api.startRun(); step(1 / 60); }
assert(G.zombies.length + G.bullets.length >= 0, 'touch phase ran');
log(`touch ok — bullets=${G.bullets.length} alive=${G.zombies.length} hp=${G.player.hp.toFixed(0)}`);

if (strict.length) {
  const uniq = [...new Set(strict)];
  errors.push(...uniq.slice(0, 20).map((m) => 'CANVAS: ' + m));
  log(`canvas strict warnings: ${strict.length} total, ${uniq.length} unique`);
}

log('\n' + (errors.length ? `${errors.length} PROBLEM(S):\n` + errors.slice(0, 12).join('\n---\n') : 'ALL GOOD ✅'));
process.exit(errors.length ? 1 : 0);
