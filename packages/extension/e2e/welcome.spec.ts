import { test, expect } from './fixtures'
import { storageGetAll, readAnalyticsQueue, analyticsRequests } from './helpers'
import type { BrowserContext, APIRequestContext } from '@playwright/test'

// EXP-02 — the welcome page that opens in its own tab on install.
//
// WHAT IS NOT HERE, and cannot be: the OPENING itself. Playwright cannot install or
// update an extension and `runtime.onInstalled` cannot be dispatched from a test
// (DW-90 — the same limit the activation work ran into), so "a fresh install opens this
// tab" stays a manual check. Everything the tab is FOR is covered below: that it renders
// without the extension APIs a content script has, that choosing a language writes the
// same setting the rest of the app reads, and that the choice survives a reload.
test.describe('the welcome page (EXP-02)', () => {
  const open = async (page: import('@playwright/test').Page, extensionId: string) => {
    await page.goto(`chrome-extension://${extensionId}/welcome.html`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  }

  test('greets a new user with the two things they need: the language and what it does', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)

    await expect(page.getByRole('heading', { name: 'Which language should we translate into?' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible()
    // The four steps are the page's whole explanation — if one silently stops rendering
    // the page still "works" and teaches less.
    await expect(page.getByText('Open a video with subtitles')).toBeVisible()
    await expect(page.getByText('Click a line to hear it again')).toBeVisible()
    await expect(page.getByText('Select a phrase to keep it')).toBeVisible()
    await expect(page.getByText('Review what you saved')).toBeVisible()
  })

  test('saying it back is one of the steps, not a separate pitch', async ({
    context,
    extensionId,
  }) => {
    // EXP-01 lives IN the one "How it works" list, in the order a person does things —
    // it is the reason to bother, not a bolt-on, and a card of its own made the page read
    // as two products.
    const page = await context.newPage()
    await open(page, extensionId)

    await expect(page.getByText('Say it back, and see how close you were')).toBeVisible()
    // One list: no second card, and the steps are in doing-order around it.
    await expect(page.getByRole('heading', { name: 'How it works' })).toHaveCount(1)
    await expect(page.getByText('Click a line to hear it again')).toBeVisible()
    await expect(page.getByText('Select a phrase to keep it')).toBeVisible()
    // A precondition, not a caveat: another extension rewriting the same caption line is
    // the one setup problem that makes everything else on this page look broken.
    await expect(page.getByText('Turn off other subtitle extensions')).toBeVisible()
  })

  test('opening the page is counted, and says whether this is a first arrival', async ({
    context,
    extensionId,
    request,
  }) => {
    // The event names are a closed union shared with the backend, and a name that is not
    // in it is DROPPED SILENTLY — so an experiment can report nothing while looking fine.
    const page = await context.newPage()
    await open(page, extensionId)

    await expect.poll(() => eventsNamed(context, request, 'welcome_opened')).not.toHaveLength(0)
    const [first] = await eventsNamed(context, request, 'welcome_opened')
    expect(first.props?.language_already_set).toBe(false)
  })

  test('the language a user picks is counted, and a change of mind is told apart', async ({
    context,
    extensionId,
    request,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)

    await page.getByRole('button', { name: /Español/ }).click()
    await page.getByRole('button', { name: /Français/ }).click()

    await expect
      .poll(async () =>
        (await eventsNamed(context, request, 'welcome_language_chosen')).map((e) => [
          e.props?.language,
          e.props?.changed,
        ]),
      )
      .toEqual([
        ['es', false],
        ['fr', true],
      ])
  })

  test('leaving for YouTube is counted, and whether they answered the question first', async ({
    context,
    extensionId,
    request,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)
    await page.getByRole('button', { name: /Español/ }).click()
    await page.getByRole('button', { name: 'Try it on YouTube' }).click()

    await expect
      .poll(async () =>
        (await eventsNamed(context, request, 'welcome_cta_clicked')).map((e) => e.props?.language_set),
      )
      .toEqual([true])
  })

  test('the events actually LEAVE — a person who only visits this page is still counted', async ({
    context,
    extensionId,
    request,
  }) => {
    // The bug this guards, seen in prod: install → open the page → pick a language →
    // nothing in PostHog. The events were queued but nothing ever drained them. The drain
    // normally rides on a wake the product makes anyway (a save, a sync), and this page's
    // whole point is that the person may do nothing else — so it has to make its own.
    //
    // Note what is asserted: what reached the BACKEND, not what sits in the queue.
    const page = await context.newPage()
    await open(page, extensionId)
    await page.getByRole('button', { name: /Español/ }).click()

    await expect
      .poll(
        async () =>
          (await analyticsRequests(request))
            .flatMap((b) => b.events ?? [])
            .map((e) => e.name)
            .filter((n) => String(n).startsWith('welcome_')),
        { timeout: 20_000 },
      )
      .toEqual(expect.arrayContaining(['welcome_opened', 'welcome_language_chosen']))
  })

  test('nothing is chosen for the user in advance', async ({ context, extensionId }) => {
    const page = await context.newPage()
    await open(page, extensionId)
    await expect(page.getByText('Pick one to carry on.')).toBeVisible()
  })

  test('choosing a language saves it as the setting the rest of the app reads', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)

    await page.getByRole('button', { name: /Español/ }).click()

    // What the user sees…
    await expect(page.getByText('Saved — phrases will be translated into Spanish.')).toBeVisible()
    // …and what actually landed on disk, under the key every other surface reads.
    await expect
      .poll(async () => {
        const all = await storageGetAll(context)
        // Raw storage key — WXT's `local:settings` item is stored as `settings`.
        return (all.settings as { native_language?: string } | undefined)?.native_language
      })
      .toBe('es')
  })

  test('the choice is still there when the page is opened again', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)
    await page.getByRole('button', { name: /Français/ }).click()
    await expect(page.getByText('Saved — phrases will be translated into French.')).toBeVisible()

    await page.reload()
    await expect(page.getByText('Saved — phrases will be translated into French.')).toBeVisible()
    await expect(page.getByRole('button', { name: /Français/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  test('changing your mind replaces the choice rather than adding to it', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage()
    await open(page, extensionId)

    await page.getByRole('button', { name: /Deutsch/ }).click()
    await expect(page.getByText('Saved — phrases will be translated into German.')).toBeVisible()
    await page.getByRole('button', { name: /Italiano/ }).click()

    await expect(page.getByText('Saved — phrases will be translated into Italian.')).toBeVisible()
    await expect(page.getByRole('button', { name: /Deutsch/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })
})

/** Every queued-or-sent event with this name — on disk or already in a batch going out. */
async function eventsNamed(
  context: BrowserContext,
  request: APIRequestContext,
  name: string,
): Promise<Array<{ props?: Record<string, unknown> }>> {
  return [
    ...(await readAnalyticsQueue(context)),
    ...(await analyticsRequests(request)).flatMap((b) => b.events ?? []),
  ].filter((e) => e.name === name)
}
