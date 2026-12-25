export type User = {
  id: number
  login: string
  name: string
  officeId: number
  office: string
  managerId: number | null
  managerName: string | null
  keeper: boolean
  manager: boolean
}
export type Scope = 'mine' | 'loans' | 'team' | 'desk' | 'issued'
export type Page = Scope | 'catalog' | 'inventory' | 'dashboard'
export type Item = { id: number; kind: 'device' | 'equipment'; model: string }
export type Stock = Item & { office_id: number; office: string; available: number }
export type Asset = {
  id: number
  item_id: number
  model: string
  inventory_no: string
  working: boolean
  request_id: number | null
  requested_at: string | null
  next_booking: string | null
}
export type Status = 'pending' | 'approved' | 'waiting' | 'issued' | 'rejected' | 'cancelled'
export type Row = {
  id: number
  employee_id: number
  employee: string
  office: string
  item_id: number
  model: string
  kind: Item['kind']
  quantity: number
  reason: string
  revision: number
  status: Status
  expired: boolean
  in_period: boolean
  wait_reason: string | null
  created_at: string
  starts: string | null
  ends: string | null
  issued_at: string | null
  source: string | null
  received_at: string | null
  problem_reported: boolean
  returning: boolean
  on_loan: boolean
  reserved: boolean
}
export type Booking = {
  asset_id: number
  inventory_no: string
  state: 'reserved' | 'released' | 'issued' | 'expired'
  working: boolean
  busy: boolean
  office_id: number
  office: string
  booked_at: string
}
export type Loan = {
  asset_id: number
  inventory_no: string
  requested_at: string | null
  returned_at: string | null
  complete: boolean
  working: boolean
  note: string | null
  accepted_by: string | null
}
export type Activity = {
  id: number
  actor: string
  happened_at: string
  relation_name: string
  action: string
  status: Status
  revision: string
  quantity: string
  model: string
  inventory_no: string
  note: string | null
  approved: boolean
  returned: boolean
}
export type Card = Row & {
  manager_id: number
  manager: string
  version: number
  keeper: string
  source_id: number
  act: boolean
  problem: string | null
  ticket: string | null
  history: Activity[]
  bookings: Booking[]
  loans: Loan[]
  choices?: { id: number; inventory_no: string }[]
}
export type Period = { starts: string; ends: string }
export type Draft = { itemId?: number; dates?: Period; original?: Card }
