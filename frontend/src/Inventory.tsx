import { useState } from 'react'
import { History, Pencil, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, Failure, useData } from './api'
import { useAction, Choice, date, Empty, Field, kinds, Message, Modal, Pager, SearchBox } from './shared'
import type { Asset, Stock } from './types'

type Operation =
  { type: 'model' | 'add' } | { type: 'stock'; row: Stock } | { type: 'condition'; asset: Asset }
type Log = {
  id: number
  actor: string
  happened_at: string
  previous: string
  quantity: string
  working: boolean
  inventory_no: string
}
type Target = { item: number; asset?: number; name: string }

function HistoryModal({ target, revision, close }: { target: Target; revision: number; close: () => void }) {
  const { data, error } = useData<Log[]>(
    '/inventory/history/' + target.item + (target.asset ? '?asset=' + target.asset : ''),
    revision,
  )
  return (
    <Modal title={'История · ' + target.name} close={close}>
      <Message error={error} />
      {!data?.length && <Empty>Изменений нет</Empty>}
      {data?.map((h) => (
        <div key={h.id} className="border-t pt-3">
          <p>
            {h.inventory_no
              ? h.working
                ? 'Исправно'
                : 'Неисправно'
              : (h.previous === null ? '' : h.previous + ' → ') + h.quantity + ' шт.'}
          </p>
          <p className="sub">
            {h.actor} · {date(h.happened_at, true)}
          </p>
        </div>
      ))}
    </Modal>
  )
}

function EditInventory({
  op,
  stock,
  assets,
  close,
  saved,
}: {
  op: Operation
  stock: Stock[]
  assets: Asset[]
  close: () => void
  saved: (message: string) => void
}) {
  const [kind, setKind] = useState('equipment')
  const [item, setItem] = useState('')
  const [value, setValue] = useState(op.type === 'stock' ? String(op.row.available) : '')
  const { busy, run, error } = useAction()
  const equipment = Object.fromEntries(
    stock.filter((r) => r.kind === 'equipment').map((r) => [r.id, r.model]),
  )
  const current = op.type === 'condition' ? assets.find((a) => a.id === op.asset.id) : null
  let stale = false
  let label = 'Инвентарный номер'
  if (op.type === 'model') label = 'Название модели'
  if (op.type === 'stock') {
    label = op.row.model + ' · новый остаток'
    stale = stock.find((s) => s.id === op.row.id)?.available !== op.row.available
  }
  if (op.type === 'condition') {
    stale = current?.working !== op.asset.working || Boolean(current.request_id)
  }
  const titles = {
    stock: 'Изменить остаток',
    model: 'Новая модель',
    add: 'Добавить экземпляр',
    condition: 'Изменить состояние',
  }
  async function submit() {
    switch (op.type) {
      case 'model':
        if (!value.trim()) throw new Failure('Укажите название модели', 400, 'model')
        await api('/inventory/models', { kind, model: value.trim() })
        break
      case 'stock':
        if (!value || !Number.isInteger(Number(value)) || Number(value) < 0) {
          throw new Failure('Укажите целый неотрицательный остаток', 400, 'quantity')
        }
        await api('/inventory/stock/' + op.row.id, { previous: op.row.available, quantity: Number(value) })
        break
      case 'add':
        if (!item) throw new Failure('Выберите модель', 400, 'itemId')
        if (!value.trim()) throw new Failure('Укажите инвентарный номер', 400, 'inventoryNo')
        await api('/inventory/assets', { itemId: Number(item), inventoryNo: value.trim() })
        break
      case 'condition':
        await api('/inventory/assets/' + op.asset.id, { working: !op.asset.working })
    }
    saved('Изменения сохранены')
  }
  return (
    <Modal title={titles[op.type]} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (!stale) run(submit)
        }}
      >
        {op.type === 'model' && <Choice label="Тип" options={kinds} value={kind} onChange={setKind} />}
        {op.type === 'add' && (
          <Field name="itemId" label="Модель" error={error}>
            <Choice id="itemId" label="Модель" value={item} options={equipment} onChange={setItem} />
          </Field>
        )}
        {op.type === 'condition' ? (
          <p>
            {op.asset.inventory_no} · {op.asset.model}
            <br />
            Отметить как {op.asset.working ? 'неисправное' : 'исправное'}?
          </p>
        ) : (
          <Field name="value" label={label}>
            <Input
              id="value"
              required
              type={op.type === 'stock' ? 'number' : 'text'}
              min="0"
              max="2147483647"
              maxLength={op.type === 'model' ? 120 : 80}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
        )}
        {stale && (
          <p className="notice" role="alert">
            Данные изменились. Сохранение отключено.
          </p>
        )}
        {error?.field !== 'itemId' && <Message error={error} />}
        <div className="actions">
          <Button type="button" variant="outline" onClick={close}>
            Назад
          </Button>
          <Button disabled={busy || stale}>Сохранить</Button>
        </div>
      </form>
    </Modal>
  )
}

