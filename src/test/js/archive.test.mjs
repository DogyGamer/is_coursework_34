import assert from 'node:assert/strict'
import { test, before } from 'node:test'
import { readFile } from 'node:fs/promises'
import { login, checkTestDatabase } from './client.mjs'

const tag = String(Date.now())
const path = '/inventory/assets'
const slot = { starts: new Date(Date.now() - 60000), ends: new Date(Date.now() + 3600000) }
let admin, spb, msk, lead, anna

before(async () => {
  checkTestDatabase()
  ;[admin, spb, msk, lead, anna] = await Promise.all(['admin', 'spb', 'msk', 'lead', 'anna'].map(login))
})

async function add(prefix, count = 1) {
  const model = prefix + ' ' + tag
  const numbers = Array.from({ length: count }, (_, i) => prefix + '-' + tag + '-' + i)
  await admin.send(path + '?officeId=1', { model, inventoryNo: numbers.join('\n') })
  return (await spb.send('/inventory')).filter((a) => a.model === model)
}
const archived = () => spb.send('/inventory?archived=true')
const get = async (id) => (await spb.send('/inventory')).find((a) => a.id === id)
const archive = (asset, status = 200, actor = admin) =>
  actor.send(
    path + '/' + asset.id + '/archive?officeId=1',
    {
      version: asset.version,
      last: asset.last,
      reservations: asset.reservations,
      reason: 'Списано по акту',
    },
    status,
  )
async function approved(item, count = 1, time = slot) {
  const id = await anna.submit(item, count, time)
  await lead.action(id, 'decision', { approved: true })
  return id
}

test(
  'Приём партии атомарный, обычный сотрудник не управляет складом, ответственный ограничен офисом',
  async () => {
    const model = 'Поставка ' + tag
    const number = 'КС-' + tag
    await anna.send(path, { model, inventoryNo: number }, 403)
    await spb.send(path + '?officeId=2', { model, inventoryNo: number }, 403)
    await admin.send(path + '?officeId=2', { model, inventoryNo: number + '\n' + number.toLowerCase() }, 400)
    assert.ok(!(await admin.send('/inventory/models')).some((m) => m.model === model))
    await admin.send(path + '?officeId=2', { model, inventoryNo: number + '\n' + number + '-2' })
    const rows = (await msk.send('/inventory')).filter((a) => a.model === model)
    assert.equal(rows.length, 2)
    await archive(rows[0], 403, msk)
    await spb.send(path, { itemId: rows[0].item_id, inventoryNo: 'x'.repeat(81) }, 400)
    await spb.send(path, { itemId: rows[0].item_id, model, inventoryNo: 'x' }, 400)
  },
)

test(
  'Списание снимает затронутые брони, сохраняет остальные и позволяет подобрать замену',
  async () => {
    const [a, b, c] = await add('Терминал', 3)
    const id = await approved(a.item_id, 2)
    const next = await approved(a.item_id, 1, { starts: slot.ends, ends: new Date(+slot.ends + 3600000) })
    await spb.action(id, 'book', { assets: [a.id, b.id] })
    await spb.action(next, 'book', { assets: [a.id] })
    await archive(a, 409)
    const current = await get(a.id)
    assert.equal(current.reservations, id + ',' + next)
    const before = await spb.get(id)
    await archive(current)
    await archive(current, 409)
    await spb.action(id, 'book', { assets: [c.id] }, 409, before.version)
    const card = await spb.get(id)
    assert.equal(card.status, 'waiting')
    assert.ok(card.wait_reason.includes(a.inventory_no))
    assert.ok(card.history.some((e) => e.actor_login === 'admin' && e.status === 'waiting'))
    assert.deepEqual(
      card.bookings.filter((b) => b.state === 'reserved').map((b) => b.asset_id),
      [b.id],
    )
    assert.equal((await anna.get(next)).status, 'waiting')
    assert.ok(!card.choices.some((x) => x.id === a.id))
    await spb.action(id, 'book', { assets: [a.id] }, 409)
    await spb.action(id, 'book', { assets: [c.id] })
    assert.equal((await anna.get(id)).status, 'approved')
    await spb.send(path + '/' + a.id, { working: true, version: a.version }, 409)
    await spb.send(path, { itemId: a.item_id, inventoryNo: a.inventory_no }, 400)
    await anna.action(id, 'cancel')
    await anna.action(next, 'cancel')
  },
)

test(
  'Последний экземпляр скрывает модель. Историю и заявки можно открыть, исправить или отменить',
  async () => {
    const [a] = await add('Сканер')
    assert.equal(a.last, true)
    const pending = await anna.submit(a.item_id)
    const id = await approved(a.item_id, 1, {})
    await spb.send(
      path + '/' + a.id + '/archive',
      { ...{ version: a.version, last: true, reservations: '' }, reason: ' ' },
      400,
    )
    await archive(a, 200, spb)
    assert.equal((await anna.get(id)).status, 'waiting')
    assert.equal((await anna.get(pending)).retired, true)
    assert.ok(!(await anna.send('/catalog')).some((x) => x.id === a.item_id))
    await anna.send(
      '/requests',
      { itemId: a.item_id, quantity: 1, reason: 'Старая форма', token: crypto.randomUUID() },
      409,
    )
    await lead.action(pending, 'decision', { approved: true }, 409)
    await anna.action(pending, 'edit', { itemId: 1, quantity: 1, reason: 'Другая позиция' })
    await anna.action(pending, 'cancel')
    const old = (await archived()).find((x) => x.id === a.id)
    assert.equal(old.archive_reason, 'Списано по акту')
    await spb.send(path + '/' + a.id + '/restore?version=' + a.version, {}, 409)
    await spb.send(path + '/' + a.id + '/restore?version=' + old.version, {})
    assert.equal((await get(a.id)).working, true)
    assert.equal((await anna.get(id)).retired, false)
    assert.ok((await spb.get(id)).choices.some((x) => x.id === a.id))
    const history = await spb.send('/inventory/history/' + a.item_id + '?asset=' + a.id)
    assert.equal(history[0].restored, true)
    assert.equal(history[1].archive_reason, 'Списано по акту')
    await anna.action(id, 'cancel')
  },
)

