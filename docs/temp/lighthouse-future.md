# Lighthouse — Future Consideration

**Updated:** 2026-07-31

## Why Lighthouse is not used now

Lighthouse measures page load performance for web pages served over HTTP/HTTPS. The extension's library page loads via `chrome-extension://` from locally installed files — no network request, no meaningful FCP/LCP/TTI. Scores would be artificially high and not reflect real user experience.

The content script injects UI into YouTube's page. Running Lighthouse on youtube.com measures YouTube's performance, not ours.

## When Lighthouse becomes relevant

When the library page migrates to a page under our own domain, `say-again.app` (a
target-stage idea — see `docs/target/srs.md` §4.3 "Future"; the library page is out of MVP
scope entirely, UN-05b), it becomes a real web page with a real network load. At that point, Lighthouse should be added to CI with the following targets as a starting point:

| Metric | Target |
|---|---|
| First Contentful Paint | < 1.5s |
| Largest Contentful Paint | < 2.5s |
| Total Blocking Time | < 200ms |
| Cumulative Layout Shift | < 0.1 |

## Current measurement approach

Extension performance is measured via `performance.mark()` / `performance.measure()` at event boundaries defined in the SRS NFR section. This covers all targets that matter: phrase card appearance, replay seek, translation response, UI render times.
