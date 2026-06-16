# URS — SayAgain MVP
**Updated:** 2026-06-16 | **Status:** Approved

---

## 1. Purpose

This document defines the user requirements for the **MVP stage** of SayAgain. It is a subset of `docs/target/urs.md`. The MVP delivers the core capture-and-review loop plus accounts and subscription, so we can validate two hypotheses at once: that learners build a daily phrase-capture habit, and that they will pay to lift the card limit.

IDs (UN-XX, CON-XX) are inherited from `docs/target/urs.md` for traceability; gaps in the sequence are features deferred to later stages. MVP-specific needs are numbered from UN-50.

---

## 2. Users

| User | Description |
|---|---|
| Language Learner | Primary user. Watches YouTube to study a foreign language. Wants to capture and revisit natural speech. |

Tiers:

| Tier | Storage | Card Limit |
|---|---|---|
| Anonymous | Local storage (browser) | 100 cards |
| Registered (free) | Cloud (Supabase) | 100 cards |
| Subscribed | Cloud (Supabase) | Unlimited |

---

## 3. User Needs

| ID | Need |
|---|---|
| UN-01 | While watching a video, I need to select a phrase from subtitles without leaving the video. |
| UN-02 | I need to immediately hear how the phrase was spoken before deciding to save it. |
| UN-03 | I need to save a phrase so I can come back to it later. |
| UN-04 | I need the saved phrase to stay connected to the exact moment in the video where it appeared. |
| UN-05 | I need to see my saved phrases while watching a video without leaving YouTube. |
| UN-06 | I need to replay any saved phrase directly from my phrase list, returning to the original video moment. |
| UN-07 | I need to remove saved phrases I no longer want. |
| UN-12 | I need to see a translation of the selected phrase in my native language as soon as the phrase card opens, so I understand its meaning without leaving the video. |
| UN-22 | I need to configure my native language in settings so that all translations are displayed in the language I understand. |
| UN-13 | I need my phrase collection to be available across all my devices. |
| UN-14 | I need the extension to work in my preferred browser. |
| UN-15 | I need the video to pause automatically when I hover over subtitles so I have time to read and select a phrase, and I need to be able to turn this behavior on or off. |
| UN-16 | I need to see how many phrase cards I have left before reaching my limit. |
| UN-17 | I need to be able to upgrade to a subscription to save unlimited phrase cards. |
| UN-50 | I need to create an account and sign in so my phrases are stored in the cloud and not lost if I change browsers. |
| UN-51 | I need to stay signed in over time without re-entering my password, until I choose to sign out. |
| UN-52 | I need to reset my password if I forget it, so I don't lose access to my account. |
| UN-53 | I need to sign up and sign in with my Google account, so I don't have to create and remember another password. |
| UN-54 | I need to cancel or manage my subscription myself, without contacting support. |

---

## 4. User Stories

**Capture flow**

- As a learner, when hover-to-pause is enabled and I hover over the subtitle area, the video pauses automatically so I can read and select a phrase without it disappearing.
- As a learner, when I move my cursor away from the subtitle area, the video resumes from where it paused.
- As a learner, when I select a word or phrase from YouTube subtitles, a phrase card appears so that I can take action on it without disrupting playback.
- As a learner, I can press Replay on the phrase card so the video jumps back to the phrase's timestamp and plays it again.
- As a learner, I can press Save on the phrase card so the phrase is stored with its source video, the exact moment it was spoken, today's date, and translation.
- As a learner, I can dismiss the phrase card so the video continues without saving anything.

**Configuration flow**

- As a learner, I can access the settings panel from the YouTube sidebar while watching a video.
- As a learner, on my first phrase selection the extension asks me which language I want to see translations in — I can type to find it quickly in the list — so I set it once before any translation appears.
- As a learner, I can configure my native language in settings so that translations on phrase cards appear in the language I understand.
- As a learner, I can toggle hover-to-pause on or off in settings so I can decide whether hovering over subtitles automatically pauses the video.

**Sidebar flow** (while watching YouTube)

- As a learner, I can open a sidebar panel while watching YouTube to see my saved phrases without leaving the video.
- As a learner, I can toggle "current video only" in the sidebar so the list shows only phrases captured from the video I am currently watching.
- As a learner, I can click any saved phrase card in the sidebar so the video seeks to the exact timestamp and plays the phrase.
- As a learner, I can delete a saved phrase from the sidebar so my collection stays relevant.

**Translation flow**

- As a learner, when a phrase card opens after I select text from subtitles, I can see an automatic translation of the phrase in my configured native language so I understand it without leaving the video.
- As a learner, when I open a saved phrase card in the sidebar, I can see the translation that was captured at save time.

**Account and sync flow**

- As a learner, I can sign up and sign in to an account so my phrase collection is stored in the cloud and available across all my devices.
- As a learner, I can sign up and sign in with my Google account instead of an email and password, so I don't have to manage another password.
- As a learner, when I sign up with an email and password, I confirm my email address by entering a code from a confirmation email before my account becomes active, so the account is tied to an address I control.
- As a learner, if I forget my password, I can request a reset code by email and set a new password, so I regain access without losing my phrases.
- As a learner, when I sign in for the first time, the phrases I saved locally are uploaded to my account so I don't lose them.
- As a learner, I stay signed in over time without re-typing my password, until I explicitly sign out.
- As a learner, I can use the extension in Chrome and Firefox.

**Limit and upgrade flow**

- As a learner, when I reach my 100-card limit, I can still view and replay all my saved phrases but cannot save new ones until I upgrade.
- As a learner, I can see how many cards I have left before reaching the limit.
- As a learner, I sign in (or create an account) before subscribing, so my subscription is tied to my account and stays with my phrases.
- As a learner, I can subscribe to remove the card limit and save an unlimited number of phrases.
- As a learner, I can open a billing page from the extension to manage or cancel my subscription myself.
- As a learner, when my subscription ends, my account returns to the free tier; my existing cards stay viewable, but I cannot save new ones while I am over the 100-card limit.

---

## 5. User-Facing Constraints

| ID | Constraint |
|---|---|
| CON-02 | Anonymous users store phrase data in local browser storage. Registered and subscribed users store data in the cloud. |
| CON-04 | The extension must not interrupt or block video playback during normal use. |
| CON-06 | The extension must not collect or transmit user data externally without explicit user consent. Cloud storage requires account creation. Selected phrase text is sent to a third-party translation service; this is disclosed to the user. |
| CON-07 | The extension must not download, cache, or store YouTube video or audio content outside of YouTube's own player. Replay always streams through YouTube. |
| CON-08 | Anonymous and registered free users are limited to 100 saved phrase cards. At the limit, saving new cards is blocked but all existing cards remain fully accessible. |

---

## 6. Out of Scope for MVP

Deferred to later stages (see `docs/target/urs.md`):

- Full-screen library page with search and video filter (UN-05b)
- Context window / capture mode configuration (UN-08)
- Post-replay behavior toggle (UN-09)
- Spaced repetition review and session controls (UN-10, UN-23, UN-25)
- Export to CSV / Anki (UN-11)
- Review statistics (UN-24)
- 30-day card recovery / archival after cancellation (UN-18)
- Live transcript panel with clickable words and search (UN-19, UN-20, UN-21)
- Safari support (Chrome and Firefox only in MVP)
