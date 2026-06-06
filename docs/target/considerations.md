# Considerations — SayAgain (Target)

**Updated:** 2026-06-06

## Replay Behavior

- Free YouTube users may sometimes see ads before replaying a saved phrase, especially when opening a phrase from a different video or a new session.
- Same-video replay is likely to feel smoother because the app only jumps between timestamps inside an already loaded video.
- Opening many different videos during phrase review may increase the chance of ad interruptions.
- Saved phrase replay depends on YouTube playback behavior, which the extension does not fully control.
- User expectations should be managed carefully: replay from the current video can feel instant, while replay from another video may require loading.

## YouTube Platform

- YouTube is a single-page application, so video changes may happen without a full page reload.
- The extension needs to account for YouTube URL and video changes during normal navigation.
- YouTube layout, subtitle behavior, and page structure may change over time, potentially breaking extension functionality.

## Sign-in Merge Behavior

- When a registered user signs back in after an offline session, local storage cards must be merged into the database automatically.
- Deduplication is by (video URL + timestamp): if the same phrase from the same moment exists in both local and DB, one copy is kept.
- If the merged total exceeds the user's tier limit, the newest cards are archived using the same rule as subscription cancellation.
- No prompt is shown to the user — merge is silent with a brief notification ("N cards added from your offline session").
- This requires a dedicated merge system as a first-class architectural component.

## Hover-to-Pause on Subtitles

- Hover-to-pause is active only when the extension is enabled, reducing accidental triggers during normal browsing.
- The hover detection zone must match YouTube's subtitle area precisely — too large a zone will catch cursor movements toward video controls.
- A short debounce (e.g. 200–300 ms) before pausing may reduce micro-pauses from cursors passing through the subtitle area.
- This feature is desktop-only: hover does not exist on mobile or touch devices.
- YouTube's subtitle position and DOM structure may change; the hover zone detection will need to be maintained over time.

## Live Transcript Panel

- The transcript overlay must not overlap YouTube's subtitle area (bottom-center) or video controls (bottom bar). Default top-right position avoids both.
- Word-level timestamp mapping depends on subtitle timing data from YouTube. Precision may vary across subtitle sources (auto-generated vs manual captions).
- Lazy rendering is required: long videos (2+ hours) can produce thousands of subtitle entries. Rendering all at once would degrade performance.
- Hover-to-pause must explicitly exclude the transcript overlay element from its detection zone.
- Search is capped at 50 results to prevent overwhelming the UI for common short words. Minimum 3 characters prevents trivially large result sets.
- The transcript accumulates only past content — it is not a preview of upcoming subtitles. This is a deliberate scope decision.

## Spaced Repetition Review Session

- Review is audio-first: the video moment plays automatically when a card opens. The phrase text and translation are hidden until the user taps to reveal them.
- Rating is two-button only: "Remember" / "Don't remember". No granular Anki-style scoring.
- The user can replay the video moment before rating — this is the core differentiator from text-based SRS tools.
- Replay during review always streams through YouTube. If the video is unavailable or deleted, the card falls back to showing text only.

## UX and Review Flow

- Grouping phrases by video may make review smoother and reduce unnecessary navigation.

## Legal and Copyright

- The extension must not store or redistribute YouTube audio or video clips because of platform terms and copyright risks.

## Account System and Data Tiers

- Anonymous users store data in local browser storage with a 100-card limit. Data is lost if the user clears browser storage — this is a known risk, not a bug.
- Registered free users store data in the cloud with the same 100-card limit. Local cards migrate to the database automatically on registration.
- Subscribed users have unlimited cloud storage.
- The 100-card limit is intentional: enough to experience the product's value, clear enough as an upgrade incentive.
- On subscription cancellation, cards above 100 are immediately archived and hidden — not shown to the user. A banner prompts resubscription: "Resubscribe and your cards will come back." If the user does not resubscribe within 30 days, archived cards are permanently deleted and the account reverts to the free tier.
- Archived cards are the newest ones (those added beyond the 100-card free limit). The first 100 cards remain fully accessible throughout.
