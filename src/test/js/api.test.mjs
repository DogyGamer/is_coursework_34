// Только на тестовом наборе sql/seed.sql. Создаёт заявки и записи в журнале.
import { setTimeout as delay } from 'node:timers/promises'
import { test, before } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { login, base } from './client.mjs'

let anna, ivan, lead, spb, msk, other
const name = 'Тест ' + Date.now()
const slot = { starts: new Date(Date.now() - 60000), ends: new Date(Date.now() + 3600000) }
const pdf = await readFile(new URL('../resources/act.pdf', import.meta.url))
const give = (ids, data = pdf) => {
  const form = new FormData()
  for (const id of ids) form.append('assets', id)
  form.append('act', new Blob([data], { type: 'application/pdf' }), 'test.pdf')
  return form
}
const approve = (id) => lead.action(id, 'decision', { approved: true })
async function approved(item = 2, count = 1, dates = {}) {
  const id = await anna.submit(item, count, dates)
  await approve(id)
  return id
}

before(async () => {
  ;[anna, ivan, lead, spb, msk, other] = await Promise.all(
    ['anna', 'ivan', 'lead', 'spb', 'msk', 'spb'].map(login),
  )
})

test('Сеанс, роли, фильтры, защита от CSRF', async () => {
  assert.equal((await fetch(base + '/me')).status, 401)
  assert.equal((await fetch(base + '/login', { method: 'POST' })).status, 403)
  await anna.send('/inventory', null, 403)
  await anna.send('/requests?scope=team', null, 403)
  const find = (name) => lead.send('/requests?scope=team&search=' + encodeURIComponent(name))
  const byName = await find('Анна Орлова')
  assert.ok(byName.total > 0)
  assert.equal((await find('анна орлова')).total, byName.total)
  assert.equal((await find('ОРЛОВА')).total, byName.total)
  assert.equal((await find('№ 2')).rows[0].id, 2)
  assert.ok((await find('USB-ТЕСТЕР')).total > 0)
  await ivan.send('/requests/2', null, 404)
  await msk.send('/requests/2', null, 404)
  await lead.send('/requests/2/act', null, 403)
  assert.equal((await spb.send('/requests?scope=issued&filter=problem&search=MON-02')).rows[0].id, 2)
  assert.ok(
    (
      await anna.send(
        '/catalog?' +
          new URLSearchParams({ starts: slot.starts.toISOString(), ends: slot.ends.toISOString() }),
      )
    ).length > 0,
  )
  const id = await lead.submit(5)
  await lead.action(id, 'decision', { approved: true }, 403)
  await (await login('director')).action(id, 'decision', { approved: true })
  await lead.action(id, 'cancel')
})

test('Повторная отправка, валидация, отказ и повторное согласование', async () => {
  const token = crypto.randomUUID()
  const [id, again] = await Promise.all([anna.submit(5, 1, { token }), anna.submit(5, 1, { token })])
  assert.equal(id, again)
  await anna.send('/requests', { itemId: 5, quantity: 2, reason: 'Изменено', token }, 409)
  await lead.action(id, 'decision', { approved: false, comment: '  ' }, 400)
  await lead.action(id, 'decision', { approved: false, comment: 'Нужны подробности' })
  const old = await lead.get(id)
  assert.equal(old.status, 'rejected')
  await anna.action(id, 'edit', { itemId: 5, quantity: 2, reason: 'Второй стенд' })
  await lead.action(id, 'decision', { approved: true }, 409, old.version)
  await approve(id)
  await spb.action(id, 'wait', { reason: 'Поставка завтра' })
  assert.equal((await anna.get(id)).revision, 2)
  await anna.action(id, 'cancel')
  assert.equal((await lead.get(id)).status, 'cancelled')
  await spb.send('/requests/' + id, null, 404)
  await anna.send('/requests', { itemId: 1, quantity: 0, reason: 'x', token }, 400)
})

test('Позднее событие long polling и отмена при открытой карточке', async () => {
  const id = await anna.submit(5)
  const { version } = await lead.send('/changes')
  const before = await lead.get(id)
  const pending = lead.send('/changes?since=' + version)
  await anna.action(id, 'cancel')
  assert.notEqual((await pending).version, version)
  await lead.action(id, 'decision', { approved: true }, 409, before.version)
})

