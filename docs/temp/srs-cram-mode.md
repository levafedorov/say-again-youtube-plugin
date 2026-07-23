# SRS Cram Mode

**Updated:** 2026-07-23

## Idea

Allow users to review specific cards they choose, independent of the FSRS schedule. Two session types:

- **Scheduled review** — FSRS decides what to show; ratings affect the schedule.
- **Cram session** — user selects cards manually; ratings do not affect FSRS intervals.

## Why it fits this project

The library page already has search and video filter. Cram mode is a natural extension: user filters cards, clicks "Review selected", reviews them. No new UI surface needed — just a second entry point into the review flow.

## Open questions

- Should cram sessions have their own rating UI, or reuse the same Again/Hard/Good/Easy buttons (but ignore the results)?
- Should there be a session summary for cram sessions?
- Should cram be limited to the library page, or also available from the sidebar?

## Next step

Evaluate when scoping target DD and target URS. Does not block MVP.
