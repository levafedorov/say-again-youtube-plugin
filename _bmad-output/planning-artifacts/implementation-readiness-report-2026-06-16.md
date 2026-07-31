---
stepsCompleted: ["step-01-document-discovery", "step-02-prd-analysis", "step-03-epic-coverage-validation", "step-04-ux-alignment", "step-05-epic-quality-review", "step-06-final-assessment"]
inputDocuments:
  - docs/mvp/urs.md
  - docs/mvp/srs.md
  - docs/mvp/dd.md
  - _bmad-output/planning-artifacts/epics.md
---

# Implementation Readiness Assessment Report

> **Historical — a snapshot of 2026-06-16, kept as a record.** It assessed the plan as it stood that day: **4 epics, 21 stories, 28 FRs**. The project today runs to 12 epics, 54 stories and 40 FRs, so every count, list and coverage table below describes a plan that has since grown — read it as history, never as the current state (`epics.md` and `docs/mvp/srs.md` §7 are that). The gate it existed to guard was **passed**, every epic it assessed has since shipped, and **nothing in it is outstanding**. It is kept rather than deleted because it is still cited: Story 1.1 references its MC-02 finding (`_bmad-output/implementation-artifacts/1-1-project-foundation-and-extension-skeleton.md:321`), and deleting a document a story file points at turns that citation into a dead end.

**Date:** 2026-06-16
**Project:** Say Again Youtube Plugin
**Scope:** 4 Epics, 21 Stories, 28 FRs, 18 NFRs

---

## PRD Analysis

### Functional Requirements

FR1: The system shall detect text selection within YouTube subtitle elements and display a phrase card overlay within 500 ms.
FR2: The phrase card shall expose three actions: Replay, Save, and Dismiss.
FR3: The phrase card shall not obstruct YouTube video controls and shall be dismissible via a single outside click or Esc keypress.
FR4: When hover-to-pause is enabled, the system shall pause video playback within 300 ms of the cursor entering the subtitle area.
FR5: The system shall resume playback when the cursor leaves the subtitle area.
FR6: The system shall seek the YouTube player to the phrase timestamp (±1 second) and resume playback on Replay.
FR7: The system shall store each saved phrase together with its translation, source video, exact timestamp, save date, and translation status.
FR8: The system shall display saved cards in reverse-chronological order.
FR9: The system shall support permanent deletion of individual cards.
FR10: For anonymous and free registered users, the system shall display the remaining card count toward the 100-card limit.
FR11: The system shall block new saves and notify the user when the 100-card limit is reached.
FR12: The sidebar shall display saved phrase cards from all videos, with a "Current video only" toggle that filters by the video currently being watched and updates automatically on SPA navigation.
FR13: Translation shall appear on the phrase card at the moment of selection (before save), rendered in the user's configured native language, fetched via backend proxy and cached.
FR14: The translation shall be stored alongside the phrase when saved, so reopening a card shows it without a second API call.
FR15: If the translation service is unavailable at save time, the card shall be saved immediately with translation_status = pending; the system shall automatically retry and fill in the translation when the service is reachable, using the card's stored translation_lang.
FR16: Cards with translation_status = pending shall display a visual indicator until the translation is filled.
FR17: The extension shall be fully functional without an account, using local browser storage (chrome.storage.local).
FR18: The system shall provide sign-up and sign-in via email + password (with 6-digit OTP email confirmation) and Google OAuth (chrome.identity.launchWebAuthFlow).
FR19: The system shall support password reset via a 6-digit OTP recovery code emailed to the user.
FR20: Upon first sign-in, the system shall upload all local cards to the cloud account, skipping exact duplicates by (platform, video_id, timestamp_seconds, phrase_text). The client-generated id and created_at are preserved.
FR21: After sign-in, the cloud account is the source of truth; cards load from the cloud on sign-in and stay available offline via local cache.
FR22: A signed-in session shall persist across access-token expiry via transparent refresh; the user is signed out only on explicit Sign out or an unrecoverable refresh failure.
FR23: The system shall enforce a 100-card limit for anonymous and free registered users; subscribed users have unlimited storage.
FR24: An Upgrade action shall open a Stripe hosted Payment Link (requires a signed-in account; a signed-out user is routed to sign-in first). The Stripe webhook updates subscription status in Supabase.
FR25: A subscribed user shall be able to open the Stripe Customer Portal from the extension to manage or cancel the subscription; cancellation flows back through the same webhook.
FR26: When a subscription ends, the account reverts to the free tier; existing cards stay viewable and new saves are blocked while over the 100-card limit.
FR27: The settings panel (native language, hover-to-pause) shall be accessible from the YouTube sidebar; changes take effect immediately, persist across reloads, and sync to the cloud for registered users.
FR28: If no native language is configured, the system shall prompt the user on first phrase selection to choose from a searchable supported-language list before showing a translation.

