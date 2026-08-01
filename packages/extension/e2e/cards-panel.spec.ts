import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { seedCards, makeCards, makeCard, seedSignedIn, seedSettings, configureBackend, readCards, dragSelectCaption, storageGetAll } from './helpers'

// Stories 5.2 / 5.3 — the redesign's control-bar "Cards" button + the slide-in
// CardsPanel it toggles. The button is Teleported into YouTube's player chrome by
// useControlBarHost (open shadow DOM → Playwright pierces it, so getByRole finds
// it). The panel reads the SAME real cards/filter/limit/offline state the MVP
// Sidebar does, so behaviour matches Epic 1-4. Everything runs against the
// local `youtube-watch-player-cards` snapshot (a sized player + a control bar).

const FIXTURE = 'youtube-watch-player-cards'

// The Cards button lives in the player's control bar; its aria-label is "Cards".
function cardsButton(page: Page) {
  return page.getByRole('button', { name: 'Cards' })
}

// Wait for the app to have mounted (the MVP sidebar toggle is always present once
// the content script is up) so the control-bar host + panel wiring are ready.
async function waitForApp(page: Page) {
  await page.locator('say-again-ui').waitFor({ state: 'attached' })
}

// Feed a captured transcript into the store the way the main-world sniffer does.
// App.vue derives `transcriptStore.captured` from this — without it the footer
// always reports "No subtitles here" (this snapshot ships no transcript), so tests
// that need the count / limit / offline footer must inject one first.
async function injectTranscript(page: Page) {
  await page.evaluate(() => {
    window.postMessage(
      {
        source: 'sayagain-sniffer',
        type: 'timedtext-body',
        videoId: 'SMOKE_TEST',
        body: JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: 'hello world' }] }] }),
      },
      '*',
    )
  })
}

// Open the slide-in panel via the control-bar button.
async function openPanel(page: Page) {
  await waitForApp(page)
  await cardsButton(page).click()
}

test.describe('redesign control-bar Cards button (5.2)', () => {
  test('the Cards button appears in the control bar with a count badge', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await waitForApp(page)

    const btn = cardsButton(page)
    await expect(btn).toBeVisible()
    // The badge next to the cards icon shows the seeded card count.
    await expect(btn).toContainText('3')
  })

  test('clicking the button opens the panel; clicking again closes it', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await waitForApp(page)

    // Closed at first — no seeded phrase from the panel is on screen.
    await expect(page.getByText('seeded phrase 3')).toHaveCount(0)

    await cardsButton(page).click()
    await expect(page.getByText('seeded phrase 3')).toBeVisible()

    // Clicking the same button again toggles the panel shut.
    await cardsButton(page).click()
    await expect(page.getByText('seeded phrase 3')).toHaveCount(0)
  })

  test('the panel Close button (X) shuts the panel', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await expect(page.getByText('seeded phrase 3')).toBeVisible()

    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByText('seeded phrase 3')).toHaveCount(0)
  })
})

