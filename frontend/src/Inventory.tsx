import { useState } from 'react'
import { AssetGroup, byModel, condition, states } from './AssetGroup'
import { History, Pencil, Plus, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useData } from './api'
import { Choice, date, Empty, Message, Modal, normalizeText, Pager, Person, SearchBox } from './shared'
import { InventoryForm, type Operation } from './InventoryForm'
import type { Asset, Stock, User } from './types'

type Log = {
  id: number
  actor: string
  actor_login: string
  happened_at: string
  previous: string | null
  quantity: string
  working: boolean
  relation_name: string
  action: string
  request_id: number | null
  returned: boolean
  problem: boolean
  note: string | null
  complete: boolean
  archive_reason: string | null
  restored: boolean
  incomplete: boolean
  was_incomplete: boolean
}
type Target = { item: number; asset?: number; name: string }
type Draft = Operation & { officeId: number; officeName: string }

function historyTitle(h: Log) {
  switch (h.relation_name) {
    case 'cp_stock':
      return (h.previous === null ? '' : h.previous + ' → ') + h.quantity + ' шт.'
    case 'cp_booking':
      return h.action === 'INSERT' ? 'Забронировано' : 'Бронь снята'
    case 'cp_label':
    case 'cp_correction':
      return 'Исправление'
    case 'cp_loan':
      if (h.action === 'INSERT') return 'Выдано'
      if (!h.returned) return 'Запрошен возврат'
      return (
        'Возврат · ' +
        (h.working ? 'исправно' : 'неисправно') +
        ' · ' +
        (h.complete ? 'всё на месте' : 'неполный комплект')
      )
    case 'cp_receipt':
      return h.problem ? 'Проблема при получении' : 'Получение подтверждено'
    default:
      if (h.archive_reason) return 'Списание · ' + h.archive_reason
      if (h.restored) return h.working ? 'Восстановлено из архива · исправно' : 'Восстановлено из архива · в ремонт'
      if (h.incomplete) return 'Неполный комплект'
      if (h.was_incomplete) return 'Комплект восстановлен'
      if (h.action === 'INSERT') return 'Поставлено на учёт'
      return h.working ? 'Ремонт завершён' : 'Неисправно'
  }
}

function HistoryModal({
  target,
  office,
  revision,
  close,
}: {
  target: Target
  office: number
  revision: number
  close: () => void
}) {
  const path =
    '/inventory/history/' +
    target.item +
    '?officeId=' +
    office +
    (target.asset ? '&asset=' + target.asset : '')
  const { data, error } = useData<Log[]>(path, revision)
  return (
    <Modal title={'История · ' + target.name} close={close}>
      <Message error={error} />
      {!data?.length && !error && <Empty>{data ? 'Изменений нет' : 'Загрузка…'}</Empty>}
      {data?.map((h) => (
        <div key={h.id} className="border-t pt-3">
          <p className="whitespace-pre-wrap wrap-anywhere">
            {historyTitle(h)}
            {h.request_id && ' · №' + h.request_id}
          </p>
          {h.note && <p className="text-muted-foreground wrap-anywhere">{h.note}</p>}
          <p className="sub">
            <Person name={h.actor} login={h.actor_login} plain /> · {date(h.happened_at, true)}
          </p>
        </div>
      ))}
    </Modal>
  )
}

