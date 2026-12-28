import { useState } from 'react'
import { ArrowUpRight, CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useData } from './api'
import {
  checkPeriod,
  defaultPeriod,
  normalizeText,
  Choice,
  Dates,
  date,
  Empty,
  kinds,
  Message,
  Modal,
  ModelIcon,
  SearchBox,
  useAction,
} from './shared'
import type { Draft, Period, Stock } from './types'

export function models(rows: Stock[]) {
  return [...new Map(rows.map((row) => [row.id, row])).values()]
}

function Availability({ rows, detailed }: { rows: Stock[]; detailed: boolean }) {
  const total = rows.reduce((sum, row) => sum + row.available, 0)
  const max = Math.max(...rows.map((row) => row.available))
  return (
    <div className="grow space-y-2">
      {detailed ? (
        rows.map((row) => (
          <div key={row.office_id} className="flex justify-between gap-2">
            <span className="text-muted-foreground wrap-anywhere">{row.office}</span>
            <span className="shrink-0">{row.available ? row.available + ' шт.' : 'Нет'}</span>
          </div>
        ))
      ) : (
        <>
          <p className={total ? 'font-medium' : 'text-muted-foreground'}>
            {total ? 'В наличии · ' + total + ' шт.' : 'Нет в наличии'}
          </p>
          {max < total && <p className="sub">За одну выдачу до {max} шт.</p>}
        </>
      )}
    </div>
  )
}

function PeriodPicker({
  dates,
  save,
  close,
}: {
  dates?: Period
  save: (d: Period) => void
  close: () => void
}) {
  const [values, setValues] = useState(() => dates ?? defaultPeriod())
  const { run, error, clearError } = useAction()
  return (
    <Modal title="Наличие на период" close={close}>
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          run(async () => {
            checkPeriod(values)
            save(values)
          })
        }}
      >
        <Dates
          dates={values}
          error={error}
          change={(period) => {
            clearError()
            setValues(period)
          }}
        />
        <div className="actions">
          <Button>Проверить</Button>
        </div>
      </form>
    </Modal>
  )
}

export function Catalog({
  stock,
  revision,
  create,
}: {
  stock: Stock[]
  revision: number
  create: (d: Draft) => void
}) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('all')
  const [office, setOffice] = useState('all')
  const [detailed, setDetailed] = useState(false)
  const [onlyAvailable, setOnly] = useState(false)
  const [dates, setDates] = useState<Period>()
  const [picking, setPicking] = useState(false)
  const query = dates
    ? new URLSearchParams({
        starts: new Date(dates.starts).toISOString(),
        ends: new Date(dates.ends).toISOString(),
      })
    : null
  const { data, error } = useData<Stock[]>(query ? '/catalog?' + query : null, revision)
  const source = dates ? (data ?? []) : stock
  const term = normalizeText(search).toLowerCase()
  const rows = source.filter(
    (s) =>
      (!detailed || (s.registered && (office === 'all' || s.office_id === Number(office)))) &&
      (kind === 'all' || kind === s.kind) &&
      s.model.toLowerCase().includes(term) &&
      (!onlyAvailable || s.available > 0),
  )
  const offices = Object.fromEntries(stock.map((s) => [s.office_id, s.office]))
  return (
    <div className="stack">
      <div className="toolbar">
        <SearchBox value={search} change={setSearch} placeholder="Поиск по модели" />
        {!dates && (
          <Choice label="Тип" value={kind} options={{ all: 'Все типы', ...kinds }} onChange={setKind} />
        )}
        <Button variant="outline" onClick={() => setPicking(true)}>
          <CalendarDays />
          {dates ? 'Изменить период' : 'На период'}
        </Button>
        <Label className="px-2 py-2">
          <Checkbox checked={onlyAvailable} onCheckedChange={(v) => setOnly(v === true)} />В наличии
        </Label>
        <Label className="px-2 py-2">
          <Checkbox checked={detailed} onCheckedChange={(v) => setDetailed(v === true)} />По офисам
        </Label>
        {detailed && (
          <Choice label="Офис" value={office} options={{ all: 'Все офисы', ...offices }} onChange={setOffice} />
        )}
      </div>
      {dates && (
        <div className="toolbar text-muted-foreground">
          {date(dates.starts, true)} – {date(dates.ends, true)}
          <Button variant="link" size="sm" onClick={() => setDates(undefined)}>
            Сбросить
          </Button>
        </div>
      )}
      {dates && <Message error={error} />}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {models(rows).map((item) => (
          <article key={item.id} className="box bg-card/60 p-5 flex flex-col gap-5">
            <div className="flex items-center gap-3">
              <ModelIcon model={item.model} />
              <div className="min-w-0">
                <h2 className="wrap-anywhere">{item.model}</h2>
                <p className="sub">{kinds[item.kind]}</p>
              </div>
            </div>
            <Availability rows={rows.filter((s) => s.id === item.id)} detailed={detailed} />
            <Button
              variant="outline"
              className="justify-between"
              onClick={() => create({ itemId: item.id, dates })}
            >
              Запросить <ArrowUpRight />
            </Button>
          </article>
        ))}
      </div>
      {!rows.length && (!dates || (data && !error)) && <Empty>Нет подходящих позиций</Empty>}
      {picking && (
        <PeriodPicker
          dates={dates}
          close={() => setPicking(false)}
          save={(d) => {
            setDates(d)
            setKind('all')
            setPicking(false)
          }}
        />
      )}
    </div>
  )
}
