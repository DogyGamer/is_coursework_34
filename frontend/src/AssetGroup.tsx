import { useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  History,
  Pencil,
  Plus,
  Tag,
  Wrench,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { date, ModelIcon, Pager, Person } from './shared'
import type { Operation } from './InventoryForm'
import type { Asset } from './types'

export const states = ['Свободно', 'Ждём ответа', 'На руках', 'К возврату', 'Есть бронь', 'Некомплект', 'Неисправно']

export function condition(a: Asset) {
  if (a.request_id && !a.received_at) return 'Ждём ответа'
  if (a.request_id) return a.requested_at ? 'К возврату' : 'На руках'
  if (a.incomplete) return 'Некомплект'
  if (!a.working) return 'Неисправно'
  if (a.next_booking) return 'Есть бронь'
  return 'Свободно'
}

const order = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })

export function byModel(assets: Asset[]) {
  const groups = new Map<number, Asset[]>()
  for (const asset of assets) {
    const group = groups.get(asset.item_id)
    if (group) group.push(asset)
    else groups.set(asset.item_id, [asset])
  }
  return Array.from(groups.values()).sort((a, b) => order.compare(a[0].model, b[0].model))
}

export function AssetGroup({
  assets,
  admin,
  expanded,
  open,
  edit,
  history,
}: {
  assets: Asset[]
  admin: boolean
  expanded: boolean
  open?: (id: number) => void
  edit: (op: Operation) => void
  history: (a: Asset) => void
}) {
  const [unfolded, setUnfolded] = useState(expanded)
  const [page, setPage] = useState(0)
  const { model, item_id, archived_at } = assets[0]
  const current = Math.min(page, Math.floor((assets.length - 1) / 20))
  const rows = unfolded
    ? [...assets]
        .sort((a, b) => order.compare(a.inventory_no, b.inventory_no))
        .slice(current * 20, current * 20 + 20)
    : []
  const counts = new Map<string, number>()
  for (const a of assets) {
    const state = condition(a)
    counts.set(state, (counts.get(state) ?? 0) + 1)
  }

  return (
    <section className="box overflow-hidden">
      <button
        className="w-full flex flex-wrap items-center p-4 gap-x-6 gap-y-3 text-left hover:bg-muted/30"
        aria-label={'Экземпляры ' + model}
        aria-expanded={unfolded}
        onClick={() => setUnfolded(!unfolded)}
      >
        <span className="flex items-center gap-3 grow basis-56 min-w-0">
          {unfolded ? (
            <ChevronDown size={16} className="shrink-0" />
          ) : (
            <ChevronRight size={16} className="shrink-0" />
          )}
          <ModelIcon model={model} />
          <span className="font-medium wrap-anywhere">{model}</span>
        </span>
        <span
          className={
            'grid text-center tabular-nums gap-y-2 ' +
            (archived_at ? 'min-w-20' : 'w-full grid-cols-4 md:grid-cols-8 md:max-w-[46rem]')
          }
        >
          <span className="font-medium">
            <span className="sub block font-normal">{archived_at ? 'Списано' : 'Всего'}</span>
            {assets.length}
          </span>
          {!archived_at &&
            states.map((state) => (
              <span className={counts.has(state) ? '' : 'text-muted-foreground'} key={state}>
                <span className="sub block">{state}</span>
                {counts.get(state) ?? 0}
              </span>
            ))}
        </span>
      </button>
      {unfolded && (
        <div className="border-t bg-card/30">
          {(admin || assets.length > 20 || !archived_at) && (
            <div className="flex flex-wrap gap-3 items-center border-b px-4 py-3">
              {!archived_at && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => edit({ type: 'equipment', item: item_id })}
                >
                  <Plus /> Добавить экземпляры
                </Button>
              )}
              {admin && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => edit({ type: 'label', item: item_id, original: model })}
                >
                  <Tag /> Исправить название модели
                </Button>
              )}
              {assets.length > 20 && (
                <div className="grow">
                  <Pager page={current} total={assets.length} change={setPage} />
                </div>
              )}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="compact-list">
              <thead>
                <tr>
                  <th>Инв. номер</th>
                  <th>{archived_at ? 'Дата списания' : 'Состояние'}</th>
                  <th>{archived_at ? 'Причина' : 'Выдача / бронь'}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="font-mono min-w-32 wrap-anywhere">{a.inventory_no}</td>
                    <td data-label={archived_at ? 'Дата списания' : 'Состояние'}>
                      {archived_at ? date(a.archived_at, true) : condition(a)}
                    </td>
                    <td
                      data-label={archived_at ? 'Причина' : 'Выдача / бронь'}
                      className="min-w-36 wrap-anywhere"
                    >
                      {archived_at ? (
                        a.archive_reason
                      ) : (
                        <div>
                          {a.request_id && (
                            <div className="toolbar">
                              {open ? (
                                <button
                                  className="underline underline-offset-4"
                                  onClick={() => open(a.request_id!)}
                                >
                                  №{a.request_id}
                                </button>
                              ) : (
                                <span>№{a.request_id}</span>
                              )}
                              {a.holder && <Person name={a.holder} login={a.holder_login} />}
                            </div>
                          )}
                          {a.next_booking && <p className="sub">Бронь с {date(a.next_booking, true)}</p>}
                          {!a.request_id && !a.next_booking && '—'}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title="История"
                          aria-label={'История ' + a.inventory_no}
                          onClick={() => history(a)}
                        >
                          <History />
                        </Button>
                        {admin && !a.request_id && !a.reservations && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Исправить инвентарный номер"
                            aria-label={'Исправить номер ' + a.inventory_no}
                            onClick={() =>
                              edit({ type: 'label', item: item_id, assetId: a.id, original: a.inventory_no })
                            }
                          >
                            <Tag />
                          </Button>
                        )}
                        {archived_at ? (
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label={'Восстановить из архива ' + a.inventory_no}
                            onClick={() => edit({ type: 'restore', asset: a })}
                          >
                            <ArchiveRestore />
                            Восстановить
                          </Button>
                        ) : !a.request_id && (
                          <>
                            <Button
                              variant="ghost"
                              size={a.working ? 'icon-sm' : 'sm'}
                              aria-label={(a.working ? 'Изменить ' : a.incomplete ? 'Доукомплектовать ' : 'Ремонт ') + a.inventory_no}
                              title={a.working ? 'Изменить состояние' : a.incomplete ? 'Доукомплектовать' : 'Завершить ремонт'}
                              onClick={() => edit({ type: 'condition', asset: a })}
                            >
                              {a.working ? (
                                <Pencil />
                              ) : (
                                <>
                                  <Wrench />
                                  {a.incomplete ? 'Доукомплектовать' : 'Ремонт'}
                                </>
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Списать в архив"
                              aria-label={'Списать ' + a.inventory_no}
                              onClick={() => edit({ type: 'archive', asset: a })}
                            >
                              <Archive />
                              Списать
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
