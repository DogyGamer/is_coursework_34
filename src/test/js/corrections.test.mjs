import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { checkTestDatabase, login, loginWithPassword } from './client.mjs'

const tag = Date.now()
const slot = { starts: new Date(tag - 60000), ends: new Date(tag + 3600000) }
const inspected = { numberChecked: true, complete: true, working: true }
let anna, lead, spb, admin

before(async () => {
  checkTestDatabase()
  ;[anna, lead, spb, admin] = await Promise.all(['anna', 'lead', 'spb', 'admin'].map(login))
})

async function equipment(name, count = 1) {
  const model = name + ' ' + tag
  const numbers = Array.from({ length: count }, (_, i) => name + '-' + tag + '-' + i)
  await spb.send('/inventory/assets', { model, inventoryNo: numbers.join('\n') })
  return (await spb.send('/inventory')).filter((a) => a.model === model)
}

async function approved(item, quantity = 1, dates = {}) {
  const id = await anna.submit(item, quantity, dates)
  await lead.action(id, 'decision', { approved: true })
  return id
}

async function give(id, ...assets) {
  const pdf = await readFile(new URL('../resources/act.pdf', import.meta.url))
  const data = new FormData()
  data.append('assets', assets.join(','))
  data.append('act', new Blob([pdf], { type: 'application/pdf' }), 'act.pdf')
  await spb.action(id, 'give', data)
}

function correct(id, action, reason, details = {}) {
  return admin.action(id, 'correction', { action, reason, ...details })
}

function adminPage(id, filter) {
  const search = encodeURIComponent('№' + id)
  return admin.send('/requests?scope=admin&filter=' + filter + '&search=' + search)
}

async function adminRow(id) {
  const page = await adminPage(id, 'all')
  assert.equal(page.total, 1)
  assert.equal(page.rows[0].id, id)
  return page.rows[0]
}

test('Повторное согласование сохраняет отказ, причину исправления и автора', async () => {
  const id = await anna.submit(2)
  await lead.action(id, 'decision', { approved: false, comment: 'Нет свободных мониторов' })
  const rejected = await admin.get(id)
  const reason = 'Поступила новая партия'
  await correct(id, 'review', reason)
  const card = await admin.get(id)
  assert.equal(card.status, 'pending')
  assert.equal(card.revision, rejected.revision + 1)
  assert.ok(card.history.some((h) => h.relation_name === 'cp_decision' && h.approved === false))
  const entry = card.history.find((h) => h.relation_name === 'cp_correction')
  assert.equal(entry.actor_login, 'admin')
  assert.ok(entry.note.includes(reason))

  await lead.action(id, 'decision', { approved: true })
  await correct(id, 'cancel', 'Монитор уже получили по другой заявке')
  assert.equal((await adminRow(id)).status, 'cancelled')
  await correct(id, 'review', 'Сотрудник уточнил, что нужен второй монитор')
  assert.equal((await lead.get(id)).revision, card.revision + 1)
  await anna.action(id, 'cancel')
})

test('Блокировка сотрудника приостанавливает согласование до восстановления доступа', async () => {
  const username = 'staff.fix' + tag
  const password = 'Start-' + tag
  const person = await admin.send('/accounts', {
    login: username,
    password,
    profile: { name: 'Илья Волков', officeId: 1 },
  })
  const employee = await loginWithPassword(username, password)
  const id = await employee.submit(2)
  const access = '/accounts/' + person.id + '/access?version='
  await admin.send(access + 1, { enabled: false })
  assert.equal((await adminPage(id, 'blocked')).total, 1)
  assert.equal((await adminRow(id)).blocked, true)
  await lead.action(id, 'decision', { approved: true }, 409)

  await admin.send(access + 2, { enabled: true })
  assert.equal((await adminPage(id, 'blocked')).total, 0)
  assert.equal((await adminRow(id)).blocked, false)
  await lead.action(id, 'decision', { approved: true })
  await correct(id, 'cancel', 'Монитор больше не требуется')
})