test('Две выдачи последнего устройства, атомарность, чужой офис, подтверждение', async () => {
  const { id: item } = await spb.send('/inventory/models', { kind: 'device', model: name })
  await spb.send('/inventory/stock/' + item, { previous: 0, quantity: 1 })
  await spb.send('/inventory/stock/' + item, { previous: 0, quantity: 55 }, 409)
  const ids = await Promise.all([approved(item), approved(item)])
  await msk.action(ids[0], 'give', {}, 409)
  const results = await Promise.allSettled([spb.action(ids[0], 'give'), other.action(ids[1], 'give')])
  const winner = results.findIndex((r) => r.status === 'fulfilled')
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, JSON.stringify(results))
  assert.equal(results[1 - winner].reason.actual, 409)
  assert.equal((await anna.get(ids[1 - winner])).status, 'approved')
  assert.equal((await anna.send('/catalog')).find((x) => x.id === item && x.office_id === 1).available, 0)
  await anna.action(ids[winner], 'confirm')
  assert.ok((await spb.get(ids[winner])).received_at)
  await anna.action(ids[1 - winner], 'cancel')
})

test('Бронирование, замена номера, акт, проблема, частичный возврат и ремонт', async () => {
  const id = await approved(2, 2, slot)
  const [a, b, c] = (await spb.get(id)).choices
  await spb.action(id, 'book', { assets: [a.id, b.id] })
  await spb.action(id, 'book', { assets: [c.id], replace: a.id })
  const card = await spb.get(id)
  const assets = [b.id, c.id]
  assert.equal(card.bookings.filter((x) => x.state === 'reserved').length, 2)
  await spb.action(id, 'give', give(assets, 'wrong'), 400)
  await spb.action(id, 'give', give([a.id, b.id]), 409)
  assert.equal((await spb.get(id)).version, card.version)
  await spb.action(id, 'give', give(assets))
  await spb.action(id, 'give', give(assets), 409, card.version)
  assert.deepEqual(await anna.send('/requests/' + id + '/act'), pdf)
  await ivan.send('/requests/' + id + '/act', null, 404)
  await anna.action(id, 'confirm', { problem: ' ', ticket: 'T-1' }, 400)
  await anna.action(id, 'confirm', { problem: 'Нет кабеля', ticket: 'T-1' })
  assert.equal((await spb.get(id)).problem, 'Нет кабеля')
  await anna.action(id, 'return/' + b.id)
  const ret = { complete: false, working: false, note: 'Нужен ремонт', inventoryNo: b.inventory_no }
  await spb.action(id, 'accept/' + c.id, ret, 400)
  await spb.action(id, 'accept/' + b.id, ret)
  assert.equal((await anna.get(id)).loans.filter((l) => !l.returned_at).length, 1)
  await spb.action(id, 'accept/' + b.id, ret, 409)
  await spb.action(id, 'accept/' + c.id, { complete: true, working: true, inventoryNo: c.inventory_no })
  assert.equal((await anna.get(id)).on_loan, false)
  await spb.send('/inventory/assets/' + b.id, { working: true })
  assert.ok((await spb.send('/inventory/history/2?asset=' + b.id)).length >= 3)
})

test('Две сессии, один экземпляр, защита от пересечения и бессрочной выдачи', async () => {
  const first = await approved(3, 1, slot),
    second = await approved(3, 1, slot)
  const { id: asset } = (await spb.get(first)).choices[0]
  const booking = { assets: [asset] }
  const results = await Promise.allSettled([
    spb.action(first, 'book', booking),
    other.action(second, 'book', booking),
  ])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  assert.equal(results.find((x) => x.status === 'rejected').reason.actual, 409)
  const permanent = await approved(3)
  await spb.action(permanent, 'give', give([asset]), 409)
  await anna.action(first, 'cancel')
  await anna.action(second, 'cancel')
  const another = await approved(3)
  const issue = await Promise.allSettled([
    spb.action(permanent, 'give', give([asset])),
    other.action(another, 'give', give([asset])),
  ])
  assert.equal(issue.filter((x) => x.status === 'fulfilled').length, 1)
  assert.equal(issue.find((x) => x.status === 'rejected').reason.actual, 409)
  for (const id of [permanent, another]) {
    const card = await anna.get(id)
    if (card.status === 'issued') {
      await spb.action(id, 'accept/' + asset, {
        inventoryNo: card.loans[0].inventory_no,
        complete: true,
        working: true,
      })
    } else await anna.action(id, 'cancel')
  }
})

