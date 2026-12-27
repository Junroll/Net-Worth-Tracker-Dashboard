import { currencyOf, exchange } from './fx'
import { display, currencyText } from './preferences'
import { regionalDate, numberLocale } from '../core/preferences'
import type { Account, LedgerEntry } from './ledger'
type Transaction = LedgerEntry & {
  id: number
  key: string
  statement?: string
  note?: string
  source?: string
  recurring?: boolean
  orbitId?: string
  canClassify?: boolean
}
type Snapshot = {
  historyCache?: {
    balances?: Record<string,Record<string,number>>
    totals?: Record<string,[number,number,number]>
    updating?: boolean
    missing?: string
    last?: string
    next?: string
    discrepancies?: number
  }
  events: Transaction[]
  quotes: Record<string, number>
  prices: Record<string, [number, number][]>
  latest: string | null
  refreshed?: Record<string, Record<string, number>>
  simulatedRefresh?: boolean
  quoteVersion: string
  goals: { id: number; revision: number; pending?: Promise<unknown> }[]
  orbits?: import('./orbits').Orbit[]
  tasks: import('./tasks').TaskRecord[]
  windows?: Record<string, { start: number; end: number; prices: Record<string, [number, number][]> }>
  constellations: {
    revision: number
    graph: {
      paths?: unknown[]
      nodes?: unknown[]
      archived?: [number, number[]][]
      mode?: string
      free?: Record<string, unknown>
    }
  }
}
import { earnedTypes, inflows, round, qty, valueAccount } from './ledger.ts'
let TODAY = new Date().toISOString().slice(0, 10)
const day = 86400000,
  ago = (d: number) => new Date(Date.parse(TODAY) - d * day).toISOString().slice(0, 10),
  age = (s: string) => Math.round((Date.parse(TODAY) - Date.parse(s)) / day)
const fmt = (s: string) => regionalDate(new Date(s))
const num = (v: number) => v.toLocaleString(numberLocale(), { maximumFractionDigits: 10 })
const investmentTypes = ['Brokerage', 'Retirement', 'Education', 'Crypto']
const cashTypes = ['Checking', 'Savings', 'Physical cash']
const liabilityTypes = ['Credit card', 'Loan', 'Other liability']
const assetTypes = ['Vehicle', 'Property', 'Money owed to me', 'Other asset']
const accountTypes = [...investmentTypes, ...cashTypes, 'Other']
const inv = (a: Pick<Account, 'type'>) => investmentTypes.includes(a.type) || a.type === 'Other investment'
const cash = (a: Pick<Account, 'type'>) => cashTypes.includes(a.type) || a.type === 'Other cash'
const debt = (a: Pick<Account, 'type'>) => liabilityTypes.includes(a.type)
const typeLabel = (a: Account) => a.customLabel || a.type
const category = (a: Account) =>
  inv(a) ? 'Investments' : cash(a) ? 'Cash' : debt(a) ? 'Liabilities' : 'Other assets'
const glyph = (a: Account) =>
  (
    ({
      Brokerage: 'chart-candlestick',
      Crypto: 'bitcoin',
      Checking: 'wallet',
      Savings: 'piggy-bank',
      'Credit card': 'credit-card',
      Vehicle: 'car-front',
      Property: 'house',
      'Money owed to me': 'hand-coins',
    }) as Record<string, string>
  )[a.type] || (inv(a) ? 'landmark' : debt(a) ? 'receipt' : 'banknote')
const titles = {
  VOO: 'Vanguard S&P 500 ETF',
  VXUS: 'Vanguard Total International Stock ETF',
  SCHD: 'Schwab US Dividend Equity ETF',
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
}
let db: Snapshot
let A: Account[] = []
const cache = new Map<string, ReturnType<typeof valueAccount>>()
const live = () => A.filter((a) => !a.closed),
  included = () => live().filter((a) => a.include)
const transactions = (id?: number) =>
  db.events
    .filter((e) => id == null || e.id === id || e.other === id)
    .sort((a, b) => a.date.localeCompare(b.date))
