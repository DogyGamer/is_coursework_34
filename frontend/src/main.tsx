import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Boxes,
  Building2,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Grid2X2,
  LogOut,
  PackageCheck,
  PackageOpen,
  PanelLeft,
  Plus,
  Warehouse,
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { api, Failure, refreshToken, useChanges, useData } from './api'
import { Catalog } from './Catalog'
import { Inventory } from './Inventory'
import { RequestForm } from './RequestForm'
import { Requests } from './Requests'
import { RequestCard } from './RequestCard'
import { Field, Message, useAction } from './shared'
import type { Draft, Page, Stock, User } from './types'
import './index.css'

const Dashboard = lazy(() => import('./Dashboard'))

const pages = {
  mine: ['Мои заявки', ClipboardList],
  loans: ['Мои выдачи', PackageOpen],
  catalog: ['Каталог', Grid2X2],
  dashboard: ['Аналитика', ChartNoAxesCombined],
  team: ['Согласование', ClipboardCheck],
  desk: ['К выдаче', PackageCheck],
  issued: ['Выдачи офиса', Boxes],
  inventory: ['Склад', Warehouse],
} as const

function Brand() {
  return (
    <div className="flex items-center gap-3 font-semibold text-base tracking-tight">
      <span className="grid size-8 place-items-center rounded-lg bg-foreground text-background">
        <Boxes size={20} />
      </span>
      Инвентарь
    </div>
  )
}

function Login({ signedIn }: { signedIn: (u: User) => void }) {
  const { run, busy, error } = useAction()
  async function submit(form: HTMLFormElement) {
    if (!form.username.value.trim()) throw new Failure('Укажите логин', 400, 'username')
    await refreshToken()
    const body = new URLSearchParams({ username: form.username.value.trim(), password: form.password.value })
    await api('/login', body)
    await refreshToken()
    signedIn(await api<User>('/me'))
  }
  return (
    <main className="min-h-dvh grid place-items-center p-5">
      <div className="w-full max-w-[370px] stack gap-6 items-center">
        <Brand />
        <form
          className="stack gap-5 box bg-card/60 p-7 w-full"
          onSubmit={(e) => {
            e.preventDefault()
            run(() => submit(e.currentTarget))
          }}
        >
          <h1 className="text-xl">Вход в систему</h1>
          <Field name="username" label="Логин" error={error}>
            <Input autoFocus required autoComplete="username" id="username" name="username" />
          </Field>
          <Field name="password" label="Пароль">
            <Input required type="password" autoComplete="current-password" id="password" name="password" />
          </Field>
          {error?.field !== 'username' && <Message error={error} />}
          <Button disabled={busy}>{busy ? 'Вход…' : 'Войти'}</Button>
        </form>
      </div>
    </main>
  )
}

