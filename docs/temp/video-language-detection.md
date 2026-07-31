> **Historical — the research below was never needed: the premise was resolved the other
> way, and the decision is final.** `docs/mvp/dd.md` §9: the translation language is
> **always chosen by the user** — no browser and no video language detection — which
> sidesteps the same-language problem this note set out to solve rather than detecting
> around it. The user-facing rule is `docs/target/srs.md` §4.10 and AC-48. Kept because
> `target/srs.md` §4.10 cites this file as the record of the rejected approach; the DOM
> candidate list below is retained so nobody re-opens the investigation from scratch.

# Video Language Detection — Research Required (rejected)

**Updated:** 2026-07-31

## Problem

When a user's browser language matches the video's subtitle language (e.g. English browser, English video), auto-detecting native language from `navigator.language` would result in English→English translation, which is useless.

The ideal fix: detect the video's subtitle language and compare it to the detected native language. If they match, prompt "What language are you learning?" instead of "Is English your native language?".

## What needs to be investigated

Does YouTube expose the active subtitle track language in a way accessible from a content script?

Candidates to investigate:
- DOM: subtitle track elements or data attributes on `.ytp-caption-window-container`
- `window.ytInitialPlayerResponse` — YouTube's page-level data blob, may include caption track metadata
- `window.yt.config_` or similar global objects
- YouTube player API events (if accessible without the IFrame API)

## Success condition

Can reliably read the ISO language code of the currently active subtitle track from a content script, without additional permissions and without depending on a YouTube internal API that changes frequently.

## If investigation fails

Fall back to the current SRS approach: detect `navigator.language` as native language default, prompt user to confirm. Accept that English users watching English content will see an English→English translation until they configure their settings.

## Next step

Investigate during prototype-2 or MVP implementation. Does not block MVP — current SRS requirement is safe without this.