**Total FRs: 28**

### Non-Functional Requirements

NFR1: Phrase card overlay must appear within 500 ms of text selection.
NFR2: Hover-to-pause must pause the video within 300 ms of cursor entering the subtitle area.
NFR3: Same-video replay must complete (seek + playback begin) within 1 second.
NFR4: Translation must appear within 500 ms for a cached result and within 2 seconds for a fresh request; a loading indicator is shown while in flight.
NFR5: Content script memory footprint must not exceed 50 MB during a typical YouTube session.
NFR6: All sync and translation API calls must be non-blocking; no background network request may freeze the extension UI.
NFR7: The save confirmation must not be shown until the local cache write completes; cloud sync is fire-and-forget and must not block the confirmation.
NFR8: If cloud sync is unavailable the extension must continue to function fully on local storage; sync resumes automatically when connectivity is restored with no local changes lost.
NFR9: When a network-dependent action fails, the extension must surface a non-blocking message and preserve the user's data locally; an error must never block phrase capture or replay.
NFR10: If subtitle elements cannot be detected, the sidebar must display a "Subtitles not detected" message.
NFR11: The extension must handle YouTube DOM changes and SPA navigation without crashing; graceful degradation applies per the VideoPlayerAdapter failure contract.
NFR12: All existing phrase cards must remain accessible after an extension update; schema changes must be handled via ordered idempotent migrations without data loss.
NFR13: Auth tokens must be stored in chrome.storage.local, owned by the background worker, and never accessible to page JavaScript.
NFR14: All cloud data in transit must use HTTPS; the translation API key must never be in client-side code (backend proxy only).
NFR15: All user-generated content (phrase text, video titles) must be rendered as plain text, never as HTML, to prevent XSS.
NFR16: The extension must request only the minimum browser permissions necessary (including identity for Google OAuth).
NFR17: The user must be informed that selected phrase text is sent to a third-party translation service (privacy disclosure).
NFR18: The extension must function correctly on Chrome (MV3, desktop, minimum version 88) and Firefox (desktop, minimum version 109).

**Total NFRs: 18**

### Additional Requirements (Constraints)

- CON-01: Chrome (MV3) and Firefox desktop only; Safari and mobile out of scope.
- CON-03: Phrase capture requires YouTube subtitles or closed captions to be available and enabled.
- CON-05: Replay must use YouTube's existing player (no re-download/buffer). YouTube IFrame Player API is compliant.
- CON-06: No user data transmitted externally without consent; phrase text sent to translation service must be disclosed.
- CON-07: No YouTube video/audio content downloaded or cached outside YouTube's player.
- CON-08: Anonymous and free registered users limited to 100 cards; saving blocked at limit, existing cards always accessible.
- CON-10: Extension must not request permissions beyond those required (identity permission for Google OAuth is required).
- CON-11: All data in transit between extension and cloud services must be encrypted (HTTPS).

### PRD Completeness Assessment

**Complete and well-structured.** The URS provides clear user needs and stories; the SRS adds detailed system features, acceptance criteria (AC-01..AC-62), and constraints. No ambiguous or contradictory requirements found. Out-of-scope items are explicitly listed. The combination of URS + SRS provides comprehensive PRD coverage for the MVP.

---

## Epic Coverage Validation

### Coverage Matrix

