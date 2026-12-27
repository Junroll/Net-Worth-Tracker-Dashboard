import { currencyOf } from '../core/fx'
import { currencyText } from '../core/preferences'
import { decimalText, display, routePages, pageLabel, moneyUSD, regionalDate } from '../core/preferences'
import { sequence, mountContent, insertContent } from './render'
import {
  sessionOpen,
  accountIntraday,
  drawCharts,
  intradayLabels,
  easternDay,
  quoteTime,
  watchSession,
} from './markets'
import { historicalBalance, inv, A, num, round, ago, totalAt, cash, live, priceAt, db, fmt, TODAY } from '../core/model'
import { resetHistory } from './history'
import { setupRail } from './accounts'
import { Constellations } from './constellations'
import { mountNavigation, mountPage } from '../App.tsx'
import { Icon } from './Icon'
const $ = (s) => document.querySelector(s),
  icon = (n) => <Icon name={n} />,
  usd = moneyUSD,
  pages = routePages,
  icons = ['house', 'wallet', 'chart-no-axes-combined', 'arrow-left-right', 'target', 'waypoints', 'list-checks', 'settings', 'banknote', 'calendar-days', 'star'],
  colors = ['#b5a1ff', '#79c7ff', '#62dfbf', '#ffc080'],
  ranges = ['1D', '1W', '1M', '6M', 'YTD', '1Y', '5Y', '15Y'],
  days = [1, 7, 30, 183, 1, 365, 1825, 5475],
  sum = (a) => a.reduce((x, y) => x + y, 0),
  modal = $('dialog')
let selected = -1,
  period = 2,
  paused = display.reduce || matchMedia('(prefers-reduced-motion: reduce)').matches