test('После восстановления из архива для выдачи доступен только исправный экземпляр', async () => {
  const [a, b] = await add('Монитор', 2)
  const id = await approved(a.item_id, 1, {})
  for (const asset of [a, b]) {
    await archive(asset)
    const old = (await archived()).find((x) => x.id === asset.id)
    const working = asset.id === b.id
    await spb.send(path + '/' + asset.id + '/restore?version=' + old.version, { working })
    assert.equal((await get(asset.id)).working, working)
  }
  assert.deepEqual((await spb.get(id)).choices.map((x) => x.id), [b.id])
  await anna.action(id, 'cancel')
})

async function give(id, asset) {
  const data = await readFile(new URL('../resources/act.pdf', import.meta.url))
  const form = new FormData()
  form.append('assets', asset.id)
  form.append('act', new Blob([data], { type: 'application/pdf' }), 'act.pdf')
  await spb.action(id, 'give', form)
  return data
}

test('При неисправном возврате следующую бронь можно перенести на исправный экземпляр', async () => {
  const [a, b] = await add('Проектор', 2)
  const first = await approved(a.item_id)
  const next = await approved(a.item_id, 1, { starts: slot.ends, ends: new Date(+slot.ends + 3600000) })
  await spb.action(first, 'book', { assets: [a.id] })
  await give(first, a)
  await spb.action(next, 'book', { assets: [a.id] })

  await anna.action(first, 'confirm', { problem: 'Не включается лампа' })
  await anna.action(first, 'return/' + a.id)
  await spb.action(first, 'accept/' + a.id, {
    numberChecked: true,
    working: false,
    complete: true,
  })
  const card = await spb.get(next)
  assert.equal(card.bookings[0].working, false)
  assert.equal(card.bookings[0].state, 'reserved')
  assert.deepEqual(
    card.choices.map((x) => x.id),
    [b.id],
  )
  await spb.action(next, 'book', { replace: a.id, assets: [b.id] })

  const broken = await get(a.id)
  await spb.send(path + '/' + a.id, { version: broken.version, working: true })
  const after = await spb.get(next)
  assert.deepEqual(
    after.bookings.filter((x) => x.state === 'reserved').map((x) => x.asset_id),
    [b.id],
  )
  assert.equal((await anna.get(first)).loans[0].working, false)
  await anna.action(next, 'cancel')
})

test('Неполный комплект нельзя выдать до доукомплектования', async () => {
  const [a] = await add('Микрофон')
  const id = await approved(a.item_id, 1, {})
  await give(id, a)
  await anna.action(id, 'confirm')
  await anna.action(id, 'return/' + a.id)
  await spb.action(id, 'accept/' + a.id, {
    numberChecked: true, working: true, complete: false, note: 'Нет кабеля',
  })
  const next = await approved(a.item_id, 1, {})
  const row = await get(a.id)
  assert.ok(row.incomplete)
  assert.equal((await spb.get(next)).choices.length, 0)
  await spb.send(path + '/' + a.id, { working: true, version: row.version })
  assert.equal((await get(a.id)).incomplete, false)
  assert.equal((await spb.get(next)).choices[0].id, a.id)
  await anna.action(next, 'cancel')
})

test('До возврата списать нельзя. После списания сохраняются акт и сведения о возврате', async () => {
  const [asset] = await add('Планшет')
  const id = await approved(asset.item_id, 1, {})
  const data = await give(id, asset)
  await archive(await get(asset.id), 409)
  await anna.action(id, 'confirm')
  await anna.action(id, 'return/' + asset.id)
  await archive(await get(asset.id), 409)
  await spb.action(id, 'accept/' + asset.id, {
    numberChecked: true,
    working: false,
    complete: true,
  })
  await archive(await get(asset.id))
  await anna.action(id, 'confirm', { problem: 'Позднее сообщение' }, 409)
  assert.ok((await anna.get(id)).loans[0].returned_at)
  assert.deepEqual(await anna.send('/requests/' + id + '/act'), data)
})

test('Одновременные бронь и списание не оставляют действующую бронь в архиве', async () => {
  const [a] = await add('Датчик')
  const id = await approved(a.item_id)
  const { version } = await spb.get(id)
  const results = await Promise.allSettled([
    archive(a),
    spb.action(id, 'book', { assets: [a.id] }, 200, version),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected').reason.actual, 409)
  const reserved = (await anna.get(id)).bookings.some((b) => b.state === 'reserved')
  assert.notEqual(
    (await archived()).some((b) => b.id === a.id),
    reserved,
  )
  await anna.action(id, 'cancel')
})
