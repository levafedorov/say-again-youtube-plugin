# Considerations — SayAgain MVP
**Updated:** 2026-06-15 | **Status:** Draft

---

## Purpose

This file records the **deliberate trade-offs** we accept for the MVP stage: where we chose a simpler path than the full product vision (`docs/target/`), what we gave up, and what to revisit in a later stage. It exists so later stages remember *what was cut and why* — not to re-derive it from scratch.

Scope: trade-offs and stage-specific risks only. The full deferred feature list lives in `docs/mvp/srs.md` §1; technical risks live in `docs/mvp/dd.md` §9.

---

## Accepted trade-offs

| # | MVP choice | What we give up | Full / target approach | Revisit when |
|---|---|---|---|---|
| T-1 | **All backend logic through one Node service**; extension never calls Supabase directly (DD-04). | More of our own code and one Node service to operate, vs near-zero-ops direct-to-Supabase / Edge Functions. | Same boundary keeps; may add more API surface for mobile/web clients. | A second client (mobile/web) is built, or we consider replacing Supabase. |
| T-2 | **Auth via Supabase Auth behind Node** (Option 1), not our own (DD-05). | Supabase Auth stays a hidden dependency — the one place Supabase is still "felt". | Could move to own/other identity provider behind the same Node boundary. | We decide to drop Supabase entirely. |
| T-3 | **Per-user isolation enforced in Node app code**, not database RLS (DD-05). | Database no longer enforces "you only see your cards" for free; our code must get every query right. | Keep Node checks; optionally re-enable RLS as defense-in-depth. | Security hardening pass, or audit before wider release. |
| T-4 | **Sync is upload-only on first sign-in**, dedup by (user_id, platform, video_id, timestamp_seconds, phrase_text); raw `phrase_text` is indexed directly. No multi-device merge or conflict resolution (SRS 4.7). | Two devices editing offline can diverge; no last-write-wins. A free-text column sits in a unique index (btree entry limit ~2704 bytes — fine for short subtitle selections). | Full merge component: dedup + SRS-state merge + conflict resolution. Replace raw `phrase_text` in the key with a generated `phrase_hash` column (sha256 via `pgcrypto`) so the index stays fixed-size; logically equivalent (same text → same hash), so the migration is add-column + swap-index with no data loss or new conflicts. | SRS / review state exists and multi-device offline becomes real; **or** phrase captures grow long enough (e.g. transcript chunks) to risk the index size limit → switch to `phrase_hash`. |
| T-5 | **Subscription has no archival or 30-day grace** (SRS 4.8). On cancel: revert to free, cards above 100 stay viewable, new saves blocked. | No "resubscribe and get your cards back" recovery window. | Archive cards above 100 on cancel; restore within 30 days; else delete. | Billing/retention work in a later stage. |
| T-6 | **Translation language always chosen by the user**; no browser/video language detection (SRS 4.10, DD §9). | No auto-suggestion; user does one extra pick. Avoids English→English. | Detect the active subtitle language and suggest a sensible default. | Subtitle-language detection from the content script is investigated. |
| T-7 | **Storage is `chrome.storage.local` for everyone**; no IndexedDB (DD 4.5, `storage-strategy.md`). | Fine within the 100-card cap; not built for large unlimited collections. | Migrate registered users to IndexedDB; define schema + migration. | Subscribed users accumulate large collections, or SRS state is added. |
| T-8 | **No spaced repetition, statistics, export, library page, or transcript** in MVP (SRS §1). | The full review loop and management surfaces are absent. | All of these, per `docs/target/` and the `temp/` notes (SRS algorithm, library page, cram mode). | After MVP validates the core capture + pay loop. |
| T-9 | **Overlays rendered inline, no portal**; Reka UI for behavior only (DD-02, DD-03). | Slightly more manual positioning; constrained component choices. | Same approach holds; revisit only if a richer overlay library is justified. | A UI need can't be met inline. |
| T-10 | **Cross-video replay = full page reload** (may show a pre-roll ad) (`cross-video-navigation.md`, `replay-ad-interruption.md`). | A reload pause and possible ad on cross-video replay. | No clean fix from a content script (isTrusted gate); accepted. | YouTube exposes a usable client-side navigation API (unlikely). |
| T-11 | **Sign out clears the local card cache** (DD-09). | Signed-out user sees an empty list until next sign-in. | Same; acceptable for privacy on shared browsers. | Multi-account / fast-switch UX is wanted. |
| T-12 | **Phrase timestamp indexed per caption line**, not per word (DD 4.3). | Less precise when selecting a word deep inside a long auto-generated rolling line. | Per-word indexing, ideally from the subtitle track's true cue timing. | More precision is needed for auto-generated captions. |
| T-15 | **Profile/settings sync is a last-write-wins of one record** (DD 4.7), not the card outbox: `GET /profile` down, `PATCH /profile` up. Merged **non-destructively** at first sign-in (existing cloud value wins; unset fields filled from local). For a registered user, settings editing is **online-only** — read-only offline. | No offline durability for settings: a signed-in user can't change settings while offline. Last-write-wins can drop a concurrent change on another device. | Buffered/dirty-flag offline settings sync, or field-level conflict resolution. | Offline settings editing becomes a real need (ties to T-4). |
| T-14 | **Sync and merge are split into two background-worker modules** (DD 4.7): a continuous **SyncEngine** (durable outbox — local-first writes, coalescing by client id, flush-before-hydrate ordering) and a one-shot **MergeService** (first-sign-in upload + dedup + settings push). Single-device durability only. | More structure than one "sync" blob; still no multi-device conflict resolution, and the outbox is per-device (cleared on sign-out, T-11). | MergeService grows into full merge + conflict resolution; SyncEngine outbox feeds it. | Multi-device offline editing becomes real (ties to T-4). |
| T-13 | **Only YouTube is supported; the data model is already platform-neutral** — `videos` keyed by `(platform, video_id)`, `platform` defaults to `youtube` (DD §6). | No actual second-platform support: no `BilibiliPlayerAdapter`, no platform-specific capture/replay handling. | Build the second adapter and its platform-specific handling; the schema and dedup key already accommodate it with no migration. | A non-YouTube platform (e.g. Bilibili) is actually added via `VideoPlayerAdapter`. |
| T-16 | **Supported language list is a static set in the `shared/` package**, imported by both the extension (the autocomplete picker) and the backend (validates `targetLang`); not fetched from the translation API (DD §4.4, §5). | The list can drift from the translation vendor's actual capabilities; adding or removing a language needs an extension release. Avoids a `GET /languages` endpoint, runtime caching, a load state, and an offline failure mode at first-run language pick. | Backend fetches and caches the language list from the chosen translation API and serves it to the extension (e.g. `GET /languages`), with a bundled offline fallback. | The translation vendor is chosen **and** its supported-language set changes often enough that shipping a release to update the list becomes a real cost. |

---

## Notes

- The driving constraint behind most of these is the MVP time target (a few days, up to a week). Each row trades completeness for speed while keeping a clean seam so the full approach can be added later without a rewrite.
- T-1 / T-2 / T-3 are a connected set: the Node-as-boundary decision is what moves authorization into our code and keeps Supabase swappable. Treat them together when revisiting the backend.
