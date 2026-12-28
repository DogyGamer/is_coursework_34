import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { checkTestDatabase, login, loginWithPassword } from './client.mjs'

const tag = Date.now()
const password = 'Start-' + tag
let admin

before(async () => {
  checkTestDatabase()
  admin = await login('admin')
})

async function account(id) {
  const { people } = await admin.send('/accounts')
  return people.find((person) => person.id === id)
}

function setAdmin(actor, person, grant, status = 200) {
  const path = '/admin/accounts/' + person.id + '/admin?version=' + person.version
  return actor.send(path, { admin: grant }, status)
}

async function removeAdmin(id) {
  const person = await account(id)
  if (person.admin) await setAdmin(admin, person, false)
}

test('Руководитель двух офисов не может перевести сотрудника между ними', async () => {
  const lead = await login('lead')
  const name = 'Тверь ' + tag
  const keeper = { login: 'tver' + tag, fullName: 'Кирилл Иванов', password }
  const { id: officeId } = await admin.send('/offices', { name, managerId: 2, keeper })
  const offices = (await lead.send('/accounts')).offices.map((o) => o.id)
  assert.ok(offices.includes(1) && offices.includes(officeId))
  const profile = { name: 'Пётр Крылов', officeId: 1 }
  const username = 'move' + tag
  const { id } = await lead.send('/accounts', { login: username, password, profile })
  const director = await login('director')
  await director.send('/people/' + username, null, 404)
  assert.equal((await lead.send('/people/' + username)).office, 'Санкт-Петербург')
  const original = await account(id)
  const edit = '/accounts/' + id + '?version='
  const transfer = { officeId, members: [{ id, version: original.version }] }
  await lead.send(edit + original.version, { ...profile, officeId }, 403)
  await lead.send('/accounts/transfer', transfer, 403)
  assert.deepEqual(await account(id), original)

  await admin.send('/accounts/transfer', transfer)
  const moved = await account(id)
  assert.equal(moved.office, name)
  assert.equal(moved.managerId, original.managerId)
  await admin.send(edit + moved.version, profile)
  assert.equal((await account(id)).office, 'Санкт-Петербург')
})

test('Заявка на согласовании переходит вместе с сотрудником из Петербурга в Москву и обратно', async () => {
  const spb = await login('lead')
  const msk = await login('lead_msk')
  const username = 'relocate' + tag
  const profile = { name: 'Павел Фролов', officeId: 1 }
  const { id } = await admin.send('/accounts', { login: username, password, profile })
  const employee = await loginWithPassword(username, password)
  const dashboard = (manager) => manager.send('/requests/dashboard')
  const spbPending = (await dashboard(spb)).queue.pending
  const mskPending = (await dashboard(msk)).queue.pending
  const request = await employee.submit(1)
  const queue = '/requests?scope=team&filter=pending&search=' + encodeURIComponent('№' + request)

  async function checkOffice(officeId, managerLogin) {
    const me = await employee.send('/me')
    assert.equal(me.officeId, officeId)
    assert.equal(me.managerLogin, managerLogin)
    assert.equal((await employee.get(request)).manager_login, managerLogin)
    const current = officeId === 1 ? spb : msk
    const previous = officeId === 1 ? msk : spb
    assert.equal((await current.get(request)).manager_login, managerLogin)
    await previous.send('/requests/' + request, null, 404)
    for (const [manager, pending] of [[spb, spbPending], [msk, mskPending]]) {
      const inTeam = manager === current
      const { people } = await manager.send('/accounts')
      assert.equal(people.some((p) => p.id === id), inTeam)
      assert.equal((await manager.send(queue)).total, inTeam ? 1 : 0)
      const report = await dashboard(manager)
      assert.equal(report.queue.pending, inTeam ? pending + 1 : pending)
      assert.equal(report.employees.some((p) => p.id === id), inTeam)
    }
  }

  await checkOffice(1, 'lead')
  const original = await account(id)
  await admin.send('/accounts/transfer', { officeId: 2, members: [{ id, version: original.version }] })
  await checkOffice(2, 'lead_msk')
  const moved = await account(id)
  await admin.send('/accounts/' + id + '?version=' + moved.version, profile)
  await checkOffice(1, 'lead')
  await spb.action(request, 'decision', { approved: true })
  assert.equal((await employee.get(request)).status, 'approved')
  await employee.action(request, 'cancel')
})

test('Директор назначает ответственных и ведёт склад только в возглавляемом офисе', async () => {
  const director = await login('director')
  const name = 'Ярославль ' + tag
  const keeper = { login: 'store' + tag, fullName: 'Кирилл Белов', password }
  const { id: officeId } = await admin.send('/offices', { name, managerId: 1, keeper })
  const profile = { name: 'Полина Громова', officeId }
  const form = { login: 'local' + tag, password, profile, officeVersion: 1 }
  await director.send('/accounts', { ...form, profile: { ...profile, officeId: 1 } }, 403)
  await director.send('/accounts', { ...form, role: 'manager' }, 403)
  const { id } = await director.send('/accounts', { ...form, role: 'deputy' })
  const office = (await director.send('/accounts')).offices.find((o) => o.id === officeId)
  assert.equal(office.deputyId, id)
  const path = '/offices/' + officeId + '?version=' + office.version
  await director.send(path, { name, managerId: 2, keeperId: office.keeperId }, 403)
  await director.send(path, { name, managerId: 1, keeperId: id, deputyId: office.keeperId })

  const asset = { model: 'Камера ' + tag, inventoryNo: 'ЯР-' + tag }
  await director.send('/inventory/assets?officeId=1', asset, 403)
  await director.send('/inventory/assets?officeId=' + officeId, asset)
  const current = await loginWithPassword(form.login, password)
  assert.deepEqual((await current.send('/inventory/offices')).map((o) => o.id), [officeId])
  assert.ok((await current.send('/inventory')).some((a) => a.inventory_no === asset.inventoryNo))
  await current.send('/inventory?officeId=1', null, 403)
})

