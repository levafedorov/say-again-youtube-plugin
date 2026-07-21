import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  // Manifest is a FUNCTION so it is built after .env files are loaded (T-32):
  // the backend origin in host_permissions is derived from the same
  // WXT_BACKEND_URL the runtime reads (src/lib/config.ts, same localhost
  // fallback). A hardcoded origin that drifts from the env var silently blocks
  // background fetches — no CORS error, just a network failure.
  manifest: () => {
    const backendOrigin = new URL(
      import.meta.env.WXT_BACKEND_URL ?? 'http://localhost:3000',
    ).origin
    return {
      name: 'SayAgain',
      description: 'Capture and replay phrases from YouTube subtitles',
      permissions: ['storage', 'alarms', 'identity'],
      // Backend origin added in Story 2.2 (T-31): host_permissions grant lets the
      // background service-worker fetch POST /translate without a CORS preflight.
      // Scoped to backend origin only (NFR16); never <all_urls>.
      host_permissions: ['*://*.youtube.com/*', `${backendOrigin}/*`],
      browser_specific_settings: {
        gecko: { id: 'say-again@example.com', strict_min_version: '109.0' },
      },
    }
  },
})
