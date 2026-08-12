# URS — SayAgain MVP
**Updated:** 2026-08-12 | **Status:** Approved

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
| UN-10 | I need to review my saved phrases on a spaced repetition schedule so I can retain them over time. |
| UN-23 | I need to control how many cards I review in each session so I can fit review into the time I have available. |
| UN-25 | I need to be able to review my saved phrases even when I don't have an internet connection. |
| UN-12 | I need to see a translation of the selected phrase in my native language as soon as the capture popup opens, so I understand its meaning without leaving the video. |
| UN-22 | I need to configure my native language in settings so that all translations are displayed in the language I understand. |
| UN-13 | I need my phrase collection to be available across all my devices. |
| UN-14 | I need the extension to work in my preferred browser — Chrome or Firefox on desktop, behaving the same in both. (Chrome 111 or newer, Firefox 128 or newer; Safari, Firefox for Android and mobile browsers are out of scope for the MVP — `srs.md` NFR18, CON-01.) |
| UN-15 | I need the video to pause automatically when I hover over subtitles so I have time to read and select a phrase, and I need to be able to turn this behavior on or off. |
| UN-16 | I need to see how many phrase cards I have left before reaching my limit. |
| UN-17 | I need to be able to upgrade to a subscription to save unlimited phrase cards. |
| UN-50 | I need to create an account and sign in so my phrases are stored in the cloud and not lost if I change browsers. |
| UN-51 | I need to stay signed in over time without re-entering my password, until I choose to sign out. |
| UN-52 | I need to reset my password if I forget it, so I don't lose access to my account. |
| UN-53 | I need to sign up and sign in with my Google account, so I don't have to create and remember another password. |
| UN-54 | I need to cancel or manage my subscription myself, without contacting support. |
| UN-55 | On my very first video, I need a visible one-time invitation showing me that I capture a phrase by selecting subtitle text, so I discover the core gesture instead of staring at a clean screen. |
| UN-56 | If I start capturing before I have chosen my translation language, I need to not be trapped: the capture popup should still open and let me save, and offer me an inline way to choose the language, filling in the translation afterwards. |
| UN-57 | While watching, I need clear over-the-video notices when something needs my attention (no subtitles here, card limit reached), when I'm offline, or when a save succeeded — so I'm not left guessing. |
| UN-58 | I need to repeat (loop) a phrase or the current line on demand, so I can hear it again as many times as I want while deciding or practising. |
| UN-59 | While watching, I need the subtitles shown as a readable strip — the current line clear, earlier lines available to scroll back through, and the current word highlighted as it is spoken — so I can follow along and pick any phrase to capture from it. |
| UN-60 | When no video is open — on the YouTube home feed, search results, or a channel page — I need a visible way into my saved cards, so I can review my collection without first opening some video. |
| UN-61 | I need the extension's page-level surfaces to match the light/dark theme I chose on YouTube, so the plugin looks native instead of clashing with the page. |
| UN-62 | When a YouTube page opens or I move between pages, I need the extension's own on-screen parts to appear only after the page has loaded and settled — never flashing in early and then jumping or disappearing — so the plugin feels like part of the page instead of a glitch. Switching to another video must bring the extension with me promptly and only once, and even if YouTube changes how it works internally the extension must keep following me between pages rather than going dead. |
| UN-63 | While an ad is playing, I need the extension to leave the subtitles alone — I must not be able to select or save a "phrase" from ad text, and hovering must not pause the ad — so I never capture ad wording or fight the ad. |
| UN-64 | When I review, I need each card to play its own moment right where I am — without jumping me from video to video or reloading the page — so one session can mix cards from different videos. |
| UN-65 | I need subtitles to be there when I open a video that has them, without me hunting for the CC button and picking a track every time — and in the language actually being spoken, not a translation. If I do turn subtitles off myself, I need them to stay off. And while the extension is still fetching them, I need it to show me that it is working on it rather than telling me this video has no subtitles when it plainly does. |
| UN-66 | I need to switch the extension off and back on from the browser toolbar, without going to the extensions page — so that when I just want to watch YouTube, SayAgain is out of my way in one click, and one click brings it back exactly as I left it. Installing it should still start it working by itself, without a first click. |
| UN-67 | I need to know exactly what SayAgain reports back about my use of it, and I need that to be nothing about me and nothing about what I watch — no email, no video, no title, no address, no phrase — so that using it to learn a language does not also mean handing over a record of my viewing. And if I remove it and am asked why, that must be one optional question with a short list of answers to click, never a question about who I am. |
| UN-68 | When I install SayAgain — or when it updates itself in the background — I need it to start working in the YouTube tabs I already have open, by itself. I should not have to know that a web page has to be reloaded before a browser extension reaches it, and I must not be left looking at a video with the extension installed, switched on, and nothing on the screen. And if my browser is too old to run it at all, I need to be told that **before** I install it, instead of installing something that then silently does nothing. |

