import type { Account, Directory } from './Accounts'
import type { Failure } from './api'
import { Choice, Field, Person } from './shared'

export function OfficeField({
  data,
  value,
  change,
  error,
  person,
  role,
}: {
  data: Directory
  value?: number
  change: (id: number) => void
  error?: Failure
  person?: Account
  role?: string
}) {
  if (person && !data.admin) {
    return (
      <div>
        <p className="sub">Место работы</p>
        <p className="wrap-anywhere">{person.office}</p>
      </div>
    )
  }
  const office = data.offices.find((o) => o.id === value)
  const director = data.contacts.find((p) => p.managerId === null)
  const managerId = person?.manager || role === 'manager' ? director?.id : office?.managerId
  const manager = data.contacts.find((p) => p.id === managerId)
  const previous = data.contacts.find(
    (p) =>
      (role === 'manager' && p.id === office?.managerId) ||
      (role === 'keeper' && p.id === office?.keeperId) ||
      (role === 'deputy' && p.id === office?.deputyId),
  )
  return (
    <>
      <Field name="officeId" label="Место работы" error={error}>
        <Choice
          id="officeId"
          label="Выберите офис"
          value={office ? String(office.id) : ''}
          options={Object.fromEntries(data.offices.map((o) => [o.id, o.name]))}
          onChange={(v) => change(Number(v))}
          disabled={person?.keeper}
          className="w-full"
        />
        {person?.keeper && <p className="sub">Для перевода сначала передайте выдачу в разделе «Офисы».</p>}
      </Field>
      {office && ((manager && manager.id !== person?.id) || previous) && (
        <div className="rounded-lg border p-3 space-y-2">
          {manager && manager.id !== person?.id && (
            <p>
              <span className="sub block">Непосредственный руководитель</span>
              <Person name={manager.name} login={manager.login} />
            </p>
          )}
          {previous && (
            <p>
              <span className="sub block">Кого заменит в этом офисе</span>
              <Person name={previous.name} login={previous.login} />
            </p>
          )}
        </div>
      )}
    </>
  )
}
