import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'SayAgain',
    description: 'Capture and replay phrases from YouTube subtitles',
    permissions: ['storage', 'alarms', 'identity'],
    // Backend origin added in Story 2.2 (T-31): host_permissions grant lets the
    // background service-worker fetch POST /translate without a CORS preflight.
    // Scoped to backend origin only (NFR16); never <all_urls>.
    host_permissions: ['*://*.youtube.com/*', 'http://localhost:3000/*'],
    browser_specific_settings: {
      gecko: { id: 'say-again@example.com', strict_min_version: '109.0' },
    },
  },
})