test('Ошибки формы возвращают имя поля, заявка не создаётся', async () => {
  const request = { itemId: 2, quantity: 1, reason: 'Проверка', token: crypto.randomUUID(), ...slot }
  const invalid = [
    ['quantity', [null, 0, -1, 1.25, 2147483648, '2']],
    ['reason', [null, '\u00a0  ', 'a\0b', 'X'.repeat(2001), 17]],
    ['itemId', [0, -1, 1.2]],
    ['starts', ['вчера', '2027-02-30T10:00:00Z', '0000-01-01T00:00:00Z']],
    ['ends', ['завтра', '+10000-01-01T00:00:00Z']],
    ['token', [null, '']],
  ]
  const total = (await anna.send('/requests')).total
  for (const [field, values] of invalid) {
    for (const value of values) {
      const error = await anna.send('/requests', { ...request, [field]: value }, 400)
      assert.equal(error.field, field)
    }
  }
  for (const ends of [null, slot.starts, new Date(0)]) {
    const error = await anna.send('/requests', { ...request, starts: slot.starts, ends }, 400)
    assert.equal(error.field, 'ends')
  }
  assert.equal((await anna.send('/requests')).total, total)
  await anna.send('/requests?page=нет', null, 400)
  await anna.send('/catalog?starts=нет', null, 400)
  await anna.send('/requests/нет', null, 400)
})

test('Учёт остатков, уникальные номера и запрет изменений в чужом офисе', async () => {
  const model = { kind: 'equipment', model: 'Ноутбук ' + Date.now() }
  const { id: itemId } = await spb.send('/inventory/models', model)
  const number = 'NB-' + itemId
  await spb.send('/inventory/models', { ...model, model: '  ' }, 400)
  await spb.send('/inventory/models', { ...model, kind: 'unknown' }, 400)
  assert.equal((await spb.send('/inventory/models', model, 400)).field, 'model')
  await spb.send('/inventory/assets', { itemId, inventoryNo: '\t' }, 400)
  await spb.send('/inventory/assets', { itemId, inventoryNo: number })
  const duplicate = await msk.send('/inventory/assets', { itemId, inventoryNo: ' ' + number + ' ' }, 400)
  assert.equal(duplicate.field, 'inventoryNo')
  const asset = (await spb.send('/inventory')).find((a) => a.inventory_no === number)
  await msk.send('/inventory/assets/' + asset.id, { working: false }, 409)
  await spb.send('/inventory/assets/' + asset.id, { working: null }, 400)
  for (const quantity of [-1, 0.1, null]) {
    await spb.send('/inventory/stock/1', { previous: 0, quantity }, 400)
  }
  const id = await approved(itemId, 1, slot)
  assert.equal((await spb.get(id)).choices[0].id, asset.id)
  await spb.send('/inventory/assets/' + asset.id, { working: false })
  await spb.action(id, 'book', { assets: [asset.id] }, 409)
  await spb.action(id, 'give', give([asset.id]), 409)
  assert.deepEqual((await spb.get(id)).choices, [])
  await anna.action(id, 'cancel')
})

test('Повреждённые акты и неверные номера не меняют бронь', async () => {
  const id = await approved(2, 1, slot)
  const { choices, version } = await spb.get(id)
  const asset = choices[0].id
  for (const assets of [[asset, asset], [null], [-1], []]) {
    const error = await spb.action(id, 'book', { assets }, 400, version)
    assert.equal(error.field, 'assets')
  }
  await spb.action(id, 'book', { assets: [asset] })
  const booked = await spb.get(id)
  for (const bytes of ['', pdf.slice(0, 100), Buffer.alloc(10 * 1024 * 1024 + 1)]) {
    const error = await spb.action(id, 'give', give([asset], bytes), 400, booked.version)
    assert.equal(error.field, 'act')
  }
  assert.equal((await spb.get(id)).version, booked.version)
  await anna.action(id, 'cancel')
  assert.ok((await anna.get(id)).bookings.every((b) => b.state !== 'reserved'))
})

