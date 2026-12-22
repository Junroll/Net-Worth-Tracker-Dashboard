import { regionalDate, regionalTime, display } from '../core/preferences'
import { replaceContent, sequence, region } from './render'
import { quotesInfo, status, empty, stats, signed, movers, block, holdings, allocation, act } from './views'
import {
  chartPlot,
  nav,
  page,
  $,
  railLabel,
  pages,
  selected,
  ticker,
  sum,
  investList,
  button,
  icon,
  ranges,
  usd,
  days,
  draw,
  period,
  seriesAt,
} from './app'
import { create } from './forms'
import { historicalBalance, A, db, age, round, book, combined, titles, priceAt } from '../core/model'
import { earningsPanel } from './earnings'
const marketPeriods = {
  investments: 2,
  crypto: 2,
}
const marketKind = (a) => (a.type === 'Crypto' ? 'crypto' : 'investments')
const easternClock = { format: ms => regionalTime(new Date(ms), display, 'America/New_York') }
const easternDay = { format: ms => regionalDate(new Date(ms), display, false, 'America/New_York') }
const quoteTime = (ms) => easternDay.format(ms) + ' · ' + easternClock.format(ms) + ' ET'

// Scheduled NYSE core hours. Quote timestamps can lag behind the session.
const sessionClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
})
function equityOpen(now = Date.now()) {
  const {
    year: y,
    month: m,
    day: d,
    hour,
    minute,
  } = Object.fromEntries(sessionClock.formatToParts(now).map((p) => [p.type, +p.value]))
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(),
    time = hour * 60 + minute
  if (!weekday || weekday === 6 || time < 570 || time >= 960) return false
  const observed = (n) => d === n || (weekday === 5 && d === n - 1) || (weekday === 1 && d === n + 1)
  const monday = weekday === 1,
    thirdMonday = monday && d >= 15 && d <= 21
  if (m === 1 && (d === 1 || (monday && d === 2) || thirdMonday)) return false
  if ((m === 2 && thirdMonday) || (m === 5 && monday && d >= 25) || (m === 9 && monday && d <= 7))
    return false
  if ((m === 6 && observed(19)) || (m === 7 && observed(4)) || (m === 12 && observed(25))) return false
  // Good Friday, calculated from Gregorian Easter (Meeus/Jones/Butcher).
  if ((m === 3 || m === 4) && weekday === 5) {
    const a = y % 19,
      b = Math.floor(y / 100),
      c = y % 100
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7
    const easter = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114
    if (Date.UTC(y, m - 1, d) === Date.UTC(y, Math.floor(easter / 31) - 1, (easter % 31) - 1)) return false
  }
  if (m === 11 && weekday === 4 && d >= 22 && d <= 28) return false
  const early =
    (m === 7 && d === 3) || (m === 12 && d === 24) || (m === 11 && weekday === 5 && d >= 23 && d <= 29)
  return !early || time < 780
}
let sessionOpen,
  manualRange = false,
  sessionTimer