| FR | PRD Requirement (summary) | Epic Coverage | Status |
|----|---------------------------|---------------|--------|
| FR1 | Subtitle text selection → phrase card within 500 ms | Epic 1 → Story 1.2 | ✓ Covered |
| FR2 | Phrase card: Replay, Save, Dismiss actions | Epic 1 → Story 1.2 | ✓ Covered |
| FR3 | Card doesn't obstruct controls; dismissible via click/Esc | Epic 1 → Story 1.2 | ✓ Covered |
| FR4 | Hover-to-pause: video pauses within 300 ms | Epic 1 → Story 1.6 | ✓ Covered |
| FR5 | Resume on cursor leaving subtitle area | Epic 1 → Story 1.6 | ✓ Covered |
| FR6 | Replay: seek to timestamp ±1 s + resume | Epic 1 → Story 1.3, Story 1.5 | ✓ Covered |
| FR7 | Save phrase with translation, video, timestamp, date, status | Epic 1 → Story 1.4 | ✓ Covered |
| FR8 | Cards in reverse-chronological order | Epic 1 → Story 1.5 | ✓ Covered |
| FR9 | Permanent deletion of individual cards | Epic 1 → Story 1.5 | ✓ Covered |
| FR10 | Remaining card count for anonymous/free users | Epic 1 → Story 1.7 | ✓ Covered |
| FR11 | Block saves + notify at 100-card limit | Epic 1 → Story 1.7 | ✓ Covered |
| FR12 | Sidebar with all cards + "current video only" toggle, auto-updates on SPA nav | Epic 1 → Story 1.5 | ✓ Covered |
| FR13 | Translation on card at selection time, via backend proxy, cached | Epic 2 → Story 2.2 | ✓ Covered |
| FR14 | Translation stored with card; no second API call on reopen | Epic 2 → Story 2.2 | ✓ Covered |
| FR15 | Save with pending status if service unavailable; auto-retry | Epic 2 → Story 2.3 | ✓ Covered |
| FR16 | Visual indicator on pending-translation cards | Epic 2 → Story 2.3 | ✓ Covered |
| FR17 | Fully functional without account (chrome.storage.local) | Epic 1 → Story 1.4, 1.5 | ✓ Covered |
| FR18 | Email+OTP sign-up/sign-in + Google OAuth | Epic 3 → Story 3.1, 3.2 | ✓ Covered |
| FR19 | Password reset via 6-digit OTP recovery code | Epic 3 → Story 3.3 | ✓ Covered |
| FR20 | First sign-in: upload local cards; dedup; preserve id+created_at | Epic 3 → Story 3.5 | ✓ Covered |
| FR21 | Cloud as source of truth post-sign-in; offline cache | Epic 3 → Story 3.6 | ✓ Covered |
| FR22 | Transparent session refresh; sign-out only on explicit action or irrecoverable error | Epic 3 → Story 3.4 | ✓ Covered |
| FR23 | 100-card limit enforcement: local pre-check + server-side 403 | Epic 1 → Story 1.7 (local) + Epic 4 → Story 4.2 (server) | ✓ Covered |
| FR24 | Upgrade → Stripe Payment Link; webhook updates status | Epic 4 → Story 4.1 | ✓ Covered |
| FR25 | Customer Portal for manage/cancel; webhook handles result | Epic 4 → Story 4.3 | ✓ Covered |
| FR26 | Subscription end → free tier revert; cards stay visible | Epic 4 → Story 4.3 | ✓ Covered |
| FR27 | Settings panel (native lang + hover-to-pause); immediate effect; cloud sync for registered users | Epic 1 → Story 1.6 (hover-to-pause) + Epic 2 → Story 2.4 (language picker + panel) + Epic 3 → Story 3.7 (cloud sync) | ✓ Covered |
| FR28 | First-run language prompt before first translation | Epic 2 → Story 2.4 | ✓ Covered |

### Missing Requirements

**None.** All 28 Functional Requirements have traceable coverage in the epics and stories document.

### Coverage Statistics

- Total PRD FRs: 28
- FRs covered in epics: 28
- Coverage percentage: **100%**
- Multi-epic FRs (intentional split): FR23 (local pre-check + server enforcement), FR27 (hover-to-pause + language picker + cloud sync)
- All splits are documented with explicit rationale in the FR Coverage Map within epics.md.

---

## UX Alignment Assessment

### UX Document Status

**No standalone UX document.** UX requirements are embedded directly in the Architecture Document (dd.md §4.8, §4.9, DD-02, DD-03, DD-07, DD-09) and supplemented by four visual artifacts (3 PNG screenshots + drawio flows). These were extracted and formalized as 12 UX Design Requirements (UX-DR1..UX-DR12) during epic creation and are present in epics.md under "UX Design Requirements."

This is not a gap — the DD intentionally doubles as the UX specification for the MVP. No separate UX document is needed.

### UX ↔ PRD Alignment

All 12 UX-DRs are traceable to PRD functional or non-functional requirements:

