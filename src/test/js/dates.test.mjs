import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkTestDatabase, login } from './client.mjs'

test('Для каталога и заявки допустим период от 15 минут, в том числе с уже наступившим началом', async () => {
  checkTestDatabase()
  const anna = await login('anna')
  const starts = new Date(Date.now() - 60000)
  const ends = new Date(starts.getTime() + 15 * 60000)
  const short = { starts: starts.toISOString(), ends: new Date(ends.getTime() - 1000).toISOString() }
  const request = { itemId: 2, quantity: 1, reason: 'Настройка монитора', token: crypto.randomUUID() }
  const catalogError = await anna.send('/catalog?' + new URLSearchParams(short), null, 400)
  const requestError = await anna.send('/requests', { ...request, ...short }, 400)
  for (const error of [catalogError, requestError]) {
    assert.equal(error.field, 'ends')
    assert.match(error.message, /15 минут/)
  }
  const period = { starts: starts.toISOString(), ends: ends.toISOString() }
  await anna.send('/catalog?' + new URLSearchParams(period))
  const id = await anna.submit(2, 1, period)
  const card = await anna.get(id)
  assert.equal(Date.parse(card.ends) - Date.parse(card.starts), 15 * 60000)
  await anna.action(id, 'cancel')
})