export function applyMotion() {
  paused = display.reduce || matchMedia('(prefers-reduced-motion: reduce)').matches
  document.body.classList.toggle('paused', paused)
}
const tones = [colors[0], colors[1], colors[2], '#ffa4bb', colors[3]]
const button = (action, inner, label, cls = '') => (
  <button type="button" className={cls} onClick={action} aria-label={label}>
    {inner}
  </button>
)
const tile = (i, c) => (
  <span
    className="tile"
    style={{
      '--c': c,
    }}
  >
    {icon(i)}
  </span>
)
const railLabel = (n, open) => (open ? n + ' · Market open' : n)
function badge(index, open) {
  const marketOpen = index === 2 && open
  return {
    label: railLabel(pageLabel(pages[index]), marketOpen),
    marketOpen,
  }
}
function shell() {
  mountNavigation({
    page,
    sessionOpen,
    pages,
    icons,
  })
}
function pathFor(vals, h, w, lo, hi, xs?) {
  let pts = vals.map((v, k) => [w * (xs?.[k] ?? k / (vals.length - 1)), (h * (hi - v)) / (hi - lo)])
  // Share a tangent across each join. The harmonic mean keeps each
  // segment monotone, even when quotes are spaced unevenly.
  const slopes = pts.slice(1).map(([x, y], i) => (x === pts[i][0] ? 0 : (y - pts[i][1]) / (x - pts[i][0])))
  const tangents = pts.map((_, i) => {
    const left = slopes[i - 1] ?? slopes[i],
      right = slopes[i] ?? left
    return left * right > 0 ? (2 * left * right) / (left + right) : 0
  })
  let s = 'M' + pts[0].join(' ')
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i - 1],
      [u, v] = pts[i],
      dx = (u - x) / 3
    s += ` C${x + dx} ${y + dx * tangents[i - 1]} ${u - dx} ${v - dx * tangents[i]} ${u} ${v}`
  }
  return s
}
function spark(j) {
  const intraday = period === 0 && inv(A[j])
  const series = intraday ? accountIntraday(A[j]) : null
  if (intraday && !series)
    return (
      <svg className="spark" viewBox="0 0 120 32" preserveAspectRatio="none">
        <title>Intraday quotes unavailable</title>
      </svg>
    )
  const values =
    series?.values ??
    Array.from(
      {
        length: 42,
      },
      (_, k) => balance(k / 41, j),
    )
  const low = Math.min(...values),
    high = Math.max(...values)
  const pad = low === high ? 1 : 0
  const path = pathFor(values, 28, 120, low - pad, high + pad, series?.x)
  return (
    <svg className="spark" viewBox="0 0 120 32" preserveAspectRatio="none">
      <path d={path} stroke="currentColor" strokeWidth="1.65" fill="none" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
function shortRanges() {
  return page === 2 || (selected >= 0 && inv(A[selected]))
}
function rangeButtons() {
  return (
    <div className="ranges">
      {sequence(
        ranges.map((n, k) =>
          k < 2 && !shortRanges()
            ? ''
            : button(
                () => {
                  range(k)
                },
                n,
                n,
                k === period ? 'active' : '',
              ),
        ),
      )}
    </div>
  )
}
function range(k) {
  period = k
  render()
}
function chartMoney(amount, digits?: number) {
  const code = selected >= 0 ? currencyOf(A[selected]) : page === 0 ? display.currency : 'USD'
  return currencyText(amount, code, digits)
}
function axisLabel(value, step) {
  const v = round(value)
  if (step >= 10000 && Math.abs(v) >= 1e6) return num(round(v / 1e6)) + 'm'
  if (step >= 100 && Math.abs(v) >= 1000) return num(round(v / 1000)) + 'k'
  return chartMoney(v, step < 1 ? 2 : 0)
}
function chartBounds(low, high, bank) {
  const center = (low + high) / 2
  const minimum = bank
    ? Math.max(0.1, Math.abs(center) * 0.015)
    : high - low < 0.01
      ? Math.max(0.2, Math.abs(center) * 0.08)
      : 0
  if (high - low < minimum) {
    low = center - minimum / 2
    high = center + minimum / 2
  }
  return [low, high]
}
function chartScale(low, high) {
  const unit = (high - low) / 4
  let step =
    [
      0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 1500, 2000, 2500, 3000,
      4000, 5000, 7500, 10000, 12500, 15000,
    ].find((v) => v >= unit) || Math.ceil(unit / 10000) * 10000
  let lo = Math.floor(low / step) * step,
    hi = Math.ceil(high / step) * step
  if (hi === lo) {
    hi += step
    lo -= step
  }
  // A small dip below zero needs room for the trace, not a whole negative tick.
  const shallow = low < 0 && high > 0 && -low <= (high - low) * 0.05
  if (shallow) lo = low - (high - low) * 0.025
  return {lo, hi, step, firstTick: shallow ? 0 : lo}
}
// Keep exact calendar boundaries, the opening point and the live endpoint.
function chartFractions(range, span) {
  const points = [0]
  for (let d = span - 1; d > 0; d--) {
    if (range === 6 && new Date(ago(d)).getUTCDay() !== 0) continue
    if (range === 7 && new Date(ago(d - 1)).getUTCDate() !== 1) continue
    points.push(1 - d / span)
  }
  points.push(1)
  return points
}
function draw(root = document, kRange = period, at = seriesAt, series = null, kind = '') {
  const find = (selector) => root.querySelector(selector)
  const p = find('.plot')
  const dateLabel = (t, year = false) =>
    regionalDate(new Date(ago(Math.round((1 - t) * days[kRange]))), display, year)
  const fractions = chartFractions(kRange, days[kRange])
  const count = fractions.length - 1
  const a =
    series?.values ??
    Array.from(
      {
        length: count + 1,
      },
      (_, i) => at(fractions[i]),
    )
  if (a.some(v => !Number.isFinite(v))) {
    find('.number').textContent = chartMoney(a.at(-1))
    find('.gain').textContent = 'Historical exchange rates unavailable for this range'
    p.replaceChildren()
    return
  }
  const n = a.length - 1,
    xs = series?.x ?? fractions
  const baseline = series?.daily ? series.daily.baseline : a[0]
  const showClose = series?.daily && kind === 'investments' && baseline !== null
  let low = Math.min(...a),
    high = Math.max(...a)
  if (showClose) {
    low = Math.min(low, baseline)
    high = Math.max(high, baseline)
  }
  let overlays = []
  if (!page && selected < 0)
    for (const kind of extras) {
      let values = a.map((_, i) => totalAt(Math.round((1 - fractions[i]) * days[kRange]), kind))
      overlays.push([kind, values])
      low = Math.min(low, ...values)
      high = Math.max(high, ...values)
    }
  ;[low, high] = chartBounds(low, high, selected >= 0 && cash(A[selected]))
  const {lo,hi,step,firstTick} = chartScale(low,high)
  const width = Math.max(axisLabel(firstTick, step).length, axisLabel(hi, step).length)
  p.style.setProperty('--axis-space', Math.max(60, width * 8 + 16) + 'px')
  let line = pathFor(a, 300, 1100, lo, hi, xs),
    axes: React.ReactNode = '',
    grid: React.ReactNode = ''
  for (let tick = 0; tick <= Math.round((hi - firstTick) / step); tick++) {
    let v = round(firstTick + tick * step)
    let y = (100 * (hi - v)) / (hi - lo)
    axes = (
      <>
        {axes}
        <span
          className="axis"
          style={{
            top: `${y}%`,
          }}
        >
          {axisLabel(v, step)}
        </span>
      </>
    )
    grid = (
      <>
        {grid}
        <path
          d={`M0 ${y * 3}H1100`}
          stroke="#bebce51e"
          strokeDasharray="3 5"
          vectorEffect="non-scaling-stroke"
        />
      </>
    )
  }
  if (showClose) {
    const y = (300 * (hi - baseline)) / (hi - lo)
    grid = (
      <>
        {grid}
        <path
          className="previousClose"
          d={`M0 ${y}H1100`}
          stroke="#d4caff"
          strokeOpacity=".54"
          strokeDasharray="6 5"
          vectorEffect="non-scaling-stroke"
        >
          <title>{`Previous close · ${usd(baseline)}`}</title>
        </path>
      </>
    )
  }
  mountContent(
    p,
    <>
      {axes}
      <svg className="graph" viewBox="0 0 1100 300" preserveAspectRatio="none">
        <defs>
          <linearGradient id={`shade${kind}`} x2="0" y2="100%">
            <stop stopColor="var(--accent)" stopOpacity=".32" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {grid}
        {series?.sessions?.slice(1).map(({first}) => {
          const boundary = 550 * (xs[first - 1] + xs[first])
          return <path key={first} d={`M${boundary} 0V300`} stroke="#bebce52b"
            strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
        })}
        {sequence(
          overlays.map(([kind, v]) => (
            <path
              d={pathFor(v, 300, 1100, lo, hi, xs)}
              fill="none"
              stroke={kind === 'Assets' ? '#63dbb4' : '#fb8290'}
              strokeWidth="1.8"
              vectorEffect="non-scaling-stroke"
            />
          )),
        )}
        <path className="fill" d={`${line} V300H${1100 * (xs?.[0] ?? 0)}Z`} fill={`url(#shade${kind})`} />
        <path
          className="trace"
          d={line}
          stroke="var(--accent)"
          strokeWidth="2.5"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      </svg>
      <div className="guide"></div>
      <div className="point"></div>
      <div className="tip"></div>
      <div className="dates">
        {series?.sessions ? series.sessions.map(({day, first, last}) => {
          const center = (xs[first] + xs[last]) / 2
          return <span key={day} style={{display:'inline', position:'absolute',
            left:`clamp(21px, ${center * 100}%, 100% - 21px)`, transform:'translateX(-50%)',
            whiteSpace:'nowrap'}}>{easternDay.format(series.times[first])}</span>
        }) : series && kRange === 0
          ? intradayLabels(series, kind)
          : sequence(
              Array.from(
                {
                  length: 7,
                },
                (_, i) => {
                  const label =
                    kRange >= 6 ? ago(Math.round((1 - i / 6) * days[kRange])).slice(0, 4) : dateLabel(i / 6)
                  return <span>{label}</span>
                },
              ),
            )}
      </div>
    </>,
  )
  p.classList.toggle('intraday', !!series && kRange === 0)
  let index = n
  function set(k) {
    index = Math.min(n, Math.max(0, k))
    const latest = series && index === n ? series.daily : null
    const v = latest ? latest.value : a[index]
    const delta = baseline === null ? null : latest ? latest.delta : round(v - baseline)
    const sign = delta < 0 ? '−' : '+',
      x = 100 * (xs?.[index] ?? index / n)
    find('.number').dataset.live = index === n ? 'headline' : ''
    find('.number').textContent = chartMoney(v)
    find('.gain').title = showClose ? 'Previous close · ' + usd(baseline) : ''
    mountContent(
      find('.gain'),
      delta === null ? (
        kind === 'crypto' ? (
          '24-hour comparison unavailable'
        ) : (
          'Previous close unavailable'
        )
      ) : (
        <>
          <b
            style={{
              color: delta < 0 ? '#ffa5bb' : '#69dfb8',
            }}
          >
            {liveValue(index === n ? 'delta' : '', sign + chartMoney(Math.abs(delta)))}{' '}
            {baseline > 0 ? (
              <>
                (
                {liveValue(
                  index === n ? 'return' : '',
                  sign + decimalText(Math.abs((100 * delta) / baseline), 2) + '%',
                )}
                )
              </>
            ) : (
              ''
            )}
          </b>{' '}
          <span>
            {series && kRange === 0
              ? kind === 'crypto'
                ? 'past 24 hours · ET'
                : easternDay.format(series.start) + ' · vs. previous close'
              : index === n
                ? [
                    'past day',
                    'past week',
                    'past month',
                    'past 6 months',
                    'year to date',
                    'past year',
                    'past 5 years',
                    'past 15 years',
                  ][kRange]
                : 'since ' + (series?.sessions ? quoteTime(series.start) : dateLabel(0))}
          </span>
        </>
      ),
    )
    find('.point').style.cssText = `left:${x}%;top:${(100 * (hi - a[index])) / (hi - lo)}%`
    find('.guide').style.cssText = `left:${x}%;opacity:${index === n ? 0 : 1}`
    find('.tip').style.cssText = `left:clamp(50px,${x}%,100% - 50px);opacity:${index === n ? 0 : 1}`
    find('.tip').style.left = overlays.length ? '50%' : find('.tip').style.left
    find('.tip').textContent =
      (series ? quoteTime(series.times[index]) : dateLabel(fractions[index], true)) +
      overlays.map(([kind, v]) => ' · ' + kind + ' ' + chartMoney(v[index], 0)).join('')
  }
  p.onpointermove = p.onpointerdown = (e) => {
    let r = p.getBoundingClientRect()
    const t = (e.clientX - r.left) / r.width
    if (!xs) return set(Math.round(n * t))
    let left = 0,
      right = n
    while (left < right) {
      const mid = (left + right) >> 1
      if (xs[mid] < t) left = mid + 1
      else right = mid
    }
    set(left && t - xs[left - 1] < xs[left] - t ? left - 1 : left)
  }
  p.onpointerleave = p.onblur = () => set(n)
  p.onkeydown = (e) => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      set(index + (e.key === 'ArrowLeft' ? -1 : 1))
    }
  }
  set(n)
}
function chartPlot(name = 'Balance') {
  return (
    <div className="plot" tabIndex={0} aria-label={`${name} chart. Use arrow keys to explore history.`}></div>
  )
}
const plot = chartPlot()
export { chartPlot }
let page = 0,
  ticker = '',
  grouping = 'Asset type',
  extras = []
