Updated: 2026-07-31

# Architecture — Library Page

## Current approach: extension new tab

PLANNED (not built — UN-05b is out of MVP scope): the library page would be a separate WXT entrypoint opening in a new browser tab (`chrome-extension://[id]/library.html`).

- Shares the same Vue components, Pinia store, and styles as the content script UI.
- No separate site or hosting required.
- Accessible only with the extension installed.

## Future: standalone website

Once a backend exists, the library page migrates to a standalone website under our own
domain, `say-again.app` (the backend already lives at `api.say-again.app` — `docs/DELIVERY.md` §2.1).

- Same interface and feature set — only the hosting changes.
- Enables access without the extension (e.g., reviewing phrases on mobile).
- Enables account management (subscription, settings) outside the extension.
- The Vue components built for the extension new tab should be portable to the web app with minimal changes — avoid extension-specific APIs inside library page components.

## Design constraint

Library page components must not depend on content-script-only APIs (e.g., direct YouTube DOM access). All data flows through the store. This ensures the library page works identically whether rendered as an extension tab or a web app.
