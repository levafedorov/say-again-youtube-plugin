# Redesign Requirements — DRAFT PROPOSAL (SayAgain MVP minimalist redesign)
**Updated:** 2026-07-13 | **Status:** Draft proposal — for human review before editing the Approved urs/srs/dd

---

## 0. What this is

This is a **change proposal**, not a rewrite. It enumerates the precise additions / changes / removals the minimalist redesign implies for the three Approved documents (`urs.md`, `srs.md`, `dd.md`), so a human can review each item before we touch the canonical docs (and keep URS/SRS in sync per DOC_RULES rule 10).

Every item cites the mockup it derives from. Source of truth for the redesign: `dd/MOCKUPS-MAP.md` + the 11 `dd/minimal-design-*.html` clickable mockups.

**ID numbering (next free, continuing the existing sequences):**
- URS user needs: existing end at **UN-54** → new items start at **UN-55**.
- SRS acceptance criteria: existing end at **AC-62** → new items start at **AC-63**.
- DD had no UX design-requirement series; this proposal introduces **UX-DR-01…**. DD technical decisions end at **DD-13** → new architecture notes start at **DD-14**.
- SRS system-feature sub-section numbers (§4.x) have inherited gaps (§4.4, §4.5, §4.9, §4.11 are target-reserved). **Before assigning a §4.x number to the new "Player Notices" feature, verify against `docs/target/srs.md` so we don't collide with a target-reserved feature.** This draft parks it as **§4.12 (proposed)**.

---

## 1. Scope guardrails (read before reviewing)

**IN scope** (this pass): minimalist cards panel (over video / over page), restyled capture popup, restyled settings / auth / upgrade pages, player banner notices, first-capture hint (risk 1.1), inline choose-language chip when no language set (risk 1.3), instant hover labels under pills (risk 2.1), hover-to-pause default **ON**, loop/repeat as plain **buttons**.

**OUT of scope — deferred, only mentioned here, already in `considerations.md`:**
- **T-50** dashboard / cards-without-a-video (`minimal-design-dashboard.html`) — do NOT spec.
- **T-51** light/dark theme toggle for page-level surfaces — do NOT spec (the theme toggle visible in `mockup`/`fullpage-mockup` mockups is out of this pass).
- **T-52** microphone / voice. NOTE: `minimal-design-mockup.html` shows a **"Voice" (microphone) button in the control-bar pill** — that button is **deferred; it must be omitted** from the redesigned control-bar pill in this pass.
- **T-53** auto-loop with timing calibration — loop/repeat ships as plain buttons only.

**DEPENDS ON TRACK B** (rolling subtitles + karaoke word-highlight feasibility study — do NOT spec subtitle behavior here, only flag the dependency): the rolling-subtitle reel, karaoke word highlight (warm-sand `#ecc79c` pill), the **"back to now"** control, the fact that the **capture popup now floats over the plugin's own rolling-subtitle strip**, and the control-bar pill's **whole-line shadowing** target. Each item below that touches these is marked **[Track B]**.

---

## 2. URS changes (`docs/mvp/urs.md`)

### 2.1 User Needs — ADD

| ID | Need | Source mockup |
|---|---|---|
| UN-55 | On my very first video, I need a visible one-time invitation showing me that I capture a phrase by selecting subtitle text, so I discover the core gesture instead of staring at a clean screen. | `minimal-design-first-capture-hint.html` (risk 1.1) |
| UN-56 | If I start capturing before I have chosen my translation language, I need to not be trapped: the popup should still open and let me save, and offer me an inline way to choose the language, filling in the translation afterwards. | `minimal-design-capture-no-language.html` + `minimal-design-deck.html` "no language" card state (risk 1.3) |
| UN-57 | While watching, I need clear over-the-video notices when something needs my attention (no subtitles here, card limit reached), when I'm offline, or when a save succeeded — so I'm not left guessing. | `minimal-design-player-banner.html` |
| UN-58 | I need to repeat (loop) a phrase or the current line on demand, so I can hear it again as many times as I want while deciding or practising. | `minimal-design-capture.html`, `minimal-design-mockup.html` (loop button) |

### 2.2 User Needs — CHANGE

- **UN-05 / UN-15 wording unchanged**, but the delivery surface changes (see stories): the saved-phrases surface is no longer a permanently docked sidebar but a **cards panel that slides in and takes no permanent space**.
- **Tiers table / hover-to-pause**: no URS table change, but note the default flips (SRS 4.10).

