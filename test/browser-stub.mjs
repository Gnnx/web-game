// Shared minimal browser environment for the headless harnesses.
// The Canvas2D stub deliberately *validates* arguments the way a real
// CanvasRenderingContext2D does, so drawing bugs fail here rather than in a browser.

export const strict = [];

export function makeCtx() {
  const noop = () => {};
  const needFinite = (name, args) => {
    for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) strict.push(`${name} non-finite ${a}`);
  };
  const needRadius = (name, rs) => {
    for (const r of rs) if (typeof r === 'number' && r < 0) strict.push(`${name} negative radius ${r}`);
  };
  const gradient = () => ({
    addColorStop: (o, c) => {
      if (!Number.isFinite(o) || o < 0 || o > 1) strict.push('addColorStop offset ' + o);
      if (!c) strict.push('addColorStop empty color');
    },
  });
  const target = {
    canvas: null,
    arc(x, y, r, a0, a1) { needFinite('arc', [x, y, r, a0, a1]); needRadius('arc', [r]); },
    arcTo(x1, y1, x2, y2, r) { needFinite('arcTo', [x1, y1, x2, y2, r]); needRadius('arcTo', [r]); },
    ellipse(x, y, rx, ry, rot) { needFinite('ellipse', [x, y, rx, ry, rot]); needRadius('ellipse', [rx, ry]); },
    roundRect(x, y, w, h, r) { needFinite('roundRect', [x, y, w, h]); if (r < 0) strict.push('roundRect negative radius'); },
    fillRect(x, y, w, h) { needFinite('fillRect', [x, y, w, h]); },
    strokeRect(x, y, w, h) { needFinite('strokeRect', [x, y, w, h]); },
    moveTo(x, y) { needFinite('moveTo', [x, y]); },
    lineTo(x, y) { needFinite('lineTo', [x, y]); },
    translate(x, y) { needFinite('translate', [x, y]); },
    rotate(a) { needFinite('rotate', [a]); },
    scale(x, y) { needFinite('scale', [x, y]); },
    setTransform(...a) { needFinite('setTransform', a); },
    createLinearGradient(...a) { needFinite('createLinearGradient', a); return gradient(); },
    createRadialGradient(...a) {
      needFinite('createRadialGradient', a);
      needRadius('createRadialGradient', [a[2], a[5]]);
      return gradient();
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
    set(v) { if (!Number.isFinite(v) || v <= 0) strict.push('lineWidth must be > 0: ' + v); this._lw = v; },
  });
  Object.defineProperty(target, 'font', {
    get() { return this._font || '10px sans-serif'; },
    set(v) { if (!/\d/.test(String(v))) strict.push('suspicious font: ' + v); this._font = v; },
  });
  return new Proxy(target, {
    get(t, k) { return k in t ? t[k] : (typeof k === 'string' ? noop : undefined); },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function listenerBag() {
  const map = {};
  return {
    map,
    add(type, fn) { (map[type] ||= []).push(fn); },
    remove(type, fn) {
      const a = map[type];
      if (!a) return;
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);        // must really detach, or rebinding tests lie
    },
    emit(type, ev = {}) {
      const out = { preventDefault() {}, stopPropagation() {}, ...ev };
      (map[type] || []).slice().forEach((f) => f(out));
      return out;
    },
  };
}

export function makeEl(tag = 'div', id = '') {
  const L = listenerBag();
  const listeners = L.map;
  return {
    tagName: tag.toUpperCase(), id, textContent: '', innerHTML: '', dataset: {}, style: {},
    children: [], clientWidth: 1280, clientHeight: 720, width: 0, height: 0,
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    setAttribute() {}, getAttribute: () => null,
    appendChild(c) { this.children.push(c); return c; },
    querySelector: () => makeEl('div'), querySelectorAll: () => [],
    addEventListener: L.add,
    removeEventListener: L.remove,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    getContext: () => makeCtx(),
    requestPointerLock: () => true,
    fire: L.emit,
    dispatchEvent: (ev) => { L.emit(ev.type, ev); return true; },
  };
}

const IDS = ['game', 'hud', 'menu', 'cards', 'card-wrap', 'pause', 'over', 'banner', 'banner-main',
  'banner-sub', 'gl', 'reticle', 'lock-hint', 'best-score', 'final-stats', 'toast', 'mute-btn', 'pause-btn', 'view-btn',
  'owned-list', 'intermission', 'start-btn', 'play-again', 'resume-btn', 'quit-btn', 'fire-pad'];

/** Installs window/document/localStorage/rAF globals. Returns handles for assertions. */
export function installBrowserStub() {
  const registry = {};
  for (const id of IDS) registry[id] = makeEl('div', id);
  const store = new Map();
  const WL = listenerBag();
  global.window = {
    devicePixelRatio: 2, innerWidth: 1280, innerHeight: 720,
    addEventListener: WL.add, removeEventListener: WL.remove, dispatchEvent: (ev) => WL.emit(ev.type, ev),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) },
  };
  const DL = listenerBag();
  global.document = {
    hidden: false, pointerLockElement: null, body: makeEl('body'),
    getElementById: (id) => registry[id] || null,
    createElement: (t) => makeEl(t),
    querySelectorAll: () => [], addEventListener: DL.add, removeEventListener: DL.remove,
    dispatchEvent: (ev) => DL.emit(ev.type, ev), exitPointerLock() {},
  };
  global.__dl = DL;
  global.localStorage = global.window.localStorage;
  global.performance = { now: () => Date.now() };
  global.requestAnimationFrame = global.window.requestAnimationFrame;
  global.cancelAnimationFrame = global.window.cancelAnimationFrame;
  global.HTMLElement = function () {};
  return { registry, store, canvas: registry.game };
}

export function seedRandom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
