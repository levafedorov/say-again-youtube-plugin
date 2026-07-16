import { test, expect } from './fixtures'
import { configureBackend } from './helpers'

// Stories 3.1 / 3.3 — the auth PAGE (chrome-extension://<id>/auth.html), Story 6.5
// restyle. The real Supabase auth (email OTP, Google) is manual; here we cover the
// page's own client behavior — form transitions and error display — against the fake
// backend, now against the redesign AuthPage DOM (placeholders + role="alert").
async function openAuthPage(
  context: import('@playwright/test').BrowserContext,
  extensionId: string,
): Promise<import('@playwright/test').Page> {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/auth.html`)
  return page
}

test.describe('auth page flows (3.1 / 3.3, redesign 6.5)', () => {
  test('sign-in with rejected credentials shows an error', async ({ context, extensionId, request }) => {
    await configureBackend(request, { signin: { mode: 'invalid' } })
    const page = await openAuthPage(context, extensionId)

    await page.getByPlaceholder('name@email.com').fill('user@example.com')
    await page.getByPlaceholder('Password').fill('password123')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()

    await expect(page.getByRole('alert')).toBeVisible()
  })

  test('a successful sign-in reaches the success view', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)

    await page.getByPlaceholder('name@email.com').fill('user@example.com')
    await page.getByPlaceholder('Password').fill('password123')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()

    await expect(page.getByRole('heading', { name: "You're in" })).toBeVisible()
  })

  test('sign-up advances to the email-confirmation step', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)
    await page.getByText('Sign up', { exact: true }).click()

    await page.getByPlaceholder('name@email.com').fill('new@example.com')
    await page.getByPlaceholder('Create a password').fill('password123')
    await page.getByPlaceholder('Confirm password').fill('password123')
    await page.getByRole('button', { name: 'Create account' }).click()

    await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible()
    await expect(page.getByText(/new@example\.com/)).toBeVisible()
  })

  test('sign-up with a mismatched confirmation is blocked before the backend', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)
    await page.getByText('Sign up', { exact: true }).click()

    await page.getByPlaceholder('name@email.com').fill('new@example.com')
    await page.getByPlaceholder('Create a password').fill('password123')
    await page.getByPlaceholder('Confirm password').fill('password999') // typo — differs
    await page.getByRole('button', { name: 'Create account' }).click()

    // A mismatch surfaces an error and never advances to the code step (no account made).
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Confirm your email' })).toHaveCount(0)
  })

  test('a wrong confirmation code shows an error', async ({ context, extensionId, request }) => {
    await configureBackend(request, { confirmEmail: { mode: 'invalid' } })
    const page = await openAuthPage(context, extensionId)
    await page.getByText('Sign up', { exact: true }).click()
    await page.getByPlaceholder('name@email.com').fill('new@example.com')
    await page.getByPlaceholder('Create a password').fill('password123')
    await page.getByPlaceholder('Confirm password').fill('password123')
    await page.getByRole('button', { name: 'Create account' }).click()

    // Fill the six single-digit OTP boxes.
    const boxes = page.locator('input[inputmode="numeric"][maxlength="1"]')
    for (let i = 0; i < 6; i++) await boxes.nth(i).fill(String(i + 1))
    await page.getByRole('button', { name: 'Confirm' }).click()

    await expect(page.getByRole('alert')).toBeVisible()
  })

  test('the forgot-password flow advances to the new-password step', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)
    await page.getByText('Forgot your password?').click()

    await page.getByPlaceholder('name@email.com').fill('user@example.com')
    await page.getByRole('button', { name: 'Send code' }).click()

    await expect(page.getByRole('heading', { name: 'New password' })).toBeVisible()
  })

  test('reset: mismatched new passwords are blocked and never reach success', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)
    await page.getByText('Forgot your password?').click()
    await page.getByPlaceholder('name@email.com').fill('user@example.com')
    await page.getByRole('button', { name: 'Send code' }).click()
    await expect(page.getByRole('heading', { name: 'New password' })).toBeVisible()

    const boxes = page.locator('input[inputmode="numeric"][maxlength="1"]')
    for (let i = 0; i < 6; i++) await boxes.nth(i).fill(String(i + 1))
    await page.getByPlaceholder('New password', { exact: true }).fill('brandnew123')
    await page.getByPlaceholder('Repeat new password').fill('brandnew999') // differs
    await page.getByRole('button', { name: 'Save password' }).click()

    // The security-sensitive reset must not set an unintended password on a mismatch.
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Password changed' })).toHaveCount(0)
  })

  test('the sign-in button is disabled until the form is valid', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)
    const signIn = page.getByRole('button', { name: 'Sign in', exact: true })

    // Empty form → disabled (restores the Epic 3 client-side gating the restyle dropped).
    await expect(signIn).toBeDisabled()
    await page.getByPlaceholder('name@email.com').fill('user@example.com')
    await page.getByPlaceholder('Password').fill('short') // < 8 chars → still invalid
    await expect(signIn).toBeDisabled()
    await page.getByPlaceholder('Password').fill('password123')
    await expect(signIn).toBeEnabled()
  })
})
