import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, Failure, useData } from './api'
import { Empty, Field, Message, Modal, Person, useAction } from './shared'
import { StaffPicker } from './StaffPicker'
import { checkPassword } from './AccountForm'
import type { Directory, Office } from './Accounts'

export function OfficeForm({
  office,
  revision,
  close,
  saved,
}: {
  office?: Office
  revision: number
  close: () => void
  saved: (message: string) => void
}) {
  const { data, error: loadError } = useData<Directory>('/accounts', revision)
  const { run, busy, error } = useAction()
  const [name, setName] = useState(office?.name ?? '')
  const [manager, setManager] = useState(office?.managerId)
  const [keeper, setKeeper] = useState(office?.keeperId)
  const [deputy, setDeputy] = useState(office?.deputyId ?? undefined)
  const [mode, setMode] = useState('create')
  const [fullName, setFullName] = useState('')
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')

  const title = office ? 'Изменить офис' : 'Новый офис'
  if (!data)
    return (
      <Modal title={title} close={close}>
        {loadError ? <Message error={loadError} /> : <Empty>Загрузка…</Empty>}
      </Modal>
    )
  const current = data.offices.find((o) => o.id === office?.id)
  const stale = office
    ? current?.version !== office.version || (!data.admin && current?.managerId !== data.currentId)
    : !data.admin
  const head = data.contacts.find((p) => p.id === manager)
  const active = data.people.filter((p) => p.enabled)
  const candidates = active.filter(
    (p) => !p.manager && p.id !== manager && (office ? p.officeId === office.id : !p.keeper),
  )
  const creatingKeeper = !office && mode === 'create'
  const visibleFields = data.admin ? ['name', 'managerId'] : []
  if (creatingKeeper) visibleFields.push('fullName', 'login', 'password')
  else visibleFields.push('keeperId')
  if (office) visibleFields.push('deputyId')
  const unchanged =
    office &&
    name.trim() === office.name &&
    manager === office.managerId &&
    keeper === office.keeperId &&
    (deputy ?? null) === office.deputyId
  async function submit() {
    if (!name.trim()) throw new Failure('Укажите название офиса', 400, 'name')
    if (!manager) throw new Failure('Выберите руководителя', 400, 'managerId')
    const person = candidates.find((p) => p.id === keeper)
    if (creatingKeeper) {
      if (!fullName.trim()) throw new Failure('Укажите ФИО', 400, 'fullName')
      if (!login.trim()) throw new Failure('Укажите логин', 400, 'login')
      checkPassword(password)
    } else if (!person) throw new Failure('Выберите ответственного', 400, 'keeperId')
    const common = { name: name.trim(), managerId: manager }
    if (office) {
      await api('/offices/' + office.id + '?version=' + office.version, {
        ...common,
        keeperId: keeper,
        deputyId: deputy ?? null,
      })
      saved('Офис изменён')
    } else {
      const firstKeeper =
        mode === 'create'
          ? { keeper: { fullName: fullName.trim(), login: login.trim(), password } }
          : { transfer: { id: keeper, version: person?.version } }
      await api('/offices', { ...common, ...firstKeeper })
      saved('Офис создан')
    }
  }
  return (
    <Modal title={title} close={() => !busy && close()}>
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!loadError && !stale && !unchanged) run(submit)
        }}
      >
        {data.admin ? (
          <>
            <Field name="name" label="Название офиса" error={error}>
              <Input
                id="name"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <StaffPicker
              id="managerId"
              label="Руководитель"
              people={active.filter((p) => !p.keeper)}
              value={manager}
              change={(id) => {
                setManager(id)
                if (id === keeper) setKeeper(undefined)
                if (id === deputy) setDeputy(undefined)
              }}
              error={error}
            />
          </>
        ) : (
          <div>
            <h2 className="wrap-anywhere">{name}</h2>
            {head && (
              <p className="sub">
                Руководитель — <Person name={head.name} login={head.login} />
              </p>
            )}
          </div>
        )}
        {!office && data.admin && (
          <div className="section">
            <h2>Ответственный офиса</h2>
            <Tabs value={mode} onValueChange={setMode}>
              <TabsList>
                <TabsTrigger value="create" disabled={busy}>Новый сотрудник</TabsTrigger>
                <TabsTrigger value="transfer" disabled={busy}>Перевести</TabsTrigger>
              </TabsList>
            </Tabs>
            {mode === 'create' ? (
              <>
                <Field label="ФИО" name="fullName" error={error}>
                  <Input
                    id="fullName"
                    required
                    autoComplete="off"
                    maxLength={120}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </Field>
                <div className="pair">
                  <Field label="Логин" name="login" error={error}>
                    <Input
                      id="login"
                      required
                      autoComplete="off"
                      maxLength={40}
                      value={login}
                      onChange={(e) => setLogin(e.target.value)}
                    />
                  </Field>
                  <Field label="Пароль" name="password" error={error}>
                    <Input
                      id="password"
                      required
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </Field>
                </div>
              </>
            ) : (
              <StaffPicker
                id="keeperId"
                label="Перевести в новый офис"
                people={candidates}
                value={keeper}
                change={setKeeper}
                error={error}
              />
            )}
          </div>
        )}
        {office && (
          <>
            <StaffPicker
              id="keeperId"
              label="Ответственный за выдачу"
              people={candidates}
              value={keeper}
              change={(id) => {
                setKeeper(id)
                if (id === deputy) setDeputy(undefined)
              }}
              error={error}
            />
            <StaffPicker
              id="deputyId"
              label="Заместитель"
              optional
              people={candidates.filter((p) => p.id !== keeper)}
              value={deputy}
              change={setDeputy}
              error={error}
            />
          </>
        )}
        <Message error={loadError} />
        {stale && (
          <p className="notice" role="alert">
            Назначения уже изменились. Откройте офис заново.
          </p>
        )}
        {error && !visibleFields.includes(error.field) && <Message error={error} />}
        <div className="actions">
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            Отмена
          </Button>
          <Button disabled={busy || !!loadError || stale || unchanged}>{office ? 'Сохранить' : 'Создать офис'}</Button>
        </div>
      </form>
    </Modal>
  )
}
