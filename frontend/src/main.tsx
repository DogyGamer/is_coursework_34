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
  Files,
  Grid2X2,
  History,
  LogOut,
  PackageCheck,
  PackageOpen,
  PanelLeft,
  Plus,
  Users,
  Warehouse,
} from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { api, Failure, refreshToken, useChanges, useData } from './api'
import { Accounts, type Office } from './Accounts'
import { Offices } from './Offices'
import { Journal } from './Journal'
import { People, Person } from './Person'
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
  company: ['Заявки компании', Files],
  team: ['Согласование', ClipboardCheck],
  desk: ['К выдаче', PackageCheck],
  issued: ['Выдачи офиса', Boxes],
  inventory: ['Склад', Warehouse],
  accounts: ['Пользователи', Users],
  offices: ['Офисы', Building2],
  admin: ['Все заявки', Files],
  journal: ['Журнал действий', History],
} as const

function Brand() {
  return (
    <div className="flex items-center gap-2.5 text-sm font-semibold tracking-tight">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground text-background">
        <Boxes size={20} />
      </span>
      Выдача оборудования
    </div>
  )
}

// Вкладки одного браузера используют общий сеанс, но хранят разные формы и CSRF-токены.
const sessionChanges = new BroadcastChannel('office-session')

function Login({ signedIn }: { signedIn: (u: User) => void }) {
  const { run, busy, error } = useAction()
  async function submit(form: HTMLFormElement) {
    if (!form.username.value.trim()) throw new Failure('Укажите логин', 400, 'username')
    if (!form.password.value) throw new Failure('Укажите пароль', 400, 'password')
    await refreshToken()
    const body = new URLSearchParams({ username: form.username.value.trim(), password: form.password.value })
    await api('/login', body)
    await refreshToken()
    signedIn(await api<User>('/me'))
    sessionChanges.postMessage('login')
  }
  return (
    <main className="min-h-dvh grid place-items-center p-5">
      <div className="w-full max-w-[370px] stack gap-6 items-center">
        <Brand />
        <form
          noValidate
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
          <Field name="password" label="Пароль" error={error}>
            <Input required type="password" autoComplete="current-password" id="password" name="password" />
          </Field>
          {error?.field !== 'username' && error?.field !== 'password' && <Message error={error} />}
          <Button disabled={busy}>{busy ? 'Вход…' : 'Войти'}</Button>
        </form>
      </div>
    </main>
  )
}

