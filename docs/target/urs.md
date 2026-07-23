# URS — SayAgain YouTube Extension
**Updated:** 2026-07-23 | **Status:** Draft

---

## 1. Purpose

SayAgain is a browser extension for YouTube. It lets a language learner select any phrase from a video, instantly replay the moment it was spoken, and save it as a phrase card linked to the exact timestamp. Saved phrases feed into a full review cycle: spaced repetition, translation lookup, and export to external study tools. The goal is a personal, replayable phrase library built from real videos — and a system for retaining what you hear.

---

## 2. Users

| User | Description |
|---|---|
| Language Learner | Primary user. Watches YouTube to study a foreign language. Wants to capture and revisit natural speech. |

Users access the extension in one of three tiers:

| Tier | Storage | Card Limit |
|---|---|---|
| Anonymous | Local storage (browser) | 100 cards |
| Registered (free) | Cloud database | 100 cards |
| Subscribed | Cloud database | Unlimited |

---

## 3. User Needs

| ID | Need |
|---|---|
| UN-01 | While watching a video, I need to select a phrase from subtitles or on-screen text without leaving the video. |
| UN-02 | I need to immediately hear how the phrase was spoken before deciding to save it. |
| UN-03 | I need to save a phrase so I can come back to it later. |
| UN-04 | I need the saved phrase to stay connected to the exact moment in the video where it appeared. |
| UN-05 | I need to see my saved phrases while watching a video without leaving YouTube. |
| UN-05b | I need a dedicated full-screen page where I can browse, search, and manage my entire phrase collection. |
| UN-06 | I need to replay any saved phrase directly from my phrase list, returning to the original video moment. |
| UN-07 | I need to remove saved phrases I no longer want. |
| UN-08 | I need to configure how much context is captured around a selected phrase — either the phrase only, or a configurable number of surrounding subtitle sentences. |
| UN-09 | I need to configure whether the video stops at the end of a replay or continues playing, so I can choose between focused review and uninterrupted watching. |
| UN-10 | I need to review my saved phrases on a spaced repetition schedule so I can retain them over time. |
| UN-11 | I need to export my phrase collection to a format compatible with other study tools such as Anki or CSV. |
| UN-12 | I need to see a translation of the selected phrase in my native language as soon as the phrase card opens, so I understand its meaning without leaving the video. |
| UN-22 | I need to configure my native language in settings so that all translations are displayed in the language I understand. |
| UN-13 | I need my phrase collection to be available across all my devices. |
| UN-14 | I need the extension to work in my preferred browser. |
| UN-15 | I need the video to pause automatically when I hover over subtitles so I have time to read and select a phrase without it disappearing, and I need to be able to turn this behavior on or off. |
| UN-16 | I need to see how many phrase cards I have left before reaching my limit. |
| UN-17 | I need to be able to upgrade to a subscription to save unlimited phrase cards. |
| UN-18 | I need to know that my cards can be recovered if I resubscribe within 30 days of canceling. |
| UN-19 | I need to see a live transcript of what has been said in the current video so I can navigate back to any moment. |
| UN-20 | I need to click a word in the transcript to jump to that moment in the video and open a phrase card. |
| UN-21 | I need to search the transcript for a word and see a list of timestamps showing where it was said. |
| UN-23 | I need to control how many cards I review in each session so I can fit review into the time I have available. |
| UN-24 | I need to see my review progress over time so I can stay motivated and track my retention. |
| UN-25 | I need to be able to review my saved phrases even when I don't have an internet connection. |

---

## 4. User Stories

**Capture flow**

- As a learner, when hover-to-pause is enabled and I hover over the subtitle area, the video pauses automatically so I can read and select a phrase without it disappearing.
- As a learner, when I move my cursor away from the subtitle area, the video resumes from where it paused.
- As a learner, when I select a word or phrase from YouTube subtitles, a phrase card appears so that I can take action on it without disrupting playback.
- As a learner, I can press Replay on the phrase card so the video jumps back to the phrase's timestamp and plays it again.
- As a learner, I can press Save on the phrase card so the phrase is stored with its source video, the exact moment it was spoken, and today's date.
- As a learner, I can dismiss the phrase card so the video continues without saving anything.

**Configuration flow**

- As a learner, I can access the settings panel from the YouTube sidebar while watching a video, and from the library page without having to return to YouTube.
- As a learner, on my first phrase selection the extension asks me once to pick my native language from a searchable list, so translations come in the language I actually learn in — it never guesses from my browser language, which is often not the language I want translations in.
- As a learner, I can configure my native language in settings so that translations on phrase cards appear in the language I understand.
- As a learner, I can open extension settings and choose the capture mode: phrase only, or phrase with surrounding context.
- As a learner, when context mode is enabled, I can set how many sentences before and after the selected phrase are included, so the saved card and replay cover the full context I want.
- As a learner, I can configure whether the video pauses at the end of a replay or continues playing, so I can decide between focused review and uninterrupted watching.
- As a learner, I can toggle hover-to-pause on or off in settings so I can decide whether hovering over subtitles automatically pauses the video.
- As a learner, I can set a default daily review limit in settings so the session start screen is pre-filled with my preferred number of cards.