function Workspace({ user, logout }: { user: User; logout: () => void }) {
  const [page, setPage] = useState<Page>(user.manager ? 'dashboard' : 'mine')
  const [teamFilter, setTeamFilter] = useState('pending')
  const [days, setDays] = useState('30')
  const [collapsed, setCollapsed] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [draft, setDraft] = useState<Draft>()
  const [card, setCard] = useState<number>()
  const [toast, setToast] = useState('')
  const [expired, setExpired] = useState(false)
  const { revision, online, refresh } = useChanges(!expired)
  const { data: stock = [], error } = useData<Stock[]>('/catalog', revision)
  const [title] = pages[page]
  const personal: Page[] = ['mine', 'loans', 'catalog']
  const office: Page[] = ['desk', 'issued', 'inventory']
  useEffect(() => {
    function expire() {
      setExpired(true)
    }
    window.addEventListener('expired', expire)
    return () => window.removeEventListener('expired', expire)
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3000)
    return () => clearTimeout(t)
  }, [toast])
  function changed(msg: string) {
    setToast(msg)
    refresh()
  }
  function navigate(p: Page, filter = 'pending') {
    setTeamFilter(filter)
    setPage(p)
    setMobile(false)
    window.scrollTo(0, 0)
  }
  function link(p: Page) {
    const [label, Icon] = pages[p]
    return (
      <Button
        key={p}
        variant={page === p ? 'secondary' : 'ghost'}
        className={'w-full justify-start gap-3 ' + (page === p ? '' : 'text-muted-foreground')}
        aria-current={page === p ? 'page' : undefined}
        onClick={() => navigate(p)}
      >
        <Icon />
        {label}
      </Button>
    )
  }
  const sidebar = (
    <div className="flex flex-col h-full bg-card/60">
      <div className="flex items-center h-16 px-5">
        <Brand />
      </div>
      <nav className="flex-1 space-y-1 px-3 pt-5 overflow-auto">
        <div className="sub px-3 pb-1">Личное</div>
        {personal.map(link)}
        {user.manager && (
          <>
            <div className="sub px-3 pt-6 pb-1">Команда</div>
            {link('dashboard')}
            {link('team')}
          </>
        )}
        {user.keeper && (
          <>
            <div className="sub px-3 pt-6 pb-1">Офис</div>
            {office.map(link)}
          </>
        )}
      </nav>
      <div className="flex items-center gap-2 border-t p-4">
        <div className="rounded-full bg-muted size-8 grid place-items-center font-medium text-xs shrink-0">
          {user.name
            .split(' ')
            .map((s) => s[0])
            .slice(0, 2)
            .join('')}
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium truncate text-[13px]" title={user.name}>
            {user.name}
          </p>
          <p className="sub">{user.keeper ? 'Ответственный' : user.manager ? 'Руководитель' : 'Сотрудник'}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Выйти" onClick={logout}>
          <LogOut />
        </Button>
      </div>
    </div>
  )
  return (
    <div className="min-h-dvh flex">
      {!collapsed && (
        <aside className="hidden md:block sticky top-0 h-dvh w-[232px] shrink-0 border-r">{sidebar}</aside>
      )}
      {mobile && (
        <Sheet open onOpenChange={setMobile}>
          <SheetContent side="left" className="w-72" aria-describedby={undefined}>
            <SheetTitle className="sr-only">Меню</SheetTitle>
            {sidebar}
          </SheetContent>
        </Sheet>
      )}
      <div className="flex-1 min-w-0">
        <header className="flex items-center border-b h-16 gap-3 px-4 md:px-7">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Меню"
            onClick={() => (window.innerWidth < 768 ? setMobile(true) : setCollapsed(!collapsed))}
          >
            <PanelLeft />
          </Button>
          <span className="border-l h-4 mr-1" />
          <div className="hidden sm:flex items-center gap-2 text-muted-foreground">
            <Building2 size={16} />
            {user.office}
            <ChevronRight size={14} />
          </div>
          <span>{title}</span>
          <div className="ml-auto sub flex items-center gap-2">
            <span
              className={
                'size-1.5 rounded-full ' + (online && !expired ? 'bg-emerald-500' : 'bg-destructive')
              }
            />
            {expired ? 'Сеанс завершён' : online ? 'На связи' : 'Нет связи'}
          </div>
        </header>
        <main className="page stack gap-6">
          <div className="toolbar justify-between">
            <h1>{title}</h1>
            {user.managerId && personal.includes(page) && (
              <Button onClick={() => setDraft({})}>
                <Plus />
                Новая заявка
              </Button>
            )}
          </div>
          <Message error={error} />
          {page === 'dashboard' ? (
            <Suspense fallback={<p className="sub">Загрузка…</p>}>
              <Dashboard
                revision={revision}
                days={days}
                changeDays={setDays}
                showRequests={(filter) => navigate('team', filter)}
              />
            </Suspense>
          ) : page === 'catalog' ? (
            <Catalog stock={stock} revision={revision} canRequest={!!user.managerId} create={setDraft} />
          ) : page === 'inventory' ? (
            <Inventory
              stock={stock.filter((s) => s.office_id === user.officeId)}
              revision={revision}
              open={setCard}
              changed={changed}
            />
          ) : (
            <Requests
              key={page + teamFilter}
              scope={page}
              revision={revision}
              open={setCard}
              initialFilter={page === 'team' ? teamFilter : 'all'}
            />
          )}
        </main>
      </div>
      {card && (
        <RequestCard
          key={card}
          id={card}
          user={user}
          revision={revision}
          edit={(c) => setDraft({ original: c })}
          close={() => setCard(undefined)}
          changed={changed}
        />
      )}
      {draft && (
        <RequestForm
          draft={draft}
          stock={stock}
          revision={revision}
          close={() => setDraft(undefined)}
          saved={(id) => {
            setDraft(undefined)
            navigate('mine')
            setCard(id)
            changed('Заявка №' + id + ' отправлена')
          }}
        />
      )}
      {toast && (
        <div
          role="status"
          className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] toolbar whitespace-nowrap rounded-lg border bg-card px-4 py-3 shadow-lg"
        >
          <Check size={16} />
          {toast}
        </div>
      )}
      {expired && (
        <div role="alert" className="fixed top-3 left-1/2 -translate-x-1/2 z-[90] toolbar bg-card box p-3">
          Сеанс завершён
          <Button size="sm" onClick={() => location.reload()}>
            Войти заново
          </Button>
        </div>
      )}
    </div>
  )
}

function App() {
  const [user, setUser] = useState<User | null>()
  const [failure, setFailure] = useState<Failure>()
  useEffect(() => {
    refreshToken()
      .then((loggedIn) => (loggedIn ? api<User>('/me') : null))
      .then(setUser)
      .catch((e: Failure) => {
        if (e.status === 401) setUser(null)
        else setFailure(e)
      })
  }, [])
  async function logout() {
    try {
      await api('/logout', {})
      setUser(null)
    } catch (e) {
      setFailure(e as Failure)
    }
  }
  if (failure)
    return (
      <div className="grid place-content-center min-h-dvh gap-3">
        <Message error={failure} />
        <Button onClick={() => location.reload()}>Повторить</Button>
      </div>
    )
  if (user === undefined) return null
  return user ? <Workspace user={user} logout={logout} /> : <Login signedIn={setUser} />
}

createRoot(document.getElementById('root')!).render(<App />)