function Workspace({ user: session, logout }: { user: User; logout: () => void }) {
  const [page, setPage] = useState<Page>(session.admin ? 'accounts' : session.manager ? 'dashboard' : 'mine')
  const [selectedOffice, setSelectedOffice] = useState<Office>()
  const [requestFilter, setRequestFilter] = useState('all')
  const [days, setDays] = useState('30')
  const [collapsed, setCollapsed] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [draft, setDraft] = useState<Draft>()
  const [card, setCard] = useState<number>()
  const [toast, setToast] = useState('')
  const [expired, setExpired] = useState(false)
  const { revision, online, refresh } = useChanges(!expired)
  const { data: profile } = useData<User>('/me', revision)
  const user = profile ?? session
  const director = user.managerId === null
  const canManage = user.admin || user.manager
  const { data: stock = [], error } = useData<Stock[]>('/catalog', revision)
  const canStock = user.admin || user.leadsOffice || user.keeper
  const labelFor = (p: Page) => (p === 'accounts' && !user.admin ? 'Моя команда' : pages[p][0])
  const title = director && page === 'dashboard' ? 'Аналитика компании' : labelFor(page)
  const personal: Page[] = ['mine', 'loans', 'catalog']
  const office: Page[] = ['desk', 'issued', 'inventory']
  useEffect(() => {
    if (!user.admin && (page === 'admin' || page === 'journal')) setPage('mine')
    if (!user.manager && (page === 'dashboard' || page === 'team')) setPage('mine')
    if (!director && page === 'company') setPage('mine')
    if (!canManage && page === 'accounts') setPage('mine')
    if (!user.keeper && (page === 'desk' || page === 'issued')) setPage('mine')
    if (!canStock && page === 'inventory') setPage('mine')
  }, [page, user, director, canManage, canStock])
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
  function navigate(p: Page, filter = p === 'team' ? 'pending' : 'all', filterOffice?: Office) {
    setSelectedOffice(filterOffice)
    setRequestFilter(filter)
    setPage(p)
    setMobile(false)
    window.scrollTo(0, 0)
  }
  function link(p: Page) {
    const [, Icon] = pages[p]
    return (
      <Button
        key={p}
        variant={page === p ? 'secondary' : 'ghost'}
        className={'w-full justify-start gap-3 ' + (page === p ? '' : 'text-muted-foreground')}
        aria-current={page === p ? 'page' : undefined}
        onClick={() => navigate(p)}
      >
        <Icon />
        {labelFor(p)}
      </Button>
    )
  }
  const sidebar = (
    <div className="flex flex-col h-full bg-card/60">
      <div className="flex items-center h-16 px-4">
        <Brand />
      </div>
      <nav className="flex-1 space-y-1 px-3 pt-5 overflow-auto">
        <div className="sub px-3 pb-1">Личное</div>
        {personal.map(link)}
        {!canManage && link('offices')}
        {canManage && (
          <>
            <div className="sub px-3 pt-6 pb-1">Управление</div>
            {link('accounts')}
            {link('offices')}
            {canStock && link('inventory')}
            {user.admin && link('admin')}
            {user.admin && link('journal')}
          </>
        )}
        {user.manager && (
          <>
            <div className="sub px-3 pt-6 pb-1">{director ? 'Компания' : 'Команда'}</div>
            {link('dashboard')}
            {director && link('company')}
            {link('team')}
          </>
        )}
        {user.keeper && (
          <>
            <div className="sub px-3 pt-6 pb-1">Офис</div>
            {office.filter((p) => !canManage || p !== 'inventory').map(link)}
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
          <Person name={user.name} login={user.login} stacked />
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Выйти" onClick={logout}>
          <LogOut />
        </Button>
      </div>
    </div>
  )
  return (
    <People revision={revision}>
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
            {(page === 'desk' || page === 'issued') && (
              <div className="hidden sm:flex items-center gap-2 text-muted-foreground">
                <Building2 size={16} />
                <span className="truncate max-w-[24vw]" title={user.office}>
                  {user.office}
                </span>
                <ChevronRight size={14} />
              </div>
            )}
            <span>{title}</span>
            {!online && !expired && (
              <span className="ml-auto warn" role="status">
                Нет связи
              </span>
            )}
          </header>
          <main className="page stack gap-6">
            {page !== 'accounts' && page !== 'offices' && page !== 'inventory' && (
              <div className="toolbar justify-between">
                <h1>{title}</h1>
                {personal.includes(page) && (
                  <Button onClick={() => setDraft({})}>
                    <Plus />
                    Новая заявка
                  </Button>
                )}
              </div>
            )}
            <Message error={error} />
            {page === 'accounts' ? (
              <Accounts
                key={selectedOffice?.id ?? 'all'}
                initial={selectedOffice}
                revision={revision}
                changed={changed}
              />
            ) : page === 'offices' ? (
              <Offices
                user={user}
                revision={revision}
                changed={changed}
                showPeople={(team) => navigate('accounts', 'all', team)}
              />
            ) : page === 'journal' ? (
              <Journal revision={revision} open={setCard} />
            ) : page === 'dashboard' ? (
              <Suspense fallback={<p className="sub">Загрузка…</p>}>
                <Dashboard
                  revision={revision}
                  days={days}
                  changeDays={setDays}
                  showRequests={(filter) => navigate(director ? 'company' : 'team', filter)}
                />
              </Suspense>
            ) : page === 'catalog' ? (
              <Catalog stock={stock} revision={revision} create={setDraft} />
            ) : page === 'inventory' ? (
              <Inventory
                user={user}
                stock={stock}
                revision={revision}
                open={setCard}
                changed={changed}
              />
            ) : (
              <Requests
                key={page + requestFilter}
                scope={page}
                revision={revision}
                open={setCard}
                initialFilter={requestFilter}
              />
            )}
          </main>
        </div>
        {card && (
          <RequestCard
            key={card}
            id={card}
            user={user}
            readOnly={page === 'company'}
            revision={revision}
            edit={(c) => setDraft({ original: c })}
            close={() => setCard(undefined)}
            changed={changed}
          />
        )}
        {draft && (
          <RequestForm
            draft={draft}
            stockError={error}
            user={user}
            stock={stock}
            revision={revision}
            close={() => setDraft(undefined)}
            saved={(id) => {
              setDraft(undefined)
              if (!draft.original || draft.original.employee_id === user.id) navigate('mine')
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
          <Dialog open>
            <DialogContent
              aria-describedby={undefined}
              showCloseButton={false}
              className="top-4 translate-y-0 flex flex-wrap items-center justify-between p-4 sm:max-w-sm"
            >
              <DialogTitle className="text-sm">Сеанс завершён</DialogTitle>
              <Button size="sm" onClick={() => location.reload()}>
                Войти заново
              </Button>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </People>
  )
}

function App() {
  const [user, setUser] = useState<User | null>()
  const [failure, setFailure] = useState<Failure>()
  useEffect(() => {
    sessionChanges.onmessage = ({ data }) => {
      if (data === 'logout') {
        setFailure(undefined)
        setUser(null)
      } else if (data === 'login') {
        location.reload()
      }
    }
    refreshToken()
      .then((loggedIn) => (loggedIn ? api<User>('/me') : null))
      .then(setUser)
      .catch((e: Failure) => {
        if (e.status === 401) setUser(null)
        else setFailure(e)
      })
    return () => { sessionChanges.onmessage = null }
  }, [])
  async function logout() {
    try {
      await api('/logout', {})
      sessionChanges.postMessage('logout')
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
