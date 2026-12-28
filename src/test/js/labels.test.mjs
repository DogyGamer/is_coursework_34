import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test, before } from 'node:test'
import { login, checkTestDatabase } from './client.mjs'

const tag = Date.now()
const reason = 'Опечатка при постановке на учёт'
let admin, spb, anna, lead

before(async () => {
  checkTestDatabase()
  ;[admin, spb, anna, lead] = await Promise.all(['admin', 'spb', 'anna', 'lead'].map(login))
})

test('Номер можно исправить только вне выдачи и брони. В истории остаются оба значения', async () => {
  const model = 'Камера ' + tag
  const original = 'СМ-' + tag
  await spb.send('/inventory/assets', { model, inventoryNo: original })
  const asset = (await spb.send('/inventory')).find((a) => a.inventory_no === original)
  const path = '/inventory/models/' + asset.item_id + '/label'
  const form = { original, label: 'CAM-' + tag, assetId: asset.id, reason }
  await spb.send(path, form, 403)

  const id = await anna.submit(asset.item_id, 1, {
    starts: new Date(Date.now() - 60000),
    ends: new Date(Date.now() + 3600000),
  })
  await lead.action(id, 'decision', { approved: true })
  await spb.action(id, 'book', { assets: [asset.id] })
  await admin.send(path, form, 409)
  const data = await readFile(new URL('../resources/act.pdf', import.meta.url))
  const issue = new FormData()
  issue.append('assets', asset.id)
  issue.append('act', new Blob([data], { type: 'application/pdf' }), 'act.pdf')
  await spb.action(id, 'give', issue)
  await admin.send(path, form, 409)
  await anna.action(id, 'confirm')
  await anna.action(id, 'return/' + asset.id)
  await spb.action(id, 'accept/' + asset.id, { numberChecked: true, working: true, complete: true })
  await admin.send(path, form)
  await admin.send(path, form, 409)
  await admin.send(path, { original: model, label: 'Видеокамера ' + tag, reason })
  const row = (await spb.send('/inventory')).find((a) => a.id === asset.id)
  assert.equal(row.inventory_no, form.label)
  assert.equal(row.model, 'Видеокамера ' + tag)
  const log = await spb.send('/inventory/history/' + asset.item_id + '?asset=' + asset.id)
  const labels = log.filter((e) => e.relation_name === 'cp_label')
  assert.equal(labels.length, 2)
  assert.ok(labels[0].note.includes(model + ' → ' + row.model))
  assert.ok(labels[1].note.includes(original + ' → ' + row.inventory_no))
  assert.ok(labels.every((e) => e.actor_login === 'admin' && e.note.includes(reason)))
})

test('Исправление названия устройства сохраняет остатки и историю', async () => {
  const original = 'Кабль ' + tag
  const label = 'Кабель ' + tag
  const { id } = await spb.send('/inventory/models', { kind: 'device', model: original, quantity: 5 })
  const path = '/inventory/models/' + id + '/label'
  await lead.send(path, { original, label, reason }, 403)
  await admin.send(path, { original, label, reason })
  const history = await spb.send('/inventory/history/' + id)
  assert.equal(history[0].relation_name, 'cp_label')
  assert.ok(history[0].note.includes(original + ' → ' + label))
  assert.equal(history[1].quantity, '5')
})
