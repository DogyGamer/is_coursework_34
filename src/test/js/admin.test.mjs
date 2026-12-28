// Сценарии создают сотрудников. Запускаем только на локальной тестовой базе.
import { test, before } from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { login, loginWithPassword, checkTestDatabase } from './client.mjs'

const accounts = '/accounts'
const profile = { name: 'Дарья Павлова', officeId: 1 }
let management
let admin

before(async () => {
  checkTestDatabase()
  admin = await login('admin')
  const office = await admin.send(officesPath, {
    name: 'Томск ' + tag,
    managerId: 1,
    keeper: { fullName: 'Евгений Власов', login: 'tomsk' + tag, password },
  })
  management = office.id
})

test('У сотрудника нет доступа к управлению пользователями', async () => {
  const employee = await login('anna')
  await employee.send(accounts, null, 403)
  await employee.send('/admin/history', null, 403)
  await employee.send(
    accounts,
    { login: 'guest', password: 'Test-2026', profile: { name: 'Тест', officeId: 1 } },
    403,
  )
})

test('Администратор может подать заявку, управлять доступом и не видит чужие акты', async () => {
  assert.equal((await admin.send('/me')).admin, true)
  const { people, offices } = await admin.send(accounts)
  assert.ok(people.length >= 100)
  assert.ok(offices.length >= 2)
  assert.ok(people.every((p) => p.version > 0))
  const self = people.find((p) => p.login === 'admin')
  assert.equal((await admin.send('/me')).id, self.id)
  await admin.send(accounts + '/' + self.id + '/access?version=' + self.version, { enabled: false }, 409)
  assert.doesNotMatch(JSON.stringify(people), /password|hash|\$2[aby]\$/i)
  const id = await admin.submit(1)
  assert.equal((await admin.get(id)).manager_login, 'lead')
  await admin.action(id, 'cancel')
  await admin.send('/requests/2/act', null, 403)
  await admin.send('/admin/history?page=-1', null, 400)
})

test('Неверные данные, цикл подчинения и блокировка последнего ответственного', async () => {
  const valid = { login: 'test.user', password: 'valid-test', profile }
  const invalid = [
    { login: 'Admin' },
    { login: 'LEAD' },
    { login: '7x' },
    { password: 'short' },
    { password: '\u00a0'.repeat(8) },
    { profile: { ...profile, name: 'Иван\nОрлов' } },
    { password: 'я'.repeat(37) },
    { profile: { ...profile, name: '   ' } },
    { profile: { ...profile, officeId: -1 } },
    { profile: { ...profile, officeId: 0 } },
    { profile: { ...profile, officeId: 999999 } },
    { profile: { ...profile, managerId: null } },
  ]
  const before = await admin.send(accounts)
  for (const fields of invalid) await admin.send(accounts, { ...valid, ...fields }, 400)
  const lead = before.people.find((p) => p.login === 'lead')
  const spb = before.people.find((p) => p.login === 'spb')
  const office = before.offices.find((o) => o.id === 1)
  const edit = '/offices/1?version=' + office.version
  const body = { name: office.name, managerId: lead.id, keeperId: spb.id }
  await admin.send(edit, { ...body, managerId: spb.id }, 400)
  await admin.send(edit, { ...body, keeperId: 5 }, 400)
  await admin.send(edit, { ...body, deputyId: spb.id }, 400)
  await admin.send(edit, { ...body, managerId: 3, keeperId: 3 }, 400)
  await admin.send(accounts, { ...valid, role: 'admin' }, 400)
  await admin.send(accounts + '/2/access?version=' + lead.version, { enabled: false }, 409)
  await admin.send(accounts + '/4/access?version=' + spb.version, { enabled: false }, 409)
  assert.deepEqual(await admin.send(accounts), before)
})

