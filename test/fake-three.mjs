// Swap only THREE.WebGLRenderer for a recording stub; everything else is the real vendored
// three.js, so Vector3/Scene/InstancedMesh math, parenting and disposal are genuinely exercised.
export * from '../js/vendor/three.module.min.js';

export const rendererLog = { created: [], frames: [], disposed: 0 };

/**
 * Allocation counters for the maths types our render loop would plausibly churn. Only objects
 * constructed by *our* modules are counted (three's own internals keep using the base classes),
 * which is exactly what a "no allocation in the frame loop" regression test needs.
 */
export const alloc = { Vector3: 0, Quaternion: 0, Matrix4: 0, Color: 0 };

/**
 * Every `material.needsUpdate = true` forces three.js to rebuild the program cache key and
 * re-upload uniforms; every `texture.needsUpdate = true` re-uploads the pixel data. Both are
 * invisible to a CPU stopwatch but very visible to a weak GPU, so the frame tests assert they
 * stay at zero in steady state. Counted by shadowing the real accessor on the prototype.
 */
export const uploads = { material: 0, texture: 0 };


import * as REAL from '../js/vendor/three.module.min.js';

/**
 * `needsUpdate` lives on the base class (`Material.prototype`, `Texture.prototype`), so the
 * accessor has to be found up the prototype chain and then shadowed on the leaf class — shadowing
 * a property that does not exist there would leave the counter silently stuck at zero.
 */
function countWrites(cls, field, bucket) {
  if (!cls || !cls.prototype) return;
  let owner = cls.prototype, has;
  while (owner && !(has = Object.getOwnPropertyDescriptor(owner, field))) owner = Object.getPrototypeOf(owner);
  if (!has || !has.set) return false;
  Object.defineProperty(cls.prototype, field, {
    configurable: true,
    get() { return has.get ? has.get.call(this) : undefined; },
    set(v) { if (v) uploads[bucket]++; has.set.call(this, v); },
  });
  return true;
}
const instrumented = [
  countWrites(REAL.SpriteMaterial, 'needsUpdate', 'material'),
  countWrites(REAL.MeshStandardMaterial, 'needsUpdate', 'material'),
  countWrites(REAL.MeshBasicMaterial, 'needsUpdate', 'material'),
  countWrites(REAL.CanvasTexture, 'needsUpdate', 'texture'),
];
if (!instrumented.every(Boolean)) {
  throw new Error('three.js API changed: could not instrument needsUpdate — perf assertions would be meaningless');
}

export class Vector3 extends REAL.Vector3 {
  constructor(...a) { super(...a); alloc.Vector3++; }
}
export class Quaternion extends REAL.Quaternion {
  constructor(...a) { super(...a); alloc.Quaternion++; }
}
export class Matrix4 extends REAL.Matrix4 {
  constructor(...a) { super(...a); alloc.Matrix4++; }
}
export class Color extends REAL.Color {
  constructor(...a) { super(...a); alloc.Color++; }
}


export class WebGLRenderer {
  constructor(params = {}) {
    this.params = params;
    this.domElement = params.canvas || null;
    this.pixelRatio = 1;
    this.autoClear = true;
    this.width = 0;
    this.height = 0;
    this.clearDepthCalls = 0;
    this.renderCalls = [];
    this.info = { render: { calls: 0, triangles: 0 } };
    // captured so a duplicate init() can be traced to its call site
    this.stack = new Error('WebGLRenderer constructed').stack;
    rendererLog.created.push(this);
  }

  setPixelRatio(r) { this.pixelRatio = r; }
  setClearColor(c, a) { this.clearColor = c; this.clearAlpha = a; }
  setSize(w, h, updateStyle) { this.width = w; this.height = h; this.sizeStyle = updateStyle; }
  clearDepth() { this.clearDepthCalls++; }
  render(scene, camera) {
    if (!scene || !camera) throw new Error('render() called without a scene/camera');
    this.renderCalls.push({ scene, camera, objects: scene.children.length });
    this.info.render.calls++;
  }
  dispose() { this.disposed = true; rendererLog.disposed++; }
}
