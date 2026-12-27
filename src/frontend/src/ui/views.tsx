import { converted, nativeMoney, reporting } from '../core/model'
import { currencyOf, exchange } from '../core/fx'
import { display, currencyText } from '../core/preferences'
import { decimalText, regionalDate, regionalTime } from '../core/preferences'
import { taskSummary } from './tasks'
import { useActionUpdates } from './actionUpdates'
import { reviewDue } from '../core/tasks'
import { sequence, mountContent } from './render'
import {
  manage,
  actions,
  trade,
  cashFlow,
  editTransaction,
  linkPayment,
  cardFooter,
  deleteDrawer,
  drawer,
  money,
  field,
} from './forms'
import {
  nav,
  changeGrouping,
  dismissDialog,
  extras,
  button,
  icon,
  usd,
  ticker,
  investList,
  show,
  title,
  selected,
  rangeButtons,
  page,
  plot,
  draw,
  sum,
  tone,
  tile,
  spark,
  grouping,
  tones,
  liveValue,
  days,
  period,
  colors,
  modal,
  cardActions,
  $,
  setExtras,
} from './app'
import {
  age,
  live,
  inv,
  fmt,
  book,
  db,
  A,
  totalAt,
  combined,
  included,
  cash,
  glyph,
  debt,
  round,
  ago,
  TODAY,
  typeLabel,
  transactions,
  inflows,
  titles,
  num,
} from '../core/model'
import { clockDetails, marketStatus, marketKind, dailyPerformance, marketWindow } from './markets'
import { activityPanel, historyAccount } from './history'
import { goals } from './goals'
import { recordedIncome, cashAverages, earningsPanel } from './earnings'
import { Buckets } from './buckets'
import { commit, transact } from './api'
import { dateField } from './pickers'
const act = (label, js, i = '', cls = 'sub') =>
  button(
    js,
    <>
      {i ? icon(i) : ''}
      {label}
    </>,
    label,
    cls,
  )
