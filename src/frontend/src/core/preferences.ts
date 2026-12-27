import { currencyCodes } from './fx'
export const preferenceKey = 'lumen.display.v1'
// Route indices are stable even when navigation order changes.
export const routePages = ['Overview', 'Accounts', 'Investments', 'Activity', 'Goals', 'Constellations', 'Tasks', 'Settings', 'Income', 'Schedules', 'NorthStar']
export const pageLabel = (route:string) => route === 'NorthStar' ? 'North Star' : route
export const landingPages = [0, 1, 2, 8, 9, 3, 4, 5, 6, 10].map(index => routePages[index])
export const choices = {
  date: ['System', 'MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'],
  number: ['System', '1,234,567.89', '1.234.567,89', '12,34,567.89', '1 234 567,89'],
  clock: ['System', '12-hour', '24-hour'],
  week: ['System', 'Sunday', 'Monday'],
  landing: landingPages, currency: currencyCodes,
}
export const defaults = {
  date: 'System', number: 'System', clock: 'System', week: 'System',
  currency: 'USD', landing: 'Overview', reduce: false, privateStart: false,
}
export type DisplaySettings = typeof defaults

export function validPreferences(value: unknown): value is DisplaySettings {
  if (!value || typeof value !== 'object') return false
  const record = value as DisplaySettings
  return typeof record.reduce === 'boolean' && typeof record.privateStart === 'boolean' &&
    (Object.keys(choices) as (keyof typeof choices)[]).every(key => choices[key].includes(record[key]))
}

function readPreferences(): DisplaySettings {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey) || 'null')
    if (value && !('currency' in value)) value.currency = 'USD'
    if (validPreferences(value)) return value
  } catch { /* Browser storage can be unavailable. */ }
  return { ...defaults }
}
export let display = readPreferences()
export function savePreferences(value: DisplaySettings) {
  if (!validPreferences(value)) throw new Error('Invalid settings')
  localStorage.setItem(preferenceKey, JSON.stringify(value))
  display = { ...value }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('lumen-preferences'))
}

const regionalLocales = [undefined, 'en-US', 'de-DE', 'en-IN', 'fr-FR']
export const numberLocale = (prefs = display) => regionalLocales[choices.number.indexOf(prefs.number)]
export function currencyText(value: number, currency: string, digits?: number, prefs = display) {
  if (!Number.isFinite(value)) return '—'
  const places = digits ?? new Intl.NumberFormat('en', {style:'currency',currency}).resolvedOptions().maximumFractionDigits ?? 2
  const precision = places === 0 && !Number.isInteger(value) ? 2 : places
  return value.toLocaleString(numberLocale(prefs), {
    style:'currency', currency, currencyDisplay: currency === 'USD' ? 'symbol' : 'code',
    minimumFractionDigits:precision, maximumFractionDigits:precision,
  })
}
export function moneyUSD(value: number, digits = 2, prefs = display) {
  if (!Number.isFinite(value)) return '—'
  return value.toLocaleString(numberLocale(prefs), {
    style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits,
  })
}
export function regionalDate(date: Date, prefs = display, year = true, timeZone = 'UTC') {
  if (prefs.date === 'System') return date.toLocaleDateString(undefined, {
    year: year ? 'numeric' : undefined, month: 'short', day: 'numeric', timeZone,
  })
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone,
  }).formatToParts(date).map(p => [p.type, p.value]))
  if (prefs.date === 'YYYY-MM-DD') return (year ? parts.year + '-' : '') + parts.month + '-' + parts.day
  return (prefs.date === 'DD/MM/YYYY' ? parts.day + '/' + parts.month : parts.month + '/' + parts.day)
    + (year ? '/' + parts.year : '')
}
export function regionalTime(date: Date, prefs = display, timeZone?: string) {
  return date.toLocaleTimeString(undefined, {
    hour: 'numeric', minute: '2-digit', timeZone,
    hourCycle: prefs.clock === 'System' ? undefined : prefs.clock === '24-hour' ? 'h23' : 'h12',
  })
}
export function weekStart(prefs = display) {
  if (prefs.week !== 'System') return prefs.week === 'Monday' ? 1 : 0
  const locale = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number }, weekInfo?: { firstDay: number }
  }
  return ((locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 7) % 7
}
export const weekIndex = (day: number) => (day + 7 - weekStart()) % 7
export function weekdays() {
  const names = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
  const start = weekStart()
  return [...names.slice(start), ...names.slice(0, start)]
}

export function decimalText(value: number, digits: number) {
  return value.toLocaleString(numberLocale(), {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  })
}
