import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import {
  seedSettings,
  simulateYtNavigate,
  simulateUrlChangeOnly,
  WATCHDOG_ROUTE_TIMEOUT_MS,
  WATCHDOG_ELAPSED_MS,
} from './helpers'

// Story 11.2 — in-page (SPA) navigation, driven for real. Since Story 11.1 the
// extension routes on YouTube's own `yt-navigate-finish` (DD-22), so a test can
// reproduce a genuine SPA navigation: change the URL, announce it the way YouTube
// does, and watch the extension react — with no page load anywhere. Before this,
// every "navigation" test in the suite was a full page load standing in for one.
//
// Two paths are covered, because the extension deliberately has two: the NATIVE
// path (the event fired) and the WATCHDOG path (it did not — what a YouTube that
// renamed or dropped the event looks like).

const FIXTURE = 'youtube-watch-player'
const watchUrl = (v: string) => `https://www.youtube.com/watch?v=${v}&fixture=${FIXTURE}`
const dashboardTab = (page: Page) => page.getByRole('button', { name: 'Open cards' })

/** The shadow host as it stands now. A full app rebuild REPLACES this element. */
const hostHandle = (page: Page) => page.locator('say-again-ui').elementHandle()

/** True if the host is still the very same DOM node — i.e. nothing was rebuilt. */
async function sameHost(page: Page, before: Awaited<ReturnType<typeof hostHandle>>) {
  return page.evaluate((el) => el === document.querySelector('say-again-ui'), before)
}

/** Mark the window so a full page load (which would wipe it) is detectable afterwards. */
async function markDocument(page: Page) {
  await page.evaluate(() => ((window as unknown as Record<string, unknown>).__saSameDocument = true))
}
async function stillSameDocument(page: Page) {
  return page.evaluate(() => (window as unknown as Record<string, unknown>).__saSameDocument === true)
}

test.describe('in-page SPA navigation (11.2)', () => {
  test('switching to another video in-page rebuilds the app for the new video — with no page load', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'VIDEO_A')
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    const before = await hostHandle(page)
    await markDocument(page)

    await simulateYtNavigate(page, watchUrl('VIDEO_B'))

    // Exactly one overlay (nothing stacked), and it is a NEW host — the load-bearing
    // per-video remount that resets the stores still happens (AC-86, DD-19).
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    await expect
      .poll(() => sameHost(page, before), { timeout: 5000 })
      .toBe(false)
    // The document was never reloaded — this really was an in-page navigation.
    expect(await stillSameDocument(page)).toBe(true)
  })

  test('the same video re-announced does not rebuild anything (no flicker)', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'VIDEO_A')
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    const before = await hostHandle(page)

    // Same `?v=`, cosmetic params only — YouTube's hydration churn shape. Announced
    // here to prove the guard holds even on the native path, where YouTube would in
    // fact stay silent (AC-86, Story 10.3).
    await simulateYtNavigate(page, `${watchUrl('VIDEO_A')}&pp=churn`)
    await page.waitForTimeout(WATCHDOG_ELAPSED_MS)

    await expect(page.locator('say-again-ui')).toHaveCount(1)
    expect(await sameHost(page, before)).toBe(true)
  })

  test('moving between two no-video pages keeps the dashboard tab mounted — it never blinks (AC-86)', async ({
    openHome,
  }) => {
    const page = await openHome()
    await expect(dashboardTab(page)).toBeVisible()
    const before = await hostHandle(page)

    // Home → search results → a channel: all `dashboard` surface, nothing to rebuild.
    await simulateYtNavigate(page, 'https://www.youtube.com/results?search_query=english')
    await simulateYtNavigate(page, 'https://www.youtube.com/@someone')
    await page.waitForTimeout(WATCHDOG_ELAPSED_MS)

    // The tab was visible the whole way and is carried by the SAME host — no teardown,
    // so nothing could have blinked. This is the case COVERAGE.md used to list as
    // impossible to automate.
    await expect(dashboardTab(page)).toBeVisible()
    expect(await sameHost(page, before)).toBe(true)
  })

  test('navigating from a no-video page onto a video swaps the surface in-page', async ({
    openHome,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openHome()
    await expect(dashboardTab(page)).toBeVisible()
    await markDocument(page)

    await simulateYtNavigate(page, watchUrl('VIDEO_A'))

    // The dashboard tab belongs to no-video pages only — on a watch page the watch app
    // takes over (DD-19), still without a page load.
    await expect(dashboardTab(page)).toHaveCount(0)
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    expect(await stillSameDocument(page)).toBe(true)
  })

  test('a navigation YouTube never announces is still routed, by the URL watchdog', async ({
    openWatch,
    context,
  }) => {
    await seedSettings(context, { hover_to_pause: false, native_language: 'en' })
    const page = await openWatch(FIXTURE, 'VIDEO_A')
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    const before = await hostHandle(page)
    await markDocument(page)

    // The fallback drill: the URL changes and NOTHING announces it — a YouTube that
    // renamed or dropped `yt-navigate-finish`. The extension must still follow the
    // user, just later (AC-89, DD-22, T-61). If someone ever removes the watchdog,
    // this is the test that goes red.
    await simulateUrlChangeOnly(page, watchUrl('VIDEO_B'))

    await expect
      .poll(() => sameHost(page, before), { timeout: WATCHDOG_ROUTE_TIMEOUT_MS })
      .toBe(false)
    await expect(page.locator('say-again-ui')).toHaveCount(1)
    expect(await stillSameDocument(page)).toBe(true)
  })
})
