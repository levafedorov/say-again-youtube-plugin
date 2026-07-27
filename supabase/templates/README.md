# Supabase auth email templates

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
blue (`#3ea6ff`), and the code shown in six separate cells exactly as the extension
renders its input boxes. The email is the first thing a new user sees, so it should
read as the same product, not as a system notice from somewhere else.

Email clients are not browsers: the layout is tables with inline styles, there are
no web fonts, no icon fonts, no SVG and no external images (all of which are
stripped, blocked or unsupported somewhere that matters). The brand badge is the
letters `SA` rather than the Tabler icon used on screen, for the same reason.

## The one fragile part: splitting the code into six cells

Each cell renders one character via `{{ slice .Token N N+1 }}`. `slice` is a
built-in of Go's `text/template`, which is what Supabase renders these with — but
Supabase does not document which built-ins it exposes, so this is **verified by
sending a real email, not by reading docs**. Verified working on the prod project
2026-07-27.

If a future Supabase change breaks it, the symptom is unmistakable: the boxes come
out empty or the raw `{{ slice ... }}` text shows up in the email. The fallback is
to replace the whole six-cell `<table>` with a single box:

```html
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;">
  <tr>
    <td align="center" valign="middle" style="height:48px;padding:0 20px;background:#161616;border:1px solid #3ea6ff;border-radius:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:26px;line-height:48px;letter-spacing:8px;color:#ffffff;">{{ .Token }}</td>
  </tr>
</table>
```

## Changing them

1. Edit the file here and commit it.
2. Paste into both environments' dashboards.
3. Send yourself a real email and look at it — there is no preview that proves
   anything about deliverability, the sender address, or how a client renders it.