test('Создание, смена прав и пароля, блокировка и восстановление доступа', async () => {
  const username = 'staff.' + Date.now()
  const original = 'Start-' + Date.now()
  const changed = ' новый пароль '
  const form = { login: username, password: original, profile }
  const { id } = await admin.send(accounts, form)
  const path = accounts + '/' + id
  await admin.send(accounts, form, 400)
  const employee = await loginWithPassword(username, original)
  assert.equal((await employee.send('/me')).managerLogin, 'lead')
  await admin.send(path + '?version=1', { ...profile, officeId: 2 })
  const me = await employee.send('/me')
  assert.equal(me.managerLogin, 'lead_msk')
  assert.equal(me.keeperLogin, 'msk')
  assert.equal(me.keeper, false)
  const { people } = await admin.send(accounts)
  const moved = people.find((p) => p.id === id)
  await admin.send('/admin' + path + '/password?version=1', { password: changed }, 409)
  await admin.send('/admin' + path + '/password?version=' + moved.version, { password: changed })
  await employee.send('/me', null, 401)
  await assert.rejects(loginWithPassword(username, original), { actual: 401 })
  const third = await loginWithPassword(username, changed)
  await admin.send(path + '/access?version=' + (moved.version + 1), { enabled: false })
  await Promise.all(['/me', '/catalog', '/requests', '/offices'].map((url) => third.send(url, null, 401)))
  await assert.rejects(loginWithPassword(username, changed), { actual: 401 })
  await admin.send(path + '/access?version=' + (moved.version + 2), { enabled: true })
  await third.send('/me', null, 401)
  const restored = await loginWithPassword(username, changed)
  assert.equal((await restored.send('/me')).id, id)
  const { rows } = await admin.send('/admin/history')
  assert.equal(rows.filter((r) => r.login === username && r.actor === 'admin').length, 5)
  assert.ok(!JSON.stringify(rows).includes(changed))
  await admin.send(path + '/access?version=' + (moved.version + 3), { enabled: false })
})

test('Выход при одновременном обновлении вкладок завершает доступ без ошибок сервера', async () => {
  const session = await login('anna')
  async function read(url) {
    try {
      await session.send(url)
    } catch (error) {
      // Запрос либо успел завершиться, либо уже потерял доступ.
      assert.equal(error.actual, 401)
    }
  }
  await Promise.all([
    read('/me'),
    read('/catalog'),
    session.send('/logout', {}, 204),
    read('/requests'),
    read('/offices'),
  ])
  await session.send('/me', null, 401)
  assert.equal((await session.send('/csrf')).loggedIn, false)
  await session.send('/requests', {}, 403)
})

test(
  'При одновременной правке сохраняется одна версия, заявка переходит новому руководителю',
  async () => {
    const other = await login('admin')
    const username = 'team.' + Date.now()
    const password = 'Test-' + Date.now()
    const { id } = await admin.send(accounts, { login: username, password, profile })
    const employee = await loginWithPassword(username, password)
    const request = await employee.submit(1)
    const lead = await login('lead')
    assert.equal((await lead.get(request)).manager_login, 'lead')

    const path = accounts + '/' + id
    const edit = (user, name) => user.send(path + '?version=1', { ...profile, name, officeId: management })
    const results = await Promise.allSettled([edit(admin, 'Дарья Павлова'), edit(other, 'Дарья Иванова')])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    const conflict = results.find((r) => r.status === 'rejected')
    assert.equal(conflict.reason.actual, 409)

    await lead.send('/requests/' + request, null, 404)
    const director = await login('director')
    assert.equal((await director.get(request)).manager_login, 'director')
    await director.action(request, 'decision', { approved: true })
    const updated = await loginWithPassword(username, password)
    await updated.action(request, 'cancel')
    await admin.send(path + '/access?version=3', { enabled: false })
  },
)

const officesPath = '/offices'
const password = 'Test-2026'
const tag = Date.now()
const newStaff = (login, officeId) =>
  admin.send(accounts, {
    login,
    password,
    profile: { name: 'Алексей Орлов', officeId },
  })

