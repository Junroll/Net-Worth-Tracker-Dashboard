/** Pure date-only rules shared by all clients. Calendar recurrences retain the
 * original day after shorter months, including leap day. */
const intervals = {Daily: 1, Weekly: 7, Biweekly: 14}
const months = {Monthly: 1, Quarterly: 3, Semiannually: 6, Annually: 12}
export type Repeat = 'Never' | keyof typeof intervals | keyof typeof months
export interface TaskRecord {
  id: number
  title: string
  date: string
  revision?: number
  priority?: string
  cat?: string
  color?: string
  repeat?: Repeat
  checks?: { name: string; done: boolean }[]
  amount?: number
  action?: string
  notes?: string
  symbol?: string
  account?: string
  other?: string
  paused?: boolean
  done?: boolean
  skipped?: boolean
  template?: boolean
  preset?: string
  hidden?: boolean
  advanced?: boolean
  anchor?: number
}

export function nextDate(date: string, repeat: Repeat, anchor?: number) {
  if (repeat === 'Never') return null
  const next = new Date(date)
  if (Object.hasOwn(intervals, repeat)) {
    next.setUTCDate(next.getUTCDate() + intervals[repeat as keyof typeof intervals])
  } else {
    const day = anchor ?? next.getUTCDate()
    next.setUTCDate(1)
    next.setUTCMonth(next.getUTCMonth() + months[repeat as keyof typeof months])
    const end = new Date(next)
    end.setUTCMonth(end.getUTCMonth() + 1, 0)
    next.setUTCDate(Math.min(day, end.getUTCDate()))
  }
  return next.toISOString().slice(0, 10)
}

export function upcomingPayments<T extends Pick<TaskRecord, 'amount' | 'action' | 'date' | 'paused' | 'done' | 'template'>>(tasks: T[], today: string) {
  const end = new Date(today)
  end.setUTCDate(end.getUTCDate() + 6)
  const last = end.toISOString().slice(0, 10)
  const rows = tasks.filter(t => !t.paused && !t.done && !t.template && t.date >= today && t.date <= last &&
    (t.action === 'Payment' || t.action === 'Withdraw'))
  return {rows, total: rows.reduce((sum, t) => sum + Math.round((t.amount ?? 0) * 100), 0) / 100}
}

export function reviewDue(checked: string | undefined, interval: number | undefined, today: string) {
  return !!checked && !!interval && interval > 0 && Date.parse(today) - Date.parse(checked) >= interval * 86400000
}
