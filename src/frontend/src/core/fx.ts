// Frankfurter v2 fiat currencies compatible with the ledger's two decimal places.
export const currencyCodes = 'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR ISK JMD JPY KES KGS KHR KMF KPW KRW KYD KZT LAK LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG'.split(' ')
type CurrencyAccount = { currency?: string; start: string }
type Series = Record<string, number>
const rateBooks = new Map<string, Series>()
const busyRates = new Map<string, Promise<void>>()
const checkedRates = new Map<string, number>()
export const currencyOf = (a?: { currency?: string }) => a?.currency || 'USD'
export function currencyName(code: string) {
  return code + ' · ' + new Intl.DisplayNames(['en'], {type:'currency'}).of(code)
}
const shiftFx = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
function seriesFor(code: string): Series {
  if (!rateBooks.has(code)) {
    let rows: Series = {}
    try {
      const saved = JSON.parse(localStorage.getItem('lumen.fx.v1.' + code) || '{}')
      if (saved && typeof saved === 'object') rows = saved
    } catch { /* Malformed cache or storage disabled. */ }
    rateBooks.set(code, rows)
  }
  return rateBooks.get(code)!
}
export function rateOn(code: string, date: string) {
  if (code === 'USD') return { date, rate: 1 }
  const series = seriesFor(code)
  for (let offset = 0; offset <= 7; offset++) {
    const day = offset ? shiftFx(date, -offset) : date
    const rate = series[day]
    if (Number.isFinite(rate) && rate > 0) return { date: day, rate }
  }
  return null
}
export function exchange(value: number, source: string, target: string, date: string) {
  if (!value || source === target) return value
  const from = rateOn(source, date), to = rateOn(target, date)
  return from && to ? value * to.rate / from.rate : NaN
}
async function updateSeries(code: string, start: string, today: string, force: boolean) {
  if (code === 'USD' || !currencyCodes.includes(code)) return
  const pending = busyRates.get(code)
  if (pending) return pending
  const rows = seriesFor(code)
  const dates = Object.keys(rows).sort()
  const first = dates[0], last = dates.at(-1)
  const covered = first && first <= start && last && last >= today
  const key = [code, start, today].join('/')
  if (!force && (covered || Date.now() - (checkedRates.get(key) || 0) < 3600000)) return
  const run = async () => {
    let from = first && first <= start && last ? shiftFx(last, -1) : shiftFx(start, -7)
    if (from > today) from = today
    while (from <= today) {
      const end = shiftFx(from, 3650)
      const to = end < today ? end : today
      const query = new URLSearchParams({ base:'USD', quotes:code, from, to })
      const res = await fetch('https://api.frankfurter.dev/v2/rates?' + query, {
        credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000),
      })
      if (!res.ok) throw Error('Exchange rates unavailable')
      for (const row of await res.json()) {
        if (row.base === 'USD' && row.quote === code && Number.isFinite(row.rate) && row.rate > 0 &&
          /^\d{4}-\d\d-\d\d$/.test(row.date) && row.date >= from && row.date <= to)
          rows[row.date] = row.rate
      }
      from = shiftFx(to, 1)
    }
    try { localStorage.setItem('lumen.fx.v1.' + code, JSON.stringify(rows)) } catch { /* Session cache remains usable. */ }
    checkedRates.set(key, Date.now())
  }
  const job = run().finally(() => busyRates.delete(code))
  busyRates.set(code, job)
  return job
}
export function requiredCodes(accounts: CurrencyAccount[], target: string, goals = false) {
  const codes = new Set(accounts.map(currencyOf))
  if (goals) codes.add('USD')
  if (!codes.size || (codes.size === 1 && codes.has(target))) return []
  codes.add(target)
  codes.delete('USD')
  return [...codes].sort()
}
export async function syncRates(accounts: CurrencyAccount[], target: string, today: string, goals = false, force = false) {
  const start = accounts.map(a => a.start).filter(Boolean).sort()[0] || today
  const codes = requiredCodes(accounts, target, goals)
  const results = await Promise.allSettled(codes.map(code => updateSeries(code, start, today, force)))
  return results.every(r => r.status === 'fulfilled')
}
