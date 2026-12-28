import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api, Failure } from './api'
import { useAction, Choice, Field, Message, normalizeText } from './shared'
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
  notify: { title: 'Запросить возврат', button: 'Отправить', done: 'Возврат запрошен' },
  accept: { title: 'Приём возврата', button: 'Принять возврат', done: 'Возврат принят' },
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
  const term = normalizeText(query).toLowerCase()
  const visible = choices.filter((a) => a.inventory_no.toLowerCase().includes(term))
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
  office,
  choices,
  action,
  stale,
  close,
  saved,
}: {
  card: Card
  office: string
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
  const [numberChecked, setNumberChecked] = useState(false)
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
  const notes: Partial<Record<Action['name'], { field: string; label: string }>> = {
    approve: { field: 'comment', label: 'Комментарий (необязательно)' },
    reject: { field: 'comment', label: 'Причина отказа' },
    wait: { field: 'reason', label: 'Причина ожидания' },
    problem: { field: 'problem', label: 'Описание проблемы' },
    accept: { field: 'note', label: 'Примечание (необязательно)' },
  }
  const noteInput = notes[name]
  const noteError = noteInput && error?.field === noteInput.field
  const fields: string[] = []
  if (name === 'give' && equipment) fields.push('act')
  if (name === 'accept') fields.push('numberChecked', 'complete', 'working')
  if (name === 'problem') fields.push('ticket')
  const pickerError = picking && error?.field === 'assets'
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
          // На большую партию отправляем один список номеров и один акт.
          data.append('assets', ids.join(','))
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
        if (!numberChecked) throw new Failure('Подтвердите совпадение инвентарного номера', 400, 'numberChecked')
        if (!complete) throw new Failure('Укажите комплектность', 400, 'complete')
        if (!working) throw new Failure('Укажите состояние', 400, 'working')
        await post('accept/' + asset, {
          numberChecked,
          complete: complete === 'yes',
          working: working === 'yes',
          note,
        })
    }
    saved(done)
  }

  return (
    <form
      noValidate
      className="stack box p-4 bg-card"
      onSubmit={(e) => {
        e.preventDefault()
        if (!stale && !lost.length) run(submit)
      }}
    >
      <h2>
        {title} {number && <span className="font-mono">{number}</span>}
      </h2>
      {['give', 'book', 'replace'].includes(name) && (
        <p className="sub">Офис выдачи · {office}</p>
      )}
      {picking && <AssetPicker selected={selection} change={setSelection} choices={choices} limit={limit} />}
      {pickerError && <Message error={error} />}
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
          <Label className="cursor-pointer py-1">
            <Checkbox
              checked={numberChecked}
              onCheckedChange={(checked) => setNumberChecked(checked === true)}
            />
            Инвентарный номер совпадает
          </Label>
          {error?.field === 'numberChecked' && <Message error={error} />}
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
      {noteInput && (
        <Field label={noteInput.label} name="note">
          <Textarea
            id="note"
            maxLength={2000}
            required={['reject', 'wait', 'problem'].includes(name)}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {noteError && <Message error={error} />}
        </Field>
      )}
      {name === 'problem' && (
        <Field name="ticket" label="Номер обращения (необязательно)" error={error}>
          <Input id="ticket" maxLength={100} value={ticket} onChange={(e) => setTicket(e.target.value)} />
        </Field>
      )}
      {error && !pickerError && !noteError && !fields.includes(error.field) && <Message error={error} />}
      <div className="actions">
        <Button type="button" disabled={busy} variant="outline" onClick={close}>
          Назад
        </Button>
        <Button disabled={busy || stale || !!lost.length || (name === 'accept' && !numberChecked)}>{button}</Button>
      </div>
    </form>
  )
}
