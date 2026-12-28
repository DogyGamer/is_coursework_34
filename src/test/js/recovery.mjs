// Тест управляет только дочерним процессом, который сам запустил.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'

const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
const port = socket.address().port
socket.close()
await once(socket, 'close')
process.env.BASE_URL = 'http://127.0.0.1:' + port
const { login, base, checkTestDatabase } = await import('./client.mjs')
checkTestDatabase(null) // Порт для дочернего процесса выбирается выше.
let child

async function start() {
  child = spawn(
    'java',
    [
      '-jar',
      'target/office.jar',
      '--spring.config.location=file:./src/main/resources/application.properties',
      '--server.address=127.0.0.1',
      '--server.port=' + port,
    ],
    { stdio: 'inherit' },
  )
  for (let i = 0; i < 600; i++) {
    if (child.exitCode !== null) throw Error('JAR не запустился')
    try {
      if ((await fetch(base + '/csrf', { signal: AbortSignal.timeout(1000) })).ok) return
    } catch {
      /* порт ещё не открыт */
    }
    await delay(200)
  }
  throw Error('Превышено время ожидания запуска')
}

try {
  await start()
  const anna = await login('anna'),
    lead = await login('lead'),
    spb = await login('spb')
  const id = await anna.submit(2, 1, { reason: 'Проверка восстановления после остановки' })
  await lead.action(id, 'decision', { approved: true })
  const asset = (await spb.get(id)).choices[0]
  const bytes = await readFile('src/test/resources/act.pdf')
  const form = new FormData()
  form.append('assets', String(asset.id))
  form.append('act', new Blob([bytes], { type: 'application/pdf' }), 'act.pdf')
  await spb.action(id, 'give', form)
  const before = await anna.get(id)
  const started = Date.now()
  const stopped = once(child, 'exit')
  child.kill('SIGKILL')
  await stopped
  await start()
  const employee = await login('anna')
  const after = await employee.get(id)
  assert.equal(after.status, 'issued')
  assert.equal(after.version, before.version)
  assert.deepEqual(after.loans, before.loans)
  assert.deepEqual(await employee.send('/requests/' + id + '/act'), bytes)
  const ms = Date.now() - started
  assert.ok(ms <= 600000)
  console.log('Восстановление с повторным входом и чтением акта за ' + ms + ' мс. Заявка №' + id)
  const keeper = await login('spb')
  await employee.action(id, 'confirm')
  await employee.action(id, 'return/' + asset.id)
  await keeper.action(id, 'accept/' + asset.id, {
    numberChecked: true,
    working: true,
    complete: true,
  })
} finally {
  if (child && child.exitCode === null && child.signalCode === null) child.kill()
}