try {
  extras = JSON.parse(localStorage.getItem('lumen.series')) || []
} catch {}
const palette = [...tones, '#e78dff', '#79cfc8', '#eca97b'],
  tone = (j) => palette[j % palette.length]
function balance(t, j) {
  let d = Math.round((1 - t) * days[period])
  return j < 0 ? totalAt(d) : historicalBalance(A[j],d)
}
const investList = () => live().filter(inv)
function seriesAt(t) {
  let d = Math.round((1 - t) * days[period])
  if (ticker) return priceAt(ticker, d)
  return balance(t, selected)
}
function title() {
  return (
    <>
      <div className="kicker">
        {ticker
          ? ticker + ' · Price'
          : selected < 0
            ? page === 2
              ? 'Invested value'
              : 'Net worth · ' + display.currency
            : A[selected].name}
      </div>
      <div className="number" data-live="headline"></div>
      <div className="gain"></div>
    </>
  )
}
function route() {
  const [p, key, sym] = location.hash.slice(1).split('/')
  // Repair links saved when aggregate holdings emitted a literal null account.
  const legacy = p === 'Investments' && key === 'null' && sym && Object.hasOwn(db.quotes, sym)
  const id = legacy ? sym : key
  if (legacy) history.replaceState(null, '', '#Investments/' + sym)
  const entering = page !== 2
  if (p === 'Orbits') history.replaceState(null, '', '#Schedules')
  page = pages.indexOf(p === 'Orbits' ? 'Schedules' : p)
  if (page < 0) {
    page = 0
    if (p) history.replaceState(null, '', '#Overview')
  }
  selected = page === 1 ? A.findIndex((a) => a.key === id) : -1
  ticker =
    page === 1 && selected >= 0 && Object.hasOwn(db.quotes, sym)
      ? sym
      : page === 2 && Object.hasOwn(db.quotes, id)
        ? id
        : ''
  watchSession(entering)
  if (period < 2 && !shortRanges()) period = 2
  resetHistory()
  dismissDialog()
  render()
  window.scrollTo(0, 0)
}
function go(p, id, sym) {
  const dest =
    '#' + [p, p === 'Accounts' && id != null ? A[id]?.key : id, sym].filter((x) => x != null).join('/')
  if (location.hash === dest && dest === '#Settings') return
  if (location.hash === dest) route()
  else location.hash = dest
}
function nav(i: number, id?: number | string, sym?: string) {
  go(pages[i], id, sym)
}
// Coalesce rapid navigation during the exit. route() reads the latest hash.
let exiting = false,
  entrance
