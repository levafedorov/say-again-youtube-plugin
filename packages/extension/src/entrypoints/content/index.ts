import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createShadowRootUi } from 'wxt/client'
import type { ContentScriptContext } from 'wxt/client'
import App from './App.vue'

const watchPattern = new MatchPattern('*://*.youtube.com/watch*')

type ShadowUi = Awaited<ReturnType<typeof createShadowRootUi>>

let activeUi: ShadowUi | undefined
// Monotonic counter that identifies the latest mount/remove request. Every
// mountUi and removeUi call bumps it; an in-flight mountUi compares its captured
// value after the await and bails if a newer request has superseded it.
let mountSeq = 0

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  cssInjectionMode: 'ui',

  main(ctx) {
    injectSubtitleStyles(ctx)

    // Registering a 'wxt:locationchange' listener starts WXT's location watcher,
    // so no explicit watcher call is needed.
    ctx.addEventListener(window, 'wxt:locationchange', ({ newUrl }) => {
      if (watchPattern.includes(newUrl)) mountUi(ctx)
      else removeUi()
    })

    if (watchPattern.includes(window.location.href)) mountUi(ctx)
  },
})

async function mountUi(ctx: ContentScriptContext) {
  // Tear down any previous instance so SPA navigation doesn't stack overlays.
  removeUi()
  const seq = ++mountSeq
  try {
    const ui = await createShadowRootUi(ctx, {
      name: 'say-again-ui',
      position: 'overlay',
      zIndex: 9997,
      onMount(container) {
        const pinia = createPinia()
        const app = createApp(App)
        app.use(pinia)
        app.mount(container)
        return app
      },
      onRemove(app) {
        app?.unmount()
      },
    })

    // While we were awaiting, a newer mount/remove may have superseded this call,
    // the extension context may have been invalidated, or SPA navigation may have
    // moved us off a /watch page. In any of those cases, discard this UI so we
    // don't leak an orphaned shadow host or mount on the wrong page.
    if (seq !== mountSeq || ctx.isInvalid || !watchPattern.includes(window.location.href)) {
      ui.remove()
      return
    }

    activeUi = ui
    ui.mount()
  } catch (err) {
    console.error('[SayAgain] failed to mount UI', err)
  }
}

function removeUi() {
  mountSeq++
  activeUi?.remove()
  activeUi = undefined
}

function injectSubtitleStyles(ctx: ContentScriptContext) {
  if (document.getElementById('say-again-subtitle-styles')) return
  const style = document.createElement('style')
  style.id = 'say-again-subtitle-styles'
  style.textContent = `
    .ytp-caption-segment { user-select: text !important; cursor: text !important; }
    .caption-window { cursor: text !important; }
  `
  document.head.appendChild(style)
  // Remove the host-page style when the content-script context is invalidated
  // (extension reload/update) so it doesn't linger until a full page refresh.
  ctx.onInvalidated(() => style.remove())
}