**Sidebar flow** (while watching YouTube)

- As a learner, I can open a sidebar panel while watching YouTube to see my saved phrases without leaving the video.
- As a learner, I can toggle "current video only" in the sidebar so the list shows only phrases captured from the video I am currently watching.
- As a learner, I can click any saved phrase card in the sidebar so the video seeks to the exact timestamp and plays the phrase.
- As a learner, I can delete a saved phrase from the sidebar so my collection stays relevant.

**Library page flow** (full-screen, new browser tab)

- As a learner, I can open a full library page from the extension to browse my entire phrase collection in one place.
- As a learner, I can search my library by phrase text so I can find a specific phrase quickly.
- As a learner, I can filter my library by video so I can see all phrases captured from a particular video.
- As a learner, I can combine search and video filter at the same time.
- As a learner, I can click any phrase card in the library to open that video at the exact timestamp.

**Spaced repetition flow**

- As a learner, before starting a review session I can see how many cards are due and set how many I want to review, so I can fit the session into the time I have.
- As a learner, I can start a review session where saved phrases are presented one by one according to a spaced repetition schedule.
- As a learner, when a review card opens, the original video moment plays automatically so I can try to understand the phrase by ear before seeing the text.
- As a learner, I can reveal the phrase text and translation after listening, so I can check whether I understood correctly.
- As a learner, I can replay the video moment as many times as I need before rating myself.
- As a learner, I rate each phrase on a four-point scale so the schedule adjusts precisely based on how well I remembered it.
- As a learner, if I have no internet connection, I can still complete a review session using phrase text only, so my study habit is not broken by connectivity issues.
- As a learner, if a video has been deleted or made private, I can still see the phrase text and translation during review so the card remains useful even without playback.
- As a learner, when a review session ends, I can see a summary showing how many cards I reviewed and the breakdown of my ratings, so I can reflect on how the session went.

**Statistics flow**

- As a learner, I can see how many cards I reviewed each day over the last 30 days so I can understand my study habits.
- As a learner, I can see my current review streak in consecutive days so I stay motivated to review daily.
- As a learner, I can see my overall retention rate so I understand how well I am retaining the phrases I have saved.
- As a learner, I can see how many times I have reviewed a specific phrase card so I know which phrases are hardest for me.

**Export flow**

- As a learner, I can export my saved phrases as a CSV or Anki-compatible file so I can continue studying in other tools.

**Translation flow**

- As a learner, when a phrase card opens after I select text from subtitles, I can see an automatic translation of the phrase in my configured native language so I understand it without leaving the video.
- As a learner, when I open a saved phrase card in the library or a review session, I can see the translation that was captured at save time.

**Sync and access flow**

- As a learner, I can sign in to an account so my phrase collection syncs across all my devices.
- As a learner, I can use the extension in Chrome, Firefox, and Safari.

**Transcript flow**

- As a learner, I can open a collapsible overlay panel showing a live transcript of everything said in the video so far.
- As a learner, I can collapse and expand the transcript overlay without losing my scroll position.
- As a learner, I can click any word in the transcript so the video jumps to that moment and a phrase card opens, following the same flow as selecting from subtitles directly.
- As a learner, I can search the transcript by typing at least 3 characters and see a list of up to 50 timestamps where the word appears.
- As a learner, I can click a search result to jump to that video moment and open a phrase card while the result list stays visible.
- As a learner, I can close the search results with an X button to return to the full transcript view.

**Limit and upgrade flow**

- As a learner, when I reach my 100-card limit, I can still view and replay all my saved phrases but cannot save new ones until I upgrade.
- As a learner, I can subscribe to remove the card limit and save an unlimited number of phrases.

**Cancellation flow**

- As a learner, when I cancel my subscription, I see a banner telling me I can get my cards back if I resubscribe within 30 days.
- As a learner, if I resubscribe within 30 days, all my archived cards are restored automatically.
- As a learner, if I do not resubscribe within 30 days, I understand that cards above 100 are permanently deleted.

---

## 5. User-Facing Constraints

| ID | Constraint |
|---|---|
| CON-02 | Anonymous users store phrase data in local browser storage. Registered and subscribed users store data in the cloud. |
| CON-04 | The extension must not interrupt or block video playback during normal use. |
| CON-06 | The extension must not collect or transmit user data externally without explicit user consent. Cloud storage requires account creation. |
| CON-07 | The extension must not download, cache, or store YouTube video or audio content outside of YouTube's own player. Replay always streams through YouTube. |
| CON-08 | Anonymous and registered free users are limited to 100 saved phrase cards. At the limit, saving new cards is blocked but all existing cards remain fully accessible. |
| CON-09 | After subscription cancellation, cards above 100 are immediately archived and hidden from the user. A banner is shown: "Resubscribe and your cards will come back." If the user does not resubscribe within 30 days, archived cards are permanently deleted and the account returns to the free tier. |