---

## 4. User Stories

**Capture flow**

- As a learner, when hover-to-pause is enabled and I hover over the subtitle area, the video pauses automatically so I can read and select a phrase without it disappearing.
- As a learner, when I move my cursor away from the subtitle area, the video resumes from where it paused.
- As a learner, when I select a word or phrase from the subtitles, the capture popup appears so that I can take action on it without disrupting playback.
- As a learner, I can press Replay on the capture popup so the video jumps back to the phrase's timestamp and plays it again.
- As a learner, I can press Loop on the capture popup so the phrase plays again and again until I stop it.
- As a learner, I can press Save on the capture popup so the phrase is stored with its source video, the exact moment it was spoken, today's date, and translation.
- As a learner, I can dismiss the capture popup so the video continues without saving anything.
- As a first-time learner, a one-time hint invites me to select a phrase from the subtitles; it disappears for good after my first save or when I close it.
- As a learner who hasn't set a language yet, the capture popup shows a "Choose language" chip where the translation would be; I can still save, and the translation is filled in once I pick a language.

**Configuration flow**

- As a learner, I can open settings while watching a video (from the cards panel header) as a centered window over the video.
- As a learner, on my first phrase selection the extension asks me which language I want to see translations in — I can type to find it quickly in the list — so I set it once before any translation appears.
- As a learner, I can configure my native language in settings so that translations in the capture popup and on saved cards appear in the language I understand.
- As a learner, I can toggle hover-to-pause on or off in settings so I can decide whether hovering over subtitles automatically pauses the video.

**Cards panel flow** (while watching YouTube)

- As a learner, I can open and close the cards panel from a Cards button in the player control bar; the button shows how many cards I have. The panel slides in over the video (or over the page recommendations on a full watch page) and takes no permanent space.
- As a learner, I can toggle "current video only" in the cards panel so the list shows only phrases captured from the video I am currently watching.
- As a learner, I can click any saved card in the cards panel so the video seeks to the exact timestamp and plays the phrase.
- As a learner, I can delete a saved card from the cards panel so my collection stays relevant.

**Dashboard flow** (no video open)

- As a learner on the YouTube home feed, search results, or a channel page, I see a small tab at the right edge of the page showing a compact count of my cards, so I know my collection is reachable from here.
- As a learner, I can click that tab so my cards panel slides in over the page — the same panel I know from the watch page, minus the "current video only" filter (there is no current video).
- As a learner, I can click a card in that panel so the browser navigates to the card's video at the right moment and plays the phrase.
- As a learner, I can open settings from the panel header on these pages too, without needing a video player.

**Spaced repetition flow**

- As a learner, I see a review button in the cards panel header with a badge telling me how many cards are due today, so the review loop is something I notice rather than something I have to go looking for.
- As a learner, I press it and a small start screen appears inside the panel: how many cards are due, a stepper for how many I want to do now, and Start.
- As a learner, when nothing is due, that same button opens an "all caught up" screen telling me when the next card comes back — I am never dropped into an empty session.
- As a learner, when a card opens it immediately plays the moment I saved, and I see nothing but my progress through the session and a "Show answer" button — so I listen first and try to understand before I see the words.
- As a learner, I can replay or loop the moment as many times as I like before revealing the answer.
- As a learner, when I press "Show answer" I see the phrase, its translation, the video title and the timestamp, plus four buttons — Again, Hard, Good, Easy — each showing when that choice will bring the card back.
- As a learner, the next card starts playing straight away after I rate, even when it comes from a different video, and my YouTube page is not reloaded or navigated anywhere.
- As a learner, if the card's video was deleted or made private, or I am offline, the card still works: it shows the phrase as text and I can still rate it.
- As a learner, I can abort a session at any point; everything I already rated stays rated.
- As a learner, when the session ends I see how many cards I reviewed and the breakdown of the ratings I gave, so I can see how it went.
- As a learner with no internet, I can still review: the queue and the schedule come from the cards already on my device, and my ratings reach my account by themselves once I am back online.
- As a learner reviewing on two devices, the rating I gave most recently is the one that counts.

