import { decimalText } from '../core/preferences'
import { sequence, replaceContent, mountContent } from './render'
import { earnedTypes, A, TODAY, db, fmt, converted, reporting as usd } from '../core/model'
import { historyState, historyTabs, transactionHistory, historyPage } from './history'
import { liveValue, $, paused, icon } from './app'
// Portfolio-wide summaries use integer cents. List filters never feed these totals.
const activitySeries = [
  {
    name: 'Card spending',
    color: '#ff99ad',
    types: ['Statement', 'Charge'],
  },
  {
    name: 'Income & gifts',
    color: '#62dfbf',
    types: earnedTypes,
  },
  {
    name: 'Interest & dividends',
    color: '#b4a1ff',
    types: ['Interest', 'Dividend'],
  },
]
function activityMatches(i, e) {
  return activitySeries[i].types.includes(e.type) && (i !== 0 || A[e.id]?.type === 'Credit card')
}
const shiftDay = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10)
export const monthIndex = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1
function monthDate(index, date = 1) {
  const start = new Date(Date.UTC(Math.floor(index / 12), index % 12, 1))
  const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate()
  start.setUTCDate(Math.min(date, last))
  return start.toISOString().slice(0, 10)
}
export function activityWindow(range, end = TODAY, custom = historyState, events?: {date:string}[]) {
  const month = monthIndex(end)
  if (range === 'All') {
    const start = (events ?? db.events).reduce((s, e) => (e.date < s ? e.date : s), end)
    return {
      start,
      end,
    }
  }
  if (range === 'Custom') {
    const { start, end } = custom
    const span = (Date.parse(end) - Date.parse(start)) / 86400000 + 1
    return {
      start,
      end,
      prior: shiftDay(start, -span),
      until: shiftDay(start, -1),
    }
  }
  if (range === '1M')
    return {
      start: shiftDay(end, -29),
      end,
      prior: shiftDay(end, -59),
      until: shiftDay(end, -30),
    }
  const months = {
    '3M': 3,
    '6M': 6,
    '1Y': 12,
    '5Y': 60,
    YTD: (month % 12) + 1,
  }[range]
  const offset = range === 'YTD' ? 12 : months
  const last = shiftDay(end, 1).slice(8) === '01'
  return {
    start: monthDate(month - months + 1),
    end,
    prior: monthDate(month - months + 1 - offset),
    until: last ? shiftDay(monthDate(month - offset + 1), -1) : monthDate(month - offset, +end.slice(8)),
  }
}
function activityDates(range) {
  const { start, end } = activityWindow(range)
  return [start, end]
}
export function activityBuckets({ start, end }) {
  const span = (Date.parse(end) - Date.parse(start)) / 86400000 + 1
  // Compare the exclusive end with calendar anniversaries, including leap years.
  const until = shiftDay(end, 1)
  const anniversary = (years: number) => monthDate(monthIndex(start) + 12 * years, Number(start.slice(8)))
  const step = until <= anniversary(2) ? 1 : until <= anniversary(5) ? 3 : 12
  const buckets = []
  for (let first = start; first <= end;) {
    const m = monthIndex(first)
    const next = monthDate(m - (m % step) + step)
    const last = next > end ? end : shiftDay(next, -1)
    const label = step === 12
        ? first.slice(0, 4)
        : step === 3
          ? 'Q' + (1 + Math.floor((m % 12) / 3)) + ' ’' + first.slice(2, 4)
          : new Date(first).toLocaleDateString(undefined, {month: 'short', timeZone: 'UTC'}) + (span > 366 ? ' ’' + first.slice(2, 4) : '')
    buckets.push({
      first,
      last,
      label,
    })
    first = next
  }
  return buckets
}
function activityTotals(range) {
  const window = activityWindow(range),
    buckets = activityBuckets(window)
  const series = activitySeries.map((s) => ({
    ...s,
    total: 0,
    previous: 0,
    points: buckets.map((b) => ({
      ...b,
      cents: 0,
      parts: new Map(),
    })),
  }))
  for (const e of db.events) {
    const s = series.find((_, i) => activityMatches(i, e))
    if (!s) continue
    const cents = Math.round(converted(A[e.id], e.amount, e.date) * 100)
    if (window.prior && e.date >= window.prior && e.date <= window.until) s.previous += cents
    if (e.date < window.start || e.date > window.end) continue
    s.total += cents
    const point = s.points.find((p) => p.last >= e.date)
    const name = s === series[0] ? A[e.id].name : s === series[1] ? e.source || e.type : e.type
    point.cents += cents
    point.parts.set(name, (point.parts.get(name) || 0) + cents)
  }
  const months = monthIndex(window.end) - monthIndex(window.start) + 1
  return {
    window,
    series,
    months: range === '1M' ? 1 : months,
  }
}
function activityDescription(s, p) {
  return [
    fmt(p.first) + (p.last === p.first ? '' : ' – ' + fmt(p.last)),
    s.name + ' ' + usd(p.cents / 100),
    ...Array.from(p.parts, ([name, cents]) => name + ' · ' + usd(cents / 100)),
  ].join('\n')
}
function activityPlot(s, i) {
  const pts = s.points,
    n = pts.length,
    peak = Math.max(1, ...pts.map((p) => p.cents))
  const x = (j) => ((j + 0.5) * 100) / n,
    y = (p) => 94 - (p.cents / peak) * 86
  const path = pts.map((p, j) => (j ? 'L' : 'M') + x(j) + ',' + y(p)).join(' ')
  const curve =
    i === 2 || !s.total ? (
      ''
    ) : (
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={`flow${i}`} x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".23" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${path} V94 H${x(0)} Z`} fill={`url(#flow${i})`} />
        <path
          d={path}
          vectorEffect="non-scaling-stroke"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    )
  const marks = sequence(
    pts.map((p, j) => {
      const bar = (name, color) => (
        <i
          style={{
            height: `${((p.parts.get(name) || 0) / peak) * 86}%`,
            background: color,
          }}
        ></i>
      )
      const mark =
        i === 2 ? (
          <>
            {bar('Dividend', '#b4a1ff')}
            {bar('Interest', '#62dfbf')}
          </>
        ) : (
          <i
            className="dot"
            style={{
              top: `${y(p)}%`,
            }}
          ></i>
        )
      return (
        <button
          aria-label={activityDescription(s, p)}
          onFocus={(event) => {
            showPoint(event.currentTarget, s, p)
          }}
          onPointerEnter={(event) => {
            showPoint(event.currentTarget, s, p)
          }}
          onClick={() => {
            drillActivity(i, j)
          }}
        >
          {mark}
        </button>
      )
    }),
  )
  const labels = sequence(
    pts.map((p, j) =>
      !j || j === n - 1 || n <= 6 || (n >= 9 && j === Math.floor(n / 2)) ? (
        <span
          style={{
            left: `${x(j)}%`,
          }}
        >
          {p.label}
        </span>
      ) : (
        ''
      ),
    ),
  )
  return (
    <>
      <div
        className="activityPlot"
        onPointerLeave={(event) => {
          ;(event.currentTarget.lastElementChild as HTMLElement).hidden = true
        }}
        onBlur={(event) => {
          ;(event.currentTarget.lastElementChild as HTMLElement).hidden = true
        }}
      >
        {curve}
        {marks}
        <div className="pointTip" hidden></div>
      </div>
      <div className="periodLabels">{labels}</div>
    </>
  )
}
export function showPoint(button, series, point) {
  const tip = button.parentElement.lastElementChild
  const parts = [...point.parts].sort((a,b) => b[1]-a[1])
  const rows = parts.length > 5 ? [...parts.slice(0,4),
    ['Other (' + (parts.length-4) + ')', parts.slice(4).reduce((n,x)=>n+x[1],0)]] : parts
  mountContent(tip, <>
    <small>{fmt(point.first)}{point.first !== point.last && ' – ' + fmt(point.last)}</small>
    <div><span>{series.name}</span><strong>{usd(point.cents/100)}</strong></div>
    {rows.map(([name,cents],index)=><div key={index}>
      <span><i style={{background:series.colors?.get(name) ?? (name==='Interest'?'#62dfbf':name==='Dividend'?'#b4a1ff':series.color)}}/>{name}</span>
      <b>{usd(cents/100)}</b>
    </div>)}
  </>)
  tip.hidden = false
  tip.style.bottom = button.getBoundingClientRect().top < tip.offsetHeight + 12 ? 'auto' : '95%'
  tip.style.top = tip.style.bottom === 'auto' ? '95%' : 'auto'
  const width = button.parentElement.clientWidth
  tip.style.left =
    Math.max(
      0,
      Math.min(width - tip.offsetWidth, button.offsetLeft + button.offsetWidth / 2 - tip.offsetWidth / 2),
    ) + 'px'
}
function activitySummary() {
  const { window: w, series, months } = activityTotals(historyState.range)
  if (series.some(s => !Number.isFinite(s.total + s.previous))) return <p>Historical exchange rates unavailable for this range.</p>
  const dates = (a, b) => fmt(a) + ' – ' + fmt(b)
  const comparison = w.prior ? 'Compared with ' + dates(w.prior, w.until) : 'All recorded activity'
  const panels = sequence(
    series.map((s, i) => {
      const diff = s.total - s.previous
      const change = !w.prior ? (
        'All time'
      ) : !s.previous ? (
        'No prior amount'
      ) : (
        <>
          {liveValue('change:' + i, (diff > 0 ? '+' : '') + decimalText((100 * diff) / s.previous, 1) + '%')} vs.
          prior period
        </>
      )
      const cls = !s.previous || !diff ? '' : (i === 0 ? diff < 0 : diff > 0) ? 'profit' : 'loss'
      const legend =
        i === 2
          ? sequence(
              ['Interest', 'Dividend']
                .filter((k) => s.points.some((p) => p.parts.has(k)))
                .map((k) => (
                  <span
                    style={{
                      '--key': k === 'Interest' ? '#62dfbf' : '#b4a1ff',
                    }}
                  >
                    {k === 'Interest' ? k : 'Dividends'}
                  </span>
                )),
            )
          : ''
      return (
        <article
          style={{
            '--ink': s.color,
          }}
        >
          <div className="flowName">
            {i === 1 ? (
              <a className="incomeLink" href="#Income" aria-label="View Income & gifts">
                {s.name}{icon('arrow-up-right')}
              </a>
            ) : s.name}
          </div>
          <div className="flowTotal" data-live={`flow:${i}`}>
            {usd(s.total / 100)}
          </div>
          <small className={cls}>{change}</small>
          {s.total ? activityPlot(s, i) : <div className="noFlow">No {s.name.toLowerCase()} recorded</div>}
          <div className="flowFoot">
            <small>Monthly avg. {liveValue('monthly:' + i, usd(s.total / 100 / months))}</small>
            {legend}
          </div>
        </article>
      )
    }),
  )
  return (
    <>
      <div className="flowHead between">
        <small>
          {dates(w.start, w.end)}
          <br />
          {comparison}
        </small>
        {historyTabs()}
      </div>
      <div className="flowGrid">{panels}</div>
      <small className="flowHint">
        Card spending uses statement and charge dates. Payments are excluded. Monthly averages include partial
        months.
      </small>
    </>
  )
}
function drillActivity(i, j) {
  const h = historyState
  const p = activityBuckets(activityWindow(h.range))[j]
  h.drill = {
    i,
    first: p.first,
    last: p.last,
  }
  h.type = h.account = 'All'
  h.query = ''
  h.number = 1
  h.picks = null
  replaceContent($('#transactionHistory'), transactionHistory())
  $('#transactionHistory').scrollIntoView({
    block: 'start',
    behavior: paused ? 'instant' : 'smooth',
  })
  $('#activityChips button')?.focus({
    preventScroll: true,
  })
}
function activityChips() {
  const d = historyState.drill
  if (!d) return ''
  const chip = (key, name) => (
    <button
      className="sub"
      onClick={() => {
        clearDrill(key)
      }}
      aria-label={`Remove ${name}`}
    >
      {name} {icon('x')}
    </button>
  )
  return (
    <>
      {d.first ? chip('dates', fmt(d.first) + ' – ' + fmt(d.last)) : ''}
      {d.i != null ? chip('category', activitySeries[d.i].name) : ''}
      <button
        className="sub"
        onClick={() => {
          clearDrill()
        }}
      >
        Clear filters
      </button>
    </>
  )
}
function clearDrill(key?) {
  const h = historyState
  if (!key) {
    h.drill = null
    h.type = h.account = 'All'
    h.query = ''
    h.picks = null
    h.number = 1
    replaceContent($('#transactionHistory'), transactionHistory())
    return
  }
  if (key === 'dates') delete h.drill.first
  else delete h.drill.i
  if (!h.drill.first && h.drill.i == null) h.drill = null
  h.picks?.clear()
  mountContent($('#activityChips'), activityChips())
  historyPage(1, false)
}
export {
  activityDates,
  activityMatches,
  activitySummary,
  activityChips,
}