test('В управлении видны прямые подчинённые и свои офисы, в справочнике доступны контакты других офисов', async () => {
  const ids = (rows) => rows.map((row) => row.id).sort((a, b) => a - b)
  const all = await admin.send('/accounts')
  assert.deepEqual(ids(await admin.send('/inventory/offices')), ids(all.offices))
  for (const username of ['director', 'lead', 'lead_msk']) {
    const manager = await login(username)
    const { id } = await manager.send('/me')
    const directory = await manager.send('/accounts')
    const offices = all.offices.filter((o) => o.managerId === id)
    assert.deepEqual(ids(directory.people), ids(all.people.filter((p) => p.managerId === id)))
    assert.deepEqual(ids(directory.offices), ids(offices))
    assert.deepEqual(ids(await manager.send('/inventory/offices')), ids(offices))
    assert.deepEqual(ids((await manager.send('/offices')).offices), ids(all.offices))
    if (username === 'director') {
      assert.equal(directory.people.find((p) => p.login === 'lead').office, 'Санкт-Петербург')
      assert.equal(directory.people.find((p) => p.login === 'lead_msk').office, 'Москва')
      assert.ok(!directory.people.some((p) => p.login === 'spb'))
      assert.equal((await manager.send('/people/spb')).office, 'Санкт-Петербург')
    }
  }
})

test('Последний администратор не может снять с себя права', async () => {
  const { people, currentId, adminCount } = await admin.send('/accounts')
  const self = people.find((p) => p.login === 'admin')
  assert.equal(currentId, self.id)
  assert.equal(adminCount, 1)
  assert.equal(self.admin, true)
  await setAdmin(admin, self, false, 409)
  assert.deepEqual(await account(self.id), self)
})

test('Для блокировки администратора нужно сначала снять его права', async () => {
  const username = 'staff' + tag
  const { id } = await admin.send('/accounts', {
    login: username,
    password,
    profile: { name: 'Павел Семёнов', officeId: 1 },
  })
  const employee = await loginWithPassword(username, password)
  const original = await account(id)
  assert.equal(original.admin, false)
  try {
    await setAdmin(admin, original, true)
    await employee.send('/me', null, 401)
    const second = await loginWithPassword(username, password)
    const me = await second.send('/me')
    assert.equal(me.admin, true)
    assert.equal(me.manager, false)
    assert.equal(me.managerLogin, 'lead')
    const directory = await second.send('/accounts')
    assert.equal(directory.currentId, id)
    assert.equal(directory.adminCount, 2)
    const granted = directory.people.find((p) => p.id === id)
    assert.equal(granted.admin, true)
    assert.equal(granted.version, original.version + 1)
    const access = '/accounts/' + id + '/access?version='
    await admin.send(access + granted.version, { enabled: false }, 409)
    assert.deepEqual(await account(id), granted)

    await setAdmin(second, granted, false)
    await second.send('/me', null, 401)
    const revoked = await account(id)
    assert.equal(revoked.admin, false)
    assert.equal(revoked.version, granted.version + 1)
    assert.equal((await admin.send('/accounts')).adminCount, 1)
    await admin.send(access + revoked.version, { enabled: false })
    const disabled = await account(id)
    assert.equal(disabled.enabled, false)
    await setAdmin(admin, disabled, true, 409)
    assert.deepEqual(await account(id), disabled)
  } finally {
    await removeAdmin(id)
  }
})

test('После снятия прав администратора руководитель по-прежнему согласует заявки своего офиса', async () => {
  const keeper = { login: 'desk' + tag, fullName: 'Ольга Чернова', password }
  const name = 'Киров ' + tag
  const { id: officeId } = await admin.send('/offices', { name, managerId: 2, keeper })
  const username = 'head' + tag
  const { id } = await admin.send('/accounts', {
    login: username,
    password,
    profile: { name: 'Ирина Белова', officeId },
    role: 'manager',
    officeVersion: 1,
  })
  try {
    const manager = await account(id)
    assert.equal(manager.manager, true)
    assert.equal(manager.admin, false)
    await setAdmin(admin, manager, true)
    const both = await loginWithPassword(username, password)
    const me = await both.send('/me')
    assert.equal(me.admin, true)
    assert.equal(me.manager, true)
    assert.equal(me.managerLogin, 'director')
    await both.send('/admin/history')
    const staff = await loginWithPassword(keeper.login, password)
    const request = await staff.submit(1)
    assert.equal((await staff.get(request)).manager_id, id)
    await setAdmin(admin, await account(id), false)
    await both.send('/me', null, 401)
    const restored = await loginWithPassword(username, password)
    const profile = await restored.send('/me')
    assert.equal(profile.admin, false)
    assert.equal(profile.manager, true)
    await restored.action(request, 'decision', { approved: true })
    assert.equal((await staff.get(request)).manager_login, username)
    await staff.action(request, 'cancel')
  } finally {
    await removeAdmin(id)
    const { offices } = await admin.send('/accounts')
    const office = offices.find((o) => o.id === officeId)
    await admin.send('/offices/' + officeId + '?version=' + office.version, {
      name,
      managerId: 2,
      keeperId: office.keeperId,
    })
  }
})
