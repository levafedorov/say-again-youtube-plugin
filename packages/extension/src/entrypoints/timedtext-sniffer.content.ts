// PROTOTYPE: main-world sniffer (response body).
// Runs in the PAGE's JS context (world: 'MAIN') so it can read the player's own
// timedtext response body directly — no re-fetch needed. It forwards the body
// text to the isolated content script via postMessage. No extra permissions.
export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const isTimedtext = (u: unknown): u is string =>
      typeof u === 'string' && u.includes('/api/timedtext')
    const post = (body: string) => {
      console.log('[SayAgain][sniffer] timedtext body captured:', body.length, 'chars')
      window.postMessage({ source: 'sayagain-sniffer', type: 'timedtext-body', body }, '*')
    }

    const origFetch = window.fetch
    window.fetch = function (this: unknown) {
      const input = arguments[0]
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request)?.url
      const promise = origFetch.apply(this, arguments as unknown as Parameters<typeof fetch>)
      if (isTimedtext(url)) {
        promise
          .then((res) => res.clone().text())
          .then((t) => {
            if (t) post(t)
          })
          .catch(() => {
            /* ignore */
          })
      }
      return promise
    }

    const origOpen = XMLHttpRequest.prototype.open
    const origSend = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest & { __sa?: boolean }) {
      try {
        const url = arguments[1]
        const u = typeof url === 'string' ? url : url instanceof URL ? url.href : ''
        this.__sa = isTimedtext(u)
      } catch {
        this.__sa = false
      }
      return origOpen.apply(this, arguments as unknown as Parameters<XMLHttpRequest['open']>)
    }
    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest & { __sa?: boolean }) {
      if (this.__sa) {
        this.addEventListener('load', () => {
          try {
            if (this.responseText) post(this.responseText)
          } catch {
            /* ignore */
          }
        })
      }
      return origSend.apply(this, arguments as unknown as Parameters<XMLHttpRequest['send']>)
    }
  },
})
