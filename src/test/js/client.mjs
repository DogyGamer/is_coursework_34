import assert from 'node:assert/strict'

export const base = (process.env.BASE_URL || 'http://127.0.0.1:8080') + '/api'

export async function login(username) {
  let cookie = '',
    token = ''
  async function send(path, body, status = 200) {
    const headers = { Cookie: cookie, 'X-CSRF-TOKEN': token }
    if (body && !(body instanceof FormData || body instanceof URLSearchParams)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(body)
    }
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(25000),
    })
    if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    if (response.ok && path.endsWith('/act')) {
      assert.equal(response.status, status, username + ' ' + path)
      return Buffer.from(await response.arrayBuffer())
    }
    const raw = await response.text()
    assert.equal(
      response.status,
      status,
      username + ' ' + path + ' → ' + response.status + ' ' + raw.slice(0, 400),
    )
    return raw && response.headers.get('content-type')?.includes('json') ? JSON.parse(raw) : raw
  }
  token = (await send('/csrf')).token
  await send(
    '/login',
    new URLSearchParams({ username, password: process.env.TEST_PASSWORD || 'office2026' }),
    204,
  )
  token = (await send('/csrf')).token
  const get = (id) => send('/requests/' + id)
  async function action(id, name, data = {}, status = 200, version) {
    version ??= (await get(id)).version
    return send('/requests/' + id + '/' + name + '?version=' + version, data, status)
  }
  async function submit(itemId, quantity = 1, extra = {}) {
    return (
      await send('/requests', {
        itemId,
        quantity,
        reason: 'Проверка выдачи',
        token: crypto.randomUUID(),
        ...extra,
      })
    ).id
  }
  return { send, get, action, submit }
}