test(
  'Офис создаётся целиком или не создаётся вовсе. У сотрудника сразу есть маршрут заявки',
  async () => {
    const office = {
      name: 'Казань ' + tag,
      managerId: 2,
      keeper: { fullName: 'Ольга Синицына', login: 'k' + tag, password },
    }
    await admin.send(officesPath, { ...office, keeper: { ...office.keeper, login: 'anna' } }, 400)
    await admin.send(officesPath, { ...office, keeper: null }, 400)
    await admin.send(officesPath, { ...office, transfer: { id: 3, version: 1 } }, 400)
    const { id } = await admin.send(officesPath, office)
    await admin.send(officesPath, { ...office, name: office.name.toUpperCase() }, 400)
    const k = await loginWithPassword(office.keeper.login, password)
    const initial = await k.send('/me')
    assert.equal(initial.officeId, id)
    assert.equal(initial.keeper, true)
    assert.equal(initial.managerLogin, 'lead')
    const one = await newStaff('one' + tag, id)
    const two = await newStaff('two' + tag, id)
    const staff = await loginWithPassword('one' + tag, password)
    const manager = await loginWithPassword('two' + tag, password)
    const lead = await login('lead')
    const request = await staff.submit(1)
    assert.equal((await lead.get(request)).assigned_login, null)
    const edit = officesPath + '/' + id + '?version='
    const changes = { name: office.name, managerId: two.id, keeperId: initial.id }
    await admin.send(edit + '1', changes)
    await admin.send(edit + '1', changes, 409)
    await lead.send('/requests/' + request, null, 404)
    assert.equal((await staff.get(request)).manager_login, 'two' + tag)
    const promoted = await manager.send('/me')
    assert.ok(!promoted.keeper && promoted.manager)
    assert.equal(promoted.managerLogin, 'director')
    assert.equal((await k.send('/me')).managerLogin, 'two' + tag)
    const own = await manager.submit(1)
    await manager.action(own, 'decision', { approved: true }, 403)
    await manager.action(own, 'cancel')
    await manager.action(request, 'decision', { approved: true })
    assert.equal((await k.get(request)).can_issue, true)
    await admin.send(edit + '2', { ...changes, managerId: 2 })
    assert.equal((await staff.get(request)).manager_login, 'two' + tag)
    assert.equal((await staff.get(request)).assigned_login, null)
    assert.equal((await manager.send('/me')).manager, false)
    await manager.send('/inventory', null, 403)
    await admin.send(edit + '3', { ...changes, managerId: 2, keeperId: two.id })
    await k.send('/inventory', null, 403)
    assert.equal((await manager.get(request)).can_issue, true)
    const { people } = await admin.send(accounts)
    const members = people
      .filter((p) => p.id === one.id || p.id === initial.id)
      .map(({ id, version }) => ({ id, version }))
    const transfer = { officeId: 2, members }
    await admin.send(
      accounts + '/transfer',
      { ...transfer, members: [members[0], { ...members[1], version: 99 }] },
      409,
    )
    assert.equal((await staff.send('/me')).officeId, id)
    assert.equal((await k.send('/me')).officeId, id)
    await admin.send(accounts + '/transfer', transfer)
    assert.equal((await staff.send('/me')).officeId, 2)
    assert.equal((await k.send('/me')).officeId, 2)
    await staff.action(request, 'cancel')
  },
)

test(
  'Перевод ответственного в другой офис требует замены, обычный сотрудник может открыть офис',
  async () => {
    const office = {
      name: 'Пермь ' + tag,
      managerId: 1,
      transfer: { id: 4, version: 1 },
    }
    await admin.send(officesPath, office, 409)
    const login = 'temp' + tag
    const { id } = await newStaff(login, profile.officeId)
    const worker = await loginWithPassword(login, password)
    const { id: newOffice } = await admin.send(officesPath, { ...office, transfer: { id, version: 1 } })
    const me = await worker.send('/me')
    assert.equal(me.officeId, newOffice)
    assert.equal(me.keeper, true)
    assert.equal(me.managerLogin, 'director')
    await admin.send(accounts + '/' + id + '/access?version=3', { enabled: false }, 409)
  },
)

