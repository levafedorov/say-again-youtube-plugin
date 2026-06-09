import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'SayAgain',
    description: 'Capture and replay phrases from YouTube subtitles',
    host_permissions: ['*://*.youtube.com/*'],
  },
})