test.describe('CardsPanel — list & interactions (5.3)', () => {
  test('shows seeded cards newest-first', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, { phrase_text: 'oldest one' }),
      makeCard(2, { phrase_text: 'middle one' }),
      makeCard(3, { phrase_text: 'newest one' }),
    ])
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    // No list role in the redesign panel, so prove the order geometrically: the
    // newest card sits above the oldest.
    const newest = await page.getByText('newest one').boundingBox()
    const oldest = await page.getByText('oldest one').boundingBox()
    expect(newest).not.toBeNull()
    expect(oldest).not.toBeNull()
    expect(newest!.y).toBeLessThan(oldest!.y)
  })

  test('deleting a card removes it from the list and from storage', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    await expect(page.getByText('seeded phrase 3')).toBeVisible()
    // Newest-first, so the first Delete control belongs to "seeded phrase 3".
    await page.getByRole('button', { name: 'Delete card' }).first().click()

    await expect(page.getByText('seeded phrase 3')).toHaveCount(0)
    await expect.poll(async () => (await readCards(context)).length).toBe(2)
  })

  test('clicking a card from another video navigates to that video', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, {
        video_id: 'OTHER_VID',
        video_url: 'https://www.youtube.com/watch?v=OTHER_VID',
        phrase_text: 'far away line',
        timestamp_seconds: 42,
      }),
    ])
    const page = await openWatch(FIXTURE) // v=SMOKE_TEST
    await openPanel(page)

    await page.getByText('far away line').click()
    await page.waitForURL(/[?&]v=OTHER_VID/)
    expect(page.url()).toContain('v=OTHER_VID')
  })

  test('"This video only" filter narrows the list to the current video', async ({ openWatch, context }) => {
    await seedCards(context, [
      makeCard(1, { video_id: 'SMOKE_TEST', phrase_text: 'this video A' }),
      makeCard(2, { video_id: 'SMOKE_TEST', phrase_text: 'this video B' }),
      makeCard(3, { video_id: 'OTHER_VID', phrase_text: 'other video line' }),
    ])
    const page = await openWatch(FIXTURE) // v=SMOKE_TEST
    await openPanel(page)

    await expect(page.getByText('other video line')).toBeVisible()
    await page.getByRole('button', { name: 'This video only' }).click()

    await expect(page.getByText('other video line')).toHaveCount(0)
    await expect(page.getByText('this video A')).toBeVisible()
    await expect(page.getByText('this video B')).toBeVisible()
    // The filter choice persists to local:ui so it survives the per-/watch re-mount
    // (that survival is what makes the filter auto-apply on SPA navigation).
    await expect
      .poll(async () => (await storageGetAll(context)).ui)
      .toMatchObject({ current_video_only: true })
  })

  test('the panel open state persists across a reload', async ({ openWatch, context }) => {
    // RE-AIMED (DD-30): this test failed on the KEY NAME — it looked for
    // `cards_panel_open` on disk, where the record now holds the single shared
    // `deck_open`, so its second half (reload, deck still open) never ran. The
    // behaviour it is here to protect is unchanged: opening the deck persists, and
    // after a reload it comes back open with no second click. (Originally migrated
    // from the retired sidebar's open-state test.)
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page)
    await expect(page.getByText('seeded phrase 3')).toBeVisible()
    await expect
      .poll(async () => (await storageGetAll(context)).ui)
      .toMatchObject({ deck_open: true })

    await page.reload()
    // Restored open with no click — the seeded card is on screen again.
    await expect(page.getByText('seeded phrase 3')).toBeVisible()
  })

  test('dangerous characters in a card render as literal text (no HTML injection)', async ({ openWatch, context }) => {
    // Vue text interpolation escapes — a phrase with markup renders verbatim, never as
    // an injected element. (Migrated from the sidebar XSS test onto the CardsPanel; the
    // stored-verbatim half stays in save.spec.)
    await seedCards(context, [makeCard(1, { phrase_text: 'x <b> & "y"' })])
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    // getByText matches the FULL literal string only if it's a single text node — an
    // injected <b> would split it, so this both finds the card and proves no injection.
    await expect(page.locator('say-again-ui').getByText('x <b> & "y"', { exact: true })).toBeVisible()
  })
})

test.describe('CardsPanel — footer states (5.3)', () => {
  test('normal: shows the "N/100 cards" count when a transcript is present', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page) // flip transcriptStore.captured → true
    await openPanel(page)

    await expect(page.getByText('3/100 cards')).toBeVisible()
  })

  test('no subtitles: shows "No subtitles here" when this video has no transcript', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await openPanel(page) // no transcript injected

    // DW-71 holds this sentence back for as long as a transcript may still land, so the
    // fixture's `ytInitialPlayerResponse` declaring a POSITIVE ZERO tracks is what keeps
    // this test fast and about the footer: with an unknown count it would shimmer for the
    // sniffer's ~6 s of attempts first. Two matches once it shows — this footer and the
    // over-video notice.
    await expect(page.getByText('No subtitles here').first()).toBeVisible()
  })

  test('limit: shows "You\'ve saved 100 cards" even with a transcript (limit beats auto)', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(100))
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page) // captured → true, yet the limit still wins
    await openPanel(page)

    // AC-15: the same "You've saved 100 cards" wording is coordinated across places —
    // here it shows in BOTH the cards-panel footer (Story 5.3) AND the player notice
    // banner (Story 6.1). Assert exactly two matches (the capture popup is not open in
    // this test), which also fixes the strict-mode ambiguity a bare toBeVisible hit.
    await expect(page.getByText("You've saved 100 cards")).toHaveCount(2)
  })

  test('offline: a signed-in user whose translate 503s sees a "Server problem" footer', async ({ openWatch, context, request }) => {
    // Signed in with a native language (so a selection translates). The backend is reached
    // but answers 503 → "Server problem" (you're online), NOT "Not synced".
    await configureBackend(request, {
      profile: { native_language: 'en', hover_to_pause: false, subscription_status: 'free', card_limit: 100 },
      translate: { mode: 'unavailable' },
    })
    await seedSignedIn(context, { pro: false, nativeLanguage: 'en' })
    await seedCards(context, makeCards(3)) // under the limit
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page) // captured → true, so the footer note isn't masked by 'no subtitles'
    await dragSelectCaption(page) // translate fires → 503
    await openPanel(page)

    // Scope to the panel host — the player banner (in #movie_player) also reads "Server problem".
    await expect(page.locator('say-again-ui').getByText('Server problem')).toBeVisible()
  })

  test('offline: a signed-in user whose translate hits a network error sees "Not synced"', async ({ openWatch, context, request }) => {
    // No connectivity (translate network error) → the signed-in footer shows "Not synced".
    await configureBackend(request, {
      profile: { native_language: 'en', hover_to_pause: false, subscription_status: 'free', card_limit: 100 },
      translate: { mode: 'network' },
    })
    await seedSignedIn(context, { pro: false, nativeLanguage: 'en' })
    await seedCards(context, makeCards(3)) // under the limit
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page)
    await dragSelectCaption(page) // translate fires → network error
    await openPanel(page)

    await expect(page.getByText('Not synced')).toBeVisible()
  })

  test('offline: an anonymous user whose translate fails sees a plain "Offline" footer', async ({ openWatch, context, request }) => {
    // Anonymous (no session): the offline signal comes from a failed /translate. A native
    // language is set so a selection translates; the fetch fails (network error).
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    await configureBackend(request, { translate: { mode: 'network' } })
    await seedCards(context, makeCards(3)) // under the limit
    const page = await openWatch(FIXTURE)
    await waitForApp(page)
    await injectTranscript(page) // captured → true, so 'offline' isn't masked by 'no subtitles'
    await dragSelectCaption(page) // translate fires → network error → anonymous offline
    await openPanel(page)

    // Plain "Offline" in the FOOTER — NOT "Not synced" (an anon never syncs). Scope to the
    // panel host: the player banner (in #movie_player) also reads "Offline" here, which is
    // correct — both surfaces reflect the same offline state — but would trip strict mode.
    await expect(page.locator('say-again-ui').getByText('Offline', { exact: true })).toBeVisible()
    await expect(page.getByText('Not synced')).toHaveCount(0)
  })
})