test('Руководитель заводит сотрудников и технику только в своих офисах', async () => {
  const director = await login('director')
  const lead = await login('lead')
  const me = await lead.send('/me')
  const scope = await lead.send(accounts)
  assert.ok(scope.offices.every((d) => d.managerId === me.id))
  assert.ok(scope.people.every((p) => p.managerId === me.id))
  assert.ok(!scope.editable.includes(scope.people.find((p) => p.login === 'admin').id))
  const loginName = 'worker' + tag
  const form = { login: loginName, password, profile }
  await lead.send(accounts, { ...form, profile: { ...profile, officeId: management } }, 403)
  await lead.send(officesPath + '/1?version=1', { name: 'Санкт-Петербург', managerId: 1, keeperId: 4 }, 403)
  await lead.send(accounts, { ...form, role: 'manager', officeVersion: 1 }, 403)
  const { id } = await lead.send(accounts, form)
  const person = await loginWithPassword(loginName, password)
  assert.equal((await person.send('/me')).managerId, me.id)
  await lead.send('/admin/accounts/' + id + '/password?version=1', { password }, 403)
  await lead.send('/admin/history', null, 403)
  await lead.send(accounts + '/4/access?version=1', { enabled: false }, 403)
  await lead.send(accounts + '/' + id + '?version=1', { ...profile, officeId: management }, 403)
  await lead.send(accounts + '/' + id + '/access?version=1', { enabled: false })
  await person.send('/me', null, 401)
  const actions = (await admin.send('/admin/history')).rows.filter((r) => r.login === loginName)
  assert.deepEqual(
    actions.map((e) => e.actor),
    ['lead', 'lead'],
  )
  const office = {
    name: 'Самара ' + tag,
    managerId: 1,
    keeper: { login: 'sk' + tag, fullName: 'Мария Смирнова', password },
  }
  await director.send(officesPath, office, 403)
  const { id: newOffice } = await admin.send(officesPath, office)
  assert.ok(!(await lead.send('/inventory/offices')).some((o) => o.id === newOffice))
  const asset = { model: 'Тахеометр ' + tag, inventoryNo: 'ТА-' + tag }
  await lead.send('/inventory?officeId=' + newOffice, null, 403)
  await lead.send('/inventory/assets?officeId=' + newOffice, asset, 403)
  await lead.send('/inventory/assets?officeId=2', asset, 403)
  const moscow = await login('lead_msk')
  await moscow.send('/inventory/assets?officeId=2', asset)
  const a = (await moscow.send('/inventory?officeId=2')).find((a) => a.inventory_no === asset.inventoryNo)
  const idRequest = await (
    await login('ivan')
  ).submit(a.item_id, 1, { starts: new Date(Date.now() - 60000), ends: new Date(Date.now() + 3600000) })
  await moscow.action(idRequest, 'decision', { approved: true })
  await moscow.action(idRequest, 'book', { assets: [a.id] }, 403)
  await (await login('msk')).action(idRequest, 'book', { assets: [a.id] })
  await moscow.send('/inventory/assets/' + a.id + '/archive?officeId=2', {
    version: a.version,
    last: true,
    reservations: String(idRequest),
    reason: 'Сломан корпус',
  })
  assert.equal((await moscow.get(idRequest)).status, 'waiting')
  await (await login('ivan')).action(idRequest, 'cancel')
  const adminUser = (await admin.send(accounts)).people.find((p) => p.login === 'admin')
  assert.ok(!(await director.send(accounts)).people.some((p) => p.id === adminUser.id))
  await director.send(accounts + '/' + adminUser.id + '?version=' + adminUser.version, { ...profile }, 403)
  await director.send(
    '/admin/accounts/' + adminUser.id + '/password?version=' + adminUser.version,
    { password },
    403,
  )
})

