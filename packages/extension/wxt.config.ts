import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'SayAgain',
    description: 'Capture and replay phrases from YouTube subtitles',
    permissions: ['storage'],
    host_permissions: ['*://*.youtube.com/*'],
    browser_specific_settings: {
      gecko: { id: 'say-again@example.com', strict_min_version: '109.0' },
    },
  },
})
