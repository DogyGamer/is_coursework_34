import type { ReactNode } from 'react'
import { useState } from 'react'
import {
  Box,
  Cable,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  Cpu,
  Hourglass,
  Laptop,
  Monitor,
  Search,
  Undo2,
  X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Failure } from './api'
import type { Period, Row, Status } from './types'

export const statuses = {
  pending: 'На согласовании',
  approved: 'Согласована',
  waiting: 'Ожидает наличия',
  issued: 'Выдана',
  rejected: 'Отклонена',
  cancelled: 'Отменена',
  expired: 'Срок истёк',
}
export const kinds = { device: 'Устройство', equipment: 'Оборудование' }
export function date(value: string | null, full = false) {
  if (!value) return '—'
  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: 'short',
    year: full ? 'numeric' : undefined,
    hour: '2-digit',
    minute: '2-digit',
  })
}
export function local(iso: string) {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function period(row: Row) {
  if (row.starts) return date(row.starts, true) + ' – ' + date(row.ends, true)
  return row.kind === 'equipment' ? 'Бессрочно' : 'Без возврата'
}
export function StatusTag({ status }: { status: Status | 'expired' }) {
  const Icon = {
    pending: Clock,
    approved: CircleCheck,
    waiting: Hourglass,
    issued: Box,
    rejected: CircleX,
    cancelled: Undo2,
    expired: Clock,
  }[status]
  return (
    <Badge
      variant={status === 'approved' ? 'default' : status === 'issued' ? 'secondary' : 'outline'}
      className="gap-1.5 px-2 py-1 font-normal"
    >
      <Icon />
      {statuses[status]}
    </Badge>
  )
}
function iconFor(model: string) {
  if (/thinkpad|ноутбук/i.test(model)) return Laptop
  if (/dell|монитор/i.test(model)) return Monitor
  if (/nucleo|плата/i.test(model)) return Cpu
  if (/usb/i.test(model)) return Cable
  return Box
}

export function ModelIcon({ model }: { model: string }) {
  const Icon = iconFor(model)
  return (
    <span className="cell-icon">
      <Icon size={18} strokeWidth={1.6} />
    </span>
  )
}

export function Choice({
  label,
  id,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  id?: string
  value: string
  options: Record<string, string>
  onChange: (s: string) => void
  className?: string
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label={label} className={className}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([v, name]) => (
          <SelectItem key={v} value={v}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
export function Field({
  name,
  label,
  children,
  error,
}: {
  name: string
  label: string
  children: ReactNode
  error?: Failure
}) {
  return (
    <div className="grid gap-2 min-w-0">
      <Label htmlFor={name}>{label}</Label>
      {children}
      {error?.field === name && (
        <p className="warn" role="alert">
          {error.message}
        </p>
      )}
    </div>
  )
}
export function checkPeriod(dates: Period) {
  const starts = new Date(dates.starts)
  const ends = new Date(dates.ends)
  if (Number.isNaN(starts.getTime())) throw new Failure('Укажите начало периода', 400, 'starts')
  if (Number.isNaN(ends.getTime())) throw new Failure('Укажите окончание периода', 400, 'ends')
  if (ends <= starts) throw new Failure('Окончание должно быть позже начала', 400, 'ends')
  if (ends <= new Date()) throw new Failure('Указанный период уже закончился', 400, 'ends')
}

export function Dates({
  dates,
  change,
  error,
}: {
  dates: Period
  change: (d: Period) => void
  error?: Failure
}) {
  return (
    <div className="pair">
      {(['starts', 'ends'] as const).map((key) => (
        <Field key={key} name={key} label={key === 'starts' ? 'Начало' : 'Окончание'} error={error}>
          <Input
            type="datetime-local"
            min="0001-01-01T00:00"
            max="9999-12-31T23:59"
            id={key}
            required
            value={dates[key]}
            onChange={(e) => change({ ...dates, [key]: e.target.value })}
          />
        </Field>
      ))}
    </div>
  )
}
export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[94dvh] overflow-y-auto"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Failure>()
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (e) {
      setError(e instanceof Failure ? e : new Failure('Не удалось сохранить изменения'))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
export function Message({ error }: { error?: Failure }) {
  return error ? (
    <p className="warn" role="alert">
      {error.message}
    </p>
  ) : null
}
export function SearchBox({
  value,
  change,
  placeholder,
}: {
  value: string
  change: (s: string) => void
  placeholder: string
}) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <Search className="absolute left-3 top-2.5 text-muted-foreground" size={16} />
      <Input
        type="search"
        className="pl-9 pr-8 [&::-webkit-search-cancel-button]:hidden"
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      {value && (
        <button className="absolute right-2 top-2 p-0.5" aria-label="Очистить" onClick={() => change('')}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}
export function Pager({ page, total, change }: { page: number; total: number; change: (p: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 text-muted-foreground text-xs">
      <span>Всего {total}</span>
      {total > 20 && (
        <div className="toolbar">
          <span>
            {page * 20 + 1}–{Math.min(total, page * 20 + 20)} из {total}
          </span>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="Назад"
            disabled={!page}
            onClick={() => change(page - 1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label="Далее"
            disabled={page * 20 + 20 >= total}
            onClick={() => change(page + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  )
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 p-12 text-muted-foreground">
      <CircleDashed />
      {children}
    </div>
  )
}