function syncSession(now = Date.now()) {
  const open = equityOpen(now)
  if (open === sessionOpen) return false
  sessionOpen = open
  if (!manualRange) marketPeriods.investments = open ? 0 : 2
  return true
}
function watchSession(entering) {
  if (sessionTimer) clearTimeout(sessionTimer)
  if (page === 2 && entering) {
    activeMarket = 'investments'
    marketPeriods.crypto = 2
    manualRange = false
    sessionOpen = undefined
  }
  syncSession()
  sessionTimer = setTimeout(
    () => {
      const changed = syncSession()
      if (changed) {
        const item = $('aside nav button:nth-child(3)')
        if (item) {
          const label = railLabel(pages[2], sessionOpen)
          item.classList.toggle('marketOpen', sessionOpen)
          item.setAttribute('aria-label', label)
          item.querySelector('span').textContent = label
        }
      }
      if (changed && (selected >= 0 || ticker)) {
        const quote = $('.marketQuote.investments')
        if (quote) {
          replaceContent(quote, status(A[selected]))
        }
      }
      if (changed && page === 2 && !ticker && activeMarket === 'investments' && $('#investments')) {
        const data = marketData(activeMarket)
        replaceContent($('#investments'), marketSection(data))
        drawMarket(data)
      }
      watchSession(false)
    },
    60010 - (Date.now() % 60000),
  )
}
function intradayLabels({ start, end }, kind) {
  const minutes = (end - start) / 60000
  const offsets =
    kind === 'crypto'
      ? [0, 360, 720, 1080, 1440]
      : minutes === 210
        ? [0, 60, 105, 150, 210]
        : [0, 90, 180, 270, 390]
  return sequence(
    offsets.map((m, i) => {
      const anchor = i === 0 ? 0 : i === 4 ? 100 : 50
      return (
        <span
          style={{
            position: 'absolute',
            whiteSpace: 'nowrap',
            left: `${(m / minutes) * 100}%`,
            transform: `translateX(-${anchor}%)`,
          }}
        >
          {easternClock.format(start + m * 60000)}
        </span>
      )
    }),
  )
}

// Current units isolate price movement from purchases and sales.
function dailyGain(h, kind, window) {
  let baseline
  if (kind === 'crypto') {
    const quotes = window?.prices[h.s]
    const tolerance = 15 * 60000
    if (
      !quotes?.length ||
      quotes[0][0] - window.start > tolerance ||
      window.end - quotes.at(-1)[0] > tolerance
    )
      return null
    baseline = quotes[0][1]
  } else {
    const history = db.prices[h.s]
    if (!history?.length) return null
    const session = window ? age(new Date(window.start).toISOString().slice(0, 10)) : history.at(-1)[0]
    if (history.at(-1)[0] !== session) return null
    baseline = history.at(-2)?.[1]
  }
  return Number.isFinite(baseline) ? round((h.price - baseline) * h.units) : null
}
// Add the displayed per-symbol gains to avoid portfolio rounding drift.
// Cash is held constant in both valuations for individual accounts.
function dailyPerformance(rows, kind, window, cash = 0) {
  const gains = new Map<string, number>(rows.map((h) => [h.s, dailyGain(h, kind, window)]))
  const changes = [...gains]
    .filter(([, gain]) => gain !== null)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  const complete = rows.length > 0 && changes.length === rows.length
  const value = round(cash + sum(rows.map((h) => h.value ?? round(h.units * h.price))))
  const delta = complete ? round(sum(changes.map(([, gain]) => gain))) : null
  return {
    gains,
    changes,
    value,
    cash,
    delta,
    baseline: complete ? round(value - delta) : null,
  }
}