export function Inventory({
  user,
  stock,
  revision,
  open,
  changed,
}: {
  user: User
  stock: Stock[]
  revision: number
  open: (id: number) => void
  changed: (s: string) => void
}) {
  const [selected, setOffice] = useState<number>()
  const [op, setOp] = useState<Draft>()
  const { data: locations, error: officeError } = useData<{ id: number; name: string }[]>(
    '/inventory/offices',
    revision,
  )
  const office = op?.officeId ?? selected ?? locations?.find((o) => o.id === user.officeId)?.id ?? locations?.[0]?.id
  const offices = Object.fromEntries((locations ?? []).map((o) => [o.id, o.name]))
  const [tab, setTab] = useState('equipment')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [filter, setFilter] = useState('all')
  const [target, setTarget] = useState<Target>()
  const devices = tab === 'device'
  const archived = tab === 'archive'
  const path = '/inventory?officeId=' + office + '&archived=' + archived
  const { data: loaded, error } = useData<Asset[]>(
    devices || !office || !offices[office] ? null : path,
    revision,
  )
  const assets = loaded ?? []
  if (!office) return officeError ? <Message error={officeError} /> : <Empty>Загрузка…</Empty>
  if (!offices[office] && !op)
    return (
      <div className="notice">
        Доступ к складу изменился.{' '}
        <Button
          variant="link"
          onClick={() => {
            setTarget(undefined)
            setOffice(undefined)
          }}
        >
          Выбрать другой офис
        </Button>
      </div>
    )
  // При смене руководителя список складов может измениться прямо во время ввода.
  const edit = (operation: Operation) => setOp({ ...operation, officeId: office, officeName: offices[office] })
  const term = normalizeText(search).toLowerCase()
  const matches = (s: string) => s.toLowerCase().includes(term)
  const exact = term && assets.find((a) => a.inventory_no.toLowerCase() === term)
  const local = stock.filter((s) => s.office_id === office)
  const items = local.filter((s) => s.kind === 'device' && s.registered && matches(s.model))
  const list = assets.filter(
    (a) =>
      (exact ? exact === a : matches(a.model + ' ' + a.inventory_no + ' ' + (a.archive_reason ?? ''))) &&
      (filter === 'all' || (filter === 'Есть бронь' ? !!a.next_booking : condition(a) === filter)),
  )
  const groups = byModel(list)
  const total = devices ? items.length : groups.length
  const current = Math.max(0, Math.min(page, Math.floor((total - 1) / 20)))
  const start = current * 20
  function selectTab(value: string) {
    setTab(value)
    setPage(0)
    setSearch('')
    setFilter('all')
  }
  function history(t: Target) {
    return (
      <Button
        variant="ghost"
        size="icon-sm"
        title="История"
        aria-label={'История ' + t.name}
        onClick={() => setTarget(t)}
      >
        <History />
      </Button>
    )
  }
  function saved(message: string, query?: string) {
    if (op) setOffice(op.officeId)
    if (query) {
      if (op?.type === 'label') selectTab(tab)
      else selectTab(op?.type === 'device' ? 'device' : 'equipment')
      setSearch(normalizeText(query))
    }
    setOp(undefined)
    changed(message)
  }
  return (
    <>
      <div className="toolbar justify-between">
        <div className="toolbar gap-4">
          <h1>Склад</h1>
          {(locations?.length ?? 0) > 1 ? (
            <Choice
              label="Офис склада"
              disabled={!!op}
              value={String(office)}
              options={offices}
              onChange={(id) => {
                setOffice(Number(id))
                selectTab(tab)
              }}
              className="max-w-64"
            />
          ) : (
            <span className="text-muted-foreground wrap-anywhere">{offices[office]}</span>
          )}
        </div>
        {!archived && (
          <Button onClick={() => edit({ type: devices ? 'device' : 'equipment' })}>
            <Plus />
            {devices ? 'Добавить устройство' : 'Добавить оборудование'}
          </Button>
        )}
      </div>
      <div className="stack">
        <Tabs value={tab} onValueChange={selectTab}>
          <TabsList className="max-w-full">
            <TabsTrigger value="equipment">Оборудование</TabsTrigger>
            <TabsTrigger value="device">Устройства</TabsTrigger>
            <TabsTrigger value="archive">Архив</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="toolbar">
          <SearchBox
            placeholder={devices ? 'Поиск по модели' : 'Модель или инвентарный номер'}
            value={search}
            change={(s) => {
              setSearch(s)
              setPage(0)
            }}
          />
          {!devices && !archived && (
            <Choice
              label="Состояние"
              value={filter}
              onChange={(s) => {
                setFilter(s)
                setPage(0)
              }}
              options={{ all: 'Все состояния', ...Object.fromEntries(states.map((s) => [s, s])) }}
            />
          )}
        </div>
        <Message error={error ?? officeError} />
        {devices ? (
          <div className="box overflow-x-auto">
            <table className="compact-list">
              <thead>
                <tr>
                  <th>Модель</th>
                  <th>Остаток</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.slice(start, start + 20).map((s) => (
                  <tr key={s.id}>
                    <td className="wrap-anywhere">{s.model}</td>
                    <td data-label="Остаток">{s.available} шт.</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        {history({ item: s.id, name: s.model })}
                        {user.admin && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Исправить название модели"
                            aria-label={'Исправить название ' + s.model}
                            onClick={() => edit({ type: 'label', item: s.id, original: s.model })}
                          >
                            <Tag />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={'Изменить ' + s.model}
                          title="Изменить остаток"
                          onClick={() => edit({ type: 'stock', row: s })}
                        >
                          <Pencil />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!total && !error && (
              <Empty>{term ? 'Устройства не найдены' : 'В этом офисе пока нет устройств'}</Empty>
            )}
          </div>
        ) : (
          <>
            {groups.slice(start, start + 20).map((group) => (
              <AssetGroup
                key={[office, tab, filter, search, group[0].item_id].join('/')}
                assets={group}
                admin={user.admin}
                expanded={
                  !!search.trim() && (groups.length === 1 || group.some((a) => matches(a.inventory_no)))
                }
                open={user.admin || (user.keeper && user.officeId === office) ? open : undefined}
                edit={edit}
                history={(a) => setTarget({ item: a.item_id, asset: a.id, name: a.inventory_no })}
              />
            ))}
            {!total && !error && (
              <Empty>
                {!loaded
                  ? 'Загрузка…'
                  : archived && !search
                    ? 'В архиве пока нет оборудования'
                    : 'Ничего не найдено'}
              </Empty>
            )}
            {!!total && (
              <p className="sub">
                Моделей — {total} · Экземпляров — {list.length}
              </p>
            )}
          </>
        )}
        {(devices || total > 20) && <Pager total={total} page={current} change={setPage} />}
        {target && (
          <HistoryModal
            target={target}
            office={office}
            revision={revision}
            close={() => setTarget(undefined)}
          />
        )}
        {op && (
          <InventoryForm
            op={op}
            officeId={op.officeId}
            office={offices[op.officeId] ?? op.officeName}
            accessLost={!offices[op.officeId]}
            assets={assets}
            stock={local}
            revision={revision}
            close={() => setOp(undefined)}
            saved={saved}
          />
        )}
      </div>
    </>
  )
}
