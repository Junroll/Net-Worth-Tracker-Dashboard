import { currencyOf, currencyCodes, currencyName, exchange } from '../core/fx'
import { display } from '../core/preferences'
import { nativeMoney, reporting, converted } from '../core/model'
import { newTask } from './tasks'
import { newSchedule } from './IncomeSchedules'
import { mountContent, sequence, insertContent } from './render'
import {
  typeLabel,
  A,
  inv,
  inflows,
  cash,
  earnedTypes,
  debt,
  book,
  titles,
  live,
  round,
  qty,
  num,
  db,
  liabilityTypes,
  assetTypes,
  accountTypes,
  TODAY,
  fmt,
  openStatements,
  transactions,
  statementOptions,
  cardNote,
} from '../core/model'
import { options, act, activityIcons, signed } from './views'
import {
  modal,
  resetExit,
  dismissDialog,
  render,
  nav,
  $,
  selected,
  ticker,
  icon,
  button,
  show,
  usd,
  cardActions,
  sum,
} from './app'
import { marketKind } from './markets'
import { Buckets } from './buckets'
import { transact, commit } from './api'
import { requiredSources } from '../core/income'
import { syncCalendar, searchField, dateField, institutionField } from './pickers'
import { Goals } from './goals'
import { historyState } from './history'
const input = (
  label,
  n,
  v: string | number = '',
  type: React.HTMLInputTypeAttribute = 'text',
  attr: React.InputHTMLAttributes<HTMLInputElement> = {
    required: true,
  },
) => (
  <label>
    {label}
    <input name={n} type={type} defaultValue={v} {...attr} />
  </label>
)
const money = (label, n, v: string | number = '', min = 0) =>
  input(label, n, v, 'number', {
    required: true,
    step: '.01',
    min,
    max: 999999999,
  })
const pick = (label, n, opts, v, attr: React.SelectHTMLAttributes<HTMLSelectElement> = {}) => (
  <label>
    {label}
    <select name={n} {...attr} defaultValue={v}>
      {options(opts)}
    </select>
  </label>
)
const check = (label, n, v) => (
  <label className="check">
    <input type="checkbox" name={n} defaultChecked={v} />
    {label}
  </label>
)
const accountOptions = (list) =>
  list.map((a) => [
    a.id,
    a.name + (a.bank ? ' · ' + a.bank : typeLabel(a) !== a.name ? ' · ' + typeLabel(a) : ''),
  ])