**Theme flow**

- As a learner, when I switch YouTube between light and dark, the extension's page-level surfaces (the cards panel, the dashboard tab's panel, settings opened outside the player) switch with it instantly — no reload, no separate setting.
- As a learner, everything the extension draws over the video itself (subtitle strip, capture popup, control-bar pills, in-player windows) stays dark in both themes, like YouTube's own player controls.

**Quiet load & ad flow**

- As a learner opening a watch page, I don't see any of the extension's parts flash on screen before the video player itself has appeared; they show up once the player is there.
- As a learner moving between YouTube pages with no video (home feed, search, a channel), the right-edge cards tab does not blink off and back on with every step — it stays put once the page has settled.
- As a learner, even on a slow connection or an unusual YouTube layout, the extension still appears (it does not wait forever) — but only after the page has had a fair chance to settle.
- As a learner, while an ad is playing I cannot select or save text from the subtitle area, hovering over it does not pause the ad, and playing a saved card waits until the ad is over — so I never capture ad wording or fight the ad. A capture popup I had already opened before the ad stays open so I don't lose my work.

**Rolling subtitles flow**

- As a learner, when I open a video that has subtitles, they come on by themselves in the language being spoken — I do not open YouTube's CC menu or choose a track. If I switch subtitles off myself, the strip goes away with them and stays away until I switch them back on.
- As a learner, while the extension is still fetching the subtitles for a video, I see a quiet shimmer where the strip will be — not a message telling me this video has no subtitles. That message only appears once it is actually true.
- As a learner, I see the subtitles as a strip where the current line is sharp and earlier lines are dimmed; the current word is highlighted as it is spoken, so I can follow along.
- As a learner, I can scroll or click back through earlier lines to re-read them, and a "back to now" control returns me to the live line.
- As a learner, I can select a phrase directly from this subtitle strip to open the capture popup, exactly as I would from the native caption line.

**Translation flow**

- As a learner, when the capture popup opens after I select text from subtitles, I can see an automatic translation of the phrase in my configured native language so I understand it without leaving the video.
- As a learner, when I open a saved card in the cards panel, I can see the translation that was captured at save time.

**Account and sync flow**

- As a learner, I can sign up and sign in to an account so my phrase collection is stored in the cloud and available across all my devices.
- As a learner, I can sign up and sign in with my Google account instead of an email and password, so I don't have to manage another password.
- As a learner, when I sign up with an email and password, I confirm my email address by entering a code from a confirmation email before my account becomes active, so the account is tied to an address I control.
- As a learner, if I forget my password, I can request a reset code by email and set a new password, so I regain access without losing my phrases.
- As a learner, when I sign in for the first time, the phrases I saved locally are uploaded to my account so I don't lose them — **however many I saved before signing up**, not just the first couple of dozen (`srs.md` NFR23, AC-113).
- As a learner, if that upload does not go through, **my phrases stay on my computer** — signing in never empties my collection — and the extension tells me quietly that they are not in the cloud yet, so I know to try again rather than discovering later that they are gone (`srs.md` NFR23, AC-114).
- As a learner, I stay signed in over time without re-typing my password, until I explicitly sign out.
- As a learner, I can use the extension in Chrome and in Firefox on desktop, and it behaves the same way in both (Firefox needs version 128 or newer — `srs.md` NFR18, CON-01).
- As a learner on Firefox, I am asked at install whether SayAgain may collect anonymous usage data, and it collects none unless I say yes (`srs.md` CON-13). On Chrome there is no such prompt and the data is collected.

**Limit and upgrade flow**

- As a learner, when I reach my 100-card limit, I can still view and replay all my saved phrases but cannot save new ones until I upgrade.
- As a learner, I can see how many cards I have left before reaching the limit.
- As a learner, I sign in (or create an account) before subscribing, so my subscription is tied to my account and stays with my phrases.
- As a learner, I can subscribe to remove the card limit and save an unlimited number of phrases.
- As a learner, I can open a billing page from the extension to manage or cancel my subscription myself.
- As a learner, when my subscription ends, my account returns to the free tier; my existing cards stay viewable, but I cannot save new ones while I am over the 100-card limit.
- As a learner, when I cancel, **the cancellation sticks** — even if I subscribe and cancel within the same minute, my account does not quietly stay on the paid tier because two messages from the payment provider arrived in the wrong order (`srs.md` NFR24, AC-115).