test.describe('CardsPanel — empty states (5.3)', () => {
  test('no cards + filter ON → "No cards from this video"', async ({ openWatch }) => {
    const page = await openWatch(FIXTURE) // no cards seeded
    await openPanel(page)

    await page.getByRole('button', { name: 'This video only' }).click()
    await expect(page.getByText('No cards from this video')).toBeVisible()
  })

  test('no cards + filter OFF → "Your saved cards will be here"', async ({ openWatch }) => {
    const page = await openWatch(FIXTURE) // no cards seeded, filter off by default
    await openPanel(page)

    await expect(page.getByText('Your saved cards will be here')).toBeVisible()
  })
})

test.describe('CardsPanel — layout & responsive (5.2 / 5.3)', () => {
  test('with many cards the footer stays on screen and the list scrolls', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(30))
    const page = await openWatch(FIXTURE)
    await openPanel(page)

    // Footer stays within the viewport (not pushed off the bottom by the long list).
    const footer = page.getByText('30/100 cards')
    await expect(footer).toBeInViewport()
    const box = await footer.boundingBox()
    const viewport = page.viewportSize()
    expect(box).not.toBeNull()
    expect(viewport).not.toBeNull()
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1)

    // The card list itself scrolls (the panel body overflows, not the whole panel).
    const scrolls = await page.evaluate(() => {
      const root = document.querySelector('say-again-ui')?.shadowRoot
      if (!root) return false
      for (const el of Array.from(root.querySelectorAll('*'))) {
        const cs = getComputedStyle(el)
        if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
          return true
        }
      }
      return false
    })
    expect(scrolls).toBe(true)
  })

  test('a narrow player floats the Cards button to the player top-left corner', async ({ openWatch, context }) => {
    await seedCards(context, makeCards(3))
    const page = await openWatch(FIXTURE)
    await waitForApp(page)

    // Wide by default (854px): the Cards button's host lives in the right-controls
    // cluster. Target its labelled host specifically — the subtitle pill uses a second
    // control-bar host (label "pill", floated to the opposite corner when narrow).
    await expect
      .poll(async () =>
        page.evaluate(() => document.querySelector('[data-sayagain-ctrl-host="cards"]')?.parentElement?.className),
      )
      .toContain('ytp-right-controls')

    // Shrink the player below the 520px responsive threshold. The rAF loop +
    // ResizeObserver re-evaluate placement; poll to absorb the timing.
    await page.evaluate(() => {
      ;(document.getElementById('movie_player') as HTMLElement).style.width = '480px'
    })

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const host = document.querySelector('[data-sayagain-ctrl-host="cards"]') as HTMLElement | null
          return {
            parentId: host?.parentElement?.id ?? null,
            top: host?.style.top ?? null,
            left: host?.style.left ?? null,
          }
        }),
      )
      .toMatchObject({ parentId: 'movie_player', top: '10px', left: '10px' })

    // The button is still reachable in its new home.
    await expect(cardsButton(page)).toBeVisible()
  })
})
