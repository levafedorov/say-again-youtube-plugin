import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createShadowRootUi } from 'wxt/client'
import App from './App.vue'

function injectSubtitleStyles() {
  const style = document.createElement('style')
  style.id = 'say-again-subtitle-styles'
  style.textContent = `
    .ytp-caption-segment {
      user-select: text !important;
      cursor: text !important;
    }
    .caption-window {
      cursor: text !important;
    }
  `
  document.head.appendChild(style)
}

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  cssInjectionMode: 'ui',

  async main(ctx) {
    injectSubtitleStyles()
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

    ui.mount()
  },
})
