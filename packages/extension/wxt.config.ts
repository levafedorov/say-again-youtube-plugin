import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  // Run the dev server / HMR on 3001 so `wxt dev` never collides with the dev backend
  // (tsx on :3000) or the e2e fake-backend (:3000). strictPort:false → if 3001 is also
  // taken it steps to the next free port. Does NOT affect BACKEND_URL (the extension
  // still calls the backend on :3000); this is only WXT's own HMR/reload server.
  dev: { server: { port: 3001, strictPort: false } },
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
