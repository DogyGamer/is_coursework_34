import { expect, test } from '@playwright/test'
import { checkTestDatabase } from '../../src/test/js/client.mjs'

test('Назначение администратора, снятие прав с себя и защита последнего администратора', async ({
  page,
  baseURL,
}) => {
  checkTestDatabase(baseURL)
  const username = 'rights' + Date.now()
  const password = 'Demo-' + username
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const form = page.getByRole('dialog')
  const search = page.getByPlaceholder('ФИО или логин')
  const row = page.getByRole('row').filter({ hasText: username })
  async function login(name: string, pass: string) {
    await expect(page.getByRole('heading', { name: 'Вход в систему' })).toBeVisible()
    await page.getByLabel('Логин', { exact: true }).fill(name)
    await page.getByLabel('Пароль', { exact: true }).fill(pass)
    await button('Войти').click()
  }

  await page.goto('/')
  await login('admin', process.env.TEST_PASSWORD || 'office2026')
  await search.fill('admin')
  await expect(button('Снять права администратора admin')).toBeDisabled()
  await expect(button('Заблокировать admin')).toBeDisabled()

  await button('Новый пользователь').click()
  await form.getByLabel('ФИО').fill('Матвей Морозов')
  await form.locator('#officeId').click()
  await page.getByRole('option', { name: 'Москва', exact: true }).click()
  await form.getByLabel('Логин').fill(username)
  await form.getByLabel('Пароль').fill(password)
  await button('Создать').click()
  await button('Предоставить права администратора ' + username).click()
  await button('Предоставить права').click()
  await expect(row).toContainText('Администратор')
  await expect(row).toContainText('Сотрудник')
  await expect(button('Заблокировать ' + username)).toBeDisabled()

  await button('Выйти').click()
  await login(username, password)
  await expect(button('Все заявки')).toBeVisible()
  await search.fill(username)
  await button('Снять права администратора ' + username).click()
  await expect(form).toContainText('Потребуется войти заново')
  await button('Снять права').click()
  await button('Войти заново').click()
  await login(username, password)
  await expect(button('Новая заявка')).toBeVisible()
  await expect(button('Все заявки')).toHaveCount(0)
  await expect(button('Пользователи')).toHaveCount(0)
  await button('Карточка ' + username).click()
  await expect(form).toContainText('Сотрудник')
  await expect(form).toContainText('Москва')
  await expect(form.getByTitle('Логин')).toHaveText(['lead_msk'])
})