function condition(a: Asset) {
  if (a.request_id) return a.requested_at ? 'К возврату' : 'На руках'
  if (!a.working) return 'Неисправно'
  if (a.next_booking) return 'Есть бронь'
  return 'Свободно'
}

export function Inventory({
  stock,
  revision,
  open,
  changed,
}: {
  stock: Stock[]
  revision: number
  open: (id: number) => void
  changed: (s: string) => void
}) {
  const [tab, setTab] = useState('device')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [filter, setFilter] = useState('all')
  const [op, setOp] = useState<Operation>()
  const [target, setTarget] = useState<Target>()
  const { data: assets = [], error } = useData<Asset[]>('/inventory', revision)
  const devices = tab === 'device'
  const matches = (s: string) => s.toLowerCase().includes(search.toLowerCase())
  const items = stock.filter((s) => s.kind === 'device' && matches(s.model))
  const list = assets.filter(
    (a) => matches(a.model + ' ' + a.inventory_no) && (filter === 'all' || condition(a) === filter),
  )
  const current = Math.max(0, Math.min(page, Math.floor((list.length - 1) / 20)))
  function buttons(target: Target, action: Operation, disabled = false) {
    return (
      <div className="toolbar justify-end">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={'История ' + target.name}
          onClick={() => setTarget(target)}
        >
          <History />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={'Изменить ' + target.name}
          onClick={() => setOp(action)}
          disabled={disabled}
        >
          <Pencil />
        </Button>
      </div>
    )
  }
  return (
    <div className="stack">
      <div className="toolbar justify-between">
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v)
            setPage(0)
            setSearch('')
          }}
        >
          <TabsList>
            <TabsTrigger value="device">Устройства</TabsTrigger>
            <TabsTrigger value="equipment">Оборудование</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="toolbar">
          <Button variant="outline" onClick={() => setOp({ type: 'model' })}>
            <Plus />
            Новая модель
          </Button>
          {!devices && (
            <Button onClick={() => setOp({ type: 'add' })}>
              <Plus />
              Экземпляр
            </Button>
          )}
        </div>
      </div>
      <div className="toolbar">
        <SearchBox
          placeholder={devices ? 'Поиск по модели' : 'Модель или инвентарный номер'}
          value={search}
          change={(s) => {
            setSearch(s)
            setPage(0)
          }}
        />
        {!devices && (
          <Choice
            label="Состояние"
            value={filter}
            onChange={(s) => {
              setFilter(s)
              setPage(0)
            }}
            options={{
              all: 'Все состояния',
              ...Object.fromEntries(
                ['Свободно', 'На руках', 'Неисправно', 'Есть бронь', 'К возврату'].map((s) => [s, s]),
              ),
            }}
          />
        )}
      </div>
      <Message error={error} />
      <div className="box overflow-x-auto">
        <table>
          <thead>
            <tr>
              {!devices && <th>Инв. номер</th>}
              <th>Модель</th>
              <th>{devices ? 'Остаток' : 'Состояние'}</th>
              {!devices && <th>Выдача / бронь</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {devices
              ? items.map((s) => (
                  <tr key={s.id}>
                    <td>{s.model}</td>
                    <td>{s.available} шт.</td>
                    <td>{buttons({ item: s.id, name: s.model }, { type: 'stock', row: s })}</td>
                  </tr>
                ))
              : list.slice(current * 20, current * 20 + 20).map((a) => (
                  <tr key={a.id}>
                    <td>{a.inventory_no}</td>
                    <td>{a.model}</td>
                    <td>{condition(a)}</td>
                    <td>
                      {a.request_id && (
                        <Button size="sm" variant="link" className="px-0" onClick={() => open(a.request_id!)}>
                          №{a.request_id}
                        </Button>
                      )}
                      {a.next_booking && <p className="sub">С {date(a.next_booking, true)}</p>}
                    </td>
                    <td>
                      {buttons(
                        { item: a.item_id, asset: a.id, name: a.inventory_no },
                        { type: 'condition', asset: a },
                        !!a.request_id,
                      )}
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
        {!(devices ? items : list).length && <Empty>Ничего не найдено</Empty>}
      </div>
      {!devices && <Pager total={list.length} page={current} change={setPage} />}
      {target && <HistoryModal target={target} revision={revision} close={() => setTarget(undefined)} />}
      {op && (
        <EditInventory
          op={op}
          stock={stock}
          assets={assets}
          close={() => setOp(undefined)}
          saved={(msg) => {
            setOp(undefined)
            changed(msg)
          }}
        />
      )}
    </div>
  )
}