// Trades are date-only. Reprice today's units throughout the window rather
// than inventing execution times. Never draw a partial basket as a full one.
function intradaySeries(window, rows, cash = 0) {
  if (!window || !rows.length) return null
  const { start, end, prices } = window
  const streams = rows.map((h) => prices[h.s] || [])
  if (streams.some((s) => !s.length)) return null
  const times = [...new Set<number>(streams.flatMap((s) => s.map((p) => p[0])))].sort((a, b) => a - b)
  const cursors = rows.map(() => -1),
    x = [],
    values = [],
    timesUsed = []
  for (const time of times) {
    if (time < start || time > end) continue
    for (const [i, s] of streams.entries()) {
      while (s[cursors[i] + 1]?.[0] <= time) cursors[i]++
    }
    if (cursors.includes(-1)) continue
    const last = streams.map((s, i) => s[cursors[i]][1])
    values.push(round(cash + sum(rows.map((h, i) => round(last[i] * h.units)))))
    x.push((time - start) / (end - start))
    timesUsed.push(time)
  }
  if (x.length < 2) return null
  return {
    x,
    values,
    times: timesUsed,
    start,
    end,
  }
}
function marketWindow(kind) {
  return db.windows?.[kind]
}
// The chart and account card share the same quote timeline.
// Installing a new snapshot replaces the book and its cached series.
const accountSeries = new WeakMap()
function accountIntraday(account, window = marketWindow(marketKind(account))) {
  const position = book(account)
  const cached = accountSeries.get(position)
  if (cached && cached.window === window) return cached.series
  const series = intradaySeries(window, position.rows, position.funds)
  accountSeries.set(position, {
    window,
    series,
  })
  return series
}
function marketValue(list, d) {
  return round(sum(list.map((a) => historicalBalance(a,d))))
}
// Reconstruct the basket on each ledger day, including sales and cash movements.
// Transactions carry dates only, so the same position applies throughout that day.
function weekSeries(kind, list, symbol = '') {
  const window = marketWindow(kind + 'Week')
  if (!window) return null
  const {start, end, prices} = window
  const streams = Object.keys(prices).filter(s => !symbol || s === symbol)
  const stamps = [...new Set<number>(streams.flatMap(s => prices[s].map(p => p[0])))].sort((a,b)=>a-b)
  const last = new Map(), cursor = new Map()
  const times = [], values = [], x = []
  const sessions = []
  let previousDay = ''
  for (const time of stamps) {
    const parts = Object.fromEntries(sessionClock.formatToParts(time).map(p=>[p.type,p.value]))
    const day = [parts.year,parts.month.padStart(2,'0'),parts.day.padStart(2,'0')].join('-')
    if (kind === 'investments' && previousDay !== day) last.clear()
    previousDay = day
    for (const s of streams) {
      let i = cursor.get(s) ?? 0
      while (prices[s][i]?.[0] <= time) last.set(s,prices[s][i++][1])
      cursor.set(s,i)
    }
    const d = Math.max(0,age(day))
    const rows = symbol ? [{s:symbol,units:1}] : combined(list,d)
    if (rows.some(h=>!last.has(h.s))) continue
    const cash = symbol ? 0 : sum(list.map(a=>book(a,d).funds))
    values.push(round(cash + sum(rows.map(h=>round(last.get(h.s)*h.units)))))
    if (kind === 'investments') {
      // Preserve elapsed time within a session. A narrow separator represents the overnight jump.
      const session = sessions.at(-1)
      const newDay = session?.day !== day
      const minutes = newDay ? 20 : (time - times.at(-1)) / 60000
      x.push(times.length ? x.at(-1) + minutes : 0)
      if (newDay) sessions.push({day, first: times.length, last: times.length})
      else session.last = times.length
    } else x.push((time-start)/(end-start))
    times.push(time)
  }
  if (!times.length) return null
  if (kind === 'investments') {
    if (times.length < 2) return null
    const span = x.at(-1)
    return {values, times, sessions, x:x.map(v=>v/span), start:times[0], end:times.at(-1)}
  }
  const current = symbol ? priceAt(symbol,0) : marketValue(list,0)
  if (times.at(-1) !== end) {
    values.push(current)
    times.push(end)
    x.push(1)
  }
  return times.length >= 2 ? {values,times,x,start,end} : null
}
function marketData(kind) {
  const list = investList().filter((a) => marketKind(a) === kind)
  const rows = combined(list),
    k = marketPeriods[kind]
  const window = marketWindow(kind)
  const stale = kind === 'investments' && sessionOpen && window && Date.now() >= window.end
  const funds = round(sum(list.map((a) => book(a).funds)))
  const series = k === 1 ? weekSeries(kind,list) : k === 0 && !stale ? intradaySeries(window, rows, funds) : null
  const daily = dailyPerformance(rows, kind, window, funds)
  if (series && k === 0) Object.assign(series, { daily })
  return {
    list,
    rows,
    k,
    kind,
    series,
    window,
    daily,
  }
}
export function clockDetails(receipts: number[], quote: number, format: (ms: number) => string) {
  const last = Math.max(0, ...receipts.filter(Number.isFinite))
  const refreshedAt = last ? format(last) : ''
  const quotedAt = quote > 0 ? format(quote) : ''
  const refresh = refreshedAt ? 'Last refresh · ' + refreshedAt : ''
  const price = quotedAt ? 'Latest quote · ' + quotedAt : ''
  const label = refresh || price || 'No market quotes yet'
  const details = [
    db.simulatedRefresh && last ? 'Sample portfolio · Simulated refresh.' : '',
    [refresh, price].filter(Boolean).join(' · '),
    last ? 'Refresh time reflects the most recent successful fetch among these holdings.' : '',
    price ? 'Five-minute quotes are dated at the start of the interval.' : '',
  ].filter(Boolean).join('\n')
  return { label, details: details || label, refreshedAt, quotedAt }
}
function marketStatus(kind, rows, window = marketWindow(kind)) {
  const times = rows.map((r) => window?.prices[r.s]?.at(-1)?.[0]).filter(Boolean)
  const receipts = rows.map((r) => db.refreshed?.[kind]?.[r.s])
  const clock = clockDetails(receipts, Math.max(0, ...times), quoteTime)
  const open = kind === 'crypto' || sessionOpen
  const tooltip = clock.details + (open ? '\nMarket open' : '')
  return region(
    <button type="button" className={'status marketQuote ' + kind} title={tooltip}
      aria-label={tooltip} onClick={() => quotesInfo(clock)}>
      {icon('clock')}
      {clock.label}
      {open && <span className="marketPing" aria-hidden="true"></span>}
    </button>,
  )
}
function marketSection(data) {
  const { list, rows, k, kind, series, window, daily } = data
  const name = kind === 'crypto' ? 'Crypto' : 'Investments'
  const controls = sequence(
    ranges.map((r, i) => (
      <button
        aria-pressed={i === k}
        className={i === k ? 'active' : ''}
        onClick={() => {
          setMarketPeriod(kind, i)
        }}
      >
        {r}
      </button>
    )),
  )
  const header = (
    <div className="hero">
      <div className="between">
        <div>
          {marketSwitcher(kind, name)}
          <div className="number" data-live="headline">
            {usd(daily.value)}
          </div>
          <div className="gain"></div>
        </div>
        <div className="timebox">
          {marketStatus(kind, rows, window)}
          <div className="row">
            <div className="ranges" role="group" aria-label={`${name} timeframe`}>
              {controls}
            </div>
          </div>
        </div>
      </div>
      {k === 0 && !series
        ? empty(
            rows.length
              ? 'Waiting for intraday quotes for all holdings.'
              : 'No securities held. The balance is entirely cash.',
          )
        : chartPlot(name)}
    </div>
  )
  const summary = stats([
    ['Cost basis', usd(sum(rows.map((r) => r.basis)))],
    ['Unrealized gain', signed(sum(rows.map((r) => r.gain)))],
    ['Realized gain', signed(sum(list.map((a) => book(a).realized)))],
    ['Accounts', list.length],
  ])
  const movement = k === 0 ? daily.changes : movers(list, days[k])
  const leaders = block(
    'Largest movers',
    sequence(
      movement.slice(0, 5).map(([s, v]) =>
        button(
          () => {
            nav(2, null, s)
          },
          <>
            <span>
              {s}
              <small>{titles[s] || 'Manual security'}</small>
            </span>
            {signed(v, 'mover:' + s)}
          </>,
          s + ' performance',
          'line',
        ),
      ),
    ) || empty('No price movements available.'),
    <small>
      {k === 0
        ? kind === 'crypto'
          ? 'Past 24 hours'
          : 'Since previous close'
        : 'Excludes purchases and sales'}
    </small>,
  )
  return region(
    <div
      className="marketPanel"
      id={kind}
      style={{
        '--accent': kind === 'crypto' ? '#ffc080' : '#af99ff',
      }}
    >
      {header}
      {summary}
      {holdings(rows, null, kind, daily)}
      {allocation(rows, daily.cash)}
      {rows.length ? leaders : ''}
      {earningsPanel(list, k)}
    </div>,
  )
}
let activeMarket = 'investments',
  pendingMarket
