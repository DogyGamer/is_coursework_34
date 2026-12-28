import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, Failure, useData } from './api'
import { Choice, Field, Message, Modal, normalizeText, useAction } from './shared'
import type { Asset, Item, Stock } from './types'

export type Operation =
  | { type: 'label'; item: number; original: string; assetId?: number }
  | { type: 'device' | 'equipment'; item?: number }
  | { type: 'stock'; row: Stock }
  | { type: 'condition' | 'archive' | 'restore'; asset: Asset }

const title = {
  label: 'Исправить название модели',
  device: 'Добавить устройство',
  equipment: 'Добавить оборудование',
  stock: 'Изменить остаток',
  condition: 'Изменить состояние',
  archive: 'Списать оборудование',
  restore: 'Восстановить из архива',
}

export function InventoryForm({
  op,
  officeId,
  office,
  accessLost,
  assets,
  stock,
  revision,
  close,
  saved,
}: {
  op: Operation
  officeId: number
  office: string
  accessLost: boolean
  assets: Asset[]
  stock: Stock[]
  revision: number
  close: () => void
  saved: (message: string, search?: string) => void
}) {
  const unregistered = stock.filter((s) => s.kind === 'device' && !s.registered)
  const [mode, setMode] = useState(op.type === 'device' && !unregistered.length ? 'new' : 'existing')
  const [label, setLabel] = useState(op.type === 'label' ? op.original : '')
  const [item, setItem] = useState(op.type === 'equipment' && op.item ? String(op.item) : '')
  const [model, setModel] = useState('')
  const [numbers, setNumbers] = useState('')
  const [reason, setReason] = useState('')
  const [restoreState, setRestoreState] = useState('')
  const [value, setValue] = useState(op.type === 'stock' ? String(op.row.available) : '')
  const { busy, run, error } = useAction()
  const { data: models = [], error: readError } = useData<(Item & { retired: boolean })[]>(
    op.type === 'equipment' ? '/inventory/models' : null,
    revision,
  )
  const options =
    op.type === 'device'
      ? Object.fromEntries(unregistered.map((s) => [s.id, s.model]))
      : Object.fromEntries(models.map((m) => [m.id, m.model + (m.retired ? ' · в архиве' : '')]))
  const asset = 'asset' in op ? op.asset : undefined
  const current = assets.find((a) => a.id === asset?.id)
  const adding = op.type === 'equipment' || op.type === 'device'
  const existing = adding && mode === 'existing'
  const archiving = op.type === 'archive'
  const fields: string[] = []
  if (op.type === 'label') fields.push('label', 'reason')
  if (adding) fields.push(existing ? 'itemId' : 'model')
  if (archiving) fields.push('reason')
  if (op.type === 'restore') fields.push('working')
  if (op.type === 'equipment') fields.push('inventoryNo')
  if (op.type === 'stock' || op.type === 'device') fields.push('quantity')
  let stale = false
  if (asset) {
    stale =
      current?.version !== asset.version ||
      current.request_id !== asset.request_id ||
      current.reservations !== asset.reservations ||
      (archiving && current.last !== asset.last)
  }
  if (op.type === 'stock') {
    const row = stock.find((s) => s.id === op.row.id)
    stale =
      op.row.office_id !== officeId ||
      !row?.registered ||
      row.available !== op.row.available ||
      row.model !== op.row.model
  }
  if (op.type === 'device' && existing && item) stale = !options[item]
  if (op.type === 'label') {
    if (op.assetId) {
      const row = assets.find((a) => a.id === op.assetId)
      stale = !row || row.inventory_no !== op.original || !!row.request_id || !!row.reservations
    } else {
      const row = assets.find((a) => a.item_id === op.item) ?? stock.find((s) => s.id === op.item)
      stale = row?.model !== op.original
    }
  }
  const blocked = !!asset?.request_id
  const canSave = !accessLost && !stale && !blocked && !busy && (op.type !== 'restore' || !!restoreState)
  const path = '/inventory/assets/' + asset?.id
  const query = '?officeId=' + officeId
  const repair = op.type === 'condition' && !op.asset.working
  const button = repair
    ? 'Вернуть в работу'
    : archiving
      ? 'Списать'
      : op.type === 'restore'
        ? 'Восстановить'
        : adding
          ? 'Добавить'
          : 'Сохранить'

  async function submit() {
    if (existing && !item) throw new Failure('Выберите модель', 400, 'itemId')
    if (adding && !existing && !model.trim()) throw new Failure('Укажите модель', 400, 'model')
    const quantity = Number(value)
    if (
      (op.type === 'stock' || op.type === 'device') &&
      (!value || !Number.isInteger(quantity) || quantity < 0)
    ) {
      throw new Failure('Укажите целый неотрицательный остаток', 400, 'quantity')
    }
    if (quantity > 2147483647)
      throw new Failure('Остаток не может превышать 2 147 483 647', 400, 'quantity')
    switch (op.type) {
      case 'label': {
        const next = normalizeText(label)
        if (!next || next === op.original) throw new Failure('Укажите новое значение', 400, 'label')
        if (!reason.trim()) throw new Failure('Укажите причину исправления', 400, 'reason')
        await api('/inventory/models/' + op.item + '/label', {
          assetId: op.assetId,
          original: op.original,
          label: next,
          reason,
        })
        saved(op.assetId ? 'Инвентарный номер исправлен' : 'Название модели исправлено', next)
        return
      }
      case 'equipment': {
        const rows = numbers
          .split(/[\r\n\u2028\u2029]/)
          .map(normalizeText)
          .filter(Boolean)
        if (!rows.length || rows.length > 100)
          throw new Failure('Укажите от 1 до 100 номеров', 400, 'inventoryNo')
        if (rows.some((n) => n.length > 80))
          throw new Failure('Не более 80 символов в номере', 400, 'inventoryNo')
        if (rows.some((n) => /[\t\p{Cf}]/u.test(n)))
          throw new Failure('Уберите невидимые символы. Каждый номер вводите с новой строки', 400, 'inventoryNo')
        if (new Set(rows.map((n) => n.toLowerCase())).size !== rows.length)
          throw new Failure('Номер повторяется', 400, 'inventoryNo')
        await api('/inventory/assets' + query, {
          itemId: existing ? Number(item) : null,
          model: existing ? null : model,
          inventoryNo: rows.join('\n'),
        })
        saved(
          'Добавлено экземпляров — ' + rows.length,
          rows.length === 1
            ? rows[0]
            : existing
              ? models.find((m) => m.id === Number(item))?.model
              : model.trim(),
        )
        return
      }
      case 'device': {
        if (existing) {
          await api('/inventory/stock' + query, { itemId: Number(item), quantity })
          saved('Устройство добавлено', options[item])
          return
        }
        const name = normalizeText(model)
        const duplicate = stock.find((s) => s.kind === 'device' && s.model.toLowerCase() === name.toLowerCase())
        if (duplicate) {
          const message = duplicate.registered
            ? 'Модель уже есть в этом офисе. Измените остаток в строке устройства.'
            : 'Такая модель уже есть. Выберите её на вкладке «Из списка».'
          throw new Failure(message, 400, 'model')
        }
        await api('/inventory/models' + query, { kind: 'device', model: name, quantity })
        saved('Устройство добавлено', name)
        return
      }
      case 'stock':
        await api('/inventory/stock/' + op.row.id + query, { previous: op.row.available, quantity })
        break
      case 'condition':
        await api(path + query, { working: !op.asset.working, version: op.asset.version })
        break
      case 'archive':
        if (!reason.trim()) throw new Failure('Укажите причину списания', 400, 'reason')
        await api(path + '/archive' + query, {
          version: op.asset.version,
          reservations: op.asset.reservations,
          last: op.asset.last,
          reason,
        })
        saved('Экземпляр в архиве')
        return
      case 'restore': {
        const working = restoreState === 'working'
        await api(path + '/restore' + query + '&version=' + op.asset.version, { working })
        saved(working ? 'Экземпляр возвращён в работу' : 'Экземпляр отправлен в ремонт', op.asset.inventory_no)
        return
      }
    }
    saved('Изменения сохранены')
  }

  const renumber = op.type === 'label' && !!op.assetId
  const heading = renumber ? 'Исправить инвентарный номер' : repair ? (op.asset.incomplete ? 'Доукомплектовать' : 'Завершить ремонт') : title[op.type]
  return (
    <Modal title={heading} close={() => !busy && close()}>
      <p className="sub wrap-anywhere">{op.type === 'label' && !renumber ? 'Все офисы' : 'Офис · ' + office}</p>
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (canSave) run(submit)
        }}
      >
        {op.type === 'label' && (
          <>
            <p className="wrap-anywhere">{op.original}</p>
            <Field label={renumber ? 'Новый инвентарный номер' : 'Новое название'} name="label" error={error}>
              <Input
                id="label"
                maxLength={renumber ? 80 : 120}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </Field>
            <Field label="Причина исправления" name="reason" error={error}>
              <Textarea
                id="reason"
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </>
        )}
        {adding && (
          <>
            <Tabs value={mode} onValueChange={setMode}>
              <TabsList>
                <TabsTrigger value="existing" disabled={busy || (op.type === 'device' && !unregistered.length)}>
                  Из списка
                </TabsTrigger>
                <TabsTrigger value="new" disabled={busy}>Новая модель</TabsTrigger>
              </TabsList>
            </Tabs>
            <Message error={readError} />
          </>
        )}
        {adding &&
          (existing ? (
            <Field name="itemId" label="Модель" error={error}>
              <Choice
                id="itemId"
                label="Выберите модель"
                options={options}
                value={item}
                onChange={setItem}
                disabled={busy}
                className="w-full min-w-0"
              />
            </Field>
          ) : (
            <Field name="model" label="Название модели" error={error}>
              <Input
                id="model"
                required
                maxLength={120}
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </Field>
          ))}
        {op.type === 'equipment' && (
          <Field name="inventoryNo" label="Инвентарные номера" error={error}>
            <Textarea
              id="inventoryNo"
              required
              autoCapitalize="none"
              className="min-h-24 max-h-56"
              placeholder="По одному номеру в строке"
              value={numbers}
              onChange={(e) => setNumbers(e.target.value)}
            />
          </Field>
        )}
        {op.type === 'stock' && (
          <p className="wrap-anywhere">{op.row.model} · сейчас {op.row.available} шт.</p>
        )}
        {(op.type === 'stock' || op.type === 'device') && (
          <Field
            name="quantity"
            label={op.type === 'stock' ? 'Новый остаток' : 'Количество'}
            error={error}
          >
            <Input
              id="quantity"
              required
              type="number"
              min="0"
              max="2147483647"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Field>
        )}
        {asset && (
          <div className="stack gap-2 wrap-anywhere">
            <p className="font-medium">
              {asset.model} · {asset.inventory_no}
            </p>
            {blocked ? (
              <p className="notice">До возврата по заявке №{asset.request_id} изменения недоступны.</p>
            ) : (
              <>
                {op.type === 'condition' && (
                  <>
                    <p>
                      {repair
                        ? 'Подтвердить исправность и полный комплект? Экземпляр снова станет доступен для выдачи.'
                        : 'Отметить как неисправное?'}
                    </p>
                    {asset.working && asset.reservations && (
                      <p className="sub">Действующие брони сохранятся. До ремонта потребуется замена.</p>
                    )}
                  </>
                )}
                {archiving && (
                  <>
                    {asset.reservations && (
                      <p className="notice">
                        {asset.reservations.includes(',')
                          ? 'Брони по заявкам №' + asset.reservations.split(',').join(', №') + ' будут сняты.'
                          : 'Бронь по заявке №' + asset.reservations + ' будет снята.'}{' '}
                        Потребуется замена.
                      </p>
                    )}
                    {asset.last && (
                      <p className="notice">
                        Это последний экземпляр модели во всех офисах. Модель исчезнет из каталога,
                        согласованные заявки перейдут в ожидание.
                      </p>
                    )}
                    <Field label="Причина списания" name="reason" error={error}>
                      <Textarea
                        id="reason"
                        required
                        maxLength={500}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </Field>
                  </>
                )}
                {op.type === 'restore' && (
                  <>
                    <p className="sub">{asset.archive_reason}</p>
                    <Field label="Состояние после проверки" name="working" error={error}>
                      <Choice
                        id="working"
                        label="Выберите состояние"
                        options={{ working: 'Исправно', repair: 'В ремонт' }}
                        value={restoreState}
                        onChange={setRestoreState}
                        disabled={busy}
                        className="w-full"
                      />
                    </Field>
                    <p className="sub">Старые брони не восстановятся.</p>
                  </>
                )}
              </>
            )}
          </div>
        )}
        {accessLost ? (
          <p className="notice" role="alert">
            У вас больше нет доступа к складу «{office}». Черновик можно скопировать.
          </p>
        ) : stale && (
          <p className="notice" role="alert">
            {op.type === 'device'
              ? 'Эта модель уже добавлена в офис. Выберите другую модель.'
              : 'Данные изменились. Откройте форму заново.'}
          </p>
        )}
        {error && !fields.includes(error.field) && <Message error={error} />}
        <div className="actions">
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            Назад
          </Button>
          <Button disabled={!canSave}>{button}</Button>
        </div>
      </form>
    </Modal>
  )
}