test(
  'Перевод в другой офис сохраняет бронь, автора решения и фактическую выдачу. Возврат принимает преемник',
  async () => {
    const number = 'EQ-' + tag
    const keeperLogin = 'responsible' + tag
    const { id: office } = await admin.send(officesPath, {
      name: 'Уфа ' + tag,
      managerId: 2,
      keeper: { fullName: 'Сергей Орлов', login: keeperLogin, password },
    })
    const old = await loginWithPassword(keeperLogin, password)
    const name = 'teamuser' + tag
    const { id: member } = await newStaff(name, office)
    const { id: replacement } = await newStaff('second' + tag, office)
    const user = await loginWithPassword(name, password)
    const next = await loginWithPassword('second' + tag, password)
    const lead = await login('lead')
    await old.send('/inventory/assets', { model: 'Микроскоп ' + tag, inventoryNo: number })
    const asset = (await old.send('/inventory'))[0]
    const id = await user.submit(asset.item_id, 1, {
      starts: new Date(Date.now() - 60000),
      ends: new Date(Date.now() + 3600000),
    })
    await lead.action(id, 'decision', { approved: true })
    await old.action(id, 'book', { assets: [asset.id] })
    await admin.send(accounts + '/transfer', {
      officeId: management,
      members: [{ id: member, version: 1 }],
    })
    const card = await user.get(id)
    assert.equal(card.manager_login, 'lead')
    assert.equal(card.assigned_login, keeperLogin)
    assert.equal(card.bookings[0].state, 'reserved')
    assert.equal((await old.send('/requests?scope=desk&search=' + encodeURIComponent('№' + id))).total, 1)
    await (await login('spb')).send('/requests/' + id, null, 404)
    const bytes = await readFile(new URL('../resources/act.pdf', import.meta.url))
    const form = new FormData()
    form.append('assets', asset.id)
    form.append('act', new Blob([bytes], { type: 'application/pdf' }), 'act.pdf')
    await old.action(id, 'give', form)
    const inventory = '/inventory?officeId=' + office
    const [issued] = await lead.send(inventory)
    assert.equal(issued.request_id, id)
    assert.equal(issued.holder_login, null)
    assert.equal((await admin.send(inventory))[0].holder_login, name)
    assert.equal((await old.send(inventory))[0].holder_login, name)
    assert.equal((await old.send('/people/' + name)).login, name)
    await admin.send(officesPath + '/' + office + '?version=1', {
      name: 'Уфа ' + tag,
      managerId: 2,
      keeperId: replacement,
    })
    await old.send('/requests/' + id, null, 404)
    await user.action(id, 'confirm', { problem: 'Не включается' })
    await user.action(id, 'return/' + asset.id)
    await next.action(id, 'accept/' + asset.id, { numberChecked: true, complete: true, working: false })
    const finished = await user.get(id)
    assert.equal(finished.keeper_login, keeperLogin)
    assert.equal(finished.loans[0].accepted_login, 'second' + tag)
    assert.equal(finished.on_loan, false)
    assert.deepEqual(await user.send('/requests/' + id + '/act'), bytes)
  },
)

