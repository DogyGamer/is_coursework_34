import { useEffect, useState } from 'react'

export class Failure extends Error {
  constructor(
    message: string,
    public status = 0,
    public field = '',
  ) {
    super(message)
  }
}

function errorMessage(path: string, status: number) {
  if (path === '/login' && status === 401) return 'Проверьте логин и пароль'
  if (status === 503) return 'Нет связи с базой данных. Повторите попытку позже.'
  if (status === 413) return 'Размер акта не должен превышать 10 МБ'
  if (status === 401) return 'Сеанс завершён. Войдите заново.'
  if (status === 403) return 'Нет доступа к этому действию'
  if (status === 404) return 'Запись не найдена'
  if (status === 409) return 'Данные изменились. Откройте карточку заново.'
  if (status === 400) return 'Проверьте заполненные поля'
  if (status >= 500) return 'Сервер не смог выполнить запрос. Проверьте результат перед повтором.'
  return 'Не удалось выполнить запрос'
}

let csrf = ''
export async function refreshToken() {
  const response = await api<{ token: string; loggedIn: boolean }>('/csrf')
  csrf = response.token
  return response.loggedIn
}

export async function api<T = void>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const headers = new Headers()
  let body: BodyInit | undefined
  if (data !== undefined) {
    headers.set('X-CSRF-TOKEN', csrf)
    if (data instanceof FormData || data instanceof URLSearchParams) body = data
    else {
      headers.set('Content-Type', 'application/json')
      body = JSON.stringify(data)
    }
  }
  const timeout = AbortSignal.timeout(path.startsWith('/changes') ? 30000 : 10000)
  try {
    const response = await fetch('/api' + path, {
      headers,
      body,
      method: body ? 'POST' : 'GET',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    const text = await response.text()
    const json = response.headers.get('content-type')?.includes('json')
    const result = json && text ? JSON.parse(text) : null
    if (!response.ok) {
      if (response.status === 401 && path !== '/login' && path !== '/me') {
        window.dispatchEvent(new Event('expired'))
      }
      if (typeof result?.field === 'string' && typeof result.message === 'string' && result.message) {
        throw new Failure(result.message, response.status, result.field)
      }
      throw new Failure(errorMessage(path, response.status), response.status)
    }
    // Чтение возвращает JSON, а успешное сохранение может прийти без тела.
    if ((!body || text) && (!result || typeof result !== 'object')) {
      throw new Failure(body
        ? 'Сервер не подтвердил сохранение. Проверьте данные перед повтором.'
        : 'Не удалось прочитать данные. Обновите страницу.')
    }
    return result as T
  } catch (error) {
    if (error instanceof Failure || signal?.aborted) throw error
    if (!body && error instanceof SyntaxError) throw new Failure('Не удалось прочитать данные. Обновите страницу.')
    throw new Failure(
      body ? 'Не удалось подтвердить результат. Проверьте данные перед повтором.' : 'Нет ответа от сервера',
    )
  }
}

// При смене фильтра или новой версии старый ответ не должен затереть свежие данные.
export function useData<T>(path: string | null, revision: number) {
  const [loaded, setLoaded] = useState<{ path: string; data: T }>()
  const [failure, setFailure] = useState<{ path: string; error: Failure }>()
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    api<T>(path, undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setLoaded({ path, data: result })
          setFailure(undefined)
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setFailure({ path, error: e })
      })
    return () => controller.abort()
  }, [path, revision])
  return {
    data: loaded?.path === path ? loaded.data : undefined,
    error: failure?.path === path ? failure.error : undefined,
  }
}

export function useChanges(active: boolean) {
  const [revision, setRevision] = useState(0)
  const [online, setOnline] = useState(true)
  function refresh() {
    setRevision((r) => r + 1)
  }
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const signal = controller.signal
    async function listen() {
      let since = ''
      while (!signal.aborted) {
        try {
          const result = await api<{ version: string }>('/changes?since=' + since, undefined, signal)
          since = result.version
          setOnline(true)
          refresh() // При тайм-ауте обновляем и истёкшие по времени брони.
        } catch (error) {
          if (signal.aborted || (error as Failure).status === 401) return
          setOnline(false)
          await new Promise((resolve) => setTimeout(resolve, 2500))
        }
      }
    }
    listen()
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      controller.abort()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [active])
  return { revision, online, refresh }
}
