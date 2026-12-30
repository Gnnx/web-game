// Swap only THREE.WebGLRenderer for a recording stub; everything else is the real vendored
// three.js, so Vector3/Scene/InstancedMesh math, parenting and disposal are genuinely exercised.
export * from '../js/vendor/three.module.min.js';

export const rendererLog = { created: [], frames: [], disposed: 0 };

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
