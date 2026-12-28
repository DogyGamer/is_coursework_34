import { useState } from 'react'
import { ArrowUpRight, CalendarClock, ClipboardCheck, Hourglass, PackageCheck } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useData } from './api'
import { Empty, Message, Pager, Person, SearchBox } from './shared'

const counters = [
  { filter: 'pending', label: 'На согласовании', icon: ClipboardCheck },
  { filter: 'approved', label: 'К выдаче', icon: PackageCheck },
  { filter: 'waiting', label: 'Ожидают наличия', icon: Hourglass },
  { filter: 'overdue', label: 'Просрочен возврат', icon: CalendarClock },
] as const

type Day = { day: string; requests: number; issues: number }
type Model = { id: number; model: string; requests: number; units: number }
type Employee = {
  id: number
  name: string
  login: string
  office: string
  requests: number
  issues: number
  units: number
  hours: number | null
}
type Report = {
  queue: Record<(typeof counters)[number]['filter'], number>
  activity: Day[]
  models: Model[]
  employees: Employee[]
}

function shortDate(day: string) {
  return new Date(day + 'T12:00:00').toLocaleDateString('ru-RU', { month: 'short', day: 'numeric' })
}

function Activity({ days }: { days: Day[] }) {
  const submitted = days.reduce((sum, d) => sum + d.requests, 0)
  const issued = days.reduce((sum, d) => sum + d.issues, 0)

  return (
    <section className="box p-5 min-w-0">
      <h2>Заявки и выдачи</h2>
      <div className="toolbar gap-x-5 text-xs my-3 tabular-nums">
        <span className="flex items-center gap-2">
          <span className="w-5 border-t-2 border-foreground" />
          Подано {submitted}
        </span>
        <span className="flex items-center gap-2 text-muted-foreground">
          <span className="w-5 border-t-2 border-dashed border-muted-foreground" />
          Выдано {issued}
        </span>
      </div>
      <div className="h-52 text-xs" aria-label="Заявки и выдачи по дням">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={days} margin={{ top: 10, right: 12, bottom: 1 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="day"
              tickFormatter={shortDate}
              minTickGap={23}
              tickMargin={9}
              axisLine={false}
              tickLine={false}
              stroke="var(--muted-foreground)"
            />
            <YAxis
              width={28}
              allowDecimals={false}
              axisLine={false}
              tickLine={false}
              stroke="var(--muted-foreground)"
            />
            <Tooltip
              labelFormatter={(day) => shortDate(String(day))}
              contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8 }}
              cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }}
            />
            <Line
              dataKey="requests"
              name="Подано"
              stroke="var(--foreground)"
              strokeWidth={2}
              isAnimationActive={false}
              dot={false}
            />
            <Line
              dataKey="issues"
              name="Выдано"
              stroke="var(--muted-foreground)"
              strokeDasharray="5 4"
              strokeWidth={2}
              isAnimationActive={false}
              dot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}

function Demand({ models }: { models: Model[] }) {
  return (
    <section className="box p-5">
      <div className="toolbar justify-between mb-4">
        <h2>Спрос по моделям</h2>
        <span className="sub">Заявок</span>
      </div>
      {!models.length && <Empty>За период нет заявок</Empty>}
      <ol className="stack gap-3">
        {models.map((m) => (
          <li key={m.id} title={m.model + ' · ' + m.units + ' шт.'}>
            <div className="flex gap-3 justify-between text-sm mb-2">
              <span className="truncate">{m.model}</span>
              <span className="tabular-nums font-medium">{m.requests}</span>
            </div>
            <div className="h-1.5 rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-foreground/80"
                style={{ width: (100 * m.requests) / models[0].requests + '%' }}
              />
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Employees({ rows }: { rows: Employee[] }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const term = query.trim().toLowerCase()
  const list = rows.filter((e) => (e.name + ' ' + e.login).toLowerCase().includes(term))
  const current = Math.max(0, Math.min(page, Math.floor((list.length - 1) / 20)))

  return (
    <section className="stack">
      <div className="toolbar justify-between">
        <h2>Сотрудники</h2>
        <SearchBox
          placeholder="Поиск по сотруднику"
          value={query}
          change={(value) => {
            setQuery(value)
            setPage(0)
          }}
        />
      </div>
      <div className="box overflow-x-auto">
        <table className="tabular-nums">
          <thead>
            <tr>
              <th>Сотрудник</th>
              <th>Офис</th>
              <th className="text-right">Заявок</th>
              <th className="text-right">Выдач</th>
              <th className="text-right">Выдано, шт.</th>
              <th className="text-right">В среднем до выдачи</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(current * 20, current * 20 + 20).map((e) => (
              <tr key={e.id}>
                <td className="min-w-40">
                  <Person name={e.name} login={e.login} />
                </td>
                <td className="text-muted-foreground wrap-anywhere">{e.office}</td>
                <td className="text-right">{e.requests}</td>
                <td className="text-right">{e.issues}</td>
                <td className="text-right">{e.units}</td>
                <td className="text-right">
                  {e.hours === null ? '—' : e.hours.toLocaleString('ru-RU') + ' ч'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <Empty>{term ? 'Сотрудник не найден' : 'За период нет операций'}</Empty>}
      </div>
      <Pager total={list.length} page={current} change={setPage} />
    </section>
  )
}

export default function Dashboard({
  revision,
  days,
  changeDays,
  showRequests,
}: {
  revision: number
  days: string
  changeDays: (value: string) => void
  showRequests: (filter: string) => void
}) {
  const { data, error } = useData<Report>('/requests/dashboard?days=' + days, revision)
  if (!data) return error ? <Message error={error} /> : <p className="sub">Загрузка…</p>
  const { queue, activity, models, employees } = data

  return (
    <div className="stack gap-6">
      <Message error={error} />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4" aria-label="Текущая очередь">
        {counters.map(({ filter, label, icon: Icon }) => (
          <button
            key={filter}
            onClick={() => showRequests(filter)}
            className="box flex flex-col justify-between gap-3 p-3 sm:p-4 text-left bg-card/40 hover:bg-muted/70 transition-colors"
          >
            <span className="flex items-center gap-2 text-muted-foreground w-full text-xs sm:text-sm">
              <Icon size={16} className="shrink-0 hidden sm:block" /> {label}
              <ArrowUpRight size={15} className="ml-auto shrink-0" />
            </span>
            <span className="text-3xl font-semibold tabular-nums">{queue[filter]}</span>
          </button>
        ))}
      </div>
      <div className="toolbar justify-between">
        <h2>
          {shortDate(activity[0].day)} — {shortDate(activity[activity.length - 1].day)}
        </h2>
        <Tabs value={days} onValueChange={changeDays}>
          <TabsList aria-label="Период">
            {['7', '30', '90'].map((value) => (
              <TabsTrigger key={value} value={value}>
                {value} дней
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Activity days={activity} />
        <Demand models={models} />
      </div>
      <Employees rows={employees} />
    </div>
  )
}
