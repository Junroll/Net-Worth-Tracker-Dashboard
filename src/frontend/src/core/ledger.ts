export interface Account {
  id: number
  key: string
  name: string
  type: string
  currency?: string
  bank?: string
  closed?: string
  include: boolean
  start: string
  opening: number
  stocks: Record<string, [number, number]>
  visible: boolean
  marks: LedgerEntry[]
  checked?: string
  remind?: number
  customLabel?: string
  apy?: number
  buckets?: { items: { key: number; name: string; closed?: boolean }[] }
  history: LedgerEntry[]
}

export interface LedgerEntry {
  type: string
  date: string
  daysAgo: number
  received?: number
  other?: number
  amount: number
  symbol?: string
  internal?: boolean
  price: number
  units: number
}

type Position = { s: string; units: number; basis: number; last?: number }
type PriceLookup = (ticker: string, daysAgo: number, fallback?: number) => number

export const earnedTypes = ['Paycheck', 'Freelance / Contract', 'Business income', 'Rental income', 'Gift', 'Other income']
export const inflows = ['Deposit', ...earnedTypes, 'Interest', 'Dividend']
export const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100
export const qty = (value: number) => +value.toFixed(10)

/** Replay transactions in posted order, with a caller-supplied price snapshot. */
export function valueAccount(account: Account, days: number, accountAge: number, priceAt: PriceLookup) {
  const positions = new Map<string, Position>()
  let funds = 0
  let realized = 0
  if (days <= accountAge) {
    funds = account.opening
    for (const [s, [units, price]] of Object.entries(account.stocks)) {
      positions.set(s, { s, units, basis: units * price })
    }
    for (const e of account.history) {
      if (e.daysAgo < days) break
      const movement = ['Buy', 'Payment'].includes(e.type) ? -e.amount : e.amount
      if (e.other === account.id) {
        funds += e.type === 'Transfer' ? e.received ?? movement : movement
      } else if (e.symbol) {
        if (e.internal) funds += movement
        const h: Position = positions.get(e.symbol) ?? { s: e.symbol, units: 0, basis: 0 }
        h.last = e.price
        if (e.type === 'Buy') {
          h.units = qty(h.units + e.units)
          h.basis += e.units * e.price
        } else {
          const cost = h.units ? (e.units / h.units) * h.basis : 0
          realized += e.amount - cost
          h.units = qty(h.units - e.units)
          h.basis = h.units ? h.basis - cost : 0
        }
        positions.set(e.symbol, h)
      } else if (e.type === 'Valuation') {
        funds = e.amount
      } else {
        const credit = inflows.includes(e.type) || ['Statement', 'Charge', 'Borrow'].includes(e.type)
        funds += credit ? e.amount : -e.amount
      }
      funds = round(funds)
    }
  }
  const rows = [...positions.values()]
    .filter((h) => h.units > 0)
    .map((h) => {
      const price = priceAt(h.s, days, h.last)
      const value = round(h.units * price)
      return { ...h, price, value, gain: round(value - h.basis) }
    })
  return { funds, rows, realized, value: round(funds + rows.reduce((v, h) => v + h.value, 0)) }
}