test('Карточка показывает цепочку руководителей без служебных данных. Директор не подчиняется себе', async () => {
  const employee = await login('anna')
  const directory = await employee.send('/offices')
  assert.ok(!('people' in directory))
  assert.ok(!('departments' in directory))
  const managers = {
    anna: ['lead', 'director'],
    spb: ['lead', 'director'],
    msk: ['lead_msk', 'director'],
    lead: ['director'],
    lead_msk: ['director'],
    director: [],
  }
  for (const [login, expected] of Object.entries(managers)) {
    const person = await employee.send('/people/' + login)
    assert.deepEqual(
      person.managers.map((m) => m.login),
      expected,
    )
    assert.ok(!person.managers.some((m) => m.login === login))
    assert.doesNotMatch(JSON.stringify(person), /password|hash|enabled|version/i)
    if (login === 'lead') {
      assert.ok(person.offices.includes('Санкт-Петербург'))
      assert.ok(!person.offices.includes('Москва'))
    }
    if (login === 'lead_msk') assert.deepEqual(person.offices, ['Москва'])
  }
  await employee.send('/people/unknown.user', null, 404)
  await employee.send('/offices/1?version=1', { name: 'Санкт-Петербург', managerId: 2, keeperId: 3 }, 403)
  const keeper = await login('spb')
  const id = await keeper.submit(1)
  assert.equal((await keeper.get(id)).manager_login, 'lead')
  await keeper.action(id, 'decision', { approved: true }, 403)
  await keeper.action(id, 'cancel')
})

test(
  'Заместитель принимает выдачу только в своём офисе. Старая форма не перезаписывает назначение',
  async () => {
    const lead = await login('lead')
    const { id } = await admin.send(officesPath, {
      name: 'Вологда ' + tag,
      managerId: 2,
      keeper: { login: 'first' + tag, fullName: 'Мария Кузнецова', password },
    })
    const form = (prefix, role, officeVersion) => ({
      login: prefix + tag,
      password,
      profile: { name: 'Никита Зуев', officeId: id },
      role,
      officeVersion,
    })
    const { id: deputyId } = await lead.send(accounts, form('alt', 'deputy', 1))
    const deputy = await loginWithPassword('alt' + tag, password)
    const first = await loginWithPassword('first' + tag, password)
    assert.equal((await deputy.send('/me')).keeper, true)
    assert.equal((await deputy.send('/people/alt' + tag)).deputy, true)
    await deputy.send('/inventory?officeId=1', null, 403)
    await deputy.send('/inventory/assets', { model: 'Прибор ' + tag, inventoryNo: 'PR-' + tag })
    const [asset] = await first.send('/inventory')
    const { id: workerId } = await lead.send(accounts, form('plain', 'employee', 2))
    const worker = await loginWithPassword('plain' + tag, password)
    const request = await worker.submit(asset.item_id, 1, {
      starts: new Date(Date.now() - 60000),
      ends: new Date(Date.now() + 3600000),
    })
    await lead.action(request, 'decision', { approved: true })
    const unassigned = await worker.get(request)
    assert.equal(unassigned.assigned_id, null)
    assert.equal(unassigned.assigned_name, null)
    assert.equal(unassigned.assigned_login, null)
    assert.equal(unassigned.deputy_name, null)
    assert.equal(unassigned.deputy_login, null)
    await deputy.action(request, 'book', { assets: [asset.id] })
    assert.equal((await first.get(request)).bookings[0].state, 'reserved')
    const booked = await worker.get(request)
    assert.equal(booked.assigned_login, 'first' + tag)
    assert.equal(booked.deputy_login, 'alt' + tag)
    assert.equal((await worker.send('/me')).deputyLogin, 'alt' + tag)
    await lead.send(accounts, form('stale', 'keeper', 1), 409)
    assert.ok(!(await admin.send(accounts)).people.some((p) => p.login === 'stale' + tag))
    await lead.send(accounts, form('replacement', 'keeper', 2))
    await first.send('/inventory', null, 403)
    const next = await loginWithPassword('replacement' + tag, password)
    const office = (await lead.send('/offices')).offices.find((o) => o.id === id)
    const edit = officesPath + '/' + id + '?version=' + office.version
    const body = { name: office.name, managerId: 2, keeperId: office.keeperId }
    assert.equal(office.deputyId, deputyId)
    await lead.send(edit, { ...body, deputyId: 3 }, 400)
    await lead.send(edit, body)
    await deputy.send('/inventory', null, 403)
    await deputy.send('/requests/' + request, null, 404)
    assert.equal((await worker.get(request)).deputy_login, null)
    assert.equal((await next.get(request)).bookings[0].state, 'reserved')
    const promoted = await admin.send(accounts, form('newboss', 'manager', office.version + 1))
    assert.equal((await worker.send('/me')).managerId, promoted.id)
    assert.equal((await worker.get(request)).manager_login, 'lead')
    assert.equal((await worker.get(request)).employee_id, workerId)
    await worker.action(request, 'cancel')
  },
)