| UX-DR | Description | PRD Source | Story Coverage |
|-------|-------------|------------|----------------|
| UX-DR1 | Phrase card overlay visual (dark bg, phrase top, Play/Save/× actions, translation row, pending indicator) | FR1, FR2, FR3, FR13, FR16 | Story 1.2, 2.2, 2.3 |
| UX-DR2 | Sidebar panel visual (header, card list, empty state, toggle, counter) | FR8, FR9, FR10, FR12 | Story 1.5, 1.7 |
| UX-DR3 | Limit-reached notice + Upgrade button (sign-in gate) | FR11, FR23, FR24 | Story 1.7, 4.1 |
| UX-DR4 | Anonymous user "Create account / Sign in" nudge in sidebar | FR18 (implied) | Story 3.1 |
| UX-DR5 | Popup: email, status, Sign out, Upgrade / Manage subscription | FR18, FR24, FR25 | Story 3.4, 4.1, 4.3 |
| UX-DR6 | Auth page in dedicated tab (all auth flows, 6-digit OTP entry) | FR18, FR19 | Story 3.1, 3.2, 3.3 |
| UX-DR7 | Settings panel (native language autocomplete + hover-to-pause toggle) | FR27 | Story 1.6, 2.4 |
| UX-DR8 | First-run language prompt (before translation, after card built) | FR28 | Story 2.4 |
| UX-DR9 | Non-blocking error surfaces in sidebar only; never block capture or replay | NFR9, NFR10, NFR11 | Story 1.2, 1.3 + cross-cutting |
| UX-DR10 | Pending-translation badge; auto-disappears when translation fills | FR16 | Story 2.3 |
| UX-DR11 | Sidebar toggle (▶ in header); state persists across SPA navigation | FR12 | Story 1.5 |
| UX-DR12 | Cross-video replay hint before full-page reload | FR6 | Story 1.5 |

### UX ↔ Architecture Alignment

All UX requirements are supported by the architecture:

- **Shadow-root + position:fixed** (A-03): supports phrase card (UX-DR1) and sidebar (UX-DR2) without leaking styles or using Teleport.
- **Reka UI headless primitives** (A-02): supports Switch (UX-DR7), searchable autocomplete (UX-DR7, UX-DR8), and any modal-style overlay.
- **CSS Modules injected into shadow root**: supports all visual styling without global scope conflicts.
- **Background worker as token owner** (A-14): supports auth flows in dedicated tab (UX-DR6) and popup (UX-DR5).
- **chrome.storage.local** (A-12, A-13): supports sidebar state persistence (UX-DR11) and offline read-only mode (UX-DR7).
- **Non-blocking async** (NFR6, NFR7): architecture guarantees non-blocking errors (UX-DR9) and non-blocking saves (UX-DR1 save confirmation).

### Warnings

None. All UX requirements have PRD backing and architectural support. The lack of a standalone UX document is an intentional MVP decision documented in the DD and considerations.md.

---

## Epic Quality Review

### Best Practices Compliance

| Check | Epic 1 | Epic 2 | Epic 3 | Epic 4 |
|-------|--------|--------|--------|--------|
| Delivers user value (not a technical milestone) | ✓ | ✓ | ✓ | ✓ |
| Can function independently of later epics | ✓ | ✓ (requires Epic 1 foundation) | ✓ (requires 1+2) | ✓ (requires 1+3) |
| Stories appropriately sized (completable by one dev agent) | ✓ | ✓ | ✓ | ✓ |
| No forward dependencies within epic | ✓ | ✓ | ✓ | ✓ |
| Database/entity creation when first needed | ✓ | ✓ | ⚠ (see MC-01) | ✓ |
| Given/When/Then ACs throughout | ✓ | ✓ | ✓ | ✓ |
| FR traceability maintained | ✓ | ✓ | ✓ | ✓ |

### Story Dependency Map

**Epic 1** (all correct):
- 1.1 (Foundation) → standalone
- 1.2 (Phrase Card) → uses 1.1
- 1.3 (Replay from Card) → uses 1.1, 1.2
- 1.4 (Save to Local Storage) → uses 1.1, 1.2
- 1.5 (Sidebar) → uses 1.1, 1.4
- 1.6 (Hover-to-Pause + Settings Panel) → uses 1.1, 1.5
- 1.7 (Card Limit) → uses 1.1, 1.2, 1.4

**Epic 2** (all correct):
- 2.1 (Backend + /translate endpoint) → uses 1.1 (monorepo packages/backend)
- 2.2 (Translation on Card) → uses 2.1, 1.2, 1.4
- 2.3 (Pending + Auto-Retry) → uses 2.1, 2.2
- 2.4 (Native Language + First-Run Prompt) → uses 2.1, 1.6 (extends settings panel)

**Epic 3** (all correct):
- 3.1 (Auth + Email Sign-Up/In) → uses 2.1 (Hono backend service)
- 3.2 (Google OAuth) → uses 3.1
- 3.3 (Password Reset) → uses 3.1
- 3.4 (Cloud Cards API) → uses 3.1
- 3.5 (First Sign-In Upload) → uses 3.1, 3.4
- 3.6 (Popup + Session Management) → uses 3.1, 3.4
- 3.7 (Cloud Settings Sync) → uses 3.1, 3.4

