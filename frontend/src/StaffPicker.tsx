import { useState } from 'react'
import { Popover } from 'radix-ui'
import { Check, ChevronsUpDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field, Person } from './shared'
import type { Account } from './Accounts'
import type { Failure } from './api'

export function StaffPicker({
  id,
  label,
  people,
  value,
  change,
  error,
  optional,
}: {
  id: string
  label: string
  people: Account[]
  value?: number
  change: (id?: number) => void
  error?: Failure
  optional?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const selected = people.find((p) => p.id === value)
  const term = query.trim().toLowerCase()
  const matches = people.filter((p) => (p.name + ' ' + p.login).toLowerCase().includes(term))
  function select(person?: Account) {
    change(person?.id)
    setOpen(false)
  }
  return (
    <Field name={id} label={label} error={error}>
      <Popover.Root
        open={open}
        onOpenChange={(v) => {
          setOpen(v)
          setQuery('')
        }}
      >
        <Popover.Trigger asChild>
          <Button
            type="button"
            id={id}
            variant="outline"
            aria-label={label}
            className="justify-between min-w-0 font-normal"
          >
            <span className="truncate">
              {selected
                ? selected.name + ' · ' + selected.login
                : optional && !value
                  ? 'Не назначен'
                  : 'Выберите сотрудника'}
            </span>
            <ChevronsUpDown className="text-muted-foreground" />
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            sideOffset={4}
            collisionPadding={14}
            className="z-[70] w-[var(--radix-popover-trigger-width)] max-h-[var(--radix-popover-content-available-height)] bg-popover shadow-lg rounded-lg p-1 border flex flex-col gap-1"
          >
            <Input
              aria-label="Поиск сотрудника"
              type="search"
              value={query}
              placeholder="ФИО или логин"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (matches.length === 1) select(matches[0])
                }
              }}
            />
            <div className="max-h-56 overflow-y-auto" role="listbox" aria-label={label}>
              {optional && !term && (
                <button
                  className="block rounded-md px-2 py-2 text-sm text-left w-full hover:bg-muted"
                  type="button"
                  role="option"
                  aria-selected={!value}
                  onClick={() => select()}
                >
                  Не назначен
                </button>
              )}
              {matches.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  role="option"
                  aria-selected={value === p.id}
                  className="w-full flex items-center justify-between gap-2 px-2 py-2 rounded-md text-left text-sm hover:bg-muted focus:bg-muted"
                  onClick={() => select(p)}
                >
                  <Person plain name={p.name} login={p.login} />
                  {value === p.id && <Check size={16} />}
                </button>
              ))}
              {!matches.length && (!optional || !!term) && <p className="sub p-2">Сотрудники не найдены</p>}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </Field>
  )
}