window.onhashchange = async () => {
  if (exiting || document.getElementById('startupCover')) return
  if (page === 7 && document.querySelector('.settingsPage[data-dirty="true"]')) {
    const destination = location.hash || '#Overview'
    history.replaceState(null, '', '#Settings')
    if (destination !== '#Settings') window.dispatchEvent(new CustomEvent('settings-leave', { detail: destination }))
    return
  }
  const main = $('main')
  const animate = !paused && !matchMedia('(prefers-reduced-motion: reduce)').matches
  if (animate && main && !modal.open) {
    exiting = true
    const group = $('aside .stNav')
    if (group && !(group.classList.contains('incomeNav')?['Income','Schedules']:['Goals','Constellations']).includes(location.hash.slice(1).split('/')[0])) {
      group.classList.remove('expand','slide')
      group.classList.add('collapse')
      await Promise.allSettled(group.getAnimations().map(a => a.finished))
    }
    const { opacity, transform } = getComputedStyle(main)
    entrance?.cancel()
    const exit = main.animate(
      [
        {
          opacity,
          transform,
        },
        {
          opacity: 0,
          transform: 'translateY(-5px)',
        },
      ],
      {
        duration: 105,
        easing: 'ease-in',
        fill: 'forwards',
      },
    )
    try {
      await exit.finished
    } catch {
    } finally {
      exiting = false
    }
  }
  route()
  if (animate)
    entrance = $('main').animate(
      [
        {
          opacity: 0,
          transform: 'translateY(6px)',
        },
        {
          opacity: 1,
          transform: 'translateY(0)',
        },
      ],
      {
        duration: 165,
        easing: 'ease-out',
      },
    )
}
// Stable keys keep values paired when holdings or movers change order.
const liveValue = (key, text) => <lumen-value data-live={key}>{text}</lumen-value>
function liveValues() {
  const values = new Map()
  if (!paused)
    for (const node of document.querySelectorAll<HTMLElement>('#app [data-live]')) {
      if (node.dataset.live)
        values.set(node.dataset.live, node.querySelector(':scope > .profit,:scope > .loss') || node)
    }
  return values
}
function rollValue(node: HTMLElement, from: string) {
  const to = node.textContent
  if (paused || !from || from === to) return
  // Accept only formatted amounts and percentages, never labels or arbitrary markup.
  const numeric = (text) =>
    /^[+−-]?\$?[\d,]+(?:\.\d+)?%?$/.test(text) ? Number(text.replace(/[$,%]/g, '').replace('−', '-')) : NaN
  const delta = numeric(to) - numeric(from)
  if (!delta) return
  const slot = (a, b) => (
    <roll-digit className="rollSlot">
      <roll-face aria-hidden="true">{a}</roll-face>
      <roll-face>{b}</roll-face>
    </roll-digit>
  )
  node.style.setProperty('--travel', delta > 0 ? '.32em' : '-.32em')
  mountContent(
    node,
    from.length === to.length
      ? sequence(Array.from(to, (c, i) => (c === from[i] ? c : slot(from[i], c))))
      : slot(from, to),
  )
  const first = node.firstElementChild
  setTimeout(() => {
    if (node.firstElementChild === first) node.textContent = to
  }, 400)
}
// The full-width bar uses display:contents for nav. Measure its outer rail
// and the floating nav separately so the icons can move without stretching.
function mobileNavFrame() {
  const rail = $('aside'),
    sky = document.body.classList.contains('skyPage')
  const surface = rail.querySelector('.navSurface') || (sky ? rail.querySelector('nav') : rail)
  const rect = surface.getBoundingClientRect(),
    style = getComputedStyle(surface)
  const frame = {
    left: rect.left + 'px',
    bottom: innerHeight - rect.bottom + 'px',
    width: rect.width + 'px',
    height: rect.height + 'px',
    backgroundColor: style.backgroundColor,
    borderRadius: style.borderRadius,
    borderColor: style.borderTopColor,
    boxShadow: style.boxShadow,
  }
  const items = [...rail.querySelectorAll('nav>:is(button,.stNav)')]
  return {
    frame,
    items: items.map((el) => ({
      el,
      rect: el.getBoundingClientRect(),
    })),
  }
}
function animateMobileNav(before) {
  const rail = $('aside'),
    after = mobileNavFrame()
  const timing = {
    duration: 330,
    easing: 'cubic-bezier(.22,.78,.24,1)',
  }
  const surface = document.createElement('div')
  surface.className = 'navSurface'
  surface.setAttribute('aria-hidden', 'true')
  rail.prepend(surface)
  const morph = surface.animate([before.frame, after.frame], {
    ...timing,
    fill: 'both',
  })
  morph.onfinish = morph.oncancel = () => surface.remove()
  for (const [i, { el, rect }] of after.items.entries()) {
    const previous = before.items[i]
    if (!previous) continue
    const from = previous.rect
    if (!rect.width) {
      if (!from.width) continue
      const ghost = previous.el
      ghost.inert = true
      Object.assign(ghost.style, {
        position: 'fixed',
        display: 'flex',
        left: from.left + 'px',
        top: from.top + 'px',
        width: from.width + 'px',
      })
      rail.append(ghost)
      const fade = ghost.animate(
        [
          {
            opacity: 1,
          },
          {
            opacity: 0,
            transform: 'scale(.65)',
          },
        ],
        {
          duration: 135,
          fill: 'both',
        },
      )
      fade.onfinish = fade.oncancel = () => ghost.remove()
    } else if (!from.width) {
      el.animate(
        [
          {
            opacity: 0,
            transform: 'scale(.65)',
          },
          {
            opacity: 1,
            transform: 'none',
          },
        ],
        {
          duration: 180,
          delay: 95,
          fill: 'backwards',
        },
      )
    } else {
      const dx = from.left - rect.left + (Math.min(from.width, 46) - Math.min(rect.width, 46)) / 2
      el.animate(
        [
          {
            translate: dx + 'px ' + (from.top - rect.top) + 'px',
          },
          {
            translate: '0px 0px',
          },
        ],
        timing,
      )
    }
  }
}
function render() {
  const morphNav =
    document.body.classList.contains('skyPage') !== (page === 5 || page === 10) &&
    $('aside nav') &&
    !paused &&
    matchMedia('(max-width:760px) and (prefers-reduced-motion:no-preference)').matches
  const before = morphNav && mobileNavFrame()
  document.body.className = (page === 5 || page === 10 ? 'skyPage ' : '') + (paused ? 'paused' : '')
  shell()
  if (before) animateMobileNav(before)
  mountPage({
    page,
    ticker,
    selected,
    accent: selected < 0 ? '#af99ff' : tone(selected),
    date: fmt(TODAY),
  })
  drawCharts()
  setupRail()
  Constellations.mount()
}
function show(title, b, tools: React.ReactNode = '') {
  resetExit()
  modal.className = ''
  mountContent(
    modal,
    <>
      <div className="between">
        <h2>{title}</h2>
        {tools}
        {button(
          () => {
            dismissDialog()
          },
          icon('x'),
          'Close',
        )}
      </div>
      {b}
    </>,
  )
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
let exitMotion: Animation | null
let sheetMotion: Animation | null
export function slideInSheet() {
  if (paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  sheetMotion = modal.animate(
    [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }],
    { duration: 240, easing: 'ease-out', fill: 'both' },
  )
}
function resetExit() {
  sheetMotion?.cancel()
  sheetMotion = null
  exitMotion?.cancel()
  exitMotion = null
}
function dismissDialog(afterClose?: () => void) {
  if (!modal.open || exitMotion) return
  const finish = () => {
    modal.close()
    resetExit()
    afterClose?.()
  }
  if (paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return finish()
  if (sheetMotion) {
    // Reverse from the current position even when dismissed mid-entrance.
    modal.classList.add('sheetClosing')
    exitMotion = sheetMotion
    exitMotion.onfinish = finish
    exitMotion.reverse()
    return
  }
  const drawer = modal.classList.contains('drawer')
  exitMotion = modal.animate(
    [
      {},
      drawer
        ? {
            transform: 'translateX(100%)',
          }
        : {
            opacity: 0,
            transform: 'translateY(12px)',
          },
    ],
    {
      duration: 180,
      easing: 'ease-in',
      fill: 'forwards',
    },
  )
  exitMotion.onfinish = finish
}
modal?.addEventListener?.('cancel', (e) => {
  e.preventDefault()
  dismissDialog()
})
function onBackdrop(e) {
  const box = modal.getBoundingClientRect()
  return (
    e.target === modal &&
    (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
  )
}
let outsidePress = false
modal?.addEventListener?.('pointerdown', (e) => {
  outsidePress = onBackdrop(e)
})
modal?.addEventListener?.('click', (e) => {
  if (outsidePress && onBackdrop(e)) dismissDialog()
  outsidePress = false
})
function cardActions(entity: string, remove: () => void, archive?: () => void) {
  const header = modal.querySelector(':scope > [data-dialog-body] > .between')
  header.classList.add('cardHeader')
  const trigger = () => header.querySelector('.cardMore') as HTMLButtonElement
  function choose(callback: () => void) {
    header.querySelector('.cardMenu').hidePopover()
    confirmFromCard(trigger(), callback)
  }
  insertContent(
    header.lastElementChild,
    'beforebegin',
    <>
      <button
        type="button"
        className="squared cardMore"
        aria-label={'More actions for ' + entity}
        popoverTarget="cardActions"
      >
        {icon('ellipsis')}
      </button>
      <div
        className="cardMenu"
        id="cardActions"
        popover="auto"
        onBeforeToggle={(e) => {
          if (e.newState !== 'open') return
          const b = trigger().getBoundingClientRect()
          e.currentTarget.style.right = Math.max(10, innerWidth - b.right) + 'px'
          e.currentTarget.style.top = b.bottom + 8 + 'px'
        }}
      >
        {archive && (
          <button type="button" onClick={() => choose(archive)}>
            {icon('archive')}Archive {entity}
          </button>
        )}
        <button type="button" onClick={() => choose(remove)}>
          {icon('trash-2')}Delete {entity}
        </button>
      </div>
    </>,
  )
}
function confirmFromCard(trigger: HTMLButtonElement, callback: () => void) {
  const header = modal.querySelector(':scope > [data-dialog-body] > .between')
  const children = [...modal.childNodes],
    style = modal.className
  const offsets = [modal, ...modal.querySelectorAll('*')]
    .filter((el) => el.scrollTop || el.scrollLeft)
    .map((el) => [el, el.scrollLeft, el.scrollTop])
  callback()
  const bar = modal.querySelector(':scope > [data-dialog-body] > .between')
  if (bar === header) return
  function restore() {
    resetExit()
    modal.className = style
    modal.replaceChildren(...children)
    for (const [el, x, y] of offsets) el.scrollTo(x, y)
    trigger.focus({
      preventScroll: true,
    })
  }
  bar.classList.add('cardHeader')
  insertContent(
    bar,
    'afterbegin',
    <button type="button" className="squared cardBack" aria-label="Back" title="Back" onClick={restore}>
      {icon('arrow-left')}
    </button>,
  )
  bar.querySelector('.cardBack').focus({
    preventScroll: true,
  })
}
function setSelected(value) {
  selected = value
}
function setTicker(value) {
  ticker = value
}
function setExtras(value) {
  extras = value
}
export function changeGrouping(value) {
  grouping = value
  render()
}
export {
  icon,
  $,
  paused,
  usd,
  liveValue,
  selected,
  ticker,
  days,
  modal,
  show,
  dismissDialog,
  nav,
  page,
  route,
  liveValues,
  render,
  rollValue,
  setSelected,
  setTicker,
  sum,
  cardActions,
  resetExit,
  button,
  tile,
  badge,
  railLabel,
  pages,
  investList,
  ranges,
  plot,
  draw,
  period,
  seriesAt,
  tone,
  extras,
  title,
  rangeButtons,
  spark,
  grouping,
  tones,
  colors,
  setExtras,
}
