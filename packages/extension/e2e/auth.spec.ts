import { test, expect } from './fixtures'
import { configureBackend } from './helpers'

// Stories 3.1 / 3.3 — the auth PAGE (chrome-extension://<id>/auth.html). The real
// Supabase auth (email OTP, Google) is manual; here we cover the page's own client
// behavior — form transitions and error display — against the fake backend.
async function openAuthPage(
  context: import('@playwright/test').BrowserContext,
  extensionId: string,
): Promise<import('@playwright/test').Page> {
  const page = await context.newPage()
  await page.goto(`chrome-extension://${extensionId}/auth.html`)
  return page
}

test.describe('auth page flows (3.1 / 3.3)', () => {
  test('sign-in with rejected credentials shows an error', async ({ context, extensionId, request }) => {
    await configureBackend(request, { signin: { mode: 'invalid' } })
    const page = await openAuthPage(context, extensionId)

    await page.getByLabel('Email').fill('user@example.com')
    await page.getByLabel('Пароль').fill('password123')
    await page.getByRole('button', { name: 'Войти', exact: true }).click()

    await expect(page.locator('.error')).toBeVisible()
  })

  test('a successful sign-in reaches the signed-in view', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)

    await page.getByLabel('Email').fill('user@example.com')
    await page.getByLabel('Пароль').fill('password123')
    await page.getByRole('button', { name: 'Войти', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Вы вошли' })).toBeVisible()
  })

  test('sign-up advances to the email-confirmation step', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)
    await page.getByRole('button', { name: 'Создать аккаунт' }).click()

    await page.getByLabel('Email').fill('new@example.com')
    await page.getByLabel('Пароль').fill('password123')
    await page.getByRole('button', { name: 'Создать' }).click()

    await expect(page.getByRole('heading', { name: 'Подтвердите email' })).toBeVisible()
    await expect(page.getByText('new@example.com')).toBeVisible()
  })

  test('a wrong confirmation code shows an error', async ({ context, extensionId, request }) => {
    await configureBackend(request, { confirmEmail: { mode: 'invalid' } })
    const page = await openAuthPage(context, extensionId)
    await page.getByRole('button', { name: 'Создать аккаунт' }).click()
    await page.getByLabel('Email').fill('new@example.com')
    await page.getByLabel('Пароль').fill('password123')
    await page.getByRole('button', { name: 'Создать' }).click()

    await page.getByLabel('Код').fill('123456')
    await page.getByRole('button', { name: 'Подтвердить' }).click()

    await expect(page.locator('.error')).toBeVisible()
  })

  test('the forgot-password flow advances to the recovery step', async ({ context, extensionId }) => {
    const page = await openAuthPage(context, extensionId)
    await page.getByRole('button', { name: 'Забыли пароль?' }).click()

    await page.getByLabel('Email').fill('user@example.com')
    await page.getByRole('button', { name: 'Получить код' }).click()

    await expect(page.getByRole('heading', { name: 'Новый пароль' })).toBeVisible()
  })
})