function marketSwitcher(kind, name) {
  if (!investList().some((a) => marketKind(a) !== kind)) return <h2 className="kicker">{name}</h2>
  return (
    <div className="marketSwitch" role="group" aria-label="Asset class">
      {sequence(
        Object.keys(marketPeriods).map((id) => (
          <button
            aria-pressed={id === kind}
            onClick={() => {
              switchMarket(id)
            }}
          >
            {id === 'crypto' ? 'Crypto' : 'Investments'}
          </button>
        )),
      )}
    </div>
  )
}
function switchMarket(kind) {
  if (activeMarket === kind) return
  const previous = $('#' + activeMarket)
  activeMarket = kind
  const data = marketData(kind)
  replaceContent(previous, marketSection(data))
  drawMarket(data)
  $('.marketSwitch [aria-pressed=true]').focus({
    preventScroll: true,
  })
}
function investments() {
  const list = investList()
  if (!list.length)
    return (
      <>
        {empty('Add an investment or crypto account to see your holdings.')}
        {act(
          'Create account',
          () => {
            create()
          },
          'plus',
          'primary',
        )}
      </>
    )
  if (!list.some((a) => marketKind(a) === activeMarket)) activeMarket = marketKind(list[0])
  pendingMarket = marketData(activeMarket)
  return marketSection(pendingMarket)
}
function setMarketPeriod(kind, k) {
  if (kind === 'investments') manualRange = true
  marketPeriods[kind] = k
  const data = marketData(kind)
  replaceContent($('#' + kind), marketSection(data))
  drawMarket(data)
  $('#' + kind + ' .ranges .active').focus({
    preventScroll: true,
  })
}
function drawMarket({ kind, list, k, series }) {
  const root = $('#' + kind)
  if (!root?.querySelector('.plot')) return
  const at = (t) => marketValue(list, Math.round((1 - t) * days[k]))
  draw(root, k, at, series, kind)
}
function drawCharts() {
  if (page === 2 && !ticker) {
    if (pendingMarket) drawMarket(pendingMarket)
    pendingMarket = null
  } else if ($('.plot')) {
    if (period > 1 || (!ticker && selected < 0)) return draw()
    const account = A[selected] || investList().find((a) => book(a).rows.some((r) => r.s === ticker))
    const kind = account ? marketKind(account) : 'investments'
    if (period === 1) {
      const week = weekSeries(kind,account ? [account] : [],ticker)
      return draw(document,1,seriesAt,week,kind)
    }
    const rows = ticker
      ? [
          {
            s: ticker,
            units: 1,
            price: priceAt(ticker, 0),
          },
        ]
      : book(account).rows
    const window = marketWindow(kind),
      cash = ticker ? 0 : book(account).funds
    const series = ticker ? intradaySeries(window, rows) : accountIntraday(account, window)
    if (series) {
      series.daily = dailyPerformance(rows, kind, window, cash)
      return draw(document, 0, seriesAt, series, kind)
    }
    $('.number').textContent = usd(seriesAt(1))
    $('.gain').textContent = 'Intraday quotes unavailable'
    const p = $('.plot')
    p.replaceChildren()
    p.onpointermove = p.onpointerdown = p.onpointerleave = p.onblur = p.onkeydown = null
  }
}
export {
  sessionOpen,
  accountIntraday,
  drawCharts,
  intradayLabels,
  easternDay,
  quoteTime,
  watchSession,
  marketKind,
  marketWindow,
  marketStatus,
  dailyPerformance,
  investments,
}
