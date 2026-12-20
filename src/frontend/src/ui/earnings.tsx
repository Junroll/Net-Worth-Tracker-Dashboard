import { decimalText } from '../core/preferences'
import { sequence, mountContent } from './render'
import { TODAY, ago, age, db, transactions, book, cash, fmt, A, converted, nativeMoney } from '../core/model'
import { days, icon } from './app'
import { marketKind, marketWindow } from './markets'
import { block, stats } from './views'
// Match the graph's change between closing balances (start, end].
// Income belongs to the receiving account exactly once, even across linked events.
function recordedIncome(accounts, d, end = TODAY, report = false) {
  const ids = new Set(accounts.map((a) => a.id))
  const first = ago(age(end) + d - 1)
  const months = new Map()
  let interest = 0,
    dividends = 0
  for (const e of db.events) {
    if (!ids.has(e.id) || e.date < first || e.date > end || !['Interest', 'Dividend'].includes(e.type))
      continue
    const key = e.date.slice(0, 7)
    if (!months.has(key))
      months.set(key, {
        interest: 0,
        dividends: 0,
      })
    const bucket = months.get(key)
    const cents = Math.round((report ? converted(A[e.id],e.amount,e.date) : e.amount) * 100)
    if (e.type === 'Interest') {
      interest += cents
      bucket.interest += cents
    } else {
      dividends += cents
      bucket.dividends += cents
    }
  }
  return {
    first,
    end,
    months,
    interest: interest / 100,
    dividends: dividends / 100,
    total: (interest + dividends) / 100,
  }
}