const block = (label, body, tools: React.ReactNode = '') => (
  <section>
    <div className="between">
      <h2>{label}</h2>
      {tools}
    </div>
    {body}
  </section>
)
const heading = (label, sub, tools: React.ReactNode = '') => (
  <div className="heading between">
    <div>
      <h1>{label}</h1>
      <small>{sub}</small>
    </div>
    <div className="row">{tools}</div>
  </div>
)
const empty = (t) => <p className="empty">{t}</p>
const stats = (arr) => (
  <div className="stats">
    {sequence(
      arr.map(([n, v]) => (
        <div>
          <small>{n}</small>
          <strong data-live={`stat:${n}`}>{v}</strong>
        </div>
      )),
    )}
  </div>
)
const signed = (v, key?, code = 'USD') => (
  <span data-live={key || undefined} className={v < 0 ? 'loss' : 'profit'}>
    {!Number.isFinite(v) ? '' : v < 0 ? '−' : '+'}
    {currencyText(Math.abs(v), code)}
  </span>
)
const options = (arr) => sequence(arr.map(([id, n]) => <option value={id}>{n}</option>))
const selector = (label, arr, v, js) => (
  <select aria-label={label} onChange={js} defaultValue={v}>
    {options(arr.map((n) => [n, n]))}
  </select>
)
const stale = (a) => reviewDue(a.checked, a.remind, TODAY)
export const reminders = () => live().filter(stale)
function status(a) {
  if (a && (!inv(a) || a.closed))
    return act(
      (a.closed ? 'Archived ' : 'Confirmed ') + fmt(a.closed || a.checked),
      a.closed
        ? () => {
            manage()
          }
        : () => {
            confirmCurrent(a.id)
          },
      'clock',
      'status',
    )
  const account = a || (ticker && investList().find((item) => book(item).rows.some((h) => h.s === ticker)))
  if (account)
    return marketStatus(
      marketKind(account),
      ticker
        ? [
            {
              s: ticker,
            },
          ]
        : book(account).rows,
    )
  const clock = clockDetails(
    Object.values(db.refreshed || {}).flatMap(group => Object.values(group)),
    db.latest ? Date.parse(db.latest) : 0,
    ms => regionalDate(new Date(ms), undefined, true, Intl.DateTimeFormat().resolvedOptions().timeZone)
      + ' · ' + regionalTime(new Date(ms)),
  )
  return (
    <button type="button" className="status" title={clock.details} aria-label={clock.details}
      onClick={() => quotesInfo(clock)}>
      {icon('clock')}{clock.label}
    </button>
  )
}
function quotesInfo({ refreshedAt, quotedAt }: ReturnType<typeof clockDetails>) {
  show(
    'Price history',
    <div className="priceInfo">
      {db.simulatedRefresh && refreshedAt && <small>Sample portfolio · Simulated refresh</small>}
      <dl>
        <div><dt>Last refresh</dt><dd>{refreshedAt || 'Awaiting refresh'}</dd></div>
        <div><dt>Latest quote</dt><dd>{quotedAt || 'Unavailable'}</dd></div>
      </dl>
      <p>Refresh shows when Lumen last received prices. Each quote marks the start of its five-minute interval.</p>
      <details>
        <summary>Chart intervals</summary>
        <dl>
          <div><dt>1 day</dt><dd>Every 5 minutes</dd></div>
          <div><dt>1 week</dt><dd>Hourly when available</dd></div>
          <div><dt>1 month – 1 year</dt><dd>Daily</dd></div>
          <div><dt>5 years</dt><dd>Weekly</dd></div>
          <div><dt>15 years</dt><dd>Monthly</dd></div>
        </dl>
        <p>Day charts cover the latest US stock session or 24 hours of crypto. The dashed line shows the previous close for your current holdings.</p>
      </details>
    </div>,
  )
}
function AccountStatus() {
  useActionUpdates()
  return status(A[selected])
}
function chart() {
  return (
    <div className="hero">
      <div className="between">
        <div>{title()}
          {db.historyCache?.missing
            ? <small role="status">Historical update waiting for prices or exchange rates from {fmt(db.historyCache.missing)}.</small>
            : db.historyCache?.updating && <small role="status">Updating historical balances…</small>}
        </div>
        <div className="timebox">
          <AccountStatus />
          <div className="row">
            {rangeButtons()}
            {!page
              ? act(
                  'Chart series',
                  () => {
                    chartSettings()
                  },
                  'sliders-horizontal',
                  'squared',
                )
              : ''}
          </div>
        </div>
      </div>
      {plot}
    </div>
  )
}
function chartSettings() {
  show(
    'Chart series',
    <>
      <p>Net worth stays visible in lavender.</p>
      {sequence(
        ['Assets', 'Liabilities'].map((k) => (
          <label className="check">
            <input
              type="checkbox"
              defaultChecked={extras.includes(k)}
              onChange={(event) => {
                toggleSeries(k, event.currentTarget.checked)
              }}
            />
            {k}
            <i
              style={{
                background: k === 'Assets' ? '#63dbb4' : '#fb8290',
              }}
            ></i>
          </label>
        )),
      )}
    </>,
  )
}
function toggleSeries(k, v) {
  setExtras(v ? [...extras, k] : extras.filter((n) => n !== k))
  try {
    localStorage.setItem('lumen.series', JSON.stringify(extras))
  } catch {}
  draw()
}
function card(a) {
  let j = a.id
  return (
    <div className="wrap">
      {button(
        () => {
          nav(1, j)
        },
        <div
          style={{
            '--c': tone(j),
          }}
        >
          <div className="row">
            {tile(glyph(a), tone(j))}
            <span>{a.name}</span>
          </div>
          <b data-live={`card:${a.key}`}>
            {debt(a) ? '−' : ''}
            {nativeMoney(a, book(a).value)}
          </b>
          {spark(j)}
        </div>,
        a.name,
        'account',
      )}
      {button(
        () => {
          actions(j)
        },
        icon('ellipsis'),
        'Actions for ' + a.name,
        'more',
      )}
    </div>
  )
}
function allocation(rows = null, funds = 0) {
  let bins: Record<string, number> = Object.create(null)
  const add = (s, n) => {
    if (n > 0) bins[s] = (bins[s] || 0) + n
  }
  if (rows) {
    rows.forEach((h) => add(h.s, h.value))
    add('Cash', funds)
    if (!Object.keys(bins).length) return ''
  } else
    for (let a of included().filter((a) => !debt(a))) {
      const native = book(a)
      const b = {value:converted(a,native.value), funds:converted(a,native.funds), rows:native.rows}
      if (!Number.isFinite(b.value)) return block('Asset allocation', empty('Exchange rates unavailable.'))
      if (grouping === 'Account') add(a.name, b.value)
      else if (grouping === 'Institution') add(a.bank || 'Independent', b.value)
      else {
        if (inv(a)) add(a.type === 'Crypto' ? 'Crypto' : 'Equities', converted(a,sum(b.rows.map((h) => h.value))))
        add(inv(a) || cash(a) ? 'Cash' : a.type, b.funds)
      }
    }
  const parts = Object.entries(bins).sort((x, y) => y[1] - x[1]),
    total = sum(Object.values(bins))
  const hue = (i) =>
    rows
      ? tone(i)
      : {
          Cash: tones[2],
          Equities: tones[0],
          Crypto: tones[4],
        }[parts[i][0]] || tone(i)
  return block(
    rows ? 'Holdings allocation' : 'Asset allocation',
    total ? (
      <>
        <div className="mixbar">
          {sequence(
            parts.map(([, v], i) => (
              <div
                style={{
                  width: `${(v / total) * 100}%`,
                  background: hue(i),
                }}
              ></div>
            )),
          )}
        </div>
        <div className="keys allocationKeys">
          {sequence(
            parts.map(([n, v], i) => (
              <span>
                <i
                  style={{
                    background: hue(i),
                  }}
                ></i>
                {n}{' '}
                <strong>
                  {liveValue('allocation:' + n, rows ? usd(v) : reporting(v))} ·{' '}
                  {liveValue('share:' + n, decimalText((100 * v) / total, 1) + '%')}
                </strong>
              </span>
            )),
          )}
        </div>
      </>
    ) : (
      empty('No positions yet.')
    ),
    rows
      ? ''
      : selector('Group allocation', ['Asset type', 'Account', 'Institution'], grouping, (event) => {
          changeGrouping(event.currentTarget.value)
        }),
  )
}
function wealth() {
  const d = days[period],
    change = totalAt(0) - totalAt(d),
    market = exchange(sum(movers(included().filter(inv)).map((x) => x[1])), 'USD', display.currency, TODAY)
  const earnings = recordedIncome(included(), d, TODAY, true).total
  return block(
    'Change in wealth',
    stats([
      ['Investment price movement', signed(market, undefined, display.currency)],
      ['Interest & dividends', signed(earnings, undefined, display.currency)],
      [display.currency === 'USD' && included().every(a => currencyOf(a)==='USD') ? 'Cash flows & other changes' : 'Cash flows, FX & other changes', signed(round(change - market - earnings), undefined, display.currency)],
      ['Net change', signed(change, undefined, display.currency)],
    ]),
    <small>
      {fmt(ago(d))} – {fmt(TODAY)}
    </small>,
  )
}
function crumbs(a) {
  return (
    <div className="between crumb">
      <div className="row">
        {act(page === 2 ? 'Investments' : 'Accounts', () => {
          nav(page)
        })}
        {a ? (
          <>
            {' '}
            /{' '}
            <select
              defaultValue={selected}
              aria-label="Switch account"
              onChange={(event) => {
                nav(1, event.currentTarget.value)
              }}
            >
              {options(A.map((x) => [x.id, x.name]))}
            </select>
          </>
        ) : (
          ''
        )}
        {ticker ? ' / ' + ticker : ''}
      </div>
      <div className="row">
        {a && !ticker ? (
          <>
            {act(
              'Settings',
              () => {
                manage()
              },
              'settings-2',
            )}
            {!a.closed ? (
              a.type === 'Credit card' ? (
                <>
                  {act(
                    'Statement',
                    () => {
                      trade(selected, 'Statement')
                    },
                    'receipt',
                  )}
                  {act(
                    'Payment',
                    () => {
                      trade(selected, 'Payment')
                    },
                    'banknote',
                    'primary',
                  )}
                </>
              ) : inv(a) ? (
                <>
                  {act(
                    'Cash',
                    () => {
                      cashFlow(selected)
                    },
                    'wallet',
                  )}
                  {act(
                    'Trade',
                    () => {
                      trade(selected, 'Buy')
                    },
                    'arrow-left-right',
                    'primary',
                  )}
                </>
              ) : (
                act(
                  cash(a) || debt(a) ? 'Transaction' : 'Update value',
                  () => {
                    trade(selected)
                  },
                  'plus',
                  'primary',
                )
              )
            ) : (
              ''
            )}
          </>
        ) : (
          ''
        )}
      </div>
    </div>
  )
}
function details(withChart = true) {
  const a = A[selected],
    b = book(a),
    d = days[period],
    tx = transactions(selected).filter((e) => age(e.date) < d)
  let info
  if (inv(a))
    info = (
      <>
        {stats([
          ['Available cash', usd(b.funds)],
          ['Cost basis', usd(sum(b.rows.map((h) => h.basis)))],
          ['Unrealized gain', signed(sum(b.rows.map((h) => h.gain)))],
          ['Realized gain', signed(b.realized)],
        ])}
        {holdings(b.rows, a)}
        {allocation(b.rows, b.funds)}
      </>
    )
  else if (cash(a)) {
    let flow = tx.map((e) =>
      e.id !== selected
        ? (['Buy', 'Payment'].includes(e.type) ? -1 : 1) * (e.received ?? e.amount)
        : (inflows.includes(e.type) ? 1 : -1) * e.amount,
    )
    info = stats([
      ['Money in', nativeMoney(a, sum(flow.filter((v) => v > 0)))],
      ['Money out', nativeMoney(a, -sum(flow.filter((v) => v < 0)))],
      ['Net cash flow', signed(sum(flow), undefined, currencyOf(a))],
      [
        a.type === 'Savings' || a.apy ? 'APY' : 'Average daily balance',
        a.type === 'Savings' || a.apy ? a.apy + '%' : nativeMoney(a, cashAverages(a, d, 0).average),
      ],
    ])
  } else if (a.type === 'Credit card') info = cardStats(tx)
  else
    info = stats([
      [debt(a) ? 'Opening debt' : 'Original value', nativeMoney(a, a.opening)],
      ['Change this period', signed(b.value - book(a, d).value, undefined, currencyOf(a))],
      ['Tracking since', fmt(a.start)],
    ])
  if (cash(a))
    info = (
      <>
        {info}
        <div id="accountBuckets">{Buckets.section(a)}</div>
      </>
    )
  if (inv(a) || cash(a))
    info = (
      <>
        {info}
        {earningsPanel([a], period, a)}
      </>
    )
  info = (
    <>
      {info}
      <div id="linkedGoals">{linkedGoals()}</div>
    </>
  )
  return (
    <>
      {crumbs(a)}
      <small>
        {a.bank || 'Independent'} · {typeLabel(a)} · {currencyOf(a)}
        {!a.include ? ' · Excluded from net worth' : ''}
      </small>
      {withChart ? chart() : ''}
      {info}
      {activityPanel(true)}
    </>
  )
}
function tradeIcon(id, s) {
  return (
    <button
      type="button"
      className="tradeIcon"
      aria-label={`Trade ${s}`}
      title={`Trade ${s}`}
      onClick={(event) => {
        event.stopPropagation()
        trade(id, 'Buy', s)
      }}
    >
      {icon('arrow-left-right')}
    </button>
  )
}
function holdings(rows, a, kind = '', daily = null) {
  const market = kind || marketKind(a)
  daily ??= dailyPerformance(rows, market, marketWindow(market), a ? book(a).funds : 0)
  const weight = (value) => (daily.value > 0 ? decimalText((100 * value) / daily.value, 1) + '%' : '—')
  const cashRow = daily.cash ? (
    <tr className="cashHolding">
      <td>Cash</td>
      {a?.closed ? '' : <td></td>}
      <td>—</td>
      <td>—</td>
      <td>—</td>
      <td>—</td>
      <td data-live="holdingCash">{usd(daily.cash)}</td>
      <td>—</td>
      <td>—</td>
      <td data-live="cashWeight">{weight(daily.cash)}</td>
    </tr>
  ) : (
    ''
  )
  const label = market === 'crypto' ? '24h gain / loss' : 'Today’s gain / loss'
  const hint =
    market === 'crypto'
      ? 'Current units × price change over the last 24 hours'
      : 'Current units × price change since the previous trading close'
  const dailyCell = (h) => {
    const gain = daily.gains.get(h.s)
    return gain === null ? (
      <td title="Insufficient price history">—</td>
    ) : (
      <td>{signed(gain, 'daily:' + h.s)}</td>
    )
  }
  return block(
    'Holdings',
    rows.length || cashRow ? (
      <div className="scroll">
        <table className="holdingsTable">
          <thead>
            <tr>
              <th>Symbol</th>
              {a?.closed ? '' : <th className="tradeSlot" aria-label="Trade"></th>}
              {sequence(
                [
                  'Units',
                  'Avg. cost',
                  'Price',
                  'Total cost',
                  'Value',
                  label,
                  'Total gain / loss',
                  'Weight',
                ].map((n) => (n === label ? <th title={hint}>{n}</th> : <th>{n}</th>)),
              )}
            </tr>
          </thead>
          <tbody>
            {sequence(
              rows.map((h) => (
                <tr
                  onClick={() => {
                    nav(page, a?.id, h.s)
                  }}
                >
                  <td>
                    <div className="symbolRow">
                      {act(h.s, (event) => {
                        event.stopPropagation()
                        nav(page, a?.id, h.s)
                      })}
                    </div>
                    <small>
                      {a
                        ? titles[h.s] || 'Manual security'
                        : h.ids.length + ' account' + (h.ids.length === 1 ? '' : 's')}
                    </small>
                  </td>
                  {a?.closed ? '' : <td className="tradeSlot">{tradeIcon(a ? a.id : -1, h.s)}</td>}
                  <td>{num(h.units)}</td>
                  <td>{usd(h.basis / h.units)}</td>
                  <td data-live={`price:${h.s}`}>{usd(h.price)}</td>
                  <td>{usd(h.basis)}</td>
                  <td data-live={`value:${h.s}`}>{usd(h.value)}</td>
                  {dailyCell(h)}
                  <td>{signed(h.gain, 'gain:' + h.s)}</td>
                  <td data-live={`weight:${h.s}`}>{weight(h.value)}</td>
                </tr>
              )),
            )}
            {cashRow}
          </tbody>
        </table>
      </div>
    ) : (
      empty('No holdings yet. Record a purchase to get started.')
    ),
    a?.closed
      ? ''
      : act(
          'Add holding',
          () => {
            trade(a ? a.id : -1, 'Buy', '', false, kind)
          },
          'plus',
        ),
  )
}
function movers(list, d = days[period]) {
  let out = new Map()
  for (let a of list) {
    let start = book(a, d).rows,
      end = book(a).rows
    for (let h of start) out.set(h.s, (out.get(h.s) || 0) - h.value)
    for (let h of end) out.set(h.s, (out.get(h.s) || 0) + h.value)
    for (let e of transactions(a.id))
      if (e.id === a.id && e.symbol && age(e.date) < d)
        out.set(e.symbol, (out.get(e.symbol) || 0) + (e.type === 'Sell' ? 1 : -1) * e.amount)
  }
  return [...out].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
}
function security() {
  let a = A[selected],
    list = a ? [a] : investList(),
    r = combined(list).find((x) => x.s === ticker)
  return (
    <>
      {crumbs(a)}
      {heading(
        ticker,
        titles[ticker] || 'Manual security',
        a?.closed
          ? ''
          : act(
              'Trade',
              () => {
                trade(selected, 'Buy', ticker)
              },
              'arrow-left-right',
              'primary',
            ),
      )}
      {chart()}
      {r ? (
        <>
          {stats([
            ['Units', num(r.units)],
            ['Market value', usd(r.value)],
            ['Average cost', usd(r.basis / r.units)],
            ['Unrealized gain', signed(r.gain)],
          ])}
          {block(
            'Positions',
            sequence(
              list.map((x) => {
                let h = book(x).rows.find((y) => y.s === ticker)
                return h
                  ? button(
                      () => {
                        nav(1, x.id)
                      },
                      <>
                        {tile(glyph(x), tone(x.id))}
                        <span>
                          {x.name}
                          <small>{num(h.units)} units</small>
                        </span>
                        {liveValue('position:' + x.key, usd(h.value))}
                      </>,
                      x.name,
                      'line',
                    )
                  : ''
              }),
            ),
          )}
        </>
      ) : (
        empty('No open position.')
      )}
      {activityPanel(true)}
    </>
  )
}
const activityIcons = {
  Paycheck: 'briefcase',
  'Freelance / Contract': 'laptop', 'Business income':'briefcase', 'Rental income':'house', Gift:'gift',
  'Other income': 'banknote',
  Deposit: 'arrow-down-left',
  Withdraw: 'arrow-up-right',
  Interest: 'percent',
  Dividend: 'coins',
  Transfer: 'arrow-left-right',
  Buy: 'trending-up',
  Sell: 'trending-down',
  Valuation: 'scale',
  Statement: 'receipt',
  Payment: 'banknote',
  Charge: 'credit-card',
  Borrow: 'hand-coins',
  Repayment: 'hand-coins',
}
function activityStyle(e, account) {
  // Only sign cash movements when the direction is known for this view.
  let direction = inflows.includes(e.type) ? 1 : e.type === 'Withdraw' ? -1 : 0
  if (e.type === 'Transfer') direction = account === e.id ? -1 : account === e.other ? 1 : 0
  else if (account != null && account === e.other) {
    if (['Buy', 'Payment'].includes(e.type)) direction = -1
    if (['Sell', 'Repayment'].includes(e.type)) direction = 1
  }
  const color =
    direction > 0 ? '#6be1b7' : direction < 0 ? '#ffa5b1' : e.type === 'Transfer' ? colors[1] : colors[0]
  const incoming = e.type === 'Transfer' && account != null && account === e.other
  const owner = A[incoming ? e.other : e.id]
  const value = incoming ? e.received ?? e.amount : e.amount
  const amount = direction ? signed(direction * value, undefined, currencyOf(owner)) : nativeMoney(owner,value)
  const label = (direction > 0 ? 'Plus ' : direction < 0 ? 'Minus ' : '') + nativeMoney(owner,value)
  return {
    badge: tile(activityIcons[e.type] || 'receipt', color),
    amount,
    label,
  }
}
function activityRow({ e, idx }) {
  const j = e.id,
    n = e.note || e.source || e.type + (e.symbol ? ' ' + e.symbol : '')
  const account = historyAccount()
  const style = activityStyle(e, account)
  return button(
    () => {
      eventDetails(idx)
    },
    <>
      {style.badge}
      <span>
        {n}
        <small>
          {(e.note || e.source) && n !== e.type ? e.type + ' · ' : ''}
          {e.source && e.note && e.source !== e.note ? e.source + ' · ' : ''}
          {fmt(e.date)} · {A[j].name}
          {e.other != null ? ' · ' + A[e.other].name : e.internal ? ' · Account cash' : ''}
        </small>
      </span>
      {style.amount}
    </>,
    [n, ...(e.note ? [e.type] : []), style.label].join(', '),
    'line',
  )
}
function eventDetails(i) {
  const e = db.events[i]
  const editable = e.canClassify
  const statement = e.type === 'Payment' && A[e.id].type === 'Credit card'
  const footer = editable
    ? act(
        'Edit transaction',
        () => {
          editTransaction(i)
        },
        'pencil',
        'primary',
      )
    : ''
  show(
    e.type + ' ' + (e.symbol || ''),
    <>
      <div className="transactionBody">
        <p>
          {fmt(e.date)} · {e.note || e.type}
        </p>
        {e.source ? <p>Income source · {e.source}</p> : ''}
        {stats([
          ['Amount', nativeMoney(A[e.id], e.amount)],
          ...(e.type === 'Transfer' ? [['Received',nativeMoney(A[e.other],e.received ?? e.amount)]] : []),
          ...(e.symbol
            ? [
                ['Units', num(e.units)],
                ['Price', usd(e.price)],
              ]
            : []),
        ])}
        {sequence(
          [e.id, e.other]
            .filter((j) => j != null)
            .map((j) =>
              act(A[j].name, () => {
                dismissDialog()
                nav(1, j)
              }),
            ),
        )}
        {statement ? (
          <div className="removeAction">
            {act(
              e.statement ? 'Change linked statement' : 'Link statement',
              () => {
                linkPayment(i)
              },
              'link',
            )}
          </div>
        ) : (
          ''
        )}
      </div>
      {cardFooter(footer)}
    </>,
  )
  modal.className = 'drawer account-settings-drawer'
  cardActions('transaction', () => confirmRemoval(i))
}
function confirmRemoval(i) {
  const e = db.events[i]
  const linked = [e.id, e.other].filter((id) => id != null).map((id) => A[id].name)
  deleteDrawer(
    'Delete transaction?',
    <>
      <p>
        {e.type} {e.symbol || ''} · {nativeMoney(A[e.id],e.amount)} · {fmt(e.date)}
      </p>
      <p>
        This removes the entry from {linked.join(' and ')} and recalculates balances and history. This cannot
        be undone.
      </p>
    </>,
    'Delete transaction',
    () => removeEntry(i),
  )
}
function removeEntry(i) {
  commit(
    {
      op: 'delete',
      key: db.events[i].key,
    },
    'Transaction deleted',
  )
}
function linkedGoals() {
  const rows = goals(Infinity, selected)
  return rows ? block('Linked goals', rows) : ''
}
function refreshLinkedGoals() {
  const root = $('#linkedGoals')
  if (root) {
    mountContent(root, linkedGoals())
  }
}
function upcoming() {
  return block('Upcoming',taskSummary(false),act('All tasks',()=>nav(6),'arrow-right'))
}
function alerts(hasUpdate = false) {
  return taskSummary(true, hasUpdate)
}
export function confirmCurrent(id) {
  const a = A[id]
  show(
    'Review balance',
    <>
      <div className="balanceSheet">
        <div className="row">
          {tile(glyph(a), tone(id))}
          <div>
            {a.name}
            <small>{a.bank || typeLabel(a)}</small>
          </div>
        </div>
        <strong>{nativeMoney(a, book(a).value)}</strong>
        <small>Last checked {fmt(a.checked)}</small>
      </div>
      <div className="reviewActions">
        {act(
          'Confirm balance',
          () => {
            confirmBalance(id)
          },
          'check',
          'primary',
        )}
        {act(
          inv(a) ? 'Review holdings' : 'Update balance',
          inv(a)
            ? () => {
                dismissDialog()
                nav(1, id)
              }
            : () => {
                updateBalance(id)
              },
          'pencil',
          'outline',
        )}
      </div>
    </>,
  )
}
function updateBalance(id) {
  const a = A[id],
    before = book(a).value
  drawer(
    'Update balance',
    <>
      <div className="balanceSheet">
        <div className="row">
          {tile(glyph(a), tone(id))}
          <div>
            {a.name}
            <small>Current balance · {nativeMoney(a, before)}</small>
          </div>
        </div>
      </div>
      {money('New balance (' + currencyOf(a) + ')', 'amount', before)}
      {dateField('As of')}
      <div id="preview"></div>
    </>,
    'Save balance',
    (d) => {
      transact({
        id,
        type: 'Valuation',
        amount: round(+d.amount),
        date: d.date,
        note: 'Balance updated',
      })
    },
  )
  const refresh = () => {
    mountContent(
      $('#preview'),
      <p>
        Balance change {signed(+field('amount').value - book(a, age(field('date').value || TODAY)).value, undefined, currencyOf(a))}
      </p>,
    )
  }
  field('amount').oninput = field('date').oninput = refresh
  refresh()
  field('amount').focus()
  field('amount').select()
}
function directoryActions(a) {
  if (a.closed) return ''
  const id = a.id
  const [name, glyphName, run] =
    a.type === 'Credit card'
      ? book(a).value > 0
        ? [
            'Record payment',
            'banknote',
            () => {
              trade(id, 'Payment')
            },
          ]
        : [
            'Record statement',
            'receipt',
            () => {
              trade(id, 'Statement')
            },
          ]
      : inv(a)
        ? [
            'Trade',
            'arrow-left-right',
            () => {
              trade(id, 'Buy')
            },
          ]
        : cash(a)
          ? [
              'Deposit or withdraw',
              'arrow-down-up',
              () => {
                cashFlow(id)
              },
            ]
          : debt(a)
            ? [
                'Record payment',
                'banknote',
                () => {
                  trade(id, 'Payment')
                },
              ]
            : [
                'Update valuation',
                'pencil',
                () => {
                  trade(id, 'Valuation')
                },
              ]
  return (
    <>
      <button className="rowShortcut" title={name} aria-label={`${name} for ${a.name}`} onClick={run}>
        {icon(glyphName)}
      </button>
      {button(
        () => {
          actions(id)
        },
        icon('ellipsis'),
        'Actions for ' + a.name,
        'rowMenu',
      )}
    </>
  )
}
function cardStats(tx) {
  const usd = value => nativeMoney(A[selected],value)
  const bills = tx.filter((e) => e.type === 'Statement').map((e) => e.amount)
  const paid = tx.filter((e) => e.type === 'Payment')
  return stats([
    ['Average statement', bills.length ? usd(sum(bills) / bills.length) : '—'],
    ['Highest statement', bills.length ? usd(Math.max(...bills)) : '—'],
    ['Last payment', paid.length ? usd(paid.at(-1).amount) : '—'],
    ['Total payments', usd(sum(paid.map((e) => e.amount)))],
  ])
}
export {
  act,
  block,
  card,
  empty,
  refreshLinkedGoals,
  alerts,
  status,
  details,
  signed,
  stats,
  options,
  activityIcons,
  activityRow,
  selector,
  movers,
  holdings,
  allocation,
  security,
  chart,
  wealth,
  upcoming,
  stale,
  directoryActions,
  quotesInfo,
}
function confirmBalance(id) {
  commit(
    {
      op: 'confirm',
      key: A[id].key,
    },
    'Balance confirmed',
  )
}