const listNames = (arr) => arr.map((n) => [n, n])
const field = (n) => modal.querySelector('[name="' + n + '"]')
function drawer(
  label: string,
  content: React.ReactNode,
  submit: string,
  cb: (fields: Record<string, string>) => void,
) {
  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    try {
      cb(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>)
    } catch (err) {
      modal.querySelector('[role=alert]').textContent = err instanceof Error ? err.message : String(err)
    }
  }
  resetExit()
  modal.className = 'drawer'
  mountContent(
    modal,
    <>
      <div className="between">
        <h2>{label}</h2>
        {act(
          'Close',
          () => {
            dismissDialog()
          },
          'x',
          'squared',
        )}
      </div>
      <form onSubmit={handleSubmit}>
        {content}
        <div role="alert"></div>
        <div className="end">
          <button className="primary">{submit}</button>
        </div>
      </form>
    </>,
  )
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
function done(msg, dest?) {
  dismissDialog()
  if (dest != null) {
    if (location.hash === '#Accounts/' + A[dest].key) render()
    else nav(1, dest)
  } else render()
  notifySaved(msg)
}
function notifySaved(msg) {
  $('.toast')?.remove()
  let el = document.createElement('div')
  el.className = 'toast'
  el.role = 'status'
  el.textContent = msg
  document.body.append(el)
  setTimeout(() => el.remove(), 3000)
}
function deleteDrawer(title, body, label, confirm) {
  drawer(title, body, label, confirm)
  modal.querySelector('.end button').className = 'danger'
}
function cardFooter(action) {
  return action ? <div className="cardFooter">{action}</div> : ''
}
const quickActions: [string, string, () => void][] = [
  ['Transaction', 'arrow-left-right', () => trade(selected, '', ticker)],
  ['Account', 'wallet', () => create()],
  ['Holding', 'chart-candlestick', () => trade(A[selected] && inv(A[selected]) ? selected : -1, 'Buy')],
  ['Asset', 'house', () => create('asset')],
  ['Liability', 'credit-card', () => create('liability')],
  ['Goal', 'target', () => plan(true)],
  ['Task', 'calendar', () => plan(false)],
  ['Schedule', 'calendar-days', () => newSchedule()],
]
function startQuick(index) {
  const menu = $('#createMenu')
  if (menu?.matches(':popover-open')) menu.hidePopover()
  quickActions[index][2]()
}
// A narrow desktop window still supports Quick Add shortcuts.
const touchInput = matchMedia('(any-pointer: coarse)')
const preciseInput = matchMedia('(any-pointer: fine)')
const quickKeysEnabled = () => !touchInput.matches || preciseInput.matches
function syncQuickKeys() {
  const menu = $('#createMenu')
  if (!menu) return
  const enabled = quickKeysEnabled()
  menu.querySelectorAll('button').forEach((item, index) => {
    if (enabled) item.setAttribute('aria-keyshortcuts', String(index + 1))
    else item.removeAttribute('aria-keyshortcuts')
  })
}
touchInput.addEventListener?.('change', syncQuickKeys)
preciseInput.addEventListener?.('change', syncQuickKeys)
export function setupQuickMenu() {
  let el = $('#createMenu')
  if (!el) {
    el = document.createElement('div')
    el.id = 'createMenu'
    el.popover = 'auto'
    document.body.append(el)
    mountContent(
      el,
      quickActions.map(([name, glyph], index) => (
        <button key={name} type="button" onClick={() => startQuick(index)}>
          {icon(glyph)}
          {name}
          <kbd aria-hidden="true">{index + 1}</kbd>
        </button>
      )),
    )
  }
  syncQuickKeys()
}
function quick() {
  $('#createMenu').togglePopover()
}
function actions(id) {
  const a = A[id]
  const items = inv(a)
    ? [
        [
          'Trade',
          'arrow-left-right',
          () => {
            trade(id, 'Buy')
          },
        ],
        [
          'Manage cash',
          'wallet',
          () => {
            cashFlow(id)
          },
        ],
      ]
    : types(a).map((type) => [
        type,
        activityIcons[type],
        () => {
          trade(id, type)
        },
      ])
  const tiles = sequence(
    items.map(([type, glyph, run]) => {
      const label = type === 'Valuation' ? 'Update value' : type
      const tone =
        inflows.includes(type) || type === 'Payment'
          ? 'credit'
          : ['Withdraw', 'Charge', 'Borrow'].includes(type)
            ? 'debit'
            : 'neutral'
      return button(
        run,
        <>
          {icon(glyph)}
          <span>{label}</span>
        </>,
        label,
        'shortcut ' + tone,
      )
    }),
  )
  const grid = (
    <div
      className="shortcutGrid"
      style={{
        '--columns': items.length > 4 ? 3 : Math.min(items.length, 2),
      }}
    >
      {tiles}
    </div>
  )
  show(
    a.name,
    grid,
    button(
      () => {
        manage(id)
      },
      icon('settings-2'),
      'Settings',
      'shortcutSettings',
    ),
  )
}
export function types(a) {
  return inv(a)
    ? ['Buy', 'Sell', 'Deposit', 'Withdraw']
    : cash(a)
      ? ['Deposit', 'Withdraw', 'Transfer', ...earnedTypes, 'Interest', 'Dividend', 'Valuation']
      : a.type === 'Credit card'
        ? ['Statement', 'Payment', 'Charge', 'Valuation']
        : debt(a)
          ? [a.type === 'Loan' ? 'Borrow' : 'Charge', 'Payment', 'Valuation']
          : a.type === 'Money owed to me'
            ? ['Repayment', 'Valuation']
            : ['Valuation']
}
function cashFlow(id) {
  trade(id, 'Deposit', '', true)
}
function trade(id = -1, kind = '', sym = '', cashOnly = false, market = '') {
  if (sym && !kind) kind = 'Buy'
  const owns = (a) => book(a).rows.some((h) => h.s === sym)
  const crypto =
    sym && (titles[sym] ? ['BTC', 'ETH'].includes(sym) : live().some((a) => a.type === 'Crypto' && owns(a)))
  const list = live()
    .filter((a) => !market || marketKind(a) === market)
    .filter((a) =>
      cashOnly
        ? a.id === id
        : (!kind || types(a).includes(kind)) && (!sym || owns(a) || (a.type === 'Crypto') === crypto),
    )
  if (sym) list.sort((a, b) => Number(owns(b)) - Number(owns(a)))
  if (!list.length)
    return show(
      'No eligible account',
      act(
        'Create account',
        () => {
          create()
        },
        'plus',
        'primary',
      ),
    )
  const chosen = list.find((a) => a.id === id) || list[0]
  drawer(
    cashOnly ? 'Manage cash' : sym ? 'Trade ' + sym : kind === 'Buy' ? 'Trade' : 'Record transaction',
    <>
      {pick('Account', 'id', accountOptions(list), chosen.id)}
      <div id="entry"></div>
      <div id="preview"></div>
    </>,
    'Save transaction',
    (d) => {
      let a = A[+d.id],
        e: {
          id: number
          type: string
          amount: number
          date: string
          note: string
          source?: string
          statement?: string
          symbol?: string
          price?: number
          units?: number
          internal?: boolean
          received?: number
          other?: number
        } = {
          id: a.id,
          type: d.income || d.type,
          amount: round(+d.amount),
          date: d.date,
          note: d.note.trim(),
        }
      if (earnedTypes.includes(e.type)) e.source = d.source?.trim() || ''
      if (d.statement) e.statement = d.statement
      if (d.symbol) {
        e.symbol = symbol(d.symbol)
        e.price = +d.price
        e.units = qty(+d.units)
        if (!e.units || !e.price || Math.abs(round(e.units * e.price) - e.amount) > 0.009)
          throw Error('Check the quantity, price and total.')
      }
      if (d.other === 'internal') e.internal = true
      else if (d.other && d.other !== '-1') e.other = +d.other
      if (d.type === 'Transfer' && e.other == null) throw Error('Create another cash account first.')
      if (e.type === 'Transfer' && currencyOf(a) !== currencyOf(A[e.other])) {
        if (!(+d.received > 0)) throw Error('Enter the amount received.')
        e.received = round(+d.received)
      }
      Buckets.attach(e)
      transact(e)
    },
  )
  function entry() {
    const a = A[+field('id').value],
      b = book(a)
    const trading = inv(a) && !cashOnly
    const sides = trading ? ['Buy', 'Sell'] : cashOnly ? ['Deposit', 'Withdraw'] : null
    const allowSell = !!(sym ? owns(a) : b.rows.length)
    const initialSide = kind === 'Sell' && !allowSell ? 'Buy' : sides?.includes(kind) ? kind : sides?.[0]
    mountContent(
      $('#entry'),
      <>
        {sides ? (
          <div className="sides" role="group" aria-label={trading ? 'Trade direction' : 'Cash movement'}>
            <input type="hidden" name="type" defaultValue={initialSide} />
            {sequence(
              sides.map((t) => (
                <button
                  type="button"
                  data-side={t}
                  disabled={t === 'Sell' && !allowSell}
                  title={t === 'Sell' && !allowSell ? 'No units held in this account' : undefined}
                >
                  {t}
                </button>
              )),
            )}
          </div>
        ) : (
          pick('Transaction', 'type', listNames(types(a)), kind)
        )}
        <div id="transactionFields" style={{display:"contents"}}></div>
      </>,
    )
    field('type').onchange = fields
    $('#entry')
      .querySelectorAll('[data-side]')
      .forEach(
        (btn) =>
          (btn.onclick = () => {
            if (btn.dataset.side === field('type').value) return
            const prior = Object.fromEntries(new FormData(modal.querySelector('form')))
            field('type').value = btn.dataset.side
            fields()
            const same = !trading || field('symbol').value === prior.symbol
            for (const key of ['note', 'date', 'price', 'units', 'amount', 'other']) {
              if (!field(key) || !(key in prior) || (!same && !['note', 'date'].includes(key))) continue
              field(key).value = prior[key]
              if (key === 'date') syncCalendar(field(key))
            }
            field('amount').dispatchEvent(
              new Event('input', {
                bubbles: true,
              }),
            )
          }),
      )
    function fields() {
      let t = field('type').value,
        isTrade = ['Buy', 'Sell'].includes(t),
        sell = t === 'Sell',
        funding = live().filter((x) => cash(x) && x !== a && (t === 'Transfer' || currencyOf(x) === currencyOf(a)))
      $('#entry')
        .querySelectorAll('[data-side]')
        .forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.side === t)))
      modal.querySelector('.end button').textContent = sides
        ? 'Record ' + t.toLowerCase()
        : 'Save transaction'
      // Replace the whole host, including imperative bucket controls and listeners.
      const priorSymbol = field('symbol')?.value.toUpperCase()
      mountContent($('#transactionFields'), <div id="specific" />)
      if (a.type === 'Credit card' && ['Statement', 'Payment'].includes(t)) return cardFields(a, t, funding)
      const previous = priorSymbol
      let initial =
        sym ||
        (previous && (!sell || b.rows.some((h) => h.s === previous)) ? previous : sell ? b.rows[0]?.s : '') ||
        ''
      let security = sym ? (
        <>
          <input type="hidden" name="symbol" defaultValue={sym} />
          <div className="instrument">
            <strong>{sym}</strong>
            <small>{num(b.rows.find((r) => r.s === sym)?.units || 0)} units held</small>
          </div>
        </>
      ) : sell ? (
        pick(
          'Holding',
          'symbol',
          b.rows.map((h) => [h.s, h.s + ' · ' + num(h.units) + ' held']),
          initial,
          {
            required: true,
          },
        )
      ) : (
        searchField('Ticker', 'symbol', initial, 'VOO', 12)
      )
      mountContent(
        $('#specific'),
        <>
          {cashOnly && t === 'Deposit' ? pick('Type', 'income', listNames(inflows), 'Deposit') : ''}
          {isTrade ? (
            <>
              {security}
              <div className="pair">
                {input('Price per unit ($)', 'price', db.quotes[initial] || '', 'number', {
                  step: 'any',
                  min: '0.00000001',
                  required: true,
                })}
                {input('Units', 'units', '', 'number', {
                  step: 'any',
                  min: '0.0000000001',
                  required: true,
                })}
              </div>
            </>
          ) : (
            ''
          )}
          {money(
            (t === 'Valuation' ? 'Current value' : 'Amount') + ' (' + currencyOf(a) + ')',
            'amount',
            t === 'Valuation' ? b.value : '',
            t === 'Valuation' ? 0 : 0.01,
          )}
          {dateField()}
          {isTrade || ['Transfer', 'Payment', 'Repayment'].includes(t)
            ? pick(
                sell
                  ? 'Sale proceeds to'
                  : ['Transfer', 'Repayment'].includes(t)
                    ? 'Deposit into'
                    : 'Pay from',
                'other',
                [
                  ...(t === 'Transfer' ? [] : [[-1, 'External / untracked']]),
                  ...(isTrade ? [['internal', 'Cash in ' + a.name]] : []),
                  ...accountOptions(funding),
                ],
                -1,
                {
                  required: true,
                },
              )
            : ''}
          {((cashOnly && t === 'Deposit') || earnedTypes.includes(t)) && sourceInput()}
          {input('Note (optional)', 'note', '', 'text', {
            maxLength: 70,
            placeholder: 'Add a description',
          })}
        </>,
      )
      if (field('income') || earnedTypes.includes(t)) {
        syncSource(field('income') || field('type'))
      }
      if (t === 'Transfer') {
        const other = field('other')
        const panel = document.createElement('div')
        other.closest('label').after(panel)
        function suggest() {
          const target = currencyOf(A[+other.value])
          const source = currencyOf(a)
          if (!other.value || source === target) {
            panel.replaceChildren()
            return
          }
          const rate = exchange(1,source,target,field('date').value || TODAY)
          const amount = round(+field('amount').value * rate)
          panel.replaceChildren()
          const label = document.createElement('label')
          label.textContent = 'Amount received (' + target + ')'
          const input = document.createElement('input')
          input.name = 'received'
          input.type = 'number'
          input.required = true
          input.min = input.step = '0.01'
          input.value = amount > 0 ? String(amount) : ''
          const note = document.createElement('small')
          note.textContent = Number.isFinite(rate)
            ? '1 ' + source + ' ≈ ' + num(rate) + ' ' + target + ' · Adjust to match the actual deposit.'
            : 'No reference rate available. Enter the actual deposit.'
          label.append(input,note)
          panel.append(label)
          input.dispatchEvent(new Event('input',{bubbles:true}))
        }
        for (const el of [other,field('amount'),field('date')]) el.addEventListener('input', suggest)
        suggest()
      }
      Buckets.mount(a, t)
      let last = 'units',
        computed = 'units'
      function preview(changed) {
        let price = field('price'),
          units = field('units'),
          amount = field('amount')
        let content: React.ReactNode = ''
        if (isTrade) {
          let s = field('symbol').value.trim().toUpperCase(),
            h = b.rows.find((x) => x.s === s) || {
              units: 0,
              basis: 0,
            }
          if (changed === 'symbol') price.value = Object.hasOwn(db.quotes, s) ? db.quotes[s] : ''
          if (changed === 'price' || changed === 'symbol') computed = ''
          if (changed === 'amount' || changed === 'units') last = changed
          if (
            (!+price.value || computed === 'price') &&
            +units.value &&
            +amount.value &&
            changed !== 'price'
          ) {
            price.value = qty(+amount.value / +units.value)
            computed = 'price'
          } else if (+price.value) {
            if (last === 'amount') units.value = +amount.value ? qty(+amount.value / +price.value) : ''
            else amount.value = +units.value ? round(+price.value * +units.value) : ''
          }
          const after = qty(h.units + (sell ? -1 : 1) * +units.value)
          content = (
            <>
              <small>Enter two values to calculate the third. Use the execution price.</small>
              <p>
                Units now <b>{num(h.units)}</b>
              </p>
              <p>
                After trade <b>{num(after)}</b>
              </p>
            </>
          )
          if (after > 0)
            content = (
              <>
                {content}
                <p>
                  Average cost{' '}
                  <b>{usd(sell ? h.basis / h.units : (h.basis + Number(amount.value)) / after)}</b>
                </p>
              </>
            )
          if (sell && h.units)
            content = (
              <>
                {content}
                <p>Estimated realized gain {signed(+amount.value - (h.basis / h.units) * +units.value)}</p>
              </>
            )
          if (field('other')?.value === 'internal')
            content = (
              <>
                {content}
                <p>
                  Cash after trade <b>{usd(b.funds + (sell ? 1 : -1) * +amount.value)}</b>
                </p>
              </>
            )
          if (field('other')?.value >= 0)
            content = (
              <>
                {content}
                <p>
                  Cash after trade{' '}
                  <b>{usd(book(A[+field('other').value]).funds + (sell ? 1 : -1) * +amount.value)}</b>
                </p>
              </>
            )
        } else
          content = (
            <p>
              Current {inv(a) ? 'cash' : 'balance'} <b>{nativeMoney(a,b.funds)}</b>
            </p>
          )
        mountContent($('#preview'), content)
      }
      $('#specific').oninput = (e) => preview(e.target.name)
      preview('symbol')
    }
    fields()
  }
  field('id').onchange = entry
  entry()
}
function symbol(v) {
  v = v.trim().toUpperCase()
  if (!Object.hasOwn(db.quotes, v) && !/^[A-Z][A-Z0-9.-]{0,11}$/.test(v))
    throw Error('Enter a ticker using letters, numbers, dots or hyphens.')
  return v
}
function visibility(a) {
  return (
    <>
      {check('Include in net worth', 'include', a.include)}
      {check('Show on overview', 'visible', a.visible)}
      {pick(
        'Review balance every',
        'remind',
        [
          [0, 'Never'],
          [30, '30 days'],
          [90, '90 days'],
          [180, '6 months'],
          [365, 'Year'],
        ],
        a.remind,
      )}
    </>
  )
}
function create(group = 'account') {
  const initial = group === 'liability' ? liabilityTypes : group === 'asset' ? assetTypes : accountTypes
  const tracking = [
    ['Other investment', 'Investments and cash'],
    ['Other cash', 'Cash balance'],
    ['Other asset', 'Manual asset value'],
    ['Other liability', 'Debt balance'],
  ]
  drawer(
    'New ' + group,
    <>
      {pick('Type', 'kind', listNames(initial), initial[0])}
      <div id="customType"></div>
      {input('Name', 'name', '', 'text', {
        required: true,
        maxLength: 38,
      })}
      <div id="attributes"></div>
      {dateField('Opening date')}
      <div id="preferences"></div>
    </>,
    'Create',
    (d) => {
      const a = {
        id: A.length,
        name: String(d.name).trim(),
        type: d.tracking || d.kind,
        customLabel: d.customLabel?.trim() || '',
        currency: d.currency || 'USD',
        bank: d.bank?.trim() || '',
        start: d.date,
        opening: +d.amount,
        checked: TODAY,
        include: !!d.include,
        visible: !!d.visible,
        remind: +d.remind,
        apy: +d.apy || 0,
        stocks: {},
      }
      if (!a.name || A.some((x) => x.name.toLowerCase() === a.name.toLowerCase()))
        throw Error('Choose a distinct account name.')
      for (let row of modal.querySelectorAll('.initial')) {
        let [s, q, p] = [...row.querySelectorAll('input')].map((x) => x.value)
        if (!s && !q && !p) continue
        s = symbol(s)
        if (!+q || !+p || +q > 1e10 || +p > 1e10 || a.stocks[s])
          throw Error('Enter one complete row per ticker.')
        a.stocks[s] = [+q, +p]
      }
      commit(
        {
          ...a,
          op: 'create',
          day: a.start,
          amount: a.opening,
        },
        'Created ' + a.name,
      )
    },
  )
  function rebuild() {
    let a = {
      type: field('tracking')?.value || field('kind').value,
    }
    mountContent(
      $('#attributes'),
      <>
        {inv(a) ? <small>Market prices and investment accounts use USD.</small> :
          pick('Account currency', 'currency', currencyCodes.map(c => [c,currencyName(c)]), display.currency)}
        {inv(a) || (cash(a) && a.type !== 'Physical cash') || debt(a) ? institutionField() : ''}
        {money(
          inv(a) ? 'Uninvested cash ($)' : debt(a) ? 'Outstanding balance' : 'Starting value',
          'amount',
          0,
        )}
        {rateField(a)}
        {inv(a) ? (
          <>
            <div id="opening"></div>
            <button
              type="button"
              className="sub"
              onClick={() => {
                openingRow()
              }}
            >
              + Add opening holding
            </button>
            <p className="info">
              Use the original average price for cost basis. Until market prices arrive, Lumen uses the
              opening price.
            </p>
          </>
        ) : (
          ''
        )}
      </>,
    )
    mountContent(
      $('#preferences'),
      visibility({
        include: a.type !== 'Money owed to me',
        visible: group === 'account',
        remind: inv(a) ? 90 : assetTypes.includes(a.type) ? 180 : 30,
      }),
    )
  }
  field('kind').onchange = () => {
    const custom = field('kind').value === 'Other'
    mountContent(
      $('#customType'),
      custom ? (
        <>
          {input('Custom type (optional)', 'customLabel', '', 'text', {
            maxLength: 38,
            placeholder: 'e.g. Workplace plan',
          })}
          {pick('Track as', 'tracking', tracking, 'Other investment')}
        </>
      ) : (
        ''
      ),
    )
    if (custom) field('tracking').onchange = rebuild
    rebuild()
  }
  rebuild()
}
function openingRow() {
  insertContent(
    $('#opening'),
    'beforeend',
    <div className="initial">
      {input('Ticker', 'sym')}
      {input('Units', 'qty', '', 'number', {
        step: 'any',
        min: '.00000001',
      })}
      {input('Avg. price', 'price', '', 'number', {
        step: 'any',
        min: '.00000001',
      })}
      <button
        type="button"
        aria-label="Remove row"
        onClick={(event) => {
          event.currentTarget.parentElement.remove()
        }}
      >
        ×
      </button>
    </div>,
  )
}
function manage(id = selected) {
  let a = A[id]
  drawer(
    'Account settings',
    <>
      {a.type.startsWith('Other ')
        ? input('Custom type (optional)', 'customLabel', a.customLabel || '', 'text', {
            maxLength: 38,
          })
        : ''}
      {input('Name', 'name', a.name, 'text', {
        required: true,
        maxLength: 38,
      })}
      <p>Account currency · {currencyOf(a)}</p>
      {institutionField(a.bank)}
      {rateField(a)}
      {visibility(a)}
      {a.closed ? (
        <>
          <p>Archived accounts retain their history.</p>
          {act(
            'Restore account',
            () => {
              restoreAccount(id)
            },
            'archive-restore',
          )}
        </>
      ) : (
        ''
      )}
    </>,
    'Save changes',
    (d) => {
      if (
        !String(d.name).trim() ||
        A.some((x) => x !== a && x.name.toLowerCase() === String(d.name).trim().toLowerCase())
      )
        throw Error('Choose a distinct name.')
      commit(
        {
          op: 'edit',
          key: a.key,
          name: String(d.name).trim(),
          customLabel: d.customLabel?.trim() || '',
          bank: d.bank.trim(),
          ...rateEdit(a, d),
          visible: !!d.visible,
          include: !!d.include,
          remind: +d.remind,
          closed: !!a.closed,
        },
        'Settings saved',
      )
    },
  )
  if (field('apy')) field('apy').oninput = editRate
  modal.classList.add('account-settings-drawer')
  cardActions(
    'account',
    () => confirmAccountDeletion(id),
    a.closed
      ? null
      : () => {
          drawer(
            'Archive account?',
            <p>
              Archive {a.name}? Its balance will leave your totals starting today. Earlier history stays
              intact. Unsaved settings will be discarded.
            </p>,
            'Archive account',
            () => {
              commit(
                {
                  op: 'archive_account',
                  key: a.key,
                  closed: true,
                },
                'Account archived',
              )
            },
          )
        },
  )
}
function restoreAccount(id) {
  commit(
    {
      op: 'archive_account',
      key: A[id].key,
      closed: false,
    },
    'Account restored',
  )
}
function confirmAccountDeletion(id) {
  const a = A[id]
  deleteDrawer(
    'Delete account?',
    <p>
      This permanently deletes <strong>{a.name}</strong>, its holdings, transactions and historical balances.
      This cannot be undone.
    </p>,
    'Delete account',
    () => deleteFinancialAccount(id),
  )
}
function deleteFinancialAccount(id) {
  commit(
    {
      op: 'delete_account',
      key: A[id].key,
    },
    'Account deleted',
  )
}
function plan(isGoal) {
  if (isGoal) return Goals.edit()
  newTask()
}
document.onkeydown = (e) => {
  if (!(e.target instanceof HTMLElement)) return
  if (!quickKeysEnabled() || modal.open || e.defaultPrevented || e.isComposing || e.repeat) return
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault()
    quick()
    $('#createMenu:popover-open button')?.focus()
    return
  }
  if (!$('#createMenu:popover-open')) return
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !/^[1-9]$/.test(e.key)) return
  if (Number(e.key) > quickActions.length) return
  if (
    e.target.isContentEditable ||
    e.target.closest('input,textarea,select,[role=textbox],[role=combobox],[role=spinbutton]')
  )
    return
  e.preventDefault()
  startQuick(Number(e.key) - 1)
}
function rateField(a) {
  if (!['Savings', 'Checking'].includes(a.type)) return ''
  const entry = input(
    a.id == null ? 'Opening APY (%)' : 'Annual percentage yield (APY %)',
    'apy',
    a.apy ?? 0,
    'number',
    {
      min: '0',
      step: 'any',
      required: true,
    },
  )
  if (a.id == null) return entry
  const rates = (Object.entries(a.apyHistory || {}) as [string, number][]).sort(([a], [b]) =>
    b.localeCompare(a),
  )
  const prior = a.undatedApy ?? (rates.length ? null : a.apy)
  const history = sequence(
    rates.map(([day, value]) => (
      <div className="between">
        <span>{fmt(day)}</span>
        <strong>{num(value)}%</strong>
      </div>
    )),
  )
  return (
    <>
      {entry}
      <div className="rateChange" hidden>
        {dateField('Effective date')}
        <small>A change replaces any rate for the same date. Your latest dated rate is current.</small>
      </div>
      <details className="rateHistory">
        <summary>APY history</summary>
        {history}
        {prior == null ? (
          ''
        ) : (
          <div className="between">
            <span>Start date unknown</span>
            <strong>{num(prior)}%</strong>
          </div>
        )}
        <button
          className="sub"
          type="button"
          onClick={() => {
            editRate()
          }}
        >
          Record a dated rate
        </button>
      </details>
    </>
  )
}
function editRate() {
  $('.rateChange').hidden = false
}
function rateEdit(a, d) {
  if (d.apy == null || ($('.rateChange').hidden && +d.apy === +a.apy)) return {}
  if (d.date < a.start || d.date > TODAY) throw Error('Choose a date between account opening and today.')
  return {
    apy: +d.apy,
    apyEffective: d.date,
  }
}
function sourceInput(value = '', bulk = false) {
  return searchField('Income source', 'source', value, bulk ? 'Leave blank to keep existing sources' : 'Search or enter a name', 100)
}
function syncSource(control,bulk=false) {
  const source = field('source')
  const update = () => {
    source.disabled = !earnedTypes.includes(control.value)
    source.closest('.lookup').hidden = source.disabled
    source.required = !bulk && requiredSources.includes(control.value)
    source.closest('label').firstChild.textContent = source.required || bulk ? 'Income source' : 'Income source (optional)'
  }
  control.addEventListener('change', update)
  update()
}
function editTransaction(i?) {
  const bulk = i == null
  const entries = bulk ? [...historyState.picks] : [db.events[i]]
  if (!entries.length) return
  const first = entries[0],
    count = entries.length
  const summary = bulk
    ? count + ' selected · ' + reporting(sum(entries.map((e) => converted(A[e.id],e.amount,e.date))))
    : A[first.id].name + ' · ' + nativeMoney(A[first.id],first.amount) + ' · ' + fmt(first.date)
  const choices = bulk ? [['', 'Choose a type'], ...listNames(inflows)] : listNames(inflows)
  const message = count === 1 ? 'Transaction updated' : count + ' transactions updated'
  drawer(
    bulk ? 'Reclassify transactions' : 'Edit transaction',
    <>
      <p>{summary}</p>
      {pick('Transaction type', 'type', choices, bulk ? '' : first.type, {
        required: true,
      })}
      {sourceInput(bulk ? '' : first.source, bulk)}
      <small>Amounts, accounts, dates and notes stay unchanged. Only income types keep a source.</small>
    </>,
    bulk && count > 1 ? 'Apply to ' + count + ' transactions' : 'Save changes',
    (d) => {
      const source = bulk && !d.source?.trim() ? null : d.source?.trim() || ''
      commit(
        {
          op: 'classify',
          keys: entries.map((e) => e.key),
          type: d.type,
          source,
        },
        message,
      )
    },
  )
  syncSource(field('type'),bulk)
}
function cardFields(a, t, funding) {
  const pay = t === 'Payment'
  const bills = pay ? openStatements(a.id) : []
  const last = transactions(a.id)
    .filter((e) => e.type === 'Payment')
    .at(-1)
  const source = funding.find((x) => x.id === last?.other)
  const balance = book(a).value
  const chosen = bills.length === 1 ? bills[0].key : ''
  const form = $('#specific')
  mountContent(
    form,
    <>
      {pay ? pick('Statement', 'statement', statementOptions(bills, currencyOf(a)), chosen) : ''}
      {money((pay ? 'Payment amount' : 'Statement amount') + ' (' + currencyOf(a) + ')', 'amount', '', 0.01)}
      {dateField(t + ' date')}
      {pay
        ? pick(
            'Pay from',
            'other',
            [[-1, 'External / untracked'], ...accountOptions(funding)],
            source?.id ?? -1,
          )
        : ''}
      {input('Note (optional)', 'note', '', 'text', {
        maxLength: 70,
      })}
    </>,
  )
  const amount = field('amount'),
    note = field('note')
  let custom = false
  function update(reset) {
    const bill = bills.find((b) => b.key === field('statement')?.value)
    const date = field('date').value
    if (!custom) note.value = cardNote(bill?.date || date, t)
    if (reset && pay) amount.value = bill?.remaining ?? (bills.length ? '' : balance || '')
    amount.max = String(bill?.remaining ?? 999999999)
    const after = round(balance + (pay ? -1 : 1) * Number(amount.value))
    mountContent(
      $('#preview'),
      <>
        <p>
          Balance after entry <b>{nativeMoney(a,after)}</b>
        </p>
        <small>
          {pay
            ? 'Records a payment in Lumen only. Choose External / untracked if you already recorded the withdrawal.'
            : 'Enter only new charges for this cycle. Exclude previous balances and individually recorded purchases.'}
        </small>
      </>,
    )
  }
  modal.querySelector('.end button').textContent = 'Record ' + t.toLowerCase()
  form.oninput = (e) => {
    if (e.target === note) custom = true
    update(e.target.name === 'statement')
  }
  update(true)
}
function linkPayment(i) {
  const e = db.events[i]
  const bills = openStatements(e.id, e).filter((b) => b.date <= e.date && b.remaining >= e.amount)
  drawer(
    'Link payment',
    <>
      <p>
        {A[e.id].name} · {fmt(e.date)} · {nativeMoney(A[e.id],e.amount)}
      </p>
      {pick('Statement', 'statement', statementOptions(bills, currencyOf(A[e.id])), e.statement || '')}
      <small>Linking keeps your balances and funding account unchanged.</small>
    </>,
    'Save changes',
    (d) => {
      commit(
        {
          op: 'link_payment',
          key: A[e.id].key,
          payment: e.key,
          statement: d.statement,
        },
        'Payment updated',
      )
    },
  )
}
export {
  notifySaved,
  done,
  drawer,
  input,
  pick,
  money,
  cardFooter,
  field,
  deleteDrawer,
  check,
  quick,
  create,
  trade,
  cashFlow,
  manage,
  editTransaction,
  actions,
  linkPayment,
  plan,
}
