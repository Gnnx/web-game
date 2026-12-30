// Unified input: keyboard, mouse (pointer-lock for 3D, screen coords for 2D) and touch.
// Exposes plain intents that the player controller reads.

import { clamp } from './utils.js';

const BLOCKED = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'];

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, down: false };
    this.pressed = new Set();
    this.wheel = 0;
    this.view = { w: 800, h: 600 };
    this.touch = false;
    this.threeD = true;              // pointer-lock look vs. absolute mouse aim
    this.locked = false;             // pointer lock engaged?
    this.look = { dx: 0, dy: 0 };    // accumulated since last takeLook()
    this.fireButton = false;         // touch fire pad
    this.onLockChange = null;
    this.sticks = {
      move: { id: -1, cx: 0, cy: 0, x: 0, y: 0, dx: 0, dy: 0, active: false },
      aim: { id: -1, cx: 0, cy: 0, x: 0, y: 0, dx: 0, dy: 0, active: false },
    };
    this._lastTap = 0;
    this._surface = null;
    this._bindWindow();
    this.setSurface(canvas);
  }

  /**
   * Point every element-scoped listener at the canvas that is actually on screen. In 3D mode
   * that is the WebGL canvas; the 2D one is display:none, and events never reach a hidden
   * element, so clicking would do nothing without this.
   */
  setSurface(el) {
    if (!el || el === this._surface) return;
    if (this._surface) {
      const old = this._surface;
      old.removeEventListener('mousedown', this._onMouseDown);
      old.removeEventListener('contextmenu', this._onContextMenu);
      old.removeEventListener('touchstart', this._onTouchStart);
      old.removeEventListener('touchmove', this._onTouchMove);
      old.removeEventListener('touchend', this._onTouchEnd);
      old.removeEventListener('touchcancel', this._onTouchEnd);
    }
    this._surface = el;
    this.canvas = el;
    el.addEventListener('mousedown', this._onMouseDown);
    el.addEventListener('contextmenu', this._onContextMenu);
    el.addEventListener('touchstart', this._onTouchStart, { passive: false });
    el.addEventListener('touchmove', this._onTouchMove, { passive: false });
    el.addEventListener('touchend', this._onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', this._onTouchEnd, { passive: false });
  }

  get moveAxis() {
    const k = this.keys;
    let x = 0, y = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y += 1;
    const s = this.sticks.move;
    if (s.active) { x += s.dx; y += s.dy; }
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    return { x, y, m: Math.min(1, m) };
  }

  get fireHeld() {
    const mouseFire = this.threeD ? (this.locked && this.mouse.down) : this.mouse.down;
    return mouseFire || this.fireButton || this.keys.has('KeyJ');
  }

  takeLook(sens3d, sensTouch) {
    let dx = this.look.dx, dy = this.look.dy;
    this.look.dx = 0; this.look.dy = 0;
    const t = this.sticks.aim;
    if (this.touch && t.active) { dx += t.dx * 26; dy += t.dy * 26; }
    const mult = this.touch ? sensTouch : sens3d;
    return { dx: dx * mult, dy: dy * mult };
  }

  consumePressed(code) { return this.pressed.has(code); }

  consumeWheel() {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  endFrame() {
    this.pressed.clear();
    this.justTappedUI = false;
  }

  requestLock() {
    if (!this.threeD || this.locked || this.touch) return;
    const el = this.canvas;
    if (el.requestPointerLock) {
      const p = el.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => { /* user gesture needed */ });
    }
  }

  exitLock() {
    if (document.exitPointerLock && this.locked) document.exitPointerLock();
  }

  _rect = () => (this._surface ? this._surface.getBoundingClientRect() : { left: 0, top: 0 });

  _onMouseDown = (e) => {
    if (e.button !== 0) return;
    const r = this._rect();
    this.mouse.x = e.clientX - r.left;
    this.mouse.y = e.clientY - r.top;
    this.mouse.down = true;
    if (this.threeD && !this.touch) this.requestLock();
  };

  _onContextMenu = (e) => e.preventDefault();

  _onTouchStart = (e) => {
    if (!this.touch) { this.touch = true; document.body.classList.add('touch'); }
    const rect = this._rect();
    const now = performance.now();
    for (const t of e.changedTouches) {
      const p = { x: t.clientX - rect.left, y: t.clientY - rect.top };
      const side = p.x < this.view.w * 0.42 ? 'move' : 'aim';
      const st = this.sticks[side];
      st.id = t.identifier; st.cx = p.x; st.cy = p.y; st.x = p.x; st.y = p.y;
      st.active = true; st.dx = 0; st.dy = 0;
      if (side === 'aim') {
        this.fireButton = true;
        if (now - this._lastTap < 260) this.pressed.add('Space'); // double tap = dash
        this._lastTap = now;
      }
    }
    e.preventDefault();
  };

  _onTouchMove = (e) => {
    const rect = this._rect();
    for (const t of e.changedTouches) {
      for (const key of ['move', 'aim']) {
        const st = this.sticks[key];
        if (!(st.active && st.id === t.identifier)) continue;
        const p = { x: t.clientX - rect.left, y: t.clientY - rect.top };
        const pdx = p.x - st.x, pdy = p.y - st.y;
        st.x = p.x; st.y = p.y;
        if (key === 'aim' && this.threeD) {
          this.look.dx += pdx; this.look.dy += pdy;
        } else {
          let dx = st.x - st.cx, dy = st.y - st.cy;
          const m = Math.hypot(dx, dy) || 1;
          const mag = clamp((m - 8) / 54, 0, 1);
          st.dx = (dx / m) * mag; st.dy = (dy / m) * mag;
        }
      }
    }
    e.preventDefault();
  };

  _onTouchEnd = (e) => {
    for (const t of e.changedTouches) {
      for (const key of ['move', 'aim']) {
        const st = this.sticks[key];
        if (st.active && st.id === t.identifier) {
          st.active = false; st.dx = 0; st.dy = 0; st.id = -1;
          if (key === 'aim') this.fireButton = false;
        }
      }
    }
    if (e.cancelable) e.preventDefault();
  };

  _bindWindow() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (BLOCKED.includes(e.code)) e.preventDefault();
    }, { passive: false });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.onLockChange) this.onLockChange(this.locked);
    });

    const rect = () => this.canvas.getBoundingClientRect();

    window.addEventListener('mousemove', (e) => {
      if (this.locked) {
        this.look.dx += e.movementX || 0;
        this.look.dy += e.movementY || 0;
      } else {
        const r = rect();
        this.mouse.x = e.clientX - r.left;
        this.mouse.y = e.clientY - r.top;
      }
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.down = false; });
    window.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
  }
}
