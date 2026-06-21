import { createRenderer } from 'vue'

// Test-only (never imported by production code, so it is not bundled). The capture
// composables register their listeners in onMounted and tear them down in
// onUnmounted, so a unit test must actually MOUNT a component for those hooks to
// run. The package's test environment is `node` (no DOM, no Vue Test Utils —
// DD-11), so we drive Vue with a renderer whose node operations are all no-ops:
// enough to mount a component that renders nothing, which is all the lifecycle
// hooks need. Callers stub `window`/`document` themselves and reach the composable
// only through the adapter seam, keeping the test free of a real DOM.
const nodeOps = {
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText: () => {},
  setElementText: () => {},
  insert: () => {},
  remove: () => {},
  parentNode: () => null,
  nextSibling: () => null,
  patchProp: () => {},
  setScopeId: () => {},
  cloneNode: () => ({}),
  insertStaticContent: () => [null, null],
}

/** Mount a component whose setup runs `run` and renders nothing. Returns an
 *  unmount function that fires onUnmounted (for listener-teardown assertions). */
export function mountComposable(run: () => void): () => void {
  const { createApp } = createRenderer(nodeOps as never)
  const app = createApp({
    setup() {
      run()
      return () => null
    },
  })
  app.mount({} as never)
  return () => app.unmount()
}
