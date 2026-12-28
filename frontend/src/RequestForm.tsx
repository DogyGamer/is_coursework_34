import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { api, Failure, useData } from './api'
import {
  checkPeriod,
  defaultPeriod,
  useAction,
  Choice,
  Dates,
  Field,
  kinds,
  local,
  Message,
  Modal,
  Person,
} from './shared'
import { models } from './Catalog'
import type { Card, Draft, Stock, User } from './types'

// randomUUID доступен на localhost и HTTPS. В локальной сети есть getRandomValues.
function formToken() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export function RequestForm({
  draft,
  user,
  stock,
  stockError,
  revision,
  close,
  saved,
}: {
  draft: Draft
  user: User
  stock: Stock[]
  stockError?: Failure
  revision: number
  close: () => void
  saved: (id: number) => void
}) {
  const old = draft.original
  const correcting = user.admin && old && old.employee_id !== user.id
  const [note, setNote] = useState('')
  const [token] = useState(formToken)
  const [itemId, setItem] = useState(String(old?.item_id || draft.itemId || ''))
  const [quantity, setQuantity] = useState(String(old?.quantity || 1))
  const [reason, setReason] = useState(old?.reason || '')
  const [temporary, setTemporary] = useState(Boolean(old?.starts || draft.dates))
  const [dates, setDates] = useState(() => {
    if (draft.dates) return draft.dates
    if (old?.starts && old.ends) return { starts: local(old.starts), ends: local(old.ends) }
    return defaultPeriod()
  })
  const { data: current, error: readError } = useData<Card>(old ? '/requests/' + old.id : null, revision)
  const stale = (current && current.version !== old?.version) || readError?.status === 404
  const { busy, run, error, clearError } = useAction()
  const item = stock.find((s) => s.id === Number(itemId))
  const withDates = temporary && item?.kind === 'equipment'
  const samePeriod =
    old?.starts && old.ends
      ? withDates && dates.starts === local(old.starts) && dates.ends === local(old.ends)
      : !withDates
  const unchanged =
    old &&
    old.item_id === item?.id &&
    old.quantity === Number(quantity) &&
    old.reason === reason.trim() &&
    samePeriod
  const fields = ['itemId', 'quantity', 'reason', 'starts', 'ends']
  if (correcting) fields.push('note')
  const options = Object.fromEntries(models(stock).map((s) => [s.id, s.model + ' · ' + kinds[s.kind]]))

  function clearDateError() {
    if (error?.field === 'starts' || error?.field === 'ends') clearError()
  }

  async function submit() {
    if (!item) throw new Failure('Выберите позицию', 400, 'itemId')
    if (!Number.isInteger(Number(quantity)) || Number(quantity) < 1) {
      throw new Failure('Укажите целое количество больше нуля', 400, 'quantity')
    }
    if (Number(quantity) > 2147483647)
      throw new Failure('Количество не может превышать 2 147 483 647', 400, 'quantity')
    if (withDates) checkPeriod(dates)
    if (!reason.trim()) throw new Failure('Укажите причину', 400, 'reason')
    const form = {
      itemId: item.id,
      quantity: Number(quantity),
      reason: reason.trim(),
      token,
      starts: withDates ? new Date(dates.starts).toISOString() : null,
      ends: withDates ? new Date(dates.ends).toISOString() : null,
    }
    if (old && samePeriod) {
      form.starts = old.starts
      form.ends = old.ends
    }
    if (old) {
      if (correcting) {
        if (!note.trim()) throw new Failure('Укажите причину исправления', 400, 'note')
        await api('/requests/' + old.id + '/revise?version=' + old.version, { request: form, note })
      } else {
        await api('/requests/' + old.id + '/edit?version=' + old.version, form)
      }
      saved(old.id)
    } else {
      const result = await api<{ id: number }>('/requests', form)
      saved(result.id)
    }
  }

  return (
    <Modal
      title={old ? 'Изменить заявку №' + old.id : 'Новая заявка'}
      close={() => {
        if (!busy) close()
      }}
    >
      {correcting && (
        <div className="text-sm space-y-1">
          <Person name={old.employee} login={old.employee_login} />
          <p className="sub">Изменения отправятся на повторное согласование. Брони будут сняты.</p>
        </div>
      )}
      {!correcting && (user.managerId === null ? (
        <p className="sub">Вы согласуете заявку сами</p>
      ) : (
        <p className="text-sm">
          <span className="text-muted-foreground mr-2">Согласует</span>
          <Person name={user.managerName} login={user.managerLogin} />
        </p>
      ))}
      <Message error={stockError} />
      {readError?.status !== 404 && <Message error={readError} />}
      {!!itemId && !item && !stockError && (
        <p className="notice" role="alert">
          Модель убрана из каталога. Выберите другую позицию.
        </p>
      )}
      {stale && (
        <div role="alert" className="notice">
          Заявка {current?.status === 'cancelled' ? 'отменена' : 'изменилась'}. Черновик остался на экране.
        </div>
      )}
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!stale && !unchanged) run(submit)
        }}
      >
        <Field name="itemId" label="Позиция" error={error}>
          <Choice
            id="itemId"
            label="Выберите позицию"
            options={options}
            value={item ? itemId : ''}
            onChange={setItem}
            className="w-full"
          />
        </Field>
        <Field name="quantity" label="Количество" error={error}>
          <Input
            type="number"
            id="quantity"
            min="1"
            max="2147483647"
            required
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
        {item?.kind === 'equipment' && (
          <Label className="py-1">
            <Checkbox
              checked={temporary}
              onCheckedChange={(v) => {
                clearDateError()
                setTemporary(v === true)
              }}
            />
            На время
          </Label>
        )}
        {withDates && (
          <Dates
            dates={dates}
            error={error}
            change={(period) => {
              clearDateError()
              setDates(period)
            }}
          />
        )}
        <Field name="reason" label="Причина" error={error}>
          <Textarea
            id="reason"
            className="min-h-24 max-h-56"
            maxLength={2000}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {correcting && (
          <Field name="note" label="Причина исправления" error={error}>
            <Textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} required maxLength={500} />
          </Field>
        )}
        {error && !fields.includes(error.field) && <Message error={error} />}
        <div className="actions">
          <Button type="button" disabled={busy} variant="outline" onClick={close}>
            Закрыть
          </Button>
          <Button disabled={busy || stale || unchanged || (!!itemId && !item)}>
            {old ? 'Отправить заново' : 'На согласование'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
