# Considerations — SayAgain (Prototype)

**Updated:** 2026-06-05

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

## UX and Review Flow

- Grouping phrases by video may make review smoother and reduce unnecessary navigation.

## Legal and Copyright

- The extension must not store or redistribute YouTube audio or video clips because of platform terms and copyright risks.

## Account System

- v1 stores all phrase data locally in the browser with no account required. This is a deliberate tradeoff, not a permanent design decision.