**Epic 4** (all correct):
- 4.1 (Stripe Webhook) → uses 3.4 (profiles table + subscription_status field)
- 4.2 (Upgrade Flow) → uses 4.1, 3.6
- 4.3 (Subscription Management) → uses 4.1, 4.2

### File Churn Analysis

The only cross-epic file modification is the **settings panel**, touched in Story 1.6 (hover-to-pause toggle) and extended in Story 2.4 (native language picker). This is **intentional and justified**: Epic 1 must work with zero backend calls, so the native language picker — which requires the /translate endpoint — cannot be built until Epic 2 establishes that backend. The split is logical, not accidental churn.

### Acceptance Criteria Quality

All 21 stories use proper Given/When/Then BDD format. ACs cover: happy path, error conditions (network failures, VideoPlayerAdapter null return, auth 401, translation 503, invalid Stripe signature), idempotency (webhook redelivery, duplicate card dedup), performance bounds (500ms card appearance, 300ms hover-pause, 1s replay seek), and security invariants (no cross-user data, tokens in background worker only, plain-text rendering). No vague or untestable criteria found.

### Findings by Severity

#### Critical Violations
None.

#### Major Issues
None.

#### Minor Concerns

**MC-01: Profiles table schema not formally introduced in Story 3.1**

Story 3.1's AC states "a `profiles` row is created for that user with `subscription_status = 'free'`" — but the formal schema specification for the `profiles` table appears as a precondition in Story 3.4: *"Given Supabase is provisioned, Then the `videos`, `cards`, and `profiles` tables exist with the schema from DD §6."*

The developer implementing Story 3.1 must also create the `profiles` table migration at that point, which is not stated explicitly.

**Recommendation:** Add one AC to Story 3.1: *"Given the backend is set up, Then a Supabase migration creates the `profiles` table (`id`, `user_id`, `subscription_status`, `stripe_customer_id`, `native_language`, `hover_to_pause`) before any auth endpoint is live."*

**MC-02: No CI/CD pipeline story**

No story sets up a CI gate for linting, type checking, or running the Vitest suite. The NFR test coverage targets (A-08: ~80% backend, ~70% stores) have no enforcement mechanism in the epics.

**Recommendation:** Add CI setup as a sub-task of Story 1.1 or as a developer chore. Not blocking for MVP, but without it the coverage targets in A-08 are aspirational rather than enforced.

### Epic Quality Verdict

**PASS with two minor concerns.** Epic and story structure is high quality: all epics deliver clear user value, all stories are independently completable, no forward dependencies exist, and all ACs follow BDD format with measurable outcomes. MC-01 and MC-02 are implementation notes, not structural defects — they do not block development from starting.

---

## Summary and Recommendations

### Overall Readiness Status

**READY**

All planning documents are complete, aligned, and consistent. The project may proceed to Phase 4 implementation.

### Critical Issues Requiring Immediate Action

None. No blocking issues were found.

### Recommended Next Steps

1. **Address MC-01 before implementing Story 3.1.** Add an explicit AC to Story 3.1 specifying that the `profiles` Supabase migration must be created and applied as part of that story, so the developer knows to create the table schema when building the auth endpoints — not wait until Story 3.4.

2. **Add CI setup as a sub-task of Story 1.1.** Define the Vitest pipeline (lint + type check + unit test run on PR) so that the A-08 coverage targets (~80% backend, ~70% stores) have an enforcement gate from the very first sprint.

3. **Begin Phase 4 with `/bmad-sprint-planning`** to break the 4 epics into a sequenced sprint plan. Epic 1 → Epic 2 → Epic 3 → Epic 4 is the correct implementation order. Alternatively, run `/bmad-create-story` to prepare the first story for implementation.

### Assessment Summary

| Category | Status | Issues Found |
|----------|--------|-------------|
| PRD Analysis (FRs + NFRs) | ✓ Complete | 0 |
| FR Coverage (28 FRs → epics) | ✓ 100% coverage | 0 |
| UX Alignment | ✓ Aligned | 0 warnings |
| Epic Quality | ✓ PASS | 2 minor concerns |
| **Total** | **READY** | **0 blocking, 2 minor** |

### Final Note

This assessment found **2 minor concerns** across 1 category (Epic Quality). Neither concern blocks implementation. The planning artifacts — URS, SRS, DD, and epics.md — form a complete, consistent, and implementation-ready specification for the Say Again YouTube Plugin MVP.

---

*Assessment completed: 2026-06-16*
*Assessor: BMad Implementation Readiness Workflow*
*Output: `_bmad-output/planning-artifacts/implementation-readiness-report-2026-06-16.md`*
