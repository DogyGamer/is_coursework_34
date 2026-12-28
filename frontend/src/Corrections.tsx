import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api } from './api'
import { Choice, Field, Message, normalizeText, useAction } from './shared'
import type { Card } from './types'

type Option = {
  title: string
  effect: string
  assets?: { asset_id: number; inventory_no: string }[]
}

function optionsFor(card: Card) {
  const options: Record<string, Option> = {}
  const reserved = card.bookings.filter((b) => b.state === 'reserved')
  const open = card.loans.filter((l) => !l.returned_at)
  const returning = open.filter((l) => l.requested_at)
  const returned = card.loans.filter((l) => l.returned_at && (!l.closure || l.closure === 'return'))
  const cancelled = card.loans.filter((l) => l.closure === 'void')
  const lost = card.loans.filter((l) => l.closure === 'lost')
  const active = card.status === 'issued' && !card.voided && (card.kind === 'device' || open.length > 0)
  const ended = card.ends && Date.parse(card.ends) <= Date.now()

  if (['pending', 'approved', 'waiting', 'rejected'].includes(card.status)) {
    options.cancel = {
      title: 'Отменить заявку',
      effect: reserved.length ? 'Все брони по заявке будут сняты.' : 'Заявка будет закрыта без выдачи.',
    }
  }
  const canReview = ['approved', 'waiting', 'rejected', 'cancelled'].includes(card.status)
  if (canReview && !ended && !card.retired && !card.blocked) {
    options.review = {
      title: 'Отправить на повторное согласование',
      effect: 'Руководитель получит новую версию. Прежнее решение останется в истории, брони будут сняты.',
    }
  }
  if (reserved.length && !card.issued_at) {
    options.release = {
      title: 'Снять бронь',
      effect: 'Остальные брони сохранятся.',
      assets: reserved,
    }
  }
  if (active && !card.received_at) {
    options.verify = {
      title: 'Подтвердить передачу вручную',
      effect: 'Укажите основание — акт или сообщение сотрудника. Подтверждение запишется от имени администратора.',
    }
  }
  if (active && card.verified && !returning.length) {
    options.undo_verify = {
      title: 'Отменить ручное подтверждение',
      effect: 'Система снова будет ждать ответа сотрудника.',
    }
  }
  if (returning.length) {
    options.withdraw = {
      title: 'Отозвать запрос на возврат',
      effect: 'Экземпляр останется у сотрудника. Запросить возврат можно будет повторно.',
      assets: returning,
    }
  }
  if (open.length) {
    options.return = {
      title: 'Оформить возврат вручную',
      effect: 'Экземпляр уже на складе. Возврат будет оформлен от имени администратора.',
      assets: open,
    }
    options.void = {
      title: 'Отменить ошибочную выдачу',
      effect: 'Этот экземпляр не передавали сотруднику. Он снова будет числиться на складе.',
      assets: open,
    }
    options.lost = {
      title: 'Списать утраченный экземпляр',
      effect: 'Экземпляр будет снят с сотрудника и отправлен в архив. Брони на него будут сняты.',
      assets: open,
    }
  }
  if (returned.length) {
    options.reopen = {
      title: 'Отменить ошибочную приёмку',
      effect: 'Экземпляр снова будет числиться за сотрудником.',
      assets: returned,
    }
  }
  if (cancelled.length) {
    options.restore = {
      title: 'Восстановить выдачу экземпляра',
      effect: 'Номер снова закрепится за сотрудником, если после отмены его не выдали и не забронировали.',
      assets: cancelled,
    }
  }
  if (lost.length) {
    options.undo_loss = {
      title: 'Отменить ошибочное списание',
      effect: 'Экземпляр снова закрепится за сотрудником без прежних броней. Найденную технику можно вернуть на склад из архива.',
      assets: lost,
    }
  }
  if (card.kind === 'device' && card.status === 'issued' && !card.voided) {
    options.restock = {
      title: 'Отменить ошибочную выдачу',
      effect: 'На склад вернётся вся партия · ' + card.quantity + ' шт. · ' + card.source,
    }
  }
  if (card.kind === 'device' && card.voided) {
    options.undo_restock = {
      title: 'Отменить возврат партии на склад',
      effect: 'Склад снова спишет ' + card.quantity + ' шт. Для этого вся партия должна быть в наличии.',
    }
  }
  if (card.problem && card.resolved) {
    options.reconsider = {
      title: 'Открыть спор повторно',
      effect: 'Проблема вернётся в работу. Предыдущее решение останется в истории.',
    }
  }
  const dispute = card.problem && !card.resolved
  options.resolve = {
    title: dispute ? 'Закрыть спор' : 'Добавить запись в историю',
    effect: dispute ? 'Проблема будет отмечена как решённая. Выдача не изменится.' : 'Состояние заявки не изменится.',
  }
  return options
}

