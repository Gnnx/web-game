// Small math / collection helpers used by every system.

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a = 1, b = 0) => b + Math.random() * (a - b);
export const randInt = (a, b) => Math.floor(rand(b + 1, a));
export const pick = (arr) => arr[(Math.random() * arr.length) | 0];
export const chance = (p) => Math.random() < p;
export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
export const dist2 = (ax, ay, bx, by) => {
  const dx = ax - bx, dy = ay - by;
  return dx * dx + dy * dy;
};
export const angleTo = (ax, ay, bx, by) => Math.atan2(by - ay, bx - ax);

export function normAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

// Frame-rate independent exponential smoothing.
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

// Remove element by swap-pop: O(1), order not preserved.
export function swapRemove(arr, i) {
  const last = arr.length - 1;
  if (i !== last) arr[i] = arr[last];
  arr.pop();
}

// Weighted pick from [[item, weight], ...]
export function weightedPick(entries) {
  let total = 0;
  for (const e of entries) total += e[1];
  if (total <= 0) return null;
  let r = Math.random() * total;
  for (const e of entries) {
    r -= e[1];
    if (r <= 0) return e[0];
  }
  return entries[entries.length - 1][0];
}

// Uniform point inside an annulus (used for spawn rings).
export function ringPoint(cx, cy, rMin, rMax) {
  const a = rand(TAU);
  const r = Math.sqrt(rand(rMax * rMax, rMin * rMin));
  return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, a };
}

// Circle vs axis-aligned rect overlap test + push-out vector.
export function circleRect(cx, cy, cr, rect) {
  const nx = clamp(cx, rect.x, rect.x + rect.w);
  const ny = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - nx, dy = cy - ny;
  const d2 = dx * dx + dy * dy;
  if (d2 > cr * cr) return null;
  if (d2 > 1e-6) {
    const d = Math.sqrt(d2);
    return { nx: dx / d, ny: dy / d, depth: cr - d };
  }
  // Center inside rect: push along the shallowest axis.
  const left = cx - rect.x, right = rect.x + rect.w - cx;
  const top = cy - rect.y, bottom = rect.y + rect.h - cy;
  const m = Math.min(left, right, top, bottom);
  if (m === left) return { nx: -1, ny: 0, depth: cr + left };
  if (m === right) return { nx: 1, ny: 0, depth: cr + right };
  if (m === top) return { nx: 0, ny: -1, depth: cr + top };
  return { nx: 0, ny: 1, depth: cr + bottom };
}

export function rectRect(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// Segment vs circle, returns nearest t in [0,1] or -1.
export function segCircle(x, y, dx, dy, len, cx, cy, cr) {
  const fx = cx - x, fy = cy - y;
  const ux = Math.cos(dx), uy = Math.sin(dx);
  const t = clamp((fx * ux + fy * uy) / (len || 1), 0, 1) * len;
  const px = x + ux * t, py = y + uy * t;
  return dist2(px, py, cx, cy) <= cr * cr ? t : -1;
}

// Rounded-rect path helper; returns ctx so callers can chain .fill()/.stroke().
export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
  return ctx;
}

export function fmtTime(s) {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

// Uniform grid for broad-phase neighbour queries.
export class Grid {
  constructor(cell = 90) {
    this.cell = cell;
    this.map = new Map();
  }
  clear() { this.map.clear(); }
  _key(ix, iy) { return ix * 73856093 ^ iy * 19349663; }
  insert(item) {
    const c = this.cell;
    const ix = Math.floor(item.x / c), iy = Math.floor(item.y / c);
    const k = this._key(ix, iy);
    let b = this.map.get(k);
    if (!b) this.map.set(k, (b = []));
    b.push(item);
  }
  near(x, y, r, out = []) {
    out.length = 0;
    const c = this.cell;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const y0 = Math.floor((y - r) / c), y1 = Math.floor((y + r) / c);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const b = this.map.get(this._key(ix, iy));
        if (b) for (let i = 0; i < b.length; i++) out.push(b[i]);
      }
    }
    return out;
  }
}
