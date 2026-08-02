import { describe, it, expect } from 'vitest'
import { createGoodbyeRoute } from './goodbye.js'
import { UNINSTALL_REASONS } from '@say-again/shared'

const route = createGoodbyeRoute()

describe('GET /goodbye.html', () => {
  it('AC A1.9: carries its OWN CSP — nobody may frame it, unlike the review relay', async () => {
    const res = await route.request('/goodbye.html')
    const csp = res.headers.get('content-security-policy') ?? ''

    expect(res.status).toBe(200)
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("base-uri 'none'")
    // The relay's YouTube frame-ancestors list must NOT have been copied here.
    expect(csp).not.toContain('youtube.com')
    // No inline script or style escape hatch on a page that takes user input.
    expect(csp).not.toContain("'unsafe-inline'")
  })

  it('does not hand anything onward to wherever the person goes next', async () => {
    const res = await route.request('/goodbye.html')

    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('reads the id from the FRAGMENT, which never reaches the server at all', async () => {
    // The uninstall URL is `/goodbye.html#id=<uuid>`. A fragment is not in the request
    // line, so it is not in an access log — and more than that, the id reaches us only in
    // the body of POST /a/uninstall, and only if the person answers. Someone who opens
    // this page and closes it is never known to us.
    const js = await (await route.request('/goodbye.js')).text()

    expect(js).toContain('location.hash')
    expect(js, 'the page still reads the query string').not.toContain('location.search')
  })

  it('AC A1.8: asks ONE question and offers no way to type anything', async () => {
    const html = await (await route.request('/goodbye.html')).text()

    expect(html).not.toMatch(/<input/i)
    expect(html).not.toMatch(/<textarea/i)
    expect(html).not.toMatch(/contenteditable/i)
    expect(html).not.toMatch(/email/i)
    expect(html.match(/<h1/g) ?? []).toHaveLength(2) // the question, and the thank-you
  })

  it('AC A1.8: never interpolates the id into the page — the script reads the URL itself', async () => {
    // Belt and braces now that the id rides in the fragment: even a caller who puts one in
    // the query string must not see it echoed back into the document.
    const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
    const html = await (await route.request(`/goodbye.html?id=${id}`)).text()

    expect(html).not.toContain(id)
  })

  it('renders on a phone', async () => {
    const html = await (await route.request('/goodbye.html')).text()
    expect(html).toContain('name="viewport"')
  })
})

describe('the goodbye assets', () => {
  it('serves the stylesheet and the script as same-origin files, as script-src \'self\' requires', async () => {
    const css = await route.request('/goodbye.css')
    const js = await route.request('/goodbye.js')

    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toContain('javascript')
  })

  it('offers exactly the reasons the endpoint accepts — the page cannot invent one', async () => {
    const html = await (await route.request('/goodbye.html')).text()
    const offered = [...html.matchAll(/data-reason="([a-z_]+)"/g)].map((m) => m[1])

    expect(offered.sort()).toEqual([...UNINSTALL_REASONS].sort())
  })

  it('posts to /a/uninstall and nowhere else', async () => {
    const js = await (await route.request('/goodbye.js')).text()

    expect(js).toContain("fetch('/a/uninstall'")
    // No absolute URL, no third party: `connect-src 'self'` would block it anyway, and
    // the page ships no framework and no analytics of its own.
    expect(js).not.toMatch(/https?:\/\//)
  })
})
