import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  Copy,
  Download,
  History,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { useData } from './api'
import { ActionForm, type Action } from './ActionForm'
import { Corrections } from './Corrections'
import { date, Message, period, Person, statuses, StatusTag } from './shared'
import type { Activity, Card, Loan, User } from './types'

function eventTitle(h: Activity) {
  switch (h.relation_name) {
    case 'cp_correction':
      return h.inventory_no ? 'Исправление · ' + h.inventory_no : 'Исправление'
    case 'cp_decision':
      return (h.approved ? 'Согласовано' : 'Отказано') + ' · версия ' + h.revision
    case 'cp_booking':
      return (h.action === 'INSERT' ? 'Бронь' : 'Бронь снята') + ' · ' + h.inventory_no
    case 'cp_loan':
      return (
        (h.action === 'INSERT' ? 'Выдано' : h.returned ? 'Возвращено' : 'Запрошен возврат') +
        ' · ' +
        h.inventory_no
      )
    case 'cp_receipt':
      return h.note ? 'Проблема при получении' : 'Получение подтверждено'
    case 'cp_issue':
      return 'Зарегистрирована выдача'
    default:
      return h.status === 'pending'
        ? 'Версия ' + h.revision + ' · ' + h.model + ' × ' + h.quantity
        : statuses[h.status]
  }
}

function Timeline({ history }: { history: Activity[] }) {
  return (
    <details className="section">
      <summary className="toolbar cursor-pointer font-medium">
        <History size={16} />
        История заявки
        <ChevronDown size={16} />
      </summary>
      <ol className="ml-2 mt-4 border-l">
        {history
          .filter(
            (h) => h.relation_name !== 'cp_request' || !['approved', 'rejected', 'issued'].includes(h.status),
          )
          .map((h) => (
            <li key={h.id} className="relative pl-5 pb-4">
              <span className="absolute -left-1 top-1.5 size-2 rounded-full bg-muted-foreground" />
              <p>{eventTitle(h)}</p>
              {h.note && (h.status !== 'cancelled' || h.relation_name === 'cp_correction') && (
                <p className="break-words whitespace-pre-wrap text-muted-foreground">{h.note}</p>
              )}
              <span className="sub">
                <Person name={h.actor} login={h.actor_login} /> · {date(h.happened_at, true)}
              </span>
            </li>
          ))}
      </ol>
    </details>
  )
}

function receiptStatus(c: Card) {
  if (c.voided) return 'Выдача отменена'
  if (c.problem) return c.resolved ? 'Проблема решена' : 'Сообщили о проблеме'
  if (c.verified) return 'Получение подтверждено администратором'
  if (c.received_at) return 'Подтверждено'
  if (c.kind === 'equipment' && !c.on_loan) {
    return c.lost ? 'Закрыто без подтверждения' : 'Возвращено без подтверждения'
  }
  return 'Ожидает подтверждения'
}

function Details({ card: c }: { card: Card }) {
  const decision = c.history.find(
    (h) => h.relation_name === 'cp_decision' && Number(h.revision) === c.revision,
  )
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 [&_dt]:text-muted-foreground [&_dd]:min-w-0 [&_dd]:break-words">
        <dt>Сотрудник</dt>
        <dd>
          <Person name={c.employee} login={c.employee_login} />
          <p className="sub">Место работы · {c.office}</p>
          {c.blocked && <p className="sub">Учётная запись заблокирована</p>}
        </dd>
        <dt>Срок</dt>
        <dd>{period(c)}</dd>
        <dt>Причина</dt>
        <dd className="whitespace-pre-wrap">{c.reason}</dd>
        <dt>{decision ? 'Решение' : 'Согласует'}</dt>
        <dd>
          {c.manager_id === c.employee_id ? 'Сам заявитель' : <Person name={c.manager} login={c.manager_login} />}
        </dd>
        {c.reserved && c.assigned_name && !c.expired && (
          <>
            <dt>Контакт по брони</dt>
            <dd>
              <Person name={c.assigned_name} login={c.assigned_login} />
              {c.deputy_login && (
                <p className="sub">
                  Заместитель — <Person name={c.deputy_name} login={c.deputy_login} />
                </p>
              )}
            </dd>
          </>
        )}
        {decision?.note && (
          <>
            <dt>{decision.approved ? 'Комментарий' : 'Отказ'}</dt>
            <dd>{decision.note}</dd>
          </>
        )}
        {c.wait_reason && (
          <>
            <dt>Ожидание</dt>
            <dd>{c.wait_reason}</dd>
          </>
        )}
        {c.issued_at && (
          <>
            <dt>{c.voided ? 'Оформил' : 'Выдал'}</dt>
            <dd>
              <Person name={c.keeper} login={c.keeper_login} /> · {c.source}
              <p className="sub">{date(c.issued_at, true)}</p>
            </dd>
            <dt>Получение</dt>
            <dd>
              {receiptStatus(c)}
              {c.received_at && !c.voided && <p className="sub">{date(c.received_at, true)}</p>}
            </dd>
          </>
        )}
      </dl>
      {c.retired && !c.expired && ['pending', 'approved', 'waiting'].includes(c.status) && (
        <p className="notice">
          Все экземпляры этой модели в архиве. Можно дождаться поступления, выбрать другую модель или отменить
          заявку.
        </p>
      )}
      {c.problem && (
        <div className="notice">
          <p className="mb-1 font-medium">
            {c.resolved ? 'Проблема решена' : 'Проблема при получении'} {c.ticket && '· ' + c.ticket}
          </p>
          {c.problem}
        </div>
      )}
      {c.act && (
        <Button variant="outline" className="self-start" asChild>
          <a href={'/api/requests/' + c.id + '/act'} download>
            <Download />
            Скачать акт
          </a>
        </Button>
      )}
    </>
  )
}

