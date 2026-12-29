// Unified keyboard / mouse / touch input. Exposes a simple intent object that the
// player controller reads, plus screen-space aim and camera-space aim conversion.

import { clamp } from './utils.js';

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, down: false, clicked: false };
    this.pressed = new Set();   // edge-triggered, consumed each frame
    this.view = { w: 800, h: 600 };
    this.touch = false;
    this.sticks = {
      move: { id: -1, cx: 0, cy: 0, x: 0, y: 0, dx: 0, dy: 0, active: false },
      aim: { id: -1, cx: 0, cy: 0, x: 0, y: 0, dx: 0, dy: 0, active: false },
    };
    this.justTappedUI = false;

    this._bind();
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
    return this.mouse.down || this.sticks.aim.active || this.keys.has('KeyJ');
  }

  consumePressed(code) {
    return this.pressed.has(code);
  }

  endFrame() {
    this.pressed.clear();
    this.mouse.clicked = false;
    this.justTappedUI = false;
  }

  _bind() {
    const kd = (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) {
        e.preventDefault();
      }
    };
    const ku = (e) => this.keys.delete(e.code);
    window.addEventListener('keydown', kd, { passive: false });
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; });

    const mm = (e) => {
      const r = this.canvas.getBoundingClientRect();
      this.mouse.x = e.clientX - r.left;
      this.mouse.y = e.clientY - r.top;
    };
    this.canvas.addEventListener('mousemove', mm);
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) { mm(e); this.mouse.down = true; this.mouse.clicked = true; }
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.down = false; });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // ---- touch: left half drives movement, right half aims + fires ----
    const stickFor = (id, side) => this.sticks[side];
    const ts = (e) => {
      if (!this.touch) { this.touch = true; document.body.classList.add('touch'); }
      const r = this.canvas.getBoundingClientRect();
      for (const t of e.changedTouches) {
        const x = t.clientX - r.left, y = t.clientY - r.top;
        const side = x < this.view.w * 0.45 ? 'move' : 'aim';
        const s = stickFor(t.identifier, side);
        s.id = t.identifier;
        s.cx = x; s.cy = y; s.x = x; s.y = y;
        s.active = true; s.dx = 0; s.dy = 0;
      }
      e.preventDefault();
    };
    const tm = (e) => {
      const r = this.canvas.getBoundingClientRect();
      for (const t of e.changedTouches) {
        for (const key of ['move', 'aim']) {
          const s = this.sticks[key];
          if (s.active && s.id === t.identifier) {
            s.x = t.clientX - r.left; s.y = t.clientY - r.top;
            let dx = s.x - s.cx, dy = s.y - s.cy;
            const m = Math.hypot(dx, dy) || 1;
            const dead = 8, max = 62;
            const mag = clamp((m - dead) / (max - dead), 0, 1);
            s.dx = (dx / m) * mag; s.dy = (dy / m) * mag;
          }
        }
      }
      e.preventDefault();
    };
    const te = (e) => {
      for (const t of e.changedTouches) {
        for (const key of ['move', 'aim']) {
          const s = this.sticks[key];
          if (s.active && s.id === t.identifier) {
            s.active = false; s.dx = s.dy = 0; s.id = -1;
          }
        }
      }
      if (e.cancelable) e.preventDefault();
    };
    this.canvas.addEventListener('touchstart', ts, { passive: false });
    this.canvas.addEventListener('touchmove', tm, { passive: false });
    this.canvas.addEventListener('touchend', te, { passive: false });
    this.canvas.addEventListener('touchcancel', te, { passive: false });
  }
}