**Switching the extension off and on**

- As a learner, I install the extension and it starts working on YouTube by itself — I never have to switch it on first.
- As a learner, I can turn SayAgain off from the browser toolbar and every open YouTube tab goes clean at once, without reloading and without losing my place in the video.
- As a learner, while it is off, the YouTube pages I open afterwards are plain YouTube — their own subtitles are there and behave normally.
- As a learner, I can turn it back on from the same place and the extension comes back on whatever page I am now on, with my cards panel as I left it.
- As a learner, I can see from the toolbar icon whether SayAgain is on or off.
- As a learner, my choice survives closing and reopening the browser.
- As a learner, turning SayAgain off does not sign me out and does not delete anything — turning it back on shows the same account and the same cards.

**What the extension reports back about me**

- As a learner, I can read the complete list of what SayAgain counts about my use of it — in the privacy policy and in the store listing, before I install it — and find nothing in that list about who I am or what I watched.
- As a learner, nothing I select, save, translate or watch is ever part of that counting: not the phrase, not its translation, not the video's title, id or address, not the address of the page I was on, and not my email or anything else about my account.
- As a learner, the counting is not tied to my account: it is labelled with a random number made once on this computer, which is not derived from my email or my account and cannot be traced back to them. Signing out does not clear it, because there is nothing about me in it to clear.
- As a learner, an update that adds this counting never asks me to accept a new browser permission for it — the extension keeps talking to the one address of ours it already talked to for translation and sync, and to nowhere else.
- As a learner, if the counting fails for any reason — our server is down, our server refuses it, the queue is full — I am never shown an error and nothing about the extension behaves differently: a save still saves and a replay still replays.
- As a learner, when I remove the extension a page opens that thanks me and asks one question about why I left, offering a short list of answers to click. It has no place to type and does not ask for my email, and I can close the tab without answering — and if I close it without answering, the random number that labels my counts never reaches them at all: it rides in the part of the address a browser keeps to itself and never sends to a server, so it travels only inside the answer, only if I choose to give one.
- As a learner, this version gives me no switch to turn the counting off, so what I get instead is a plain, complete statement of what is counted and where it goes — and I can decide on that basis whether to install it at all.

**Installing it while I am already watching**

- As a learner, I install SayAgain with a YouTube video already open in another tab, switch to that tab, and it is working there — the subtitle strip and my cards are present and I can capture a phrase, without reloading the page and without losing my place in the video.
- As a learner, when the extension updates itself in the background while I am watching, I do not end up with two of it on the screen, and YouTube's own subtitles are never left switched off with nothing in their place.
- As a learner, the tabs that are not YouTube are left alone entirely.
- As a learner, if my browser is too old to run SayAgain, the store tells me it is not compatible instead of letting me install something that would sit there doing nothing.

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
- Export to CSV / Anki (UN-11)
- Review statistics (UN-24)
- 30-day card recovery / archival after cancellation (UN-18)
- Live transcript panel with clickable words and search (UN-19, UN-20, UN-21)
- Safari support, Firefox for Android, Firefox older than 128 and **Chrome older than 111** (desktop Chrome 111+ and desktop Firefox 128+ only in MVP — `srs.md` NFR18; the Chrome floor is `considerations.md` T-73)
- Starting up in an already-open tab after the extension is **re-enabled** from the browser's own extensions page — install and update are covered, a re-enable is not (`srs.md` §4.20, `dd.md` DD-34)
- Telling a Firefox user that the extension has stopped working because they revoked its site permission (`srs.md` CON-12)

Deferred from the minimalist redesign pass (see `considerations.md` T-52–T-53):

- Microphone / speak-aloud pronunciation practice (T-52)
- Automatic looping / auto-repeat with timing calibration — loop and repeat ship as plain buttons only (T-53)

*(The dashboard (T-50) and light/dark theme switching (T-51) left this list on 2026-07-23 — they are now in scope as UN-60 / UN-61 and Epic 9. Spaced repetition review and session controls (UN-10, UN-23, UN-25) left it on 2026-07-24 — now in scope as SRS §4.17 and Epic 12. Review **statistics** (UN-24), export (UN-11) and the library page (UN-05b) stay deferred, and so does a configurable daily review limit (T-63).)*
