import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The session-changed broadcast must reach open YouTube tabs on Firefox as it does on
// Chrome (NFR18 — the extension functions identically on both engines).
//
// THIS IS NOT A FIX, AND THE ABSENCE OF A FIX IS THE POINT. The survey that opened this
// batch reported `browser.tabs.query({ url })` at `background.ts` as a Firefox divergence,
// on the grounds that Gecko requires the `tabs` permission for it. It does not: the API
// needs the `tabs` permission **or** a host permission matching the pattern being queried,
// and `*://*.youtube.com/*` is exactly such a permission and is already declared. The
// comment above the call said so before this batch existed. So the deliverable here is the
// test that pins it — the call itself is deliberately untouched (DD-33, *What was struck*).
//
// WHAT WOULD BREAK IT, which is what these cases are actually watching for:
//   * someone adds `tabs` to `permissions` to "fix Firefox" — which is not a fix, it is a
//     widened install prompt asking for the URL and title of every tab the user has open,
//     traded for nothing;
//   * someone narrows or renames the host permission, at which point the query starts
//     returning an empty array and the broadcast silently reaches nobody — no error, no
//     rejected promise, just open YouTube tabs that never learn the session changed and go
//     on showing a signed-in sidebar after a sign-out;
//   * someone changes the query pattern to something the host permission does not cover.
//
// It is a fitness function, not a unit test: `broadcastSessionChanged` is a private function
// inside the background entrypoint, which cannot be imported under `environment: 'node'`
// (it registers listeners against a browser that is not there). Reading the source is
// therefore the only way this invariant can be checked at all, and it is the same technique
// `lib/analytics/one-writer-boundary.test.ts` uses for the same reason.
//
// It lives beside the message it is about rather than beside `background.ts`, and not by
// preference: **WXT treats every top-level file in `src/entrypoints/` as an entrypoint**, so
// a `*.test.ts` put next to `background.ts` is compiled into the extension, and `wxt prepare`
// fails outright when it reaches the `vitest` import. The `auth/` specs get away with it
// only because they sit inside an entrypoint DIRECTORY, where WXT builds `index.html` and
// ignores everything else.

const BACKGROUND = readFileSync(join(process.cwd(), 'src', 'entrypoints', 'background.ts'), 'utf8')
const WXT_CONFIG = readFileSync(join(process.cwd(), 'wxt.config.ts'), 'utf8')

/** The YouTube match pattern, as both the query and the permission must spell it. */
const YOUTUBE_PATTERN = '*://*.youtube.com/*'

/** The contents of a top-level manifest array, e.g. `permissions` or `host_permissions`. */
function manifestArray(key: 'permissions' | 'host_permissions'): string[] {
  // The lookbehind keeps `permissions:` from matching inside `host_permissions:`.
  const match = new RegExp(String.raw`(?<![_\w])${key}:\s*\[([^\]]*)\]`).exec(WXT_CONFIG)
  expect(match, `wxt.config.ts declares no ${key}`).not.toBeNull()
  return [...match![1].matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1])
}

describe('the broadcast queries tabs by URL, and a host permission is what allows it', () => {
  it('the broadcast queries by URL pattern rather than listing every tab', () => {
    // `tabs.query({ url })` filters INSIDE the browser, so the extension is never handed a
    // list of the user's other tabs. Querying everything and filtering here would be the
    // version that needs the `tabs` permission — and would read every open URL to do it.
    expect(BACKGROUND).toMatch(
      /browser\.tabs\.query\(\{\s*url:\s*['"]\*:\/\/\*\.youtube\.com\/\*['"]\s*\}\)/,
    )
  })

  it('the pattern it queries is one the extension holds as a host permission', () => {
    // Identity, not overlap: the query pattern and the granted pattern are the same string,
    // which is the strongest form of "a matching host permission" there is and needs no
    // match-pattern arithmetic to check.
    expect(manifestArray('host_permissions')).toContain(YOUTUBE_PATTERN)
  })

  it('and it does NOT ask for the `tabs` permission to get there', () => {
    // The whole point of this file. If it ever goes red because someone added `tabs`, the
    // fix is to remove it again: the host permission already grants what the query needs,
    // and `tabs` costs a scarier install prompt on both stores for no capability we use.
    expect(manifestArray('permissions')).not.toContain('tabs')
  })

  it('a tab with no listener is swallowed, so one dead tab cannot stop the broadcast', () => {
    // Not a Firefox question, but the same call: a YouTube tab loaded before the extension
    // was installed has no content script to receive the message, and `sendMessage` rejects
    // for it. Without the per-tab catch, one such tab would reject the `Promise.all` and
    // every OTHER open tab would be left unnotified.
    const start = BACKGROUND.indexOf('async function broadcastSessionChanged')
    expect(start, 'broadcastSessionChanged no longer exists').toBeGreaterThan(-1)
    const body = BACKGROUND.slice(start, start + 900)
    expect(body).toMatch(/browser\.tabs\.sendMessage\([^)]*\)\.catch\(/)
  })
})
