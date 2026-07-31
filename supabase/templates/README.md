# Supabase auth email templates

**Updated:** 2026-07-31

These two files are the **source of truth** for the auth emails. Supabase stores
them in a dashboard field, per project, with no history and no review — so a
template edited only in the dashboard is a change nobody can see, diff or restore.
That is the same failure mode as DW-61 (migrations that lived only in the live
database), so the rule is the same: **edit the file here, then paste it into the
dashboard — never the other way round.**

## Where they go

Supabase Dashboard → **Authentication → Emails → Templates**, per environment
(dev and prod each hold their own copy).

| File | Template tab | Subject to set |
|---|---|---|
| `confirm-signup.html` | Confirm signup | `Confirm your email` |
| `reset-password.html` | Reset password | `Reset your password` |

Paste the whole file into "Message body". The subject is a separate field above it.

## Why a code and not a link

Both templates emit `{{ .Token }}` — the 6-digit OTP — and contain **no**
`{{ .ConfirmationURL }}`. This is not a style choice: a confirmation link cannot
open our auth page, because it lives inside the extension at a `chrome-extension://`
URL and browsers refuse to navigate there from the open web. Supabase also hosts
no "set a new password" page, so a link would have forced us to host one.
Background: DD-05, and trade-offs T-22 / T-40 in `docs/mvp/considerations.md`.

## Design

The layout mirrors the auth screen in `docs/mvp/dd/minimal-design-auth.html` —
same near-black surface (`#0f0f0f`), same card border (`#262626`), the same accent
blue (`#3ea6ff`), same type scale. The email is the first thing a new user sees,
so it should read as the same product, not as a system notice from somewhere else.

Email clients are not browsers: the layout is tables with inline styles, there are
no web fonts, no icon fonts, no SVG and no external images (all of which are
stripped, blocked or unsupported somewhere that matters). The brand badge is the
letters `SA` rather than the Tabler icon used on screen, for the same reason.

## The code is one run of selectable text, not six boxes

An earlier draft mirrored the extension's six input cells literally, drawing each
character in its own table cell. It looked closer to the screen and was worse to
use: a code split across table cells cannot be swiped and copied in one gesture,
and copying is what people actually do with a six-digit code — they do not retype
it. So the code is a single `{{ .Token }}` run, kept at the same 20px as the cells
had, with letter-spacing for legibility. Letter-spacing is presentation only; the
copied text is the bare six digits.

This also removed the templates' one undocumented dependency. Splitting the code
required `{{ slice .Token N N+1 }}`, a Go `text/template` built-in that Supabase
happens to expose but does not promise to keep. Plain `{{ .Token }}` is the one
substitution Supabase actually documents.

## Changing them

1. Edit the file here and commit it.
2. Paste into both environments' dashboards.
3. Send yourself a real email and look at it — there is no preview that proves
   anything about deliverability, the sender address, or how a client renders it.
