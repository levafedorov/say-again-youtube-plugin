// Registering the goodbye page as the uninstall URL (AC-108, DD-32).
//
// Lifted out of `background.ts` for the reason `createActionProjection` and
// `createAnalyticsFlusher` were: nothing inside the entrypoint is reachable by a test, and
// this is a line that must not be got wrong quietly. `chrome.runtime` exposes **no getter**
// for the uninstall URL — `setUninstallURL` is write-only — so a browser cannot be asked
// what we registered, and Playwright cannot uninstall an extension either (`DW-90`). The
// whole client half of AC-108 is therefore this function and the test beside it.
//
// What the test is guarding, concretely. The id rides in the **fragment**:
// `#id=<uuid>`, never `?id=<uuid>`. A fragment is not sent to the server, so it is not in
// a request line and not in an access log, and the id reaches us only in the body of
// `POST /a/uninstall` — only if the person chooses to answer. Someone who opens the page
// and closes it is never known to us at all. **The published privacy policy states that**,
// so a later edit turning the `#` back into a `?`, or dropping the encoding, is not an
// internal regression: it makes a document we have published untrue. That edit looks
// harmless in review, which is exactly why it needs a test rather than a comment.

export interface UninstallUrlDeps {
  /** Resolves the anonymous install id, minting it on a fresh profile. */
  getInstallId(): Promise<string>
  /** `browser.runtime.setUninstallURL`, injected so a test can see what was registered. */
  setUninstallURL(url: string): void | Promise<void>
  /** The backend origin the goodbye page is served from. */
  baseUrl: string
  /** Optional: told about a failure. Nothing user-visible depends on this succeeding. */
  onError?: (err: unknown) => void
}

/**
 * Registers `${baseUrl}/goodbye.html#id=<install id>` and nothing else.
 *
 * Called at every worker start rather than from an `onInstalled` listener — DD-31's
 * argument, unchanged: re-applying browser-process state at every start is correct whether
 * or not it survived, while depending on knowing when it survives is a guess that fails
 * silently. It is also what made the `?id=` → `#id=` change free to adopt late: an
 * already-installed copy moves itself on its next worker start.
 *
 * Registered unconditionally, even though the extension cannot know whether the backend
 * has an analytics key: the page is a courtesy that thanks the person, and the alternative
 * to always setting it is no page at all.
 *
 * Never rejects. A failure leaves the previously registered URL in place, which is the
 * right direction — a stale correct URL beats an absent one, and beats a broken one, which
 * is why nothing is registered unless the id resolved.
 */
export async function registerUninstallUrl(deps: UninstallUrlDeps): Promise<void> {
  try {
    const installId = await deps.getInstallId()
    // `encodeURIComponent` is not decoration. The id is interpolated into a URL, and a
    // value carrying `&`, `#` or a space would otherwise change the shape of the address
    // the browser opens — appending a second parameter, or truncating the fragment.
    // Today's ids are UUIDs and need no escaping; the escaping is here so that stays true
    // of the URL rather than of the id.
    await deps.setUninstallURL(`${deps.baseUrl}/goodbye.html#id=${encodeURIComponent(installId)}`)
  } catch (err) {
    deps.onError?.(err)
  }
}