test('Выдача из другого офиса списывает устройства у выдавшего', async () => {
  const { id: itemId } = await msk.send('/inventory/models', { kind: 'device', model: 'Хаб ' + Date.now() })
  const path = '/inventory/stock/' + itemId
  await msk.send(path, { previous: 0, quantity: 4 })
  const id = await approved(itemId, 3)
  await spb.action(id, 'give', {}, 409)
  await msk.action(id, 'give')
  assert.equal((await anna.get(id)).source, 'Москва')
  const positions = (await anna.send('/catalog')).filter((item) => item.id === itemId)
  assert.equal(positions.find((i) => i.office === 'Москва').available, 1)
  assert.equal(positions.find((i) => i.office === 'Санкт-Петербург').available, 0)
  await anna.action(id, 'confirm')
})

async function countRequest(user, scope, id, filter = 'all') {
  const params = new URLSearchParams({ scope, filter, search: '№ ' + id })
  return (await user.send('/requests?' + params)).total
}

test('Будущая заявка остаётся в очереди, бронь доступна, а выдача ещё нет', async () => {
  const starts = new Date(Date.now() + 3600000)
  const ends = new Date(starts.getTime() + 3600000)
  const id = await approved(2, 1, { starts, ends })
  const card = await spb.get(id)
  assert.equal(card.expired, false)
  assert.equal(card.in_period, false)
  assert.equal(await countRequest(spb, 'desk', id, 'approved'), 1)
  const assets = [card.choices[0].id]
  await spb.action(id, 'book', { assets })
  await spb.action(id, 'give', give(assets), 409)
  assert.equal(await countRequest(spb, 'desk', id, 'reserved'), 1)
  assert.equal(await countRequest(msk, 'desk', id), 0)
  assert.equal((await anna.get(id)).issued_at, null)
  await anna.action(id, 'cancel')
})

test('Срок закрывает рабочие очереди, но сотрудник может перенести заявку или отменить её', async () => {
  const queue = async () => (await lead.send('/requests/dashboard')).queue
  const before = await queue()
  const term = { starts: slot.starts, ends: new Date(Date.now() + 5000) }
  const rejected = await anna.submit(2, 1, term)
  await lead.action(rejected, 'decision', { approved: false, comment: 'Есть свободный экран' })
  const pending = await anna.submit(2, 1, term)
  const ready = await approved(2, 1, term)
  const waiting = await approved(2, 1, term)
  await spb.action(waiting, 'wait', { reason: 'Поставка во вторник' })
  const { version, choices } = await spb.get(ready)
  const open = await queue()
  for (const status of ['pending', 'approved', 'waiting']) {
    assert.equal(open[status], before[status] + 1)
  }
  assert.equal(await countRequest(spb, 'desk', ready), 1)
  assert.equal(await countRequest(msk, 'desk', waiting), 1)

  await delay(term.ends.getTime() - Date.now() + 100)
  const after = await queue()
  assert.equal(await countRequest(anna, 'mine', rejected, 'rejected'), 1)
  assert.equal(await countRequest(anna, 'mine', rejected, 'expired'), 0)
  for (const [id, status] of [[pending, 'pending'], [ready, 'approved'], [waiting, 'waiting']]) {
    assert.equal(after[status], before[status])
    assert.equal(await countRequest(lead, 'team', id, status), 0)
    assert.equal(await countRequest(lead, 'team', id, 'expired'), 1)
    assert.equal(await countRequest(anna, 'mine', id, 'active'), 0)
    assert.equal(await countRequest(anna, 'mine', id), 1)
    assert.equal(await countRequest(spb, 'desk', id), 0)
    assert.equal(await countRequest(msk, 'desk', id), 0)
    const card = await anna.get(id)
    assert.equal(card.expired, true)
    assert.equal(card.status, status)
  }

  await lead.action(pending, 'decision', { approved: true }, 409)
  await spb.send('/requests/' + ready, null, 410)
  await spb.action(ready, 'wait', { reason: 'Поставка завтра' }, 409, version)
  await spb.action(ready, 'book', { assets: [choices[0].id] }, 409, version)
  await spb.action(ready, 'give', give([choices[0].id]), 409, version)
  assert.equal((await anna.get(ready)).version, version)

  await anna.action(ready, 'edit', { itemId: 2, quantity: 1, reason: 'Перенос встречи', ...slot })
  const revised = await lead.get(ready)
  assert.equal(revised.expired, false)
  assert.equal(revised.revision, 2)
  assert.equal(revised.status, 'pending')
  assert.equal(await countRequest(spb, 'desk', ready), 0)
  await approve(ready)
  assert.equal(await countRequest(spb, 'desk', ready), 1)
  for (const id of [pending, ready, waiting]) await anna.action(id, 'cancel')
  assert.equal((await anna.get(waiting)).expired, false)
})

