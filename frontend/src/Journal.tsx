import { useEffect, useState } from 'react'
import { useData } from './api'
import { Choice, date, Empty, Message, Pager, Person, SearchBox, statuses } from './shared'
import type { Status } from './types'

const categories = {
  all: 'Все действия',
  correction: 'Исправления',
  request: 'Заявки',
  decision: 'Согласования',
  booking: 'Бронирования',
  issue: 'Выдачи',
  assignment: 'Закрепление экземпляров',
  receipt: 'Получение',
  notice: 'Запросы на возврат',
  return: 'Возвраты',
  stock: 'Склад',
  account: 'Пользователи и офисы',
}

type Event = {
  id: number
  happened_at: string
  category: keyof typeof categories
  relation_name: string
  action: string
  request_id: number | null
  status: Status
  revision: string | null
  actor: string
  actor_name: string
  login: string | null
  full_name: string | null
  model: string | null
  inventory_no: string | null
  office: string | null
  approved: boolean
  complete: boolean
  working: boolean
  archived: boolean
  was_archived: boolean
  condition_changed: boolean
  incomplete: boolean
  was_incomplete: boolean
  previous: string | null
  quantity: number | null
  note: string | null
}

function action(e: Event) {
  const created = e.action === 'INSERT'
  switch (e.category) {
    case 'correction':
      return 'Исправление'
    case 'request':
      if (created) return 'Заявка создана'
      if (e.status === 'pending') return 'Заявка изменена · версия ' + e.revision
      return 'Статус заявки · ' + statuses[e.status]
    case 'decision':
      return e.approved ? 'Заявка согласована' : 'Заявка отклонена'
    case 'booking':
      return created ? 'Бронь создана' : 'Бронь снята'
    case 'issue':
      return 'Выдача · ' + e.quantity + ' шт.'
    case 'assignment':
      return 'Экземпляр закреплён'
    case 'receipt':
      return e.note ? 'Проблема при получении' : 'Получение подтверждено'
    case 'notice':
      return 'Запрошен возврат'
    case 'return':
      return (
        'Возврат · ' +
        (e.working ? 'исправно' : 'неисправно') +
        (e.complete ? ' · полный комплект' : ' · неполный комплект')
      )
    case 'stock':
      if (e.relation_name === 'cp_label') return 'Исправление на складе'
      if (e.relation_name === 'cp_item') return 'Модель добавлена'
      if (e.relation_name === 'cp_stock')
        return 'Остаток · ' + (e.previous === null ? '' : e.previous + ' → ') + e.quantity + ' шт.'
      if (created) return 'Поставлено на учёт'
      if (e.archived) return 'Списано в архив'
      if (e.was_archived) return e.working ? 'Восстановлено из архива · исправно' : 'Восстановлено из архива · в ремонт'
      if (e.incomplete) return 'Неполный комплект'
      if (e.was_incomplete) return 'Комплект восстановлен'
      if (!e.condition_changed) return 'Состояние проверено'
      return e.working ? 'Ремонт завершён' : 'Отмечена неисправность'
    default:
      return e.action
  }
}

type History = { rows: Event[]; total: number; page: number }

export function Journal({ revision, open }: { revision: number; open: (id: number) => void }) {
  const [category, setCategory] = useState('all')
  const [query, setQuery] = useState('')
  const [term, setTerm] = useState('')
  const [page, setPage] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(query.trim())
      setPage(0)
    }, 250)
    return () => clearTimeout(timer)
  }, [query])
  const params = new URLSearchParams({ category, search: term, page: String(page) })
  const { data, error } = useData<History>('/admin/history?' + params, revision)
  function showRequest(id: number) {
    setQuery('№' + id)
    setTerm('№' + id)
    setCategory('all')
    setPage(0)
    window.scrollTo(0, 0)
  }
  return (
    <div className="stack">
      <div className="toolbar">
        <SearchBox placeholder="№ заявки, сотрудник, модель, инв. №" value={query} change={setQuery} />
        <Choice
          label="Действие"
          value={category}
          options={categories}
          onChange={(value) => {
            setCategory(value)
            setPage(0)
          }}
        />
      </div>
      <Message error={error} />
      <div className="box overflow-x-auto">
        <table className="compact-list">
          <thead>
            <tr>
              <th>Время</th>
              <th>Кто выполнил</th>
              <th>Действие</th>
              <th>Оборудование</th>
              <th>Сотрудник</th>
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((e) => (
              <tr key={e.id}>
                <td className="text-xs tabular-nums text-muted-foreground max-w-36">
                  {date(e.happened_at, true)}
                </td>
                <td data-label="Кто выполнил" className="min-w-36">
                  <Person name={e.actor_name} login={e.actor} stacked />
                </td>
                <td data-label="Действие" className="min-w-44 max-w-96 wrap-anywhere">
                  <div>
                    {e.request_id && (
                      <button
                        className="underline underline-offset-4 mr-2"
                        aria-label={'История заявки №' + e.request_id}
                        onClick={() => showRequest(e.request_id!)}
                      >
                        №{e.request_id}
                      </button>
                    )}
                    {action(e)}
                    {e.request_id && (
                      <button className="sub underline underline-offset-4 ml-2" onClick={() => open(e.request_id!)}>
                        Открыть заявку
                      </button>
                    )}
                    {e.note &&
                      (e.category !== 'request' ||
                        e.action === 'INSERT' ||
                        ['pending', 'waiting'].includes(e.status)) && (
                        <p className="sub whitespace-pre-wrap">{e.note}</p>
                      )}
                  </div>
                </td>
                <td data-label="Оборудование" className="wrap-anywhere">
                  <div>
                    {e.model ?? '—'}
                    <p className="sub">{[e.inventory_no, e.office].filter(Boolean).join(' · ')}</p>
                  </div>
                </td>
                <td data-label="Сотрудник" className="min-w-36">
                  {e.login ? <Person name={e.full_name} login={e.login} stacked /> : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!error && !data?.rows.length && <Empty>{data ? 'Записей не найдено' : 'Загрузка…'}</Empty>}
      </div>
      {data && <Pager total={data.total} page={data.page} change={setPage} />}
    </div>
  )
}