export function Corrections({
  card,
  stale,
  close,
  saved,
}: {
  card: Card
  stale: boolean
  close: () => void
  saved: (msg: string, cancelledByUser: boolean) => void
}) {
  const { busy, error, run } = useAction()
  const [action, setAction] = useState('')
  const [asset, setAsset] = useState('')
  const [reason, setReason] = useState('')
  const [numberChecked, setNumberChecked] = useState(false)
  const [complete, setComplete] = useState('')
  const [working, setWorking] = useState('')
  const [lossConfirmed, setLossConfirmed] = useState(false)
  const [options] = useState(() => optionsFor(card))
  const current = options[action]
  const inspect = action === 'return' || action === 'void'
  const ready =
    current && normalizeText(reason) &&
    (!current.assets || asset) &&
    (!inspect || (numberChecked && complete && working)) &&
    (action !== 'lost' || lossConfirmed)

  function chooseAsset(value: string) {
    setAsset(value)
    setNumberChecked(false)
    setComplete('')
    setWorking('')
    setLossConfirmed(false)
  }

  function chooseAction(value: string) {
    setAction(value)
    const assets = options[value]?.assets
    chooseAsset(assets?.length === 1 ? String(assets[0].asset_id) : '')
  }

  async function submit() {
    await api('/requests/' + card.id + '/correction?version=' + card.version, {
      action: action === 'restore' ? 'reopen' : action,
      reason: normalizeText(reason),
      asset: asset ? Number(asset) : undefined,
      ...(inspect && { numberChecked, complete: complete === 'yes', working: working === 'yes' }),
    })
    saved(action === 'resolve' ? 'Запись добавлена в историю' : 'Исправление сохранено', action === 'cancel')
  }

  return (
    <form
      className="stack box p-4 bg-card"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready && !stale) run(submit)
      }}
    >
      <h2>Исправление заявки</h2>
      <Choice
        label="Действие"
        className="w-full"
        options={Object.fromEntries(Object.entries(options).map(([key, opt]) => [key, opt.title]))}
        value={action}
        onChange={chooseAction}
        disabled={busy || stale}
      />
      {current?.assets && (
        <Field name="asset" label="Инвентарный номер">
          <Choice
            id="asset"
            className="w-full"
            label="Инвентарный номер"
            options={Object.fromEntries(current.assets.map((a) => [a.asset_id, a.inventory_no]))}
            value={asset}
            onChange={chooseAsset}
            disabled={busy || stale}
          />
        </Field>
      )}
      {current && <p className="sub">{current.effect}</p>}
      {inspect && asset && (
        <>
          <Label className="cursor-pointer py-1">
            <Checkbox
              checked={numberChecked}
              onCheckedChange={(v) => setNumberChecked(v === true)}
              disabled={busy || stale}
            />
            Инвентарный номер совпадает
          </Label>
          <div className="pair">
            <Choice
              label="Комплектность"
              options={{ yes: 'Всё на месте', no: 'Неполный комплект' }}
              value={complete}
              onChange={setComplete}
              disabled={busy || stale}
            />
            <Choice
              label="Состояние"
              options={{ yes: 'Исправно', no: 'Неисправно' }}
              value={working}
              onChange={setWorking}
              disabled={busy || stale}
            />
          </div>
        </>
      )}
      <Field name="reason" label={action === 'resolve' ? 'Запись в истории' : 'Причина исправления'}>
        <Textarea
          id="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          maxLength={500}
          readOnly={busy || stale}
        />
      </Field>
      {action === 'lost' && asset && (
        <Label className="cursor-pointer py-1">
          <Checkbox
            checked={lossConfirmed}
            onCheckedChange={(v) => setLossConfirmed(v === true)}
            disabled={busy || stale}
          />
          Подтверждаю утрату и списание
        </Label>
      )}
      <Message error={error} />
      <div className="actions">
        <Button type="button" disabled={busy} variant="outline" onClick={close}>Назад</Button>
        <Button disabled={!ready || stale || busy} variant={action === 'lost' ? 'destructive' : 'default'}>
          {action === 'lost' ? 'Списать' : 'Сохранить'}
        </Button>
      </div>
    </form>
  )
}
