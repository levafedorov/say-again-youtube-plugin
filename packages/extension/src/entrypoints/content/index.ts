import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createShadowRootUi } from 'wxt/client'
import type { ContentScriptContext } from 'wxt/client'
import App from './App.vue'

const watchPattern = new MatchPattern('*://*.youtube.com/watch*')

type ShadowUi = Awaited<ReturnType<typeof createShadowRootUi>>

let activeUi: ShadowUi | undefined

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  cssInjectionMode: 'ui',

  main(ctx) {
    injectSubtitleStyles()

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
  activeUi = ui
  ui.mount()
}

function removeUi() {
  activeUi?.remove()
  activeUi = undefined
}

function injectSubtitleStyles() {
  if (document.getElementById('say-again-subtitle-styles')) return
  const style = document.createElement('style')
  style.id = 'say-again-subtitle-styles'
  style.textContent = `
    .ytp-caption-segment { user-select: text !important; cursor: text !important; }
    .caption-window { cursor: text !important; }
  `
  document.head.appendChild(style)
}