test(
  'Журнал объединяет исходные операции и изменения пользователей без двойного подсчёта выдач',
  async () => {
    const history = async (category = 'all', search = '', page = 0) =>
      admin.send('/admin/history?' + new URLSearchParams({ category, search, page: String(page) }))
    const issued = await history('issue')
    assert.ok(issued.total >= 5000 && issued.rows.length === 20)
    assert.ok(issued.rows.every((r) => r.relation_name === 'cp_issue' && r.actor && r.happened_at))
    const returns = await history('return')
    assert.ok(returns.total > 0 && returns.rows.every((r) => r.returned && r.inventory_no))
    const request = await history('all', '№2')
    assert.deepEqual(await history('all', '# 0002'), request)
    assert.ok(request.rows.every((r) => r.request_id === 2))
    assert.equal(request.rows.filter((r) => r.category === 'issue').length, 1)
    assert.equal(request.rows.filter((r) => r.category === 'assignment').length, 2)
    assert.ok(request.rows.some((r) => r.category === 'return' && r.inventory_no === 'MON-01'))
    assert.doesNotMatch(JSON.stringify(request), /password|hash|act_path|before_row|after_row/i)
    assert.ok((await history('stock', 'mon-01')).total > 0)
    assert.ok((await history('account', 'ВОЛОГДА')).total > 0)
    assert.ok((await history('account', 'alt' + tag)).rows.some((r) => r.actor === 'lead'))
    assert.equal((await history('issue', '№99999999', 12)).page, 0)
    await admin.send('/admin/history?category=bad', null, 400)
  },
)

test('История склада не содержит промежуточного нуля и сохранения без изменений', async () => {
  const keeper = await login('spb')
  const { id } = await keeper.send('/inventory/models', { kind: 'device', model: 'Кабель ' + tag, quantity: 5 })
  const history = () => keeper.send('/inventory/history/' + id)
  const initial = await history()
  assert.equal(initial.length, 1)
  assert.equal(initial[0].previous, null)
  assert.equal(initial[0].quantity, '5')
  const stock = '/inventory/stock/' + id
  await keeper.send(stock, { previous: 5, quantity: 5 })
  await keeper.send(stock, { previous: 0, quantity: 0 }, 409)
  assert.deepEqual(await history(), initial)
})

test('После замены модели решение в журнале относится к прежней версии заявки', async () => {
  const anna = await login('anna')
  const lead = await login('lead')
  const id = await anna.submit(1)
  const original = await anna.get(id)
  await lead.action(id, 'decision', { approved: false, comment: 'Нужен монитор' })
  await anna.action(id, 'edit', { itemId: 2, quantity: 2, reason: 'Два монитора для стенда' })
  await lead.action(id, 'decision', { approved: true })
  const updated = await anna.get(id)
  const decisions = (search) => admin.send('/admin/history?category=decision&search=' + encodeURIComponent(search))
  const { rows } = await decisions('№' + id)
  assert.deepEqual(rows.map((row) => [row.approved, row.model, row.quantity]), [
    [true, updated.model, 2],
    [false, original.model, 1],
  ])
  for (const card of [original, updated]) {
    const result = await decisions(card.model)
    const matching = result.rows.filter((row) => row.request_id === id)
    assert.deepEqual(matching.map((row) => row.model), [card.model])
  }
  await anna.action(id, 'cancel')
})
