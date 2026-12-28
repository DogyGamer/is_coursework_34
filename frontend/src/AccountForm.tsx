import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { api, Failure } from './api'
import { OfficeField } from './OfficeField'
import { Choice, Field, Message, Modal, Person, useAction } from './shared'
import type { Account, Directory } from './Accounts'

export type Operation =
  | { type: 'create'; person?: never; officeId?: number }
  | { type: 'edit' | 'password' | 'access' | 'admin'; person: Account }

export function checkPassword(password: string) {
  if (!password.trim()) throw new Failure('Укажите пароль', 400, 'password')
  if (Array.from(password).length < 8) throw new Failure('Введите не менее 8 символов', 400, 'password')
  if (new TextEncoder().encode(password).length > 72) {
    throw new Failure('Сократите пароль до 72 байт. Русская буква занимает два байта.', 400, 'password')
  }
}

export function AccountForm({
  operation,
  directory,
  close,
  saved,
}: {
  operation: Operation
  directory: Directory
  close: () => void
  saved: (message: string, login?: string) => void
}) {
  const { type, person } = operation
  const [name, setName] = useState(person?.name ?? '')
  const [login, setLogin] = useState(person?.login ?? '')
  const [office, setOffice] = useState<number | undefined>(
    operation.type === 'create' ? operation.officeId : operation.person.officeId,
  )
  const [role, setRole] = useState('employee')
  const [originalOffices] = useState(directory.offices)
  const target = originalOffices.find((o) => o.id === office)
  const [password, setPassword] = useState('')
  const { run, busy, error } = useAction()
  const profile = type === 'create' || type === 'edit'
  const needsPassword = type === 'create' || type === 'password'
  const self = person?.id === directory.currentId
  const lastAdmin = type === 'admin' && person.admin && directory.adminCount <= 1
  const canChooseOffice = type === 'create' || (type === 'edit' && directory.admin)
  const visibleFields = profile ? ['name'] : []
  if (canChooseOffice) visibleFields.push('officeId')
  if (type === 'create') visibleFields.push('role', 'login')
  if (needsPassword) visibleFields.push('password')
  const stale =
    (type === 'create' && !directory.offices.length) ||
    (type === 'admin' && (!directory.admin || !person.enabled)) ||
    (type === 'password' && !directory.admin) ||
    (person &&
      ((!directory.admin && person.admin) ||
        !directory.editable.includes(person.id) ||
        directory.people.find((p) => p.id === person.id)?.version !== person.version)) ||
    (canChooseOffice && !!office && directory.offices.find((o) => o.id === office)?.version !== target?.version)
  const title = {
    create: 'Новый пользователь',
    edit: 'Данные сотрудника',
    password: person?.version === 0 ? 'Задать пароль' : 'Сменить пароль',
    access: person?.enabled ? 'Заблокировать доступ?' : 'Восстановить доступ?',
    admin: person?.admin ? 'Снять права администратора?' : 'Предоставить права администратора?',
  }[type]
  const button = {
    create: 'Создать',
    edit: 'Сохранить',
    password: 'Сохранить',
    access: person?.enabled ? 'Заблокировать' : 'Восстановить',
    admin: person?.admin ? 'Снять права' : 'Предоставить права',
  }[type]

  async function submit() {
    if (profile) {
      if (!name.trim()) throw new Failure('Укажите ФИО', 400, 'name')
      if (!office) throw new Failure('Выберите офис', 400, 'officeId')
    }
    if (type === 'create' && !login.trim()) throw new Failure('Укажите логин', 400, 'login')
    if (needsPassword) checkPassword(password)
    const data = { name: name.trim(), officeId: office }
    const base = '/accounts'
    if (type === 'create') {
      const username = login.trim().toLowerCase()
      await api(base, { login: username, password, profile: data, role, officeVersion: target?.version })
      saved('Пользователь создан', username)
      return
    }
    const path = base + '/' + person.id
    const version = '?version=' + person.version
    if (type === 'edit') {
      await api(path + version, data)
      saved('Данные сохранены')
    } else if (type === 'password') {
      await api('/admin' + path + '/password' + version, { password })
      saved('Пароль сохранён')
    } else if (type === 'admin') {
      await api('/admin' + path + '/admin' + version, { admin: !person.admin })
      saved(person.admin ? 'Права администратора сняты' : 'Права администратора предоставлены')
    } else {
      await api(path + '/access' + version, { enabled: !person.enabled })
      saved(person.enabled ? 'Доступ заблокирован' : 'Доступ восстановлен')
    }
  }

  return (
    <Modal title={title} close={() => !busy && close()}>
      {person && <Person name={person.name} login={person.login} />}
      {stale && (
        <p className="notice" role="alert">
          Данные сотрудника или офиса изменились. Откройте форму заново.
        </p>
      )}
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!stale && !lastAdmin) run(submit)
        }}
      >
        {profile && (
          <>
            <Field label="ФИО" name="name" error={error}>
              <Input
                id="name"
                autoComplete="off"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            {type === 'create' && (
              <Field label="Роль" name="role" error={error}>
                <Choice
                  id="role"
                  className="w-full"
                  label="Роль"
                  value={role}
                  onChange={setRole}
                  options={{
                    employee: 'Сотрудник',
                    ...(directory.admin ? { manager: 'Руководитель офиса' } : {}),
                    keeper: 'Ответственный за выдачу',
                    deputy: 'Заместитель ответственного',
                  }}
                />
              </Field>
            )}
            <OfficeField
              role={role}
              data={directory}
              value={office}
              change={setOffice}
              error={error}
              person={person}
            />
          </>
        )}
        {type === 'create' && (
          <Field label="Логин" name="login" error={error}>
            <Input
              id="login"
              required
              autoCapitalize="none"
              autoComplete="off"
              maxLength={40}
              value={login}
              onChange={(e) => setLogin(e.target.value)}
            />
          </Field>
        )}
        {needsPassword && (
          <Field label={person ? 'Новый пароль' : 'Пароль'} name="password" error={error}>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        {type === 'admin' && !person.admin && (
          <p>Сотрудник сможет управлять доступом всех пользователей и исправлять операции во всех офисах.</p>
        )}
        {lastAdmin ? (
          <p className="notice" role="alert">Сначала назначьте ещё одного администратора.</p>
        ) : person?.enabled && !profile && (
          <p className={self ? 'notice' : 'sub'}>
            {self ? 'Ваш сеанс завершится. Потребуется войти заново.' : 'Открытые сеансы сотрудника завершатся.'}
          </p>
        )}
        {error && !visibleFields.includes(error.field) && <Message error={error} />}
        <div className="actions">
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            Отмена
          </Button>
          <Button disabled={busy || !!stale || lastAdmin}>{button}</Button>
        </div>
      </form>
    </Modal>
  )
}
