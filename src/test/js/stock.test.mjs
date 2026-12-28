import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { checkTestDatabase, login } from './client.mjs'

const tag = Date.now()
let admin, spb, msk

before(async () => {
  checkTestDatabase()
  ;[admin, spb, msk] = await Promise.all(['admin', 'spb', 'msk'].map(login))
})

async function catalog(item, query = '') {
  const rows = (await admin.send('/catalog' + query)).filter((row) => row.id === item)
  return rows.map((row) => [row.office_id, row.registered, row.available])
}

test('Устройство с нулевым остатком есть только в офисе, где его добавили', async () => {
  const model = 'Переходник ' + tag
  const { id } = await spb.send('/inventory/models?officeId=1', { kind: 'device', model, quantity: 0 })
  const initial = await catalog(id)
  assert.deepEqual(initial.find(([office]) => office === 1), [1, true, 0])
  assert.deepEqual(initial.find(([office]) => office === 2), [2, false, 0])
  assert.equal(initial.filter(([, registered]) => registered).length, 1)
  assert.deepEqual(await msk.send('/inventory/history/' + id), [])

  const stock = '/inventory/stock/' + id + '?officeId=2'
  const register = '/inventory/stock?officeId=2'
  const form = { itemId: id, quantity: 4 }
  await msk.send(stock, { previous: 0, quantity: 1 }, 409)
  await spb.send(register, form, 403)
  await msk.send('/inventory/models?officeId=2', { kind: 'device', model, quantity: 4 }, 400)
  await admin.send('/inventory/stock?officeId=1', form, 409)
  assert.deepEqual((await catalog(id)).filter(([, registered]) => registered), [[1, true, 0]])

  await admin.send(register, form)
  await msk.send(register, form, 409)
  await msk.send(stock, { previous: 4, quantity: 0 })
  await msk.send(register, form, 409)
  await msk.send(stock, { previous: 4, quantity: 7 }, 409)
  await msk.send(stock, { previous: 0, quantity: 2 })
  await msk.send(stock, { previous: 2, quantity: 2 })
  const rows = await catalog(id)
  assert.deepEqual(rows.find(([office]) => office === 1), [1, true, 0])
  assert.deepEqual(rows.find(([office]) => office === 2), [2, true, 2])
  const history = await msk.send('/inventory/history/' + id)
  assert.deepEqual(history.map((h) => [h.previous, h.quantity]), [
    ['0', '2'],
    ['4', '0'],
    [null, '4'],
  ])
})

test('Регистрация оборудования в офисе не зависит от исправности и периода', async () => {
  const model = 'Проектор ' + tag
  await spb.send('/inventory/assets?officeId=1', { model, inventoryNo: 'PRJ-' + tag })
  const asset = (await spb.send('/inventory')).find((a) => a.model === model)
  const itemId = asset.item_id
  await msk.send('/inventory/stock?officeId=2', { itemId, quantity: 1 }, 400)
  await spb.send('/inventory/assets/' + asset.id, { version: asset.version, working: false })
  const period = new URLSearchParams({
    starts: new Date(Date.now() + 60000).toISOString(),
    ends: new Date(Date.now() + 3600000).toISOString(),
  })
  for (const query of ['', '?' + period]) {
    const rows = await catalog(itemId, query)
    assert.deepEqual(rows.find(([office]) => office === 1), [1, true, 0])
    assert.deepEqual(rows.find(([office]) => office === 2), [2, false, 0])
  }
})