function ClosedLoan({ loan }: { loan: Loan }) {
  const title = {
    lost: 'Списано как утраченное',
    void: 'Выдача отменена',
    return: 'Возврат оформлен вручную',
  }
  return (
    <div className="sub">
      <p>
        {loan.closure ? title[loan.closure] + ' · ' : 'Принял '}
        <Person name={loan.accepted_by} login={loan.accepted_login} /> · {date(loan.returned_at, true)}
      </p>
      {loan.closure !== 'lost' && (
        <p>
          {loan.working ? 'Исправно' : 'Неисправно'} · {loan.complete ? 'Всё на месте' : 'Неполный комплект'}
        </p>
      )}
      {loan.note}
    </div>
  )
}

function CardActions({
  card: c,
  user,
  readOnly,
  act,
  edit,
}: {
  card: Card
  user: User
  readOnly: boolean
  act: (s: Action) => void
  edit: () => void
}) {
  const own = !readOnly && c.employee_id === user.id
  const canIssue = !readOnly && c.can_issue
  const ready = !c.expired && ['approved', 'waiting'].includes(c.status)
  const reserved = c.bookings.filter((b) => b.state === 'reserved')
  const blocked = reserved.some((b) => !b.working || b.busy)
  const available = c.device_available ?? c.choices?.length ?? 0
  const shortage = !c.starts && available < c.quantity
  const canGive = c.in_period && !shortage && (!c.starts || (!blocked && reserved.length === c.quantity))
  return (
    <>
      {own && !['issued', 'cancelled'].includes(c.status) && (
        <div className="toolbar">
          <Button variant="outline" onClick={edit}>
            <Pencil />
            Изменить
          </Button>
          <Button variant="ghost" onClick={() => act({ name: 'cancel' })}>
            Отменить заявку
          </Button>
        </div>
      )}
      {!readOnly && user.id === c.manager_id && c.status === 'pending' && !c.expired && (
        <div className="toolbar">
          {!c.retired && !c.blocked && <Button onClick={() => act({ name: 'approve' })}>Согласовать</Button>}
          <Button variant="outline" onClick={() => act({ name: 'reject' })}>
            Отклонить
          </Button>
        </div>
      )}
      {ready && !!reserved.length && (
        <div className="section">
          <h2>
            Бронь · {reserved.length} из {c.quantity}
          </h2>
          {reserved.map((b) => (
            <div key={b.asset_id} className="toolbar justify-between">
              <div>
                <p>
                  {b.inventory_no} · {b.office}
                </p>
                {(!b.working || b.busy) && <p className="sub">{b.busy ? 'Ещё не вернули' : 'Неисправно'}</p>}
              </div>
              {canIssue && user.officeId === b.office_id && available > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => act({ name: 'replace', asset: b.asset_id, number: b.inventory_no })}
                >
                  <ArrowLeftRight />
                  Заменить
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {canIssue && ready && (
        <div className="toolbar">
          {c.starts && reserved.length < c.quantity && available === 0 && (
            <p className="sub">В этом офисе нет свободных экземпляров на выбранный срок.</p>
          )}
          {c.starts && reserved.length < c.quantity && available > 0 && (
            <Button onClick={() => act({ name: 'book' })}>Забронировать</Button>
          )}
          {c.kind === 'device' && (
            <p className="sub w-full">
              {user.office} · в наличии {available} шт.{shortage && ' Нужно ' + c.quantity + ' шт.'}
            </p>
          )}
          {shortage && c.kind === 'equipment' && (
            <p className="sub">Для бессрочной выдачи в этом офисе доступно {available} из {c.quantity} шт.</p>
          )}
          {canGive && <Button onClick={() => act({ name: 'give' })}>Выдать</Button>}
          {!reserved.length && (
            <Button variant="outline" onClick={() => act({ name: 'wait' })}>
              Ожидание наличия
            </Button>
          )}
        </div>
      )}
      {own && c.status === 'issued' && !c.voided && !c.received_at && (c.kind === 'device' || c.on_loan) && (
        <div className="toolbar">
          <Button onClick={() => act({ name: 'confirm' })}>Получил</Button>
          <Button variant="outline" onClick={() => act({ name: 'problem' })}>
            Есть проблема
          </Button>
        </div>
      )}
      {c.loans.length > 0 && (
        <div className="section">
          <h2>Оборудование</h2>
          {c.loans.map((l) => (
            <div key={l.asset_id} className="box p-3 flex items-center justify-between flex-wrap gap-2">
              <div className="min-w-0 break-words">
                <p className="font-medium">{l.inventory_no}</p>
                {l.returned_at ? (
                  <ClosedLoan loan={l} />
                ) : c.received_at ? (
                  <p className="sub">
                    {l.requested_at ? 'Запрошен возврат' : c.in_period ? 'На руках' : 'Срок возврата прошёл'}
                  </p>
                ) : null}
              </div>
              {!readOnly && c.received_at && !l.returned_at && (
                <div className="toolbar">
                  {own && !l.requested_at && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => act({ name: 'notify', asset: l.asset_id, number: l.inventory_no })}
                    >
                      <RotateCcw />
                      Запросить возврат
                    </Button>
                  )}
                  {l.requested_at && user.keeper && user.officeId === c.source_id && (
                    <Button
                      size="sm"
                      onClick={() => act({ name: 'accept', asset: l.asset_id, number: l.inventory_no })}
                    >
                      Принять возврат
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

// В истории один и тот же номер может встречаться повторно после замены.
function reservationChanged(before: Card, after: Card) {
  const active = after.bookings.filter((b) => b.state === 'reserved')
  for (const old of before.bookings) {
    if (old.state !== 'reserved') continue
    const current = active.find((b) => b.asset_id === old.asset_id)
    if (!current || current.working !== old.working || current.busy !== old.busy) return true
  }
  return false
}

export function RequestCard({
  id,
  user,
  readOnly,
  revision,
  edit,
  close,
  changed,
}: {
  id: number
  user: User
  readOnly: boolean
  revision: number
  edit: (c: Card) => void
  close: () => void
  changed: (msg: string) => void
}) {
  const { data: latest, error } = useData<Card>('/requests/' + id, revision)
  const [snapshot, setSnapshot] = useState<Card>()
  const [action, setAction] = useState<Action | { name: 'correction' }>()
  const [savedVersion, setSavedVersion] = useState<number>()
  const [copied, setCopied] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const form = useRef<HTMLDivElement>(null)
  const expired = error?.status === 410 || latest?.expired
  const missing = error?.status === 404 || error?.status === 410
  const cancelled = latest?.status === 'cancelled' && snapshot && snapshot.status !== 'cancelled'
  const correcting = action?.name === 'correction'
  const canChangeExpired = action?.name === 'cancel' || (correcting && snapshot?.expired)
  const inventoryChanged =
    action &&
    ['book', 'replace', 'give', 'correction'].includes(action.name) &&
    snapshot &&
    latest &&
    (reservationChanged(snapshot, latest) ||
      (action.name === 'give' && latest.device_available !== null && latest.device_available < latest.quantity))
  let warning = ''
  if (expired && (missing || (action && !canChangeExpired))) warning = 'Срок заявки истёк'
  else if (missing) warning = 'Заявка больше не в вашей очереди'
  else if (cancelled) warning = 'Заявка отменена'
  else if (
    action &&
    snapshot &&
    latest &&
    (snapshot.assigned_id !== latest.assigned_id ||
      (['approve', 'reject'].includes(action.name) && snapshot.manager_id !== latest.manager_id) ||
      snapshot.blocked !== latest.blocked ||
      snapshot.can_issue !== latest.can_issue)
  )
    warning = 'Назначения или доступность изменились'
  else if (inventoryChanged || (correcting && snapshot && latest && snapshot.retired !== latest.retired))
    warning = 'Наличие изменилось'
  else if (action && snapshot && latest && snapshot.version !== latest.version) warning = 'Заявка изменилась'
  const stale = Boolean(warning)
  useEffect(() => {
    if (latest && !action && !cancelled) setSnapshot(latest)
  }, [latest, action, cancelled])
  useEffect(() => {
    if (action) form.current?.scrollIntoView({ block: 'nearest' })
  }, [action])
  const card = snapshot || latest
  function saved(msg: string, cancelledByUser = false) {
    // До получения новой версии нельзя снова выдать или заменить прежнюю бронь.
    setSavedVersion(card?.version)
    setAction(undefined)
    changed(msg)
    if (cancelledByUser) close()
  }
  async function copy() {
    if (!panel.current) return
    const values = Array.from(panel.current.querySelectorAll('textarea,input')).map(
      (el) => (el as HTMLInputElement).value,
    )
    const text = ['Заявка №' + id, panel.current.innerText, ...values].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      window.prompt('Скопируйте текст карточки', text)
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <SheetContent
        aria-describedby={undefined}
        className="w-full sm:max-w-[540px] gap-0"
        onInteractOutside={(e) => {
          if (action || stale) e.preventDefault()
        }}
      >
        <SheetHeader className="px-6 py-5 border-b">
          <SheetTitle>Заявка №{id}</SheetTitle>
          {card && (
            <div className="toolbar justify-between">
              <p className="sub">{date(card.created_at, true)} · версия {card.revision}</p>
              {!readOnly && user.admin && !action && !stale && card.version !== savedVersion && (
                <div className="toolbar">
                  {user.id !== card.employee_id && !card.blocked && !['issued','cancelled'].includes(card.status) && (
                    <Button size="sm" variant="outline" onClick={() => edit(card)}>
                      <Pencil />
                      Изменить заявку
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setAction({ name: 'correction' })}>
                    <SlidersHorizontal />
                    Исправить
                  </Button>
                </div>
              )}
            </div>
          )}
          {stale && card && (
            <div className="notice mt-2" role="alert">
              <p className="toolbar font-medium">
                <TriangleAlert size={16} />
                {warning}
              </p>
              <p className="sub mt-1">Сохранение отключено. Данные можно скопировать.</p>
              <div className="toolbar mt-2">
                <Button variant="outline" size="sm" onClick={copy}>
                  <Copy />
                  {copied ? 'Скопировано' : 'Скопировать'}
                </Button>
                {!missing && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setAction(undefined)
                      setSnapshot(latest)
                    }}
                  >
                    Обновить
                  </Button>
                )}
              </div>
            </div>
          )}
        </SheetHeader>
        <div className="flex-1 min-h-0 overflow-y-auto p-6 stack gap-5 wrap-anywhere" ref={panel}>
          {(!missing || !card) && <Message error={error} />}
          {card && (
            <>
              <div className="toolbar justify-between">
                <h2 className="text-xl min-w-0">
                  {card.model} <span className="text-muted-foreground">× {card.quantity}</span>
                </h2>
                <StatusTag status={card.voided ? 'voided' : expired ? 'expired' : card.status} />
              </div>
              <Details card={card} />
              {action ? (
                <div ref={form}>
                  {action.name === 'correction' ? (
                    user.admin && (
                      <Corrections card={card} stale={stale} close={() => setAction(undefined)} saved={saved} />
                    )
                  ) : (
                    <ActionForm
                      card={card}
                      office={user.office}
                      choices={(stale ? card : latest)?.choices || []}
                      action={action}
                      stale={stale}
                      close={() => setAction(undefined)}
                      saved={(msg) => saved(msg, action.name === 'cancel')}
                    />
                  )}
                </div>
              ) : (
                !stale &&
                card.version !== savedVersion && (
                  <CardActions card={card} user={user} readOnly={readOnly} act={setAction} edit={() => edit(card)} />
                )
              )}
              <Timeline history={card.history} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
