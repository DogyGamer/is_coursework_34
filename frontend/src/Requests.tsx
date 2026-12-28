import { useEffect, useState } from 'react'
import { ChevronRight, MessageSquareWarning, RotateCcw } from 'lucide-react'
import { useData } from './api'
import type { Row, Scope } from './types'
import {
  Choice,
  date,
  Empty,
  Message,
  ModelIcon,
  Pager,
  Person,
  SearchBox,
  StatusTag,
  statuses,
} from './shared'

const issued = {
  all: 'Все выдачи',
  unconfirmed: 'Ждём ответа',
  problem: 'С проблемой',
  out: 'На руках',
  returning: 'К возврату',
  overdue: 'Просрочены',
}
const filters = {
  mine: { all: 'Все статусы', active: 'Открытые', ...statuses },
  loans: issued,
  team: { all: 'Вся команда', ...statuses, overdue: 'Просрочен возврат' },
  company: { all: 'Все статусы', ...statuses, overdue: 'Просрочен возврат' },
  desk: {
    all: 'Все заявки',
    local: 'Сотрудники своего офиса',
    remote: 'Сотрудники других офисов',
    approved: 'Согласованы',
    waiting: 'Ожидают наличия',
    reserved: 'С бронью',
  },
  issued,
  admin: {
    ...issued,
    all: 'Все статусы',
    active: 'Открытые',
    blocked: 'Заблокирован получатель',
    reserved: 'С бронью',
    lost: 'С утратой',
    corrected: 'С исправлениями',
    ...statuses,
  },
}

function Mark({ row }: { row: Row }) {
  if (row.voided) return <span className="sub">Выдача аннулирована</span>
  if (row.lost && !row.on_loan) return <span className="sub">Закрыто с утратой</span>
  if (row.received_at && row.returning)
    return (
      <span className="toolbar text-xs">
        <RotateCcw size={14} />К возврату
      </span>
    )
  if (row.status === 'issued' && row.kind === 'equipment' && !row.on_loan) {
    return <span className="sub">Возвращено{row.problem_reported ? (row.resolved ? ' · проблема решена' : ' · есть проблема') : ''}</span>
  }
  if (row.problem_reported && !row.resolved)
    return (
      <span className="toolbar text-xs">
        <MessageSquareWarning size={14} />
        Есть проблема
      </span>
    )
  if (row.reserved) return <span className="sub">Есть бронь</span>
  if (row.status !== 'issued') return null
  if (!row.received_at) return <span className="sub">Ждём ответа</span>
  if (row.on_loan) return <span className="sub">{row.in_period ? 'На руках' : 'Срок возврата прошёл'}</span>
  return <span className="sub">{row.kind === 'device' ? 'Получено' : 'Возвращено'}</span>
}

export function Requests({
  scope,
  revision,
  open,
  initialFilter,
}: {
  scope: Scope
  initialFilter: string
  revision: number
  open: (id: number) => void
}) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(initialFilter)
  const [page, setPage] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search)
      setPage(0)
    }, 200)
    return () => clearTimeout(timer)
  }, [search])
  const params = new URLSearchParams({ scope, filter, page: String(page), search: query })
  const { data, error } = useData<{ rows: Row[]; total: number; page: number }>(
    '/requests?' + params,
    revision,
  )
  const mine = scope === 'mine' || scope === 'loans'
  const issues = scope === 'issued' || scope === 'loans'
  return (
    <div className="stack">
      <div className="toolbar justify-between">
        <SearchBox
          value={search}
          change={setSearch}
          placeholder={mine ? 'Номер, модель или инв. номер' : '№, модель, ФИО или инв. номер'}
        />
        <Choice
          label="Статус"
          value={filter}
          options={filters[scope]}
          onChange={(s) => {
            setFilter(s)
            setPage(0)
          }}
          className="min-w-44"
        />
      </div>
      <Message error={error} />
      <div className="box overflow-x-auto">
        <table>
          <thead>
            <tr>
              <th>№</th>
              <th>Позиция</th>
              {!mine && <th>Сотрудник</th>}
              <th>{issues ? 'Офис выдачи' : 'Статус'}</th>
              <th>{issues ? 'Получение' : 'Срок'}</th>
              <th>{issues ? 'Выдано' : 'Создана'}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.rows.map((r) => (
              <tr key={r.id} className="row" onClick={() => open(r.id)}>
                <td className="text-muted-foreground tabular-nums">{r.id}</td>
                <td>
                  <button className="flex items-center gap-3 text-left" aria-label={'Заявка №' + r.id}>
                    <ModelIcon model={r.model} />
                    <span className="min-w-26 max-w-60 break-words">
                      <span className="block font-medium">{r.model}</span>
                      <span className="sub">
                        {r.quantity} шт.
                        {r.retired && ['pending', 'approved', 'waiting'].includes(r.status)
                          ? ' · Все экземпляры в архиве'
                          : ''}
                      </span>
                    </span>
                  </button>
                </td>
                {!mine && (
                  <td className="min-w-36">
                    <Person name={r.employee} login={r.employee_login} />
                    <div className="sub wrap-anywhere">{r.office}</div>
                    {r.blocked && <div className="sub">Доступ заблокирован</div>}
                  </td>
                )}
                <td>
                  {issues ? (
                    r.source
                  ) : (
                    <div className="flex flex-col items-start gap-1">
                      <StatusTag status={r.voided ? 'voided' : r.expired ? 'expired' : r.status} />
                      {!r.voided && <Mark row={r} />}
                    </div>
                  )}
                </td>
                <td className="whitespace-nowrap">
                  {issues ? (
                    <Mark row={r} />
                  ) : r.starts ? (
                    <div className="text-xs leading-5">
                      {date(r.starts)}
                      <div className="text-muted-foreground">до {date(r.ends)}</div>
                    </div>
                  ) : (
                    <span className="sub">{r.kind === 'equipment' ? 'Бессрочно' : 'Без возврата'}</span>
                  )}
                </td>
                <td className="text-muted-foreground text-xs whitespace-nowrap">
                  {date(issues ? r.issued_at : r.created_at, true)}
                </td>
                <td className="text-muted-foreground">
                  <ChevronRight size={16} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data?.rows.length && !error && <Empty>{data ? 'Заявок нет' : 'Загрузка…'}</Empty>}
      </div>
      {data && <Pager total={data.total} page={data.page} change={setPage} />}
    </div>
  )
}