test('Снятие одной брони сохраняет вторую, старую карточку нужно обновить', async () => {
  const [a, b] = await equipment('Приёмник', 2)
  const id = await approved(a.item_id, 2, slot)
  await spb.action(id, 'book', { assets: [a.id, b.id] })
  const before = await admin.get(id)
  await correct(id, 'release', 'Первый приёмник нужен для калибровки', { asset: a.id })
  await admin.action(id, 'correction', { action: 'cancel', reason: 'Повторная заявка' }, 409, before.version)
  const current = await spb.get(id)
  assert.equal(current.status, 'approved')
  const active = current.bookings.filter((b) => b.state === 'reserved')
  assert.deepEqual(active.map((b) => b.asset_id), [b.id])
  await correct(id, 'cancel', 'Мероприятие отменили')
  assert.ok((await anna.get(id)).bookings.every((b) => b.state !== 'reserved'))
})

test('Отзыв уведомления и отмена ошибочной приёмки оставляют экземпляр у сотрудника', async () => {
  const [a] = await equipment('Планшет')
  const id = await approved(a.item_id, 1, slot)
  await spb.action(id, 'book', { assets: [a.id] })
  await give(id, a.id)
  await anna.action(id, 'confirm')
  await anna.action(id, 'return/' + a.id)
  await correct(id, 'withdraw', 'Сотрудник продолжит работу', { asset: a.id })
  assert.equal((await spb.get(id)).loans[0].requested_at, null)

  await anna.action(id, 'return/' + a.id)
  await spb.action(id, 'accept/' + a.id, inspected)
  await correct(id, 'reopen', 'Приёмку отметили до передачи планшета', { asset: a.id })
  const card = await anna.get(id)
  assert.ok(card.on_loan)
  assert.equal(card.loans[0].requested_at, null)
  assert.equal(card.loans[0].returned_at, null)
  await anna.action(id, 'return/' + a.id)
  await spb.action(id, 'accept/' + a.id, inspected)

  const next = await approved(a.item_id, 1, slot)
  await spb.action(next, 'book', { assets: [a.id] })
  await admin.action(id, 'correction', { action: 'reopen', asset: a.id, reason: 'Повторная сверка' }, 409)
  assert.equal((await anna.get(id)).on_loan, false)
  assert.equal((await spb.get(next)).reserved, true)
  await anna.action(next, 'cancel')
})

test('Ручное подтверждение можно отменить только до запроса на возврат', async () => {
  const [a] = await equipment('Камера')
  const id = await approved(a.item_id)
  await give(id, a.id)
  await correct(id, 'verify', 'Получение подтверждено актом')
  assert.equal((await adminRow(id)).verified, true)
  assert.ok((await anna.get(id)).received_at)
  await correct(id, 'undo_verify', 'Подпись требует сверки')
  assert.equal((await adminRow(id)).verified, false)
  assert.equal((await anna.get(id)).received_at, null)

  await correct(id, 'verify', 'Подпись сверили с оригиналом')
  await anna.action(id, 'return/' + a.id)
  await admin.action(id, 'correction', { action: 'undo_verify', reason: 'Проверка акта' }, 409)
  assert.ok((await spb.get(id)).loans[0].requested_at)
  await spb.action(id, 'accept/' + a.id, inspected)
})

test('Возобновление спора возвращает заявку в список проблем и сохраняет историю', async () => {
  const [a] = await equipment('Сканер')
  const id = await approved(a.item_id)
  await give(id, a.id)
  const problem = 'Не хватает кабеля'
  await anna.action(id, 'confirm', { problem })
  const reason = 'Кабель передали отдельно'
  await correct(id, 'resolve', reason)
  assert.equal((await adminRow(id)).resolved, true)
  assert.equal((await adminPage(id, 'problem')).total, 0)
  await correct(id, 'reconsider', 'Кабель не подходит к разъёму')
  assert.equal((await adminRow(id)).resolved, false)
  assert.equal((await adminPage(id, 'problem')).total, 1)
  const card = await admin.get(id)
  assert.equal(card.problem, problem)
  assert.ok(card.history.some((e) => e.relation_name === 'cp_correction' && e.note.includes(reason)))
})

