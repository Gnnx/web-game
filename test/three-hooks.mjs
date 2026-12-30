// Module resolve hook: point every import of the vendored three.js build at test/fake-three.mjs.
// Used by test/render3d.mjs, which is the only harness that loads js/render3d.js.
const FAKE = new URL('./fake-three.mjs', import.meta.url).href;

export async function resolve(specifier, context, next) {
  // Never redirect fake-three's own re-export of the real build — that would make it import
  // itself and leave its namespace half-initialised.
  if (specifier.includes('three.module.min.js') && context.parentURL !== FAKE) {
    return { url: FAKE, shortCircuit: true };
  }
  return next(specifier, context);
}
