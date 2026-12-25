import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api, Failure } from './api'
import { useAction, Choice, Field, Message } from './shared'
import type { Card } from './types'

const actions = {
  approve: { title: 'Согласовать заявку', button: 'Согласовать', done: 'Заявка согласована' },
  reject: { title: 'Отклонить заявку', button: 'Отклонить', done: 'Заявка отклонена' },
  cancel: { title: 'Отменить заявку?', button: 'Отменить заявку', done: 'Заявка отменена' },
  wait: { title: 'Ожидание наличия', button: 'Сохранить', done: 'Отмечено ожидание' },
  book: { title: 'Бронирование', button: 'Забронировать', done: 'Бронь подтверждена' },
  replace: { title: 'Замена брони', button: 'Заменить', done: 'Бронь изменена' },
  give: { title: 'Оформить выдачу', button: 'Выдать', done: 'Выдача оформлена' },
  confirm: { title: 'Подтвердить получение?', button: 'Получил', done: 'Получение подтверждено' },
  problem: { title: 'Есть проблема', button: 'Отправить', done: 'Проблема зарегистрирована' },
  notify: { title: 'Сообщить о возврате?', button: 'Сообщить', done: 'Уведомление отправлено' },
  accept: { title: 'Принять возврат', button: 'Принять', done: 'Возврат принят' },
}
export type Action = { name: keyof typeof actions; asset?: number; number?: string }

type Option = { id: number; inventory_no: string }

function AssetPicker({
  choices,
  selected,
  change,
  limit,
}: {
  choices: Option[]
  selected: Option[]
  change: (a: Option[]) => void
  limit: number
}) {
  const [query, setQuery] = useState('')
  const checked = (id: number) => selected.some((s) => s.id === id)
  const visible = choices.filter((a) => a.inventory_no.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <Label htmlFor="find">Инвентарные номера</Label>
        <span className="sub">
          Выбрано {selected.length} из {limit}
        </span>
      </div>
      <Input
        id="find"
        placeholder="Поиск по номеру"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="box max-h-40 overflow-auto p-2 grid grid-cols-2 gap-1">
        {visible.map((a) => (
          <Label key={a.id} className="hover:bg-muted px-2 py-2 cursor-pointer rounded-md min-w-0">
            <Checkbox
              checked={checked(a.id)}
              disabled={!checked(a.id) && selected.length >= limit}
              onCheckedChange={(v) => change(v ? [...selected, a] : selected.filter((s) => s.id !== a.id))}
            />
            <span className="break-all">{a.inventory_no}</span>
          </Label>
        ))}
        {!visible.length && <span className="col-span-2 text-center sub p-2">Нет доступных экземпляров</span>}
      </div>
      {selected.length > 0 && (
        <p className="sub break-words">{selected.map((a) => a.inventory_no).join(', ')}</p>
      )}
    </div>
  )
}

