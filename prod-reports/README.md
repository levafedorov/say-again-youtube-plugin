# prod-reports — what is broken in production, as Lev saw it

**Updated:** 2026-07-30

One of the three intake sources for a batch (`DEV_RULES.md` §13.1). Lev drops screenshots
of production defects here; the orchestrating agent reads them, writes acceptance criteria
from them, and distributes them like any other work.

## Layout

```
prod-reports/
  1.0.1/
    upgrade-button-does-nothing.png
    review-card-has-no-audio.png
    NOTES.md          — optional: anything a screenshot cannot show
```

- **One folder per production version**, named exactly as the extension's `version` in the
  published build (`1.0.1`, not `v1.0.1`).
- **The file name says what is wrong**, in English, kebab-case. `screenshot-2026-07-30.png`
  tells the next reader nothing; `upgrade-button-does-nothing.png` tells them everything.
- If the picture needs words — the steps that led there, what was expected — put them in
  `NOTES.md` in that version's folder, one short block per report.

## Why the version is part of the path

A screenshot without a version is unusable: nobody can tell whether the defect is still
present, already fixed, or was never in the shipped build at all. The folder name is what
makes a report actionable a week later.

## Retention: the two most recent versions

Committed to git on purpose — a report has to survive the session it arrived in. To keep
that from growing without limit, **only the two most recent version folders are kept**.
Publishing `1.0.3` deletes `1.0.1`; `1.0.2` and `1.0.3` stay.

Run it, don't do it by hand:

```
node scripts/prod-reports.mjs prune     # delete every folder older than the two newest
node scripts/prod-reports.mjs list      # what is here, newest first
```

Two versions is the deliberate trade: long enough to compare "is this the same bug as last
release", short enough that the repository does not accumulate images nobody will open
again. Anything worth keeping past that is not a screenshot any more — it is a `KI-xx` in
`docs/mvp/known-issues.md` or a `DW-xx`, and it belongs there.

## Not the same thing as `/temp/`

Root `/temp/` is gitignored local scratch — ad-hoc screenshots for a single conversation,
gone tomorrow, invisible to anyone else. This folder is the opposite: committed, versioned,
and an input to the work queue. Production defects go here.
