import { useState } from 'react'
import { KeyRound, Lock, LockOpen, Pencil, Plus, ShieldCheck, ShieldMinus, ShieldPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { OfficeField } from './OfficeField'
import { api, Failure, useData } from './api'
import { AccountForm, type Operation } from './AccountForm'
import { Choice, Empty, Message, Pager, Person, SearchBox, Modal, useAction } from './shared'

export type Account = {
  id: number
  login: string
  name: string
  officeId: number
  office: string
  managedOffices: string[]
  managerId: number | null
  manager: boolean
  keeper: boolean
  admin: boolean
  enabled: boolean
  version: number
}
export type Office = {
  id: number
  name: string
  managerId: number
  keeperId: number
  deputyId: number | null
  version: number
  count: number
}
export type OfficeDirectory = {
  contacts: Pick<Account, 'id' | 'name' | 'login' | 'managerId'>[]
  offices: Office[]
}
export type Directory = OfficeDirectory & {
  people: Account[]
  editable: number[]
  admin: boolean
  adminCount: number
  currentId: number
}

function role(person: Account, office?: Office) {
  if (person.managerId === null) return 'Директор'
  if (office?.deputyId === person.id) return 'Заместитель'
  if (person.keeper) return 'Ответственный'
  return person.manager ? 'Руководитель' : 'Сотрудник'
}

function accessRestriction(person: Account) {
  if (!person.version) return 'Сначала задайте пароль'
  if (!person.enabled) return ''
  if (person.admin) return 'Сначала снимите права администратора'
  if (person.managerId === null) return 'Нельзя заблокировать директора'
  if (person.manager || person.keeper) return 'Сначала смените назначение в разделе «Офисы»'
  return ''
}

function AccessButtons({
  person,
  open,
  directory,
}: {
  person: Account
  open: (op: Operation) => void
  directory: Directory
}) {
  const access = person.enabled ? 'Заблокировать' : 'Восстановить'
  const password = person.version ? 'Сменить пароль' : 'Задать пароль'
  const rights = person.admin ? 'Снять права администратора' : 'Предоставить права администратора'
  const lastAdmin = person.admin && directory.adminCount <= 1
  const restriction = accessRestriction(person)
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        title="Изменить"
        aria-label={'Изменить ' + person.login}
        disabled={!person.version}
        onClick={() => open({ type: 'edit', person })}
      >
        <Pencil />
      </Button>
      {directory.admin && (
        <Button
          variant="ghost"
          size="icon-sm"
          title={password}
          aria-label={password + ' ' + person.login}
          onClick={() => open({ type: 'password', person })}
        >
          <KeyRound />
        </Button>
      )}
      {directory.admin && person.enabled && person.version > 0 && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="disabled:pointer-events-auto"
          title={lastAdmin ? 'Сначала назначьте ещё одного администратора' : rights}
          aria-label={rights + ' ' + person.login}
          disabled={lastAdmin}
          onClick={() => open({ type: 'admin', person })}
        >
          {person.admin ? <ShieldMinus /> : <ShieldPlus />}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className="disabled:pointer-events-auto"
        title={restriction || access}
        aria-label={access + ' ' + person.login}
        disabled={!!restriction}
        onClick={() => open({ type: 'access', person })}
      >
        {person.enabled ? <Lock /> : <LockOpen />}
      </Button>
    </div>
  )
}

function Transfer({
  data,
  selected,
  close,
  saved,
}: {
  data: Directory
  selected: Account[]
  close: () => void
  saved: (s: string) => void
}) {
  const [office, setOffice] = useState<number>()
  const { run, busy, error } = useAction()
  const stale = selected.some((p) => data.people.find((person) => person.id === p.id)?.version !== p.version)
  const moving = selected.filter((p) => p.officeId !== office)
  async function submit() {
    if (!office) throw new Failure('Выберите офис', 400, 'officeId')
    await api('/accounts/transfer', {
      officeId: office,
      members: moving.map((p) => ({ id: p.id, version: p.version })),
    })
    saved('Переведено сотрудников — ' + moving.length)
  }
  return (
    <Modal title="Перевод сотрудников" close={() => !busy && close()}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (!stale && moving.length) run(submit)
        }}
      >
        <div className="max-h-36 overflow-auto space-y-1">
          {selected.map((p) => (
            <p key={p.id}>
              <Person name={p.name} login={p.login} />
              <span className="sub"> · {p.office}</span>
            </p>
          ))}
        </div>
        <OfficeField data={data} value={office} change={setOffice} error={error} />
        {stale && (
          <p className="notice" role="alert">
            Состав группы изменился. Выберите сотрудников заново.
          </p>
        )}
        {error?.field !== 'officeId' && <Message error={error} />}
        <div className="actions">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>
            Отмена
          </Button>
          <Button disabled={busy || stale || !moving.length}>Перевести ({moving.length})</Button>
        </div>
      </form>
    </Modal>
  )
}

