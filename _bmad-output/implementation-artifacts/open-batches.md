# Open batches

**Updated:** 2026-08-14

The trunk's view of what is in flight. It answers exactly one question — **which batches are
open right now** — and nothing below that level: what is happening *inside* a batch lives in
that batch's own journal, on its branch (`DEV_RULES.md` §13.12).

**Only open batches appear here.** Closing one removes its row; there is no archive section
and no "recently closed" list. History is already in git — the batch's merge commit shows
exactly what went in — and a narrative worth keeping goes to `decision-log.md`. A file that
accumulates finished work is a file nobody reads.

Maintained by `scripts/batches.mjs`, not by hand:

```
node scripts/batches.mjs open <slug> "<what is in it>"   register a batch you just cut
node scripts/batches.mjs close <slug>                    remove it at close-out
node scripts/batches.mjs list                            what is open
node scripts/batches.mjs check                           drift, in three directions — see below
```

`check` fails on **three** kinds of drift, and the third is the one most likely to matter:

1. **STALE** — a row whose `batch/<slug>` branch no longer exists: an entry someone forgot to
   clear, so the trunk claims work is in flight that is not.
2. **UNREGISTERED** — a `batch/*` branch with no row: work in flight the trunk cannot see,
   which is how two sessions end up on the same thing.
3. **CLOSE-OUT UNFINISHED** — a batch branch already merged into `main` but still present.
   This is not unregistered work; it is a close-out that stopped one step short, and a merged
   branch that still exists is an error rather than history (`DEV_RULES.md` §3, §13.9).

Run it before opening a batch and as part of closing one.

<!-- rows below; managed by scripts/batches.mjs -->

| Batch | Opened | What is in it |
|---|---|---|
| `batch/throttle-bulk-billing` | 2026-08-12 | DW-7 client-IP trust for rate limiting; DW-147 bulk upload exceeds the 16 KB body cap; DW-44 Stripe event ordering and duplicate journal |
| `batch/subtitle-strip-blanks` | 2026-08-14 | Our subtitle strip renders empty a few seconds into playback and after seeking, while native YouTube captions show through (prod 1.2.1) |
