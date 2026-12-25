import { useState } from 'react'
import { ArrowUpRight, CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useData } from './api'
import {
  checkPeriod,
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

function PeriodPicker({
  dates,
  save,
  close,
}: {
  dates?: Period
  save: (d: Period) => void
  close: () => void
}) {
  const [values, setValues] = useState(dates || { starts: '', ends: '' })
  const { run, error } = useAction()
  return (
    <Modal title="Наличие на период" close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          run(async () => {
            checkPeriod(values)
            save(values)
          })
        }}
      >
        <Dates dates={values} change={setValues} error={error} />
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
  canRequest,
}: {
  stock: Stock[]
  revision: number
  create: (d: Draft) => void
  canRequest: boolean
}) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('all')
  const [office, setOffice] = useState('all')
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
  const rows = source.filter(
    (s) =>
      (office === 'all' || s.office_id === Number(office)) &&
      (kind === 'all' || kind === s.kind) &&
      s.model.toLowerCase().includes(search.toLowerCase()) &&
      (!onlyAvailable || s.available > 0),
  )
  const offices = Object.fromEntries(stock.map((s) => [s.office_id, s.office]))
  return (
    <div className="stack">
      <div className="toolbar">
        <SearchBox value={search} change={setSearch} placeholder="Поиск по модели" />
        <Choice label="Офис" value={office} options={{ all: 'Все офисы', ...offices }} onChange={setOffice} />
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
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {models(rows).map((item) => (
          <article key={item.id} className="box bg-card/60 p-5 flex flex-col gap-5">
            <div className="flex items-center gap-3">
              <ModelIcon model={item.model} />
              <div className="min-w-0">
                <h2 className="break-words">{item.model}</h2>
                <p className="sub">{kinds[item.kind]}</p>
              </div>
            </div>
            <div className="grow space-y-3">
              {rows
                .filter((s) => s.id === item.id)
                .map((s) => (
                  <div key={s.office_id} className="flex justify-between gap-2">
                    <span className="text-muted-foreground">{s.office}</span>
                    <span className={s.available ? 'font-medium' : 'text-muted-foreground'}>
                      {s.available ? s.available + ' шт.' : 'Нет'}
                    </span>
                  </div>
                ))}
            </div>
            {canRequest && (
              <Button
                variant="outline"
                className="justify-between"
                onClick={() => create({ itemId: item.id, dates })}
              >
                Запросить <ArrowUpRight />
              </Button>
            )}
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