### 2.3 User Stories — CHANGE (terminology + behavior)

- **Rename the "Sidebar flow" heading → "Cards panel flow"**, and in every story replace "sidebar" with "cards panel" (the panel slides in over the video, or over the page recommendations on a full watch page, and is opened/closed from a **Cards button in the player control bar**). Source: `minimal-design-mockup.html`, `minimal-design-fullpage-mockup.html`, `minimal-design-deck.html`.
- **Capture-flow stories**: replace "a phrase card appears" / "phrase card" with "the **capture popup** appears". The popup now also offers a **Loop** action alongside Replay/Save/Dismiss. Source: `minimal-design-capture.html`.
  - The popup floats over the plugin's rolling subtitle strip **[Track B]** — keep the story wording surface-neutral so it survives the Track B outcome.

### 2.4 User Stories — ADD

- **Capture flow**: "As a learner, I can press Loop on the capture popup so the phrase plays again and again until I stop it." (`capture.html`)
- **Onboarding**: "As a first-time learner, a one-time hint invites me to select a phrase from the subtitles; it disappears for good after my first save or when I close it." (`first-capture-hint.html`)
- **Translation flow**: "As a learner who hasn't set a language yet, the capture popup shows a 'Choose language' chip where the translation would be; I can still save, and the translation is filled in once I pick a language." (`capture-no-language.html`, `deck.html` no-language state)
- **Cards panel flow**: "As a learner, I can open and close the cards panel from a Cards button in the player control bar; the button shows how many cards I have." (`mockup.html`)
- **Player notices**: "As a learner, I see a short banner over the video when a save succeeds, when this video has no subtitles, when I've hit the limit, or when I'm offline." (`player-banner.html`)

### 2.5 URS — SUPERSEDES / REMOVE

- The implied **permanently-docked sidebar** model (URS "Sidebar flow" framing) is superseded by the slide-in cards panel. No user need is deleted; only the section title and the word "sidebar" are replaced.

---

## 3. SRS changes (`docs/mvp/srs.md`)

### 3.1 §4.1 Phrase Capture — CHANGE

- Rename "**phrase card overlay**" → "**capture popup**" throughout the section and its bullets.
- The capture popup exposes **four** actions, not three: **Play again (replay), Loop, Save, Dismiss**. (Currently: "three actions: Replay, Save, and Dismiss.") Source: `capture.html`, `mockup.html`.
- Add: the popup's action pill is **tinted blue** to tie it visually to the highlighted selection (risk 1.2 fix — no text labels added). Source: `capture.html`.
- Add: the popup wraps long phrase + translation up to 3 lines at a fixed width (~330 px). Source: `capture.html`.
- Add note: the popup appears over the plugin's rolling-subtitle strip **[Track B]**.

### 3.2 §4.3 Phrase List (Sidebar) — CHANGE → "Cards Panel"

- Retitle **"4.3 Phrase List (Sidebar)" → "4.3 Cards Panel"**. Replace "sidebar" with "cards panel" throughout (incl. the "Sidebar panel" sub-heading → "Cards panel").
- Change the panel model: it is a **slide-in overlay that takes no permanent layout space** — over the video from the right (`mockup.html`), and over the page recommendations from the page's right edge on a full watch page (`fullpage-mockup.html`). It is opened/closed from a **Cards button in the player control bar**, which carries a **count badge**. (Currently the docs imply a panel "docked in the YouTube right column" — see §5 removals.)
- Panel header contains: **This-video-only filter**, **Settings** (gear), **Account** (Sign-in link / avatar dropdown), **Close**. Source: `deck.html`.
- Add card states to the data bullets: a card whose translation is deferred because no language was set shows **"Set language to translate"** and is filled once a language is chosen (pairs with §3.5). Source: `deck.html` no-language state.
- Add a **footer status line** with a fixed **priority: limit → no-subtitles → offline**; in the normal ("auto") state it shows the count and a quiet Go Pro (not at 0 cards). Source: `deck.html` footer.

### 3.3 §4.10 Settings — CHANGE

- **Hover-to-pause default flips from Off → On.** Update the settings table Default cell. Source: `first-capture-hint.html` note ("turn on hover-to-pause by default … the moving subtitle can actually be selected") + IN-scope directive.
- Add: choosing a language opens a **language sub-screen inside the settings window** with a back arrow (search + native-script + English name + check on current). Source: `settings.html`.
- (Offline read-only settings for registered users is already specified — no change; the mockup just visualizes it.)

