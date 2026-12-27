import { localRequest } from './transport'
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
  if (!rateBooks.has(code)) rateBooks.set(code, {})
  return rateBooks.get(code)!
}
let migration: Promise<void> | undefined
async function importLegacy(today: string) {
  for (const code of currencyCodes) {
    const key = 'lumen.fx.v1.' + code
    try {
      const value = localStorage.getItem(key)
      if (!value) continue
      const res = await localRequest('/api/dashboard/rates', {
        code, start: today, legacy: JSON.parse(value), import_only: true,
      })
      if (res.ok && (await res.json()).ok) localStorage.removeItem(key)
    } catch { /* Keep the source for retry on next launch. */ }
  }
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
async function updateSeries(code: string, start: string, today: string, force: boolean, cachedOnly: boolean) {
  if (code === 'USD' || !currencyCodes.includes(code)) return
  const pending = busyRates.get(code)
  if (pending) { await pending; if(rateOn(code,start) && rateOn(code,today)) return }
  const key = [code, start, today].join('/')
  if (!cachedOnly && !force && Date.now() - (checkedRates.get(key) || 0) < 3600000) return
  const run = async () => {
    const response = await localRequest('/api/dashboard/rates', {code,start,force,cached_only:cachedOnly})
    if (!response.ok) throw Error('Exchange rates unavailable')
    const result = await response.json()
    Object.assign(seriesFor(code),result.rates)
    if (!result.ok) throw Error('Using cached exchange rates')
    if (!cachedOnly) checkedRates.set(key, Date.now())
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
export async function syncRates(accounts: CurrencyAccount[], target: string, today: string, goals = false, force = false, cachedOnly = false) {
  await (migration ??= importLegacy(today))
  const start = accounts.map(a => a.start).filter(Boolean).sort()[0] || today
  const codes = requiredCodes(accounts, target, goals)
  const results = await Promise.allSettled(codes.map(code => updateSeries(code, start, today, force, cachedOnly)))
  return results.every(r => r.status === 'fulfilled')
}