export function Accounts({
  revision,
  changed,
  initial,
}: {
  revision: number
  changed: (message: string) => void
  initial?: Office
}) {
  const { data, error } = useData<Directory>('/accounts', revision)
  const [query, setQuery] = useState('')
  const [office, setOffice] = useState(String(initial?.id ?? 'all'))
  const [selected, setSelected] = useState<Account[]>([])
  const [moving, setMoving] = useState(false)
  const [filter, setFilter] = useState('all')
  const [page, setPage] = useState(0)
  const [operation, setOperation] = useState<Operation>()
  if (!data) return error ? <Message error={error} /> : <Empty>Загрузка…</Empty>

  // Место работы подчинённого может быть за пределами офисов руководителя.
  const workplaces: Record<string, string> = Object.fromEntries(data.people.map((p) => [p.officeId, p.office]))
  for (const o of data.offices) workplaces[o.id] = o.name
  const workplace = workplaces[office] ? office : 'all'
  const people = new Map([...data.people, ...data.contacts].map((p) => [p.id, p]))
  const editable = new Set(data.editable)
  const currentOffice = data.offices.find((o) => o.id === Number(workplace))
  const canCreate = data.offices.length > 0 && (workplace === 'all' || !!currentOffice)
  const canTransfer = data.admin && data.offices.length > 1
  const term = query.trim().toLowerCase()
  const rows = data.people.filter((p) => {
    if (workplace !== 'all' && Number(workplace) !== p.officeId) return false
    if (filter === 'enabled' && !p.enabled) return false
    if (filter === 'disabled' && p.enabled) return false
    const deputy = data.offices.some((o) => o.deputyId === p.id)
    if (filter === 'deputy' && !deputy) return false
    if (filter === 'keeper' && (!p.keeper || deputy)) return false
    if (filter === 'manager' && !p.manager) return false
    if (filter === 'admin' && !p.admin) return false
    return (p.name + ' ' + p.login).toLowerCase().includes(term)
  })
  const available = rows.filter(
    (p) => canTransfer && editable.has(p.id) && p.version > 0 && !p.keeper && !p.manager,
  )
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 20) - 1))
  const filters = {
    all: data.admin ? 'Все пользователи' : 'Все сотрудники',
    enabled: 'Активные',
    disabled: 'Без доступа',
    manager: 'Руководители',
    keeper: 'Ответственные',
    deputy: 'Заместители',
    ...(data.admin ? { admin: 'Администраторы' } : {}),
  }
  function saved(message: string, login?: string) {
    setOperation(undefined)
    setSelected([])
    setMoving(false)
    if (login) {
      setQuery(login)
      setOffice('all')
      setFilter('all')
      setPage(0)
    }
    changed(message)
  }
  return (
    <>
      <div className="toolbar justify-between">
        <h1>
          {data.admin ? 'Пользователи' : 'Моя команда'}{' '}
          <span className="text-muted-foreground">{data.people.length}</span>
        </h1>
        <div className="toolbar">
          {canTransfer && !!selected.length && (
            <Button variant="outline" onClick={() => setMoving(true)}>
              Перевести ({selected.length})
            </Button>
          )}
          {canCreate && (
            <Button
              onClick={() =>
                setOperation({
                  type: 'create',
                  officeId: currentOffice?.id ?? (data.offices.length === 1 ? data.offices[0].id : undefined),
                })
              }
            >
              <Plus /> Новый пользователь
            </Button>
          )}
        </div>
      </div>
      <div className="stack">
        <div className="toolbar">
          <SearchBox
            placeholder="ФИО или логин"
            value={query}
            change={(s) => {
              setSelected([])
              setQuery(s)
              setPage(0)
            }}
          />
          {Object.keys(workplaces).length > 1 && (
            <Choice
              label="Место работы"
              value={workplace}
              options={{ all: 'Все офисы', ...workplaces }}
              onChange={(s) => {
                setSelected([])
                setOffice(s)
                setPage(0)
              }}
            />
          )}
          <Choice
            label="Доступ и роли"
            value={filter}
            options={filters}
            onChange={(s) => {
              setSelected([])
              setFilter(s)
              setPage(0)
            }}
          />
        </div>
        <Message error={error} />
        <div className="box overflow-x-auto">
          <table className={canTransfer ? 'compact-list staff' : 'compact-list'}>
            <thead>
              <tr>
                {canTransfer && (
                  <th className="w-8 pr-0">
                    <Checkbox
                      aria-label="Выбрать всех по фильтру"
                      disabled={!available.length}
                      checked={
                        !!available.length && available.every((r) => selected.some((p) => p.id === r.id))
                          ? true
                          : selected.length
                            ? 'indeterminate'
                            : false
                      }
                      onCheckedChange={(v) => setSelected(v === true ? available : [])}
                    />
                  </th>
                )}
                <th>Сотрудник</th>
                <th>Место работы</th>
                {data.admin && <th>Руководитель</th>}
                <th>Роль</th>
                <th>Доступ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(current * 20, current * 20 + 20).map((p) => {
                const home = data.offices.find((o) => o.id === p.officeId)
                const manager = p.managerId ? people.get(p.managerId) : undefined
                return (
                  <tr key={p.id}>
                    {canTransfer && (
                      <td className="pr-0">
                        <Checkbox
                          aria-label={'Выбрать ' + p.login}
                          disabled={!available.includes(p)}
                          checked={selected.some((person) => person.id === p.id)}
                          onCheckedChange={(v) =>
                            setSelected(v === true ? [...selected, p] : selected.filter((a) => a.id !== p.id))
                          }
                        />
                      </td>
                    )}
                    <td className="min-w-40">
                      <Person name={p.name} login={p.login} stacked />
                    </td>
                    <td data-label="Место работы" className="wrap-anywhere min-w-32">
                      {p.office}
                    </td>
                    {data.admin && (
                      <td data-label="Руководитель" className="min-w-36">
                        {manager ? <Person name={manager.name} login={manager.login} /> : '—'}
                      </td>
                    )}
                    <td data-label="Роль">
                      <div className="flex flex-col gap-1 items-start">
                        {role(p, home)}
                        {p.keeper && <span className="sub wrap-anywhere">{p.office}</span>}
                        {p.managedOffices.length > 0 && (
                          <span className="sub wrap-anywhere">{p.managedOffices.join(', ')}</span>
                        )}
                        {data.admin && p.admin && (
                          <Badge variant="outline"><ShieldCheck /> Администратор</Badge>
                        )}
                      </div>
                    </td>
                    <td data-label="Доступ">
                      <Badge variant={p.enabled ? 'secondary' : 'outline'}>
                        {!p.version ? 'Нет пароля' : p.enabled ? 'Активен' : 'Заблокирован'}
                      </Badge>
                    </td>
                    <td>
                      {editable.has(p.id) && (data.admin || !p.admin) && (
                        <AccessButtons person={p} open={setOperation} directory={data} />
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!rows.length && <Empty>Сотрудники не найдены</Empty>}
        </div>
        <Pager page={current} total={rows.length} change={setPage} />
      </div>
      {canTransfer && moving && (
        <Transfer data={data} selected={selected} close={() => setMoving(false)} saved={saved} />
      )}
      {operation && (
        <AccountForm
          operation={operation}
          directory={data}
          close={() => setOperation(undefined)}
          saved={saved}
        />
      )}
    </>
  )
}
