# URS — SayAgain YouTube Extension
**Updated:** 2026-07-31 | **Status:** Draft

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

Needs UN-50 and above were first written for the MVP stage (`docs/mvp/urs.md`) and are
repeated here because the vision is a superset of every stage, not because they are new.
**The ids are the same ids** — the UN namespace is shared across stages, so UN-58 here and
UN-58 in `mvp/urs.md` are one need at two levels of ambition. Where the target wants more
than the MVP shipped, the wording below is the target's, and the difference is called out
in the row.

| ID | Need |
|---|---|
| UN-50 | I need to create an account and sign in so my phrases are stored in the cloud and not lost if I change browsers or computers. |
| UN-51 | I need to stay signed in over time without re-entering my password, until I choose to sign out. |
| UN-52 | I need to reset my password if I forget it, so I don't lose access to my account. |
| UN-53 | I need to sign up and sign in with my Google account, so I don't have to create and remember another password. |
| UN-54 | I need to cancel or manage my subscription myself, without contacting support — and to see plainly what happens to my cards when I do (CON-09). |
| UN-55 | On my very first video, I need a visible one-time invitation showing me how a phrase is captured, so I discover the core gesture instead of staring at a clean screen. |
| UN-56 | If I start capturing before I have chosen my translation language, I need to not be trapped: the capture popup should still open and let me save, and offer me an inline way to choose the language, filling in the translation afterwards. |
| UN-57 | While watching, I need clear over-the-video notices when something needs my attention (no subtitles here, card limit reached), when I'm offline, or when a save succeeded — so I'm not left guessing. |
| UN-58 | I need to repeat a phrase on demand as many times as I want, and to be able to set the two ends of the repeated stretch myself — nudging the start earlier or the end later when the automatic boundaries cut a word off — so I can drill exactly the piece of speech I am working on. *(The MVP ships the on-demand loop over the captured fragment; adjustable start/end bounds are the target's addition.)* |
| UN-59 | While watching, I need the subtitles shown as a readable strip — the current line clear, earlier lines available to scroll back through, and the current word highlighted as it is spoken — so I can follow along and pick any phrase to capture from it. I need this on **every** video that has captions at all, whatever format the captions arrive in. *(The MVP's strip draws only where a machine-readable caption track is available and otherwise steps aside for YouTube's own captions; covering the remaining tracks is the target's addition.)* |
| UN-60 | When no video is open — on the YouTube home feed, search results, or a channel page — I need a visible way into my saved cards, so I can review my collection without first opening some video. |
| UN-61 | I need the extension's page-level surfaces to match the light/dark theme I chose on YouTube, so the plugin looks native instead of clashing with the page. |
| UN-62 | When a YouTube page opens or I move between pages, I need the extension's own on-screen parts to appear only after the page has loaded and settled — never flashing in early and then jumping or disappearing. Moving to another video must bring the extension with me promptly and only once, and even if YouTube changes how it works internally the extension must keep following me between pages rather than going dead. |
| UN-63 | While an ad is playing, I need the extension to leave the subtitles alone — I must not be able to select or save a "phrase" from ad text, and hovering must not pause the ad — so I never capture ad wording or fight the ad. |
| UN-64 | When I review, I need each card to play its own moment right where I am — without jumping me from video to video or reloading the page — so one session can mix cards from many different videos, whether I started the session from a video page or from the library page. |
| UN-65 | I need subtitles to be there when I open a video that has them, without me hunting for the caption button and picking a track every time — and in the language actually being spoken, not a translation. If I turn subtitles off, I need them to stay off: for the rest of that video, and — if I have set them off for my account generally — on the videos I open afterwards too, instead of being switched back on each time. And while the extension is still fetching them, I need it to show me that it is working on it rather than telling me this video has no subtitles when it plainly does. *(The MVP honours a mid-video switch-off for that video; honouring a standing account-level preference across videos is the target's addition — see `target/srs.md` §4.12.)* |

---

## 4. User Stories

**Capture flow**

- As a learner, when hover-to-pause is enabled and I hover over the subtitle area, the video pauses automatically so I can read and select a phrase without it disappearing.
- As a learner, when I move my cursor away from the subtitle area, the video resumes from where it paused.
- As a learner, when I select a word or phrase from YouTube subtitles, a phrase card appears so that I can take action on it without disrupting playback.
- As a learner, I can press Replay on the phrase card so the video jumps back to the phrase's timestamp and plays it again.
- As a learner, I can press Save on the phrase card so the phrase is stored with its source video, the exact moment it was spoken, and today's date.
- As a learner, I can dismiss the phrase card so the video continues without saving anything.
- As a learner, on my very first video the extension shows me once, visibly, how a phrase is captured, so I do not have to guess the gesture (UN-55).
- As a learner, opening a video that has subtitles is enough to get them: the extension switches them on for me and picks the track in the language actually being spoken, so I never hunt for the caption button or pick from a track list (UN-65).
- As a learner, if I switch subtitles off while watching, they stay off for that video — the extension does not turn them back on behind me, and the strip goes with them.
- As a learner, if I have set subtitles off for my account generally, I need that respected on every video I open, rather than being switched back on each time. *(Target ambition — the MVP switches captions on for each new video whatever my standing preference; `target/srs.md` §4.12.)*
- As a learner, while the extension is still fetching the subtitles I see that it is working on it, rather than being told this video has none when it plainly does.
- As a learner, I see the video's subtitles as a readable strip inside the player: the line being spoken is sharp, the lines around it are dimmed, and the word being spoken right now is highlighted as I hear it (UN-59).
- As a learner, I can scroll or click back through earlier lines of the strip to re-read something that has already gone by, and a single control returns me to the live line.
- As a learner, I can click a line in the strip to send the video back to the moment that line was spoken.
- As a learner, I can select a phrase directly out of the strip and get the same phrase card as selecting from the native caption line.
- As a learner, I get the strip on every video that has captions at all, whatever format its caption track arrives in; where the extension cannot read the captions it steps aside and YouTube's own captions stay exactly as they were (UN-59).
- As a learner, I can put a phrase on repeat and hear it over and over while I practise, and stop it whenever I like (UN-58).
- As a learner, I can nudge the start and the end of the repeated stretch myself, so a loop that clips the first or last word can be widened until it holds the whole phrase (UN-58).

**Configuration flow**

- As a learner, I can access the settings panel from the YouTube sidebar while watching a video, and from the library page without having to return to YouTube.
- As a learner, on my first phrase selection the extension asks me once to pick my native language from a searchable list, so translations come in the language I actually learn in — it never guesses from my browser language, which is often not the language I want translations in.
- As a learner, if I start capturing before I have picked a translation language, I am not stopped: the phrase card still opens, I can still save the phrase, and the card itself offers me the language list — once I choose, the translation fills itself in on that card and on anything I saved without one (UN-56).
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

**Dashboard flow** (YouTube pages with no video open)

- As a learner, on the YouTube home feed, in search results or on a channel page, I can see a visible way into my saved cards without first opening some video (UN-60).
- As a learner, opening it gives me the same cards panel I get while watching, minus the filters that only make sense with a video open.
- As a learner, playing a card from there takes me to that card's video at its exact moment.
- As a learner, I can open settings from there too, without a video being open.
- As a learner, whether I left this panel open or closed is remembered separately from the one on the watch page, so neither surprises me by opening itself.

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
- As a learner, each card plays its own moment right where I am, so a session can mix cards from many different videos without ever navigating me away or reloading the page (UN-64).
- As a learner, I get that same in-place playback whether I started the session from a video page or from the library page.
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

**Sign-in and account flow**

- As a learner, I can create an account and sign in, so my phrases live in the cloud and survive changing browser or computer (UN-50).
- As a learner, everything I saved before signing in comes with me into the account rather than being left behind.
- As a learner, I stay signed in from one day to the next without re-entering my password, until I choose to sign out (UN-51).
- As a learner, if I forget my password I can reset it myself and get back into my account (UN-52).
- As a learner, I can sign up and sign in with my Google account instead of creating another password (UN-53).
- As a learner, I can see at a glance whether I am signed in and on which plan.
- As a learner, I can sign out, and my collection stays reachable on that machine afterwards.
- As a learner, I can cancel or change my subscription myself, from inside the extension, without writing to anyone (UN-54).
- As a learner, before I cancel I am told plainly what happens to the cards above the free limit and how long I have to change my mind (CON-09).

**Sync and access flow**

- As a learner, I can sign in to an account so my phrase collection syncs across all my devices.
- As a learner, I can use the extension in Chrome, Firefox, and Safari.

**Fitting into the page flow**

- As a learner, when something needs my attention while I am watching — this video has no subtitles, I have hit my card limit, I am offline, a save went through — I see a clear notice over the video instead of having to work it out (UN-57).
- As a learner, the extension's page-level surfaces follow the light or dark theme I already chose on YouTube, without a theme setting of its own to keep in step (UN-61).
- As a learner, the extension's own on-screen parts appear only once the page has loaded and settled, never flashing in early and then jumping or vanishing (UN-62).
- As a learner, moving to another video brings the extension with me promptly and exactly once, and it keeps following me between pages even if YouTube changes how it navigates internally (UN-62).
- As a learner, while an ad is playing the extension leaves the subtitle area alone: I cannot select or save ad text, and hovering does not pause the ad — while my saved cards stay readable throughout (UN-63).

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
