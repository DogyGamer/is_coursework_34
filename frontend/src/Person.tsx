import { createContext, useContext, useState, type ReactNode } from 'react'
import { ArrowLeft, Building2, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useData } from './api'

type Profile = {
  name: string
  login: string
  office: string
  director: boolean
  keeper: boolean
  deputy: boolean
  offices: string[]
  managers: { name: string; login: string }[]
}

const ShowPerson = createContext<(login: string) => void>(() => {})

export function Person({
  name,
  login,
  plain,
  stacked,
  arrow,
}: {
  name: string | null
  login: string | null
  plain?: boolean
  stacked?: boolean
  arrow?: boolean
}) {
  const show = useContext(ShowPerson)
  const label = (
    <>
      <span className={stacked ? 'block wrap-anywhere text-[13px] font-medium' : 'wrap-anywhere'}>
        {name}
      </span>{' '}
      {login && (
        <span
          title="Логин"
          className={
            'text-xs font-mono font-normal text-muted-foreground select-all ' +
            (stacked ? 'block wrap-anywhere' : 'ml-0.5 wrap-anywhere')
          }
        >
          {login}
        </span>
      )}
    </>
  )
  if (plain || !login) return <span>{label}</span>
  return (
    <button
      type="button"
      aria-label={'Карточка ' + login}
      title={name ?? login}
      className="text-left max-w-full hover:underline underline-offset-4 focus-visible:underline"
      onClick={(event) => {
        event.stopPropagation()
        show(login)
      }}
    >
      {label}
      {arrow && <ChevronRight className="inline-block ml-1 text-muted-foreground" size={14} />}
    </button>
  )
}

function Details({ profile }: { profile: Profile }) {
  const p = profile
  const manager = p.managers[0]
  let role = 'Сотрудник'
  if (p.director) role = 'Директор'
  else if (p.offices.length) role = 'Руководитель'
  else if (p.deputy) role = 'Заместитель ответственного'
  else if (p.keeper) role = 'Ответственный за выдачу'

  return (
    <>
      <div className="space-y-1">
        <h3 className="text-lg font-medium wrap-anywhere">{p.name}</h3>
        <p className="text-muted-foreground wrap-anywhere">
          <span className="font-mono select-all">{p.login}</span> · {role}
        </p>
      </div>
      <div>
        <p className="sub">Место работы</p>
        <p className="flex gap-2 items-center wrap-anywhere">
          <Building2 size={16} className="shrink-0" />
          {p.office}
        </p>
      </div>
      {p.offices.length > 0 && (
        <div>
          <p className="sub">{p.offices.length === 1 ? 'Руководит офисом' : 'Руководит офисами'}</p>
          <p className="wrap-anywhere">{p.offices.join(', ')}</p>
        </div>
      )}
      {manager && (
        <div className="border-t pt-4 space-y-1">
          <p className="sub">Непосредственный руководитель</p>
          <Person name={manager.name} login={manager.login} arrow />
        </div>
      )}
    </>
  )
}

export function People({ children, revision }: { children: ReactNode; revision: number }) {
  const [history, setHistory] = useState<string[]>([])
  const login = history.at(-1)
  const { data, error } = useData<Profile>(login ? '/people/' + encodeURIComponent(login) : null, revision)
  function show(next: string) {
    setHistory((previous) => {
      const index = previous.indexOf(next)
      return index < 0 ? [...previous, next] : previous.slice(0, index + 1)
    })
  }
  return (
    <ShowPerson.Provider value={show}>
      {children}
      {login && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setHistory([])
          }}
        >
          <DialogContent aria-describedby={undefined} className="max-h-[94dvh] overflow-y-auto sm:max-w-md">
            <DialogTitle>Карточка сотрудника</DialogTitle>
            {error ? (
              <p role="alert" className="warn">
                {error.message}
              </p>
            ) : data ? (
              <Details profile={data} />
            ) : (
              <p className="sub">Загрузка…</p>
            )}
            {history.length > 1 && (
              <Button
                className="justify-self-start"
                variant="outline"
                size="sm"
                onClick={() => setHistory(history.slice(0, -1))}
              >
                <ArrowLeft />
                Назад
              </Button>
            )}
          </DialogContent>
        </Dialog>
      )}
    </ShowPerson.Provider>
  )
}