### 3.4 §4.8 Subscription and Tier Management — CHANGE (presentation only)

- Add that the **Upgrade** action is presented on a **standalone full-page upgrade screen** whose single CTA reflects the three states: guest → "Sign in and get Pro"; free → "Get Pro · opens Stripe"; Pro → "Pro is active" + "Manage subscription". No new billing logic — payment/management stay on external Stripe pages (unchanged). Source: `upgrade.html`.

### 3.5 NEW system feature — Player Notices (proposed §4.12) — ADD

Source: `player-banner.html`. Verify the §4.x number against `docs/target/srs.md` (see §0).

- The system shall show a **banner notice over the player** (top center, styled like YouTube's own notices) for these states, using the state color language (§DD UX-DR-11): **no subtitles** (amber — blocks capture, stays until subtitles are on), **limit reached** (amber + Go Pro), **offline** (gray, may auto-clear on reconnect), **saved** (green, auto-hides ~2 s).
- The banner **complements** the panel footer indicator: footer = quiet always-on indicator; banner = visible over-video notice. The wording is shared across popup / footer / banner ("one language").

### 3.6 Onboarding / first-capture hint — ADD (extend §4.1 or a small new sub-feature)

Source: `first-capture-hint.html`. The system shall show a **one-time** first-capture hint on first playback (a soft blue pill "Select a phrase to save it", gently bobbing, arrow toward the subtitle) that disappears permanently after the first save or when dismissed, adding **no permanent UI** at rest.

### 3.7 Non-functional (Reliability) — CHANGE

- The existing "**Subtitles not detected**" message requirement is now realized as **both** a footer status ("No subtitles here") **and** a player banner ("No subtitles here — turn on subtitles to save phrases"). Source: `deck.html` footer + `player-banner.html`.

### 3.8 Acceptance Criteria — ADD (from AC-63)

| ID | Criterion | Source |
|---|---|---|
| AC-63 | On a fresh install, hover-to-pause is **ON by default**. | IN-scope + `first-capture-hint.html` |
| AC-64 | The first-capture hint appears once on first playback, can be dismissed, and never reappears after the first save or dismissal. | `first-capture-hint.html` |
| AC-65 | The capture popup exposes Play again, Loop, Save, and Dismiss; Loop replays the phrase repeatedly. | `capture.html`, `mockup.html` |
| AC-66 | With no native language set, the capture popup shows a "Choose language" chip in place of the translation; tapping it opens the language picker; the user can still save the card. | `capture-no-language.html` |
| AC-67 | A card saved before a language was set shows "Set language to translate" and is filled with a translation once the language is chosen. | `deck.html` no-language state |
| AC-68 | The player banner shows the no-subtitles / limit / offline / saved states with the correct color; the "saved" banner auto-hides after ~2 s. | `player-banner.html` |
| AC-69 | The cards panel slides in over the video (and over page recommendations on a full watch page), takes no permanent layout space, and is opened/closed from a control-bar Cards button that shows the card count. | `mockup.html`, `fullpage-mockup.html`, `deck.html` |
| AC-70 | The cards-panel footer status follows the priority limit → no-subtitles → offline. | `deck.html` |
| AC-71 | Icon buttons in the pills and the panel header show an instant styled label below the button on hover, with the native `title` tooltip kept as the accessibility baseline. | `MOCKUPS-MAP.md` risk 2.1; `capture.html`, `mockup.html`, `deck.html` |
| AC-72 | The upgrade page shows a single CTA that reflects guest / free / Pro state. | `upgrade.html` |

### 3.9 Acceptance Criteria — CHANGE

- **AC-07**: "phrase card overlay … dismissed with a single click or Esc" → "**capture popup** … dismissed with a single click or Esc".
- **AC-15**: the limit-reached indicator is now shown in **three coordinated places** — capture popup (Save dimmed + quiet "You've saved 100 cards" + Go Pro), panel footer (amber + Go Pro), and player banner (amber + Go Pro). Save stays disabled; Play again / Loop stay active. Source: `capture.html`, `deck.html`, `player-banner.html`.
- **AC-48** (first-run language): unchanged in wording; its visual is now a "Choose your language" window over the video (`first-run-language.html`). Close/Esc must not trap the user.

### 3.10 SRS — SUPERSEDES / REMOVE

- **§4.1** phrasing "**phrase card overlay**" and "**The phrase card shall expose three actions: Replay, Save, and Dismiss.**" — superseded (renamed to "capture popup"; four actions incl. Loop).
- **§4.3** title "**(Sidebar)**" and the docked-panel framing — superseded by the slide-in "Cards Panel".
- **§4.10** hover-to-pause **Default: Off** — superseded by **On**.

---

## 4. DD changes (`docs/mvp/dd.md`)

### 4.1 UX Design Requirements — ADD (new UX-DR series)

The DD currently records only technical decisions (DD-01…DD-13). This proposal adds an explicit UX-DR series capturing the redesign's locked visual/behavior decisions.

| ID | UX design requirement | Source |
|---|---|---|
| UX-DR-01 | **On-top-of-native principle** — the plugin lives on top of native YouTube, not as a separate app: controls sit in the player control bar, the capture popup inherits the subtitle style, and the cards panel takes **no permanent space**. | `MOCKUPS-MAP.md` shared principles; all mockups |
| UX-DR-02 | **Cards panel = slide-in overlay** — slides in from the right over the video (`mockup.html`), and from the page's right edge over the recommendations on a full watch page (`fullpage-mockup.html`); opened/closed from a control-bar Cards button with a count badge. | `mockup.html`, `fullpage-mockup.html`, `deck.html` |
| UX-DR-03 | **Two shadowing pills** — a **blue** popup pill acts on the picked fragment; a **white** control-bar pill shadows whole lines. **[Track B]** the whole-line target and the "back to now" control depend on the rolling-subtitle model. The mockup's **Voice/microphone button is omitted** (T-52). | `mockup.html`, `capture.html` |
| UX-DR-04 | **Capture popup restyle** — pill actions Play again / Loop / Save + a muted Close; blue tint ties it to the selection (risk 1.2); ~330 px, wraps up to 3 lines; translation loads spinner → text. | `capture.html` |
| UX-DR-05 | **Instant hover labels under pills** (risk 2.1) — a styled label below each icon button on hover; the native `title` stays as the a11y baseline. On the bottom control bar the label must overflow the player (rendered via a portal in production). Applied to the capture popup pill, the control-bar pill, and the panel header icons. **See DD-14 note — this conflicts with DD-03's "no portal" rule and needs resolution.** | `MOCKUPS-MAP.md` risk 2.1 |
| UX-DR-06 | **First-capture hint** (risk 1.1) — one-time soft-blue coach pill "Select a phrase to save it" with a text-caret icon and an arrow to the subtitle; bobs; gone for good after first save or X; no permanent UI at rest. | `first-capture-hint.html` |
| UX-DR-07 | **Inline choose-language chip** (risk 1.3) — when no language is set the popup shows a quiet "Choose language" chip where the translation would be (not a blocking window); saved cards show "Set language to translate"; no dead-end. | `capture-no-language.html`, `deck.html` |
| UX-DR-08 | **Player banner** — top-center over-video notice (like YouTube's own), states no-subtitles / limit / offline / saved; saved auto-hides ~2 s. | `player-banner.html` |
| UX-DR-09 | **Panel footer status** — quiet always-on indicator (count / limit / no-subtitles / offline) with priority limit → subtitles → offline; a quiet Go Pro next to the count in the normal state (hidden at 0 cards). | `deck.html` |
| UX-DR-10 | **Settings / auth / upgrade restyle** — settings as a centered in-page window over a dimmed background with a language sub-screen (back arrow); auth (`auth.html`) and upgrade (`upgrade.html`) as standalone full pages in the same style. | `settings.html`, `auth.html`, `upgrade.html` |
| UX-DR-11 | **State color language** — amber = attention/blocked, gray = passive info, green = success, blue = action/accent; one shared wording across popup, footer, and banner. | `MOCKUPS-MAP.md` |
| UX-DR-12 | **Hover-to-pause default ON** — pairs with the first-capture hint so the moving subtitle can actually be selected. | `first-capture-hint.html` + IN-scope |

### 4.2 Architecture notes — ADD / CHANGE (DD-14+)

- **DD-14 (new): cards panel is a slide-in overlay, not a docked column.** Update §4.1/§4.8 language: the saved-cards surface renders inline inside the shadow host (DD-03 still holds — inline, `position: fixed`, no teleport) but animates in/out and reserves no permanent layout space. Terminology "sidebar" → "cards panel" across the DD.
- **DD-15 (new) / open tension: hover-label portal vs DD-03.** UX-DR-05 says the control-bar hover label must overflow the player via a portal in production, which **conflicts with DD-03 ("no `Teleport`, no portal")**. This needs an explicit decision: (a) relax DD-03 for this one non-interactive, style-self-contained label rendered through a controlled portal, or (b) find an inline solution (e.g. render the label within the player-overlay layer without leaving the shadow host). Recommend a small prototype before committing. **Decision needed.**
- **Control-bar controls placement.** The redesigned pills, Cards button, and "back to now" live **in YouTube's player control bar**. Add an architecture note on how our controls are injected into the native control bar (and that the hover-label overflow is the reason a portal is even discussed). The whole-line pill + back-to-now behavior is **[Track B]**.

### 4.3 DD — SUPERSEDES / REMOVE

- **§4.8 "UI reference"** — the three screenshots and their captions are superseded by the minimal-design mockups:
  - `dd/ui-card.png` ("Phrase card overlay") → superseded by `capture.html`.
  - `dd/ui-sidepanel-with-cards.png` ("the SayAgain panel **docked in the YouTube right column**") → superseded by `deck.html` + `mockup.html` (slide-in panel).
  - `dd/ui.png` ("panel **docked above the recommendations**") → superseded by `fullpage-mockup.html`.
  - The phrase "**docked in the YouTube right column**" / "**docked above the recommendations**" wording is **removed** — the panel no longer docks.
- **DD-09 / §4.1** — the word "**sidebar**" is replaced by "**cards panel**". The profile-icon three-state model (guest "Sign in" link / free avatar+dropdown with Go Pro+Sign out / Pro icon+dropdown) is **retained** — `deck.html` matches it; only styling changes.
- **The "phrase-card-overlay" model** (a single "phrase card" term covering both the capture surface and saved cards) is superseded by the explicit split: **capture popup** (transient, on selection) vs **cards** in the **cards panel** (saved). Align §4.1, §4.4, §4.6, §6 wording accordingly (no data-model change — just terminology).

---

## 5. Track B entanglements (flag only — do NOT spec here)

These redesign elements depend on the Track B subtitle-model feasibility study and must be marked "depends on Track B outcome" wherever they surface:

1. **Rolling-subtitle reel** replacing the native caption line (current line sharp, neighbors dimmed, scroll/click through history).
2. **Karaoke word-highlight** (warm-sand `#ecc79c` pill following the voice).
3. **"Back to now"** control (turns blue on scroll-off; risk 2.2) in the control-bar pill.
4. **Capture popup floats over the plugin's own rolling-subtitle strip** — its anchor/position depends on the new strip.
5. **Control-bar pill's whole-line shadowing** target (what "the whole current line" is) depends on the rolling model.

Requirement wording that touches these should stay surface-neutral so it survives whichever way Track B lands.

---

## 6. Decisions needed (open questions surfaced by the mockups / MOCKUPS-MAP)

1. **"Saved" banner vs card-fly-in duplication** — the green "Saved!" banner (`player-banner.html`) repeats the visual of the card flying into the panel. Keep both, or keep only one? (MOCKUPS-MAP open question.)
2. **"No subtitles" banner — add a direct CTA?** — should the amber no-subtitles banner include a direct button to turn on closed captions, rather than only telling the user to? (MOCKUPS-MAP open question.)
3. **Upgrade price is a placeholder** — the **$3/month** on `upgrade.html` is a placeholder; the real price must be set before this ships.
4. **"All your cards in the cloud" wording** — on `upgrade.html` this sits under "What you get with Pro", but cloud storage is **also available to free registered users** in the MVP. Reword or remove so it doesn't read as a Pro-only perk.
5. **(Added) DD-03 vs hover-label portal** — see DD-15: relax the no-portal rule for the control-bar hover label, or solve it inline? Needs a decision (prototype recommended).

---

## 7. Cross-doc sync reminders (for whoever applies this)

- Apply URS and SRS changes **together** (DOC_RULES rule 10): the capture-popup rename, the cards-panel rename, hover-to-pause default, Loop action, first-capture hint, choose-language chip, and player banner all touch both docs.
- When URS/SRS are updated for the redesign, **mirror T-50 / T-51 / T-52 into `srs.md` §1 "Out of scope"** (per the `considerations.md` "Redesign scope — deferred" note + DOC_RULES rule 10).
- Bump every touched document's `Updated:` field in the same commit (DOC_RULES rule 1).
