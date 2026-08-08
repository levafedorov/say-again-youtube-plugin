> **Historical in part — read the two halves differently.** The **MVP half is a shipped
> decision**: `chrome.storage.local` for every user, no IndexedDB — `docs/mvp/dd.md` §4.5
> and `docs/mvp/considerations.md` T-7. The **target half is still only a plan**: the
> IndexedDB migration for registered users, its schema, and the local↔cloud sync strategy
> are unbuilt and undesigned; nothing in `mvp/` implements or contradicts them. Kept
> because `docs/target/srs.md` §3 and story 1-4 cite it. Cite DD §4.5 / T-7 for what
> storage does today; cite this file only for the target plan.

# Storage Strategy

**Updated:** 2026-08-07

## Decision

- **Anonymous users:** `chrome.storage.local` — cards live there by default, no change needed.
- **Registered users:** IndexedDB — single local store regardless of subscription tier. No splitting by tier.

Splitting between `chrome.storage.local` and IndexedDB based on subscription tier is unnecessary complexity.

## MVP

MVP uses `chrome.storage.local` for all users. IndexedDB migration is a target-stage concern.

`chrome.storage.local` is sufficient for MVP because:
- Free tier is capped at 100 cards — well within the 10MB default quota
- Simpler API, faster to implement

## Target migration path

On first sign-in (or on upgrade to target architecture), migrate card data from `chrome.storage.local` to IndexedDB for registered users.

## IndexedDB browser support

Full support in all target browsers:
- Chromium-based browsers ✓ — IndexedDB is supported far below any floor this project declares. (This line used to read "Chrome 88+ (MV3 minimum)"; 88 was never the project's floor after the MAIN-world sniffer shipped, and the live number lives in `docs/mvp/srs.md` NFR18 — DD-35.)
- Firefox 16+ ✓
- Safari 10+ (modern Safari 12+ has no known issues) ✓

No compatibility risk for the target browser matrix.

## What needs to be addressed in target DD

- Define IndexedDB schema for card data and SRS state
- Define migration path from `chrome.storage.local` to IndexedDB on first sign-in
- Define sync strategy between IndexedDB (local) and cloud database