test('Аннулирование и фактический возврат учитываются отдельно по каждому экземпляру', async () => {
  const [a, b] = await equipment('Диктофон', 2)
  const id = await approved(a.item_id, 2)
  await give(id, a.id, b.id)
  await correct(id, 'void', 'Первый диктофон остался на складе', { asset: a.id, ...inspected })
  assert.equal((await adminRow(id)).voided, false)
  await correct(id, 'void', 'Всю выдачу оформили по ошибке', { asset: b.id, ...inspected })
  assert.equal((await adminRow(id)).voided, true)
  await correct(id, 'reopen', 'Второй диктофон всё-таки передали', { asset: b.id })
  assert.equal((await adminRow(id)).voided, false)
  await correct(id, 'return', 'Диктофон принял администратор', { asset: b.id, ...inspected })
  const card = await admin.get(id)
  assert.equal(card.on_loan, false)
  assert.equal(card.loans.find((l) => l.asset_id === a.id).closure, 'void')
  assert.equal(card.loans.find((l) => l.asset_id === b.id).closure, 'return')
  const next = await approved(a.item_id)
  await give(next, b.id)
  await admin.action(id, 'correction', { action: 'reopen', asset: b.id, reason: 'Перепроверка акта' }, 409)
  assert.ok((await anna.get(next)).on_loan)
})

test('Утрата отправляет номер в архив и освобождает будущую бронь для замены', async () => {
  const [a, b] = await equipment('Проектор', 2)
  const id = await approved(a.item_id, 1, slot)
  await spb.action(id, 'book', { assets: [a.id] })
  await give(id, a.id)
  const next = await approved(a.item_id, 1, { starts: slot.ends, ends: new Date(tag + 7200000) })
  await spb.action(next, 'book', { assets: [a.id] })
  await correct(id, 'lost', 'Проектор утрачен в командировке', { asset: a.id })
  const card = await admin.get(id)
  assert.equal(card.loans[0].closure, 'lost')
  assert.equal(card.on_loan, false)
  assert.ok((await spb.send('/inventory?archived=true')).some((row) => row.id === a.id))
  const future = await spb.get(next)
  assert.ok(future.bookings.every((b) => b.state !== 'reserved'))
  assert.deepEqual(future.choices.map((row) => row.id), [b.id])
  await spb.action(next, 'book', { assets: [b.id] })
  await correct(id, 'undo_loss', 'Проектор нашёлся у сотрудника', { asset: a.id })
  const restored = await admin.get(id)
  assert.equal(restored.lost, false)
  assert.equal(restored.on_loan, true)
  assert.equal(restored.loans[0].closure, null)
  assert.equal(restored.loans[0].returned_at, null)
  assert.equal(restored.bookings[0].state, 'released')
  assert.ok((await spb.send('/inventory')).some((row) => row.id === a.id && row.request_id === id))
  const active = (await spb.get(next)).bookings.filter((b) => b.state === 'reserved')
  assert.deepEqual(active.map((row) => row.asset_id), [b.id])
  await anna.action(next, 'cancel')
})

test('После восстановления на складе отмена утраты уже не возвращает номер сотруднику', async () => {
  const [a] = await equipment('Принтер')
  const id = await approved(a.item_id)
  await give(id, a.id)
  await correct(id, 'lost', 'Принтер не нашли после переезда', { asset: a.id })
  const old = (await spb.send('/inventory?archived=true')).find((row) => row.id === a.id)
  await spb.send('/inventory/assets/' + a.id + '/restore?version=' + old.version, { working: true })
  await admin.action(id, 'correction', { action: 'undo_loss', asset: a.id, reason: 'Принтер найден' }, 409)
  assert.equal((await anna.get(id)).on_loan, false)
  assert.equal((await spb.send('/inventory')).find((row) => row.id === a.id).request_id, null)
})

test('Отмена и повторный возврат партии устройств корректно пересчитывают остаток', async () => {
  const { id: item } = await spb.send('/inventory/models', { kind: 'device', model: 'Хаб ' + tag, quantity: 5 })
  const stock = async () => (await spb.send('/catalog')).find((s) => s.id === item && s.office_id === 1).available
  const id = await approved(item, 3)
  await spb.action(id, 'give')
  assert.equal(await stock(), 2)
  await correct(id, 'restock', 'Хабы не забрали')
  assert.equal(await stock(), 5)
  assert.equal((await adminRow(id)).voided, true)
  await admin.action(id, 'correction', { action: 'restock', reason: 'Повторный пересчёт' }, 409)
  await correct(id, 'undo_restock', 'В ведомости есть отметка о передаче')
  assert.equal(await stock(), 2)
  assert.equal((await adminRow(id)).voided, false)
  await correct(id, 'restock', 'Отметка относилась к другой партии')
  assert.equal(await stock(), 5)
  assert.equal((await adminRow(id)).voided, true)
})