// Cash balances only change on transaction days. Weight each closing balance
// by its span, without replaying the entire ledger for every calendar day.
function cashAverages(a, d, interest) {
  const count = Math.min(d, age(a.start) + 1)
  if (count <= 0)
    return {
      average: 0,
      yieldRate: null,
    }
  const changes = new Set([count - 1])
  for (const e of transactions(a.id)) {
    const t = age(e.date)
    if (t >= 0 && t < count) changes.add(t)
  }
  let next = -1,
    weighted = 0,
    negative = false
  for (const t of [...changes].sort((a, b) => a - b)) {
    const balance = book(a, t).funds
    weighted += balance * (t - next)
    negative ||= balance < 0
    next = t
  }
  const average = weighted / count
  const rate =
    count >= 30 && average > 0 && !negative
      ? Math.expm1((Math.log1p(interest / average) * 365) / count)
      : null
  return {
    average,
    yieldRate: Number.isFinite(rate) ? rate : null,
  }
}
function incomeMonths({ first, end, months }) {
  const points = []
  const date = new Date(first.slice(0, 7) + '-01T00:00:00Z')
  while (date.toISOString().slice(0, 7) <= end.slice(0, 7)) {
    const key = date.toISOString().slice(0, 7)
    const { interest, dividends } = months.get(key) || {
      interest: 0,
      dividends: 0,
    }
    points.push({
      key,
      label: date.toLocaleDateString('en-US', {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC',
      }),
      interest: interest / 100,
      dividends: dividends / 100,
    })
    date.setUTCMonth(date.getUTCMonth() + 1)
  }
  return points
}
const expandedIncome = new Set()
function breakdownWindow(k, first, end, opened) {
  const [y, m] = end.split('-').map(Number)
  const months = [0, 0, 1, 6, m, 12, 60, 180][k]
  const start = months ? new Date(Date.UTC(y, m - months, 1)).toISOString().slice(0, 10) : first
  return start < opened ? opened : start
}
function balancePoints(list, income, aggregate) {
  const bank = cash(list[0])
  return incomeMonths(income).map((point) => {
    const start = point.key + '-01'
    const [year, month] = point.key.split('-').map(Number)
    const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
    const firstDay = age(start < income.first ? income.first : start)
    const lastDay = age(last > income.end ? income.end : last)
    let value = 0
    for (let d = firstDay; d >= lastDay; d--) {
      for (const a of list) {
        const b = book(a, d)
        value += aggregate ? b.value - b.funds : b.value
      }
    }
    const count = firstDay - lastDay + 1
    const average = value / count
    const rate =
      bank && point.interest && average > 0 && count >= 28 && last <= income.end && start >= income.first
        ? Math.expm1((Math.log1p(point.interest / average) * 365) / count)
        : null
    return {
      ...point,
      average,
      rate: Number.isFinite(rate) ? rate : null,
      partial: last > income.end || start < income.first,
    }
  })
}
function incomeChart(list, income, aggregate) {
  const usd = v => nativeMoney(list[0],v)
  const points = balancePoints(list, income, aggregate)
  const lineName = cash(list[0]) ? 'Average balance' : 'Average portfolio value'
  const series = []
  if (income.interest) series.push(['interest', 'Interest'])
  if (income.dividends) series.push(['dividends', 'Dividends'])
  series.push(['average', lineName])
  const legend = sequence(
    series.map(([id, name]) => (
      <button
        data-series={id}
        aria-pressed="true"
        onClick={(event) => {
          toggleSeriesVisibility(event.currentTarget)
        }}
      >
        {name}
      </button>
    )),
  )
  const peak = Math.max(...points.map((p) => p.interest + p.dividends), 0)
  const max = Math.max(0, ...points.map((p) => p.average)),
    min = Math.min(0, ...points.map((p) => p.average))
  const heights = points.map((p) => (100 * (max - p.average)) / (max - min || 1))
  const n = points.length
  const path = heights.map((h, i) => (i ? 'L' : 'M') + (i + 0.5) + ' ' + h).join(' ')
  const bars = sequence(
    points.map((p, i) => {
      const label = p.label + (p.partial ? ' · Partial month' : '')
      const text = [
        label,
        ...series.map(([id, name]) => name + ' ' + usd(p[id])),
        ...(p.rate == null ? [] : ['Est. annualized yield ' + decimalText(100 * p.rate, 2) + '%']),
      ].join(' · ')
      return (
        <button
          className={`incomeBar ${p.partial ? 'partial' : ''}`}
          aria-label={text}
          onFocus={(event) => {
            inspectIncome(event.currentTarget)
          }}
          onPointerEnter={(event) => {
            inspectIncome(event.currentTarget)
          }}
          onClick={(event) => {
            inspectIncome(event.currentTarget)
          }}
        >
          <span className="barStack">
            {sequence(
              ['dividends', 'interest'].map((id) =>
                p[id] ? (
                  <i
                    className={id}
                    style={{
                      height: `${(100 * p[id]) / peak}%`,
                    }}
                  ></i>
                ) : (
                  ''
                ),
              ),
            )}
            <b
              style={{
                top: `${heights[i]}%`,
              }}
            ></b>
          </span>
          <small>
            {p.label}
            {p.partial ? '*' : ''}
          </small>
        </button>
      )
    }),
  )
  return (
    <>
      <div className="incomeKey">
        {legend}
        <small>
          {fmt(income.first)} – {fmt(income.end)}
        </small>
      </div>
      <div className="incomeScroll">
        <div
          className="incomeBars"
          style={{
            minWidth: `${n * 66}px`,
          }}
        >
          {bars}
          <svg aria-hidden="true" viewBox={`0 0 ${n} 100`} preserveAspectRatio="none">
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      </div>
      <small className="incomeReadout"></small>
      <div className="incomeTip" hidden></div>
      <small className="incomeCaption">
        {points.some((p) => p.partial) ? '* Partial month · ' : ''}Line scaled separately
        {peak ? ' · Peak ' + usd(peak) : ''}
      </small>
    </>
  )
}
function toggleSeriesVisibility(btn) {
  const chart = btn.closest('.incomeChart')
  const hide = btn.getAttribute('aria-pressed') === 'true'
  if (hide && chart.querySelectorAll('[aria-pressed=true]').length === 1) return
  btn.setAttribute('aria-pressed', String(!hide))
  chart.classList.toggle('hide-' + btn.dataset.series, hide)
}
function inspectIncome(bar) {
  const panel = bar.closest('.incomeChart'),
    tip = panel.querySelector('.incomeTip')
  const text = bar.getAttribute('aria-label')
  panel.querySelector('.incomeReadout').textContent = text
  tip.textContent = text
  tip.hidden = false
  const rect = bar.getBoundingClientRect(),
    base = panel.getBoundingClientRect()
  tip.style.left =
    Math.max(
      0,
      Math.min(base.width - tip.offsetWidth, rect.x - base.x + (rect.width - tip.offsetWidth) / 2),
    ) + 'px'
  tip.style.top = rect.top - base.top - tip.offsetHeight - 5 + 'px'
}
function toggleIncome(el, key) {
  if (!el.isConnected) return
  if (!el.open) {
    expandedIncome.delete(key)
    return
  }
  expandedIncome.add(key)
  const list = el.dataset.ids.split(',').map((id) => A[+id])
  const { start, end } = el.dataset
  const income = recordedIncome(list, age(start) - age(end) + 1, end)
  mountContent(el.querySelector('.incomeBody'), incomeChart(list, income, !key.startsWith('account')))
  const scroll = el.querySelector('.incomeScroll')
  scroll.scrollLeft = scroll.scrollWidth
  el.querySelector('.incomeReadout').textContent = scroll
    .querySelector('.incomeBar:last-of-type')
    .getAttribute('aria-label')
  scroll.onpointerleave =
    scroll.onfocusout =
    scroll.onscroll =
      () => {
        el.querySelector('.incomeTip').hidden = true
      }
}
function earningsPanel(list, k, account = null) {
  const usd = v => nativeMoney(account,v)
  const savings = account && cash(account)
  const session =
    k === 0 && !savings && marketKind(list[0]) === 'investments' ? marketWindow('investments') : null
  const end = session ? new Date(session.start).toISOString().slice(0, 10) : TODAY
  const opened = list.map((a) => a.start).sort()[0]
  const span = Math.min(days[k], age(opened) - age(end) + 1)
  if (span < 1) return ''
  const income = recordedIncome(list, span, end)
  if (!income.total) return ''
  const key = account ? 'account' + account.id : marketKind(list[0])
  const both = income.interest && income.dividends
  const title = both
    ? savings
      ? 'Interest & dividends'
      : 'Investment income'
    : income.interest
      ? 'Interest earnings'
      : 'Dividend earnings'
  const metrics = []
  if (income.interest) metrics.push(['Interest earned', usd(income.interest)])
  if (income.dividends) metrics.push(['Dividends', usd(income.dividends)])
  if (both) metrics.push(['Total income', usd(income.total)])
  if (savings && income.interest) {
    const { average, yieldRate } = cashAverages(account, span, income.interest)
    metrics.push(
      ['Monthly avg. interest', span < 30 ? '—' : usd((income.interest * 365) / (12 * span))],
      ['Average daily balance', usd(average)],
      ['Est. annualized yield', yieldRate == null ? '—' : decimalText(yieldRate * 100, 2) + '%'],
    )
  }
  const start = breakdownWindow(k, income.first, end, opened)
  const note =
    'Totals follow the chart period and include only recorded credits. The monthly breakdown uses calendar months. The line averages daily closing values on its own scale.' +
    (savings && income.interest
      ? ' Monthly interest uses an average month. Annualized yield compounds recorded interest relative to average daily balance. Summary estimates require 30 days.'
      : '')
  const help = (
    <>
      <button className="incomeInfo" aria-label={`About ${title}`} popoverTarget="incomeHelp">
        {icon('info')}
      </button>
      <div popover="auto" id="incomeHelp">
        {note}
      </div>
    </>
  )
  const breakdown = (
    <details
      className="incomeChart"
      data-start={start}
      data-end={end}
      data-ids={list.map((a) => a.id).join(',')}
      open={expandedIncome.has(key)}
      onToggle={(event) => {
        toggleIncome(event.currentTarget, key)
      }}
    >
      <summary>Monthly breakdown {icon('chevron-down')}</summary>
      <div className="incomeBody"></div>
    </details>
  )
  return block(
    <>
      {title + ' '}
      {help}
    </>,
    <>
      {stats(metrics)}
      {breakdown}
    </>,
    <small>
      {fmt(income.first)}
      {income.first === end ? '' : ' – ' + fmt(end)}
    </small>,
  )
}
export { earningsPanel, recordedIncome, cashAverages }
