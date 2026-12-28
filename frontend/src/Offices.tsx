import { useState } from 'react'
import { Building2, Pencil, Plus, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useData } from './api'
import { Empty, Message, Person, SearchBox } from './shared'
import { OfficeForm } from './OfficeForm'
import type { Office, OfficeDirectory } from './Accounts'
import type { User } from './types'

function Assignment({
  id,
  label,
  contacts,
}: {
  id: number
  label: string
  contacts: OfficeDirectory['contacts']
}) {
  const employee = contacts.find((p) => p.id === id)
  if (!employee) return null
  return (
    <div className="space-y-1">
      <p className="sub">{label}</p>
      <div className="font-medium">
        <Person name={employee.name} login={employee.login} arrow />
      </div>
    </div>
  )
}

export function Offices({
  user,
  revision,
  changed,
  showPeople,
}: {
  user: User
  revision: number
  changed: (message: string) => void
  showPeople: (office: Office) => void
}) {
  const { data, error } = useData<OfficeDirectory>('/offices', revision)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Office | 'new'>()
  if (!data) return error ? <Message error={error} /> : <Empty>Загрузка…</Empty>
  const term = query.trim().toLowerCase()
  const offices = data.offices.filter((office) => {
    if (office.name.toLowerCase().includes(term)) return true
    const assigned = [office.managerId, office.keeperId, office.deputyId]
    return data.contacts.some(
      (p) => assigned.includes(p.id) && (p.name + ' ' + p.login).toLowerCase().includes(term),
    )
  })
  return (
    <>
      <div className="toolbar justify-between">
        <h1>
          Офисы <span className="text-muted-foreground">{data.offices.length}</span>
        </h1>
        {user.admin && (
          <Button onClick={() => setEditing('new')}>
            <Plus /> Новый офис
          </Button>
        )}
      </div>
      <SearchBox placeholder="Офис, ФИО или логин" value={query} change={setQuery} />
      <Message error={error} />
      {!offices.length && <Empty>Офисы не найдены</Empty>}
      {offices.map((office) => {
        const editable = user.admin || user.id === office.managerId
        return (
          <section className="box" key={office.id}>
            <div className="flex items-center justify-between flex-wrap gap-3 border-b bg-card/40 rounded-t-xl px-5 py-3">
              <h2 className="flex gap-2 items-center wrap-anywhere">
                <Building2 size={18} className="shrink-0 text-muted-foreground" />
                {office.name}
              </h2>
              {editable && (
                <div className="toolbar">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={user.admin ? undefined : 'Моя команда · ' + office.name}
                    onClick={() => showPeople(office)}
                  >
                    <Users />
                    {user.admin ? 'Сотрудники · ' + office.count : 'Моя команда'}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label={'Изменить офис ' + office.name}
                    title="Изменить офис"
                    onClick={() => setEditing(office)}
                  >
                    <Pencil />
                  </Button>
                </div>
              )}
            </div>
            <div className={'p-5 grid gap-5 md:grid-cols-2 ' + (office.deputyId ? 'xl:grid-cols-3' : '')}>
              <Assignment label="Руководитель офиса" id={office.managerId} contacts={data.contacts} />
              <Assignment label="Ответственный за выдачу" id={office.keeperId} contacts={data.contacts} />
              {office.deputyId && (
                <Assignment label="Заместитель ответственного" id={office.deputyId} contacts={data.contacts} />
              )}
            </div>
          </section>
        )
      })}
      {editing && (
        <OfficeForm
          office={editing === 'new' ? undefined : editing}
          revision={revision}
          close={() => setEditing(undefined)}
          saved={(message) => {
            setEditing(undefined)
            setQuery('')
            changed(message)
          }}
        />
      )}
    </>
  )
}