export function ActionForm({
  card,
  choices,
  action,
  stale,
  close,
  saved,
}: {
  card: Card
  choices: Option[]
  action: Action
  stale: boolean
  close: () => void
  saved: (msg: string) => void
}) {
  const { name, asset, number } = action
  const { error, busy, run } = useAction()
  const [note, setNote] = useState('')
  const [ticket, setTicket] = useState('')
  const [inventoryNo, setNumber] = useState('')
  const [complete, setComplete] = useState('')
  const [working, setWorking] = useState('')
  const [selection, setSelection] = useState<Option[]>([])
  const available = (asset: Option) => choices.some((a) => a.id === asset.id)
  const lost = selection.filter((asset) => !available(asset))
  const [file, setFile] = useState<File>()
  const reserved = card.bookings.filter((b) => b.state === 'reserved')
  let limit = card.quantity
  if (name === 'book') limit -= reserved.length
  if (name === 'replace') limit = 1
  const equipment = card.kind === 'equipment'
  const picking = name === 'book' || name === 'replace' || (name === 'give' && equipment && !card.starts)
  const noteLabel = {
    approve: 'Комментарий (необязательно)',
    reject: 'Причина отказа',
    wait: 'Причина ожидания',
    problem: 'Описание проблемы',
    accept: 'Примечание (необязательно)',
  }
  const { title, button, done } = actions[name]

  async function submit() {
    const path = '/requests/' + card.id + '/'
    const post = (url: string, body: unknown = {}) => api(path + url + '?version=' + card.version, body)
    if (picking && !selection.length) throw new Failure('Выберите инвентарные номера', 400, 'assets')
    if (picking && name === 'give' && selection.length !== limit) {
      throw new Failure('Количество экземпляров по заявке — ' + limit, 400, 'assets')
    }
    if (name === 'reject' && !note.trim()) throw new Failure('Укажите причину отказа', 400, 'comment')
    if (name === 'wait' && !note.trim()) throw new Failure('Укажите причину ожидания', 400, 'reason')
    if (name === 'problem' && !note.trim()) throw new Failure('Опишите проблему', 400, 'problem')
    switch (name) {
      case 'approve':
      case 'reject':
        await post('decision', { approved: name === 'approve', comment: note })
        break
      case 'cancel':
        await post('cancel')
        break
      case 'wait':
        await post('wait', { reason: note })
        break
      case 'book':
      case 'replace':
        await post('book', { assets: selection.map((a) => a.id), replace: asset })
        break
      case 'give': {
        const data = new FormData()
        if (equipment) {
          if (!file?.size) throw new Failure('Приложите непустой акт', 400, 'act')
          if (file.size > 10 * 1024 * 1024)
            throw new Failure('Размер акта не должен превышать 10 МБ', 400, 'act')
          data.append('act', file)
          const ids = card.starts ? reserved.map((b) => b.asset_id) : selection.map((a) => a.id)
          for (const id of ids) data.append('assets', String(id))
        }
        await post('give', data)
        break
      }
      case 'confirm':
        await post('confirm')
        break
      case 'problem':
        await post('confirm', { problem: note, ticket })
        break
      case 'notify':
        await post('return/' + asset)
        break
      case 'accept':
        if (!inventoryNo.trim()) throw new Failure('Сверьте номер на корпусе', 400, 'inventoryNo')
        if (!complete) throw new Failure('Укажите комплектность', 400, 'complete')
        if (!working) throw new Failure('Укажите состояние', 400, 'working')
        await post('accept/' + asset, {
          inventoryNo,
          complete: complete === 'yes',
          working: working === 'yes',
          note,
        })
    }
    saved(done)
  }

  return (
    <form
      className="stack box p-4 bg-card"
      onSubmit={(e) => {
        e.preventDefault()
        if (!stale && !lost.length) run(submit)
      }}
    >
      <h2>
        {title} {number && <span className="font-mono">{number}</span>}
      </h2>
      {picking && <AssetPicker selected={selection} change={setSelection} choices={choices} limit={limit} />}
      {!!lost.length && !stale && (
        <div className="notice" role="alert">
          <p>Больше недоступны · {lost.map((a) => a.inventory_no).join(', ')}</p>
          <Button
            type="button"
            className="mt-2"
            size="sm"
            variant="outline"
            onClick={() => setSelection(selection.filter(available))}
          >
            Снять выбор недоступных
          </Button>
        </div>
      )}
      {name === 'give' && equipment && (
        <>
          {card.starts && <p>{reserved.map((b) => b.inventory_no).join(', ')}</p>}
          <Field label="Акт · PDF, JPEG или PNG до 10 МБ" name="act" error={error}>
            <Input
              id="act"
              type="file"
              accept=".jpg,.jpeg,.pdf,.png"
              required
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </Field>
        </>
      )}
      {name === 'accept' && (
        <>
          <Field name="inventoryNo" label="Номер на корпусе" error={error}>
            <Input
              required
              id="inventoryNo"
              maxLength={80}
              value={inventoryNo}
              onChange={(e) => setNumber(e.target.value)}
            />
          </Field>
          <div className="pair">
            <div className="grid gap-1">
              <Choice
                label="Комплектность"
                options={{ yes: 'Всё на месте', no: 'Неполный комплект' }}
                value={complete}
                onChange={setComplete}
              />
              {error?.field === 'complete' && <Message error={error} />}
            </div>
            <div className="grid gap-1">
              <Choice
                label="Состояние"
                options={{ yes: 'Исправно', no: 'Неисправно' }}
                value={working}
                onChange={setWorking}
              />
              {error?.field === 'working' && <Message error={error} />}
            </div>
          </div>
        </>
      )}
      {name in noteLabel && (
        <Field label={noteLabel[name as keyof typeof noteLabel]} name="note">
          <Textarea
            id="note"
            maxLength={2000}
            required={['reject', 'wait', 'problem'].includes(name)}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      )}
      {name === 'problem' && (
        <Field name="ticket" label="Номер обращения (необязательно)" error={error}>
          <Input id="ticket" maxLength={100} value={ticket} onChange={(e) => setTicket(e.target.value)} />
        </Field>
      )}
      {error && !['inventoryNo', 'complete', 'working', 'ticket', 'act'].includes(error.field) && (
        <Message error={error} />
      )}
      <div className="actions">
        <Button type="button" disabled={busy} variant="outline" onClick={close}>
          Назад
        </Button>
        <Button disabled={busy || stale || !!lost.length}>{button}</Button>
      </div>
    </form>
  )
}