test('Конец срока освобождает неиспользованную бронь, но не выданный экземпляр', async () => {
  const ends = new Date(Date.now() + 5000)
  const term = { starts: slot.starts, ends }
  const missed = await approved(2, 1, term)
  const issued = await approved(2, 1, term)
  const [a, b] = (await spb.get(missed)).choices
  await spb.action(missed, 'book', { assets: [a.id] })
  await spb.action(issued, 'book', { assets: [b.id] })
  await spb.action(issued, 'give', give([b.id]))

  // Срок может закончиться между подсчётом строк и чтением страницы.
  const query = new URLSearchParams({ scope: 'desk', filter: 'reserved', search: '№ ' + missed })
  assert.equal((await spb.send('/requests?' + query)).total, 1)
  await delay(ends.getTime() - Date.now() - 100)
  while (Date.now() < ends.getTime() + 100) {
    const page = await spb.send('/requests?' + query)
    assert.equal(page.total, page.rows.length)
    assert.ok(page.rows.every((row) => row.reserved && !row.expired))
  }
  assert.equal((await anna.get(missed)).bookings[0].state, 'expired')
  assert.equal(await countRequest(spb, 'desk', missed), 0)
  assert.equal(await countRequest(spb, 'desk', missed, 'reserved'), 0)
  assert.equal(await countRequest(msk, 'desk', missed), 0)
  assert.equal(await countRequest(lead, 'team', missed, 'overdue'), 0)
  assert.equal((await anna.get(issued)).on_loan, true)
  assert.equal((await anna.get(issued)).expired, false)
  assert.equal(await countRequest(lead, 'team', issued, 'overdue'), 1)
  assert.equal(await countRequest(spb, 'issued', issued, 'overdue'), 1)
  const next = await approved(2, 1, slot)
  const choices = (await spb.get(next)).choices
  assert.ok(choices.some((item) => item.id === a.id))
  assert.ok(!choices.some((item) => item.id === b.id))
  await spb.action(next, 'book', { assets: [b.id] }, 409)
  await spb.action(issued, 'accept/' + b.id, { inventoryNo: b.inventory_no, working: true, complete: true })
  assert.equal(await countRequest(lead, 'team', issued, 'overdue'), 0)
  await spb.action(next, 'book', { assets: [b.id] })
  await anna.action(next, 'cancel')
  await anna.action(missed, 'cancel')
})

test('Аналитика по своей команде совпадает с заявками и не смешивает две команды', async () => {
  const path = '/requests/dashboard?days='
  await anna.send(path + '30', null, 403)
  await spb.send(path + '30', null, 403)
  await lead.send(path + '365', null, 400)
  const director = await login('director')
  const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0)
  for (const days of [7, 30, 90]) {
    const report = await lead.send(path + days)
    assert.equal(report.activity.length, days)
    assert.equal(total(report.activity, 'requests'), total(report.employees, 'requests'))
    assert.equal(total(report.activity, 'issues'), total(report.employees, 'issues'))
    assert.ok(report.models.length <= 5)
    for (const [filter, count] of Object.entries(report.queue)) {
      const page = await lead.send('/requests?scope=team&filter=' + filter)
      assert.equal(count, page.total)
    }
  }
  const team = await lead.send(path + 30)
  const supervisors = await director.send(path + 30)
  const id = await anna.submit(5)
  const current = await lead.send(path + 30)
  assert.equal(current.queue.pending, team.queue.pending + 1)
  assert.equal(total(current.activity, 'requests'), total(team.activity, 'requests') + 1)
  assert.deepEqual((await director.send(path + 30)).employees, supervisors.employees)
  await approve(id)
  const after = await lead.send(path + 30)
  assert.equal(after.queue.approved, team.queue.approved + 1)
  assert.equal(after.queue.pending, team.queue.pending)
  await anna.action(id, 'cancel')
})