function priceAt(s: string, d: number, fallback?: number) {
  if (!d) return db.quotes[s] ?? fallback ?? 0
  const rows = db.prices[s] || []
  let l = 0,
    r = rows.length
  while (l < r) {
    const mid = (l + r) >> 1
    if (rows[mid][0] >= d) l = mid + 1
    else r = mid
  }
  return rows[l - 1]?.[1] ?? fallback ?? rows[0]?.[1] ?? db.quotes[s] ?? 0
}
function book(a: Account, d = 0) {
  const key = a.id + ':' + d
  const cached = cache.get(key)
  if (cached) return cached
  const result = valueAccount(a, d, age(a.start), priceAt)
  cache.set(key, result)
  return result
}
function combined(list: Account[], d = 0) {
  let map = new Map()
  for (let a of list)
    for (let h of book(a, d).rows) {
      let r = map.get(h.s) ?? { s: h.s, price: h.price, value: 0, units: 0, basis: 0, ids: [] }
      r.value += h.value
      r.units = qty(r.units + h.units)
      r.basis += h.basis
      r.gain = r.value - r.basis
      r.ids.push(a.id)
      map.set(h.s, r)
    }
  return [...map.values()].sort((a, b) => b.value - a.value)
}
function converted(a: Account, amount: number, date = TODAY, target = display.currency) {
  return exchange(amount, currencyOf(a), target, date)
}
function nativeMoney(a: Account, amount: number) {
  return currencyText(amount, currencyOf(a))
}
function reporting(amount: number, digits?: number) {
  return currencyText(amount, display.currency, digits)
}
export function historicalBalance(a: Account,d: number) {
  if (d > 0) {
    const saved = db.historyCache?.balances?.[a.key]?.[ago(d)]
    if (saved !== undefined) return saved
  }
  return book(a,d).value
}
function totalAt(d: number, what = 'Net worth', target = display.currency) {
  if (d > 0) {
    const date = ago(d)
    const saved = db.historyCache?.totals?.[date]
    if (saved) {
      const value = saved[what === 'Assets' ? 1 : what === 'Liabilities' ? 2 : 0]
      const result = exchange(value,'USD',target,date)
      if (Number.isFinite(result)) return round(result)
    }
  }
  let total = 0
  for (let a of A) {
    if (
      !a.include ||
      (a.closed && d <= age(a.closed)) ||
      (what === 'Assets' && debt(a)) ||
      (what === 'Liabilities' && !debt(a))
    )
      continue
    total += converted(a, historicalBalance(a,d), ago(d), target) * (debt(a) && what === 'Net worth' ? -1 : 1)
  }
  return round(total)
}

function openStatements(id: number, skip: Transaction | null = null) {
  const pending = new Map()
  for (const e of transactions(id)) {
    if (e.id !== id || e === skip) continue
    if (e.type === 'Statement') pending.set(e.key, { ...e, remaining: e.amount })
    if (e.type === 'Payment' && pending.has(e.statement)) {
      const bill = pending.get(e.statement)
      bill.remaining = round(bill.remaining - e.amount)
    }
  }
  return [...pending.values()].filter((b) => b.remaining > 0)
}
function statementOptions(bills: { key: string; date: string; remaining: number }[], code = 'USD') {
  return [
    ['', 'No linked statement'],
    ...bills.map((b) => [
      b.key,
      fmt(b.date) +
        ' · ' +
        currencyText(b.remaining,code) +
        ' remaining',
    ]),
  ]
}
function cardNote(date: string, type: string) {
  return new Date(date).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }) + ' ' + type
}

function setDb(value: Snapshot) {
  db = value
}

function setA(value: Account[]) {
  A = value
}

function setTODAY(value: string) {
  TODAY = value
}

export {
  live,
  A,
  earnedTypes,
  TODAY,
  db,
  fmt,
  age,
  cache,
  transactions,
  setDb,
  setA,
  setTODAY,
  inv,
  round,
  ago,
  totalAt, converted, nativeMoney, reporting,
  cash,
  book,
  glyph,
  debt,
  priceAt,
  inflows,
  typeLabel,
  titles,
  qty,
  num,
  liabilityTypes,
  assetTypes,
  accountTypes,
  openStatements,
  statementOptions,
  cardNote,
  combined,
  included,
  category,
}
