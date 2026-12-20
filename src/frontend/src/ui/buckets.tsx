import { currencyOf } from '../core/fx'
import { nativeMoney } from '../core/model'
import { decimalText } from '../core/preferences'
import { sequence, mountContent, region, replaceContent } from './render'
import { icon, sum, $, modal, show, cardActions, paused, selected } from './app'
import { cash, TODAY, book, age, A, transactions, inflows, fmt, ago, earnedTypes } from '../core/model'
import { commit } from './api'
import { block, signed, act } from './views'
import { drawer, input, pick, money, cardFooter, field } from './forms'
import { dateField } from './pickers'
const Buckets = (() => {
  const colors = ['#b49aff', '#71c6fe', '#65dbbb', '#ffb681', '#f397bb', '#e5cc72']
  const icons = [
    'shield-check',
    'car',
    'plane',
    'house',
    'graduation-cap',
    'gift',
    'wallet',
    'heart',
    'shopping-bag',
    'umbrella',
  ]
  const base = {
    key: 0,
    name: 'Unallocated',
    color: '#83849b',
    icon: 'wallet',
  }
  const cents = (x) => Math.round(+x * 100),
    moneyText = (a,x) => nativeMoney(a,x / 100)
  const state = (a) =>
    (a.buckets ??= {
      items: [],
      moves: [],
      next: 1,
    })
  const active = (a) => state(a).items.filter((x) => !x.closed)
  const items = (a) => [...active(a), base]
  const get = (a, k) => state(a).items.find((x) => x.key === k) || base
  const eligible = (a) => cash(a) && !a.closed
  const btn = (text, action, cls = 'sub') => (
    <button type="button" className={cls} onClick={action}>
      {text}
    </button>
  )
  const badge = (b) => (
    <i
      className="bkIcon"
      style={{
        '--ink': b.color,
      }}
    >
      {icon(b.icon)}
    </i>
  )
  function allocations(a, date = TODAY) {
    const m = new Map<number, number>(state(a).items.map((b) => [b.key, 0]))
    const add = (k, v) => {
      if (k) m.set(k, (m.get(k) || 0) + v)
    }
    for (const e of state(a).moves)
      if (e.date <= date) {
        add(e.from, -e.amount)
        add(e.to, e.amount)
      }
    for (const e of a.history) if (e.date <= date) for (const [k, v] of partsFor(e, a.id) || []) add(k, v)
    m.set(0, cents(book(a, age(date)).funds) - sum([...m.values()]))
    return m
  }
  const drafts = []
  const partsFor = (e, id) => (e.id === id ? e.parts : e.other === id ? e.otherParts : null)
  function change(a, action, fields, message) {
    return commit(
      {
        op: 'bucket',
        key: a.key,
        action,
        ...fields,
      },
      message,
    )
  }
  function chart(a, values, draft = null, moving = false) {
    const interactive = !!draft
    const total = sum([...values.values()]),
      hole = 68
    const pt = (r, t) => [110 + r * Math.sin(t), 110 - r * Math.cos(t)].join(' ')
    let start = 0
    const slices = sequence(
      items(a).map((b) => {
        const v = values.get(b.key)
        if (v <= 0 || total <= 0) return ''
        const end = start + (Math.PI * 2 * v) / total - 0.00001,
          large = end - start > Math.PI ? 1 : 0
        const path =
          'M' +
          pt(101, start) +
          ' A101 101 0 ' +
          large +
          ' 1 ' +
          pt(101, end) +
          ' L' +
          pt(hole, end) +
          (hole ? ' A68 68 0 ' + large + ' 0 ' + pt(hole, start) : '') +
          ' Z'
        start = end + 0.00001
        const on = interactive && (draft.split ? draft.parts.has(b.key) : draft.key === b.key)
        const label = b.name + ' · ' + moneyText(a,v)
        return (
          <path
            data-slice={b.key}
            d={path}
            fill={b.color}
            opacity={interactive && !on ? 0.56 : 1}
            onClick={
              moving
                ? () => {
                    Buckets.choose(b.key)
                  }
                : interactive
                  ? () => {
                      Buckets.select(draft.side, b.key)
                    }
                  : () => {
                      Buckets.history(a.id, b.key)
                    }
            }
          >
            <title>{label}</title>
          </path>
        )
      }),
    )
    return (
      <div className="bkDisc">
        <svg viewBox="0 0 220 220" aria-hidden="true">
          <circle cx="110" cy="110" r="84" stroke="#ffffff12" strokeWidth="34" fill="none" />
          {slices}
        </svg>
        {hole ? (
          <div>
            <small>{interactive ? 'After' : 'Balance'}</small>
            <strong>{moneyText(a,total)}</strong>
          </div>
        ) : (
          ''
        )}
      </div>
    )
  }
  const collapsed = new Map()
  const storageKey = (key) => 'lumen.buckets.collapsed.' + key
  function isCollapsed(key) {
    if (!collapsed.has(key)) {
      try {
        collapsed.set(key, localStorage.getItem(storageKey(key)) === '1')
      } catch {}
    }
    return collapsed.get(key) === true
  }
  function toggle(button) {
    const panel = document.getElementById(button.getAttribute('aria-controls'))
    const key = button.dataset.account
    panel.hidden = !panel.hidden
    button.setAttribute('aria-expanded', String(!panel.hidden))
    collapsed.set(key, panel.hidden)
    try {
      localStorage.setItem(storageKey(key), panel.hidden ? '1' : '0')
    } catch {}
  }
  function section(a) {
    if (!eligible(a)) return ''
    if (!active(a).length && !state(a).items.length)
      return (
        <div className="bkStart">
          {btn(<>{icon('plus')} Create bucket</>, () => {
            Buckets.edit(a.id)
          })}
        </div>
      )
    const values = allocations(a),
      total = cents(book(a).funds)
    const rows = sequence(
      items(a).map((b) =>
        btn(
          <>
            {badge(b)}
            <span>{b.name}</span>
            <small>{total ? decimalText((100 * values.get(b.key)) / total, 1) : 0}%</small>
            <strong>{moneyText(a,values.get(b.key))}</strong>
            {icon('chevron-right')}
          </>,
          () => {
            Buckets.history(a.id, b.key)
          },
          'bkRow',
        ),
      ),
    )
    const past = state(a).items.filter((b) => b.closed)
    const hidden = isCollapsed(a.key)
    const heading = (
      <button
        type="button"
        className="bkToggle"
        data-account={a.key}
        aria-expanded={!hidden}
        aria-controls="bucketPanel"
        onClick={(event) => {
          Buckets.toggle(event.currentTarget)
        }}
      >
        Buckets{icon('chevron-down')}
      </button>
    )
    return block(
      heading,
      <div id="bucketPanel" className="bkPanel" hidden={hidden}>
        <div>{chart(a, values)}</div>
        <div>
          {rows}
          {past.length ? (
            <details>
              <summary>Archived buckets</summary>
              {sequence(
                past.map((b) =>
                  btn(b.name, () => {
                    Buckets.history(a.id, b.key)
                  }),
                ),
              )}
            </details>
          ) : (
            ''
          )}
        </div>
      </div>,
      <div className="row">
        {active(a).length
          ? btn(<>{icon('arrow-left-right')} Move funds</>, () => {
              Buckets.transfer(a.id)
            })
          : ''}
        {btn(<>{icon('plus')} New bucket</>, () => {
          Buckets.edit(a.id)
        })}
      </div>,
    )
  }
  function edit(id, key?) {
    const a = A[id],
      s = state(a),
      b = get(a, key),
      i = s.items.length
    const opts = (list, chosen, isColor) => (
      <div className="bkChoices">
        {sequence(
          list.map((v) => (
            <label title={v}>
              <input
                type="radio"
                aria-label={v}
                name={isColor ? 'color' : 'icon'}
                defaultValue={v}
                defaultChecked={chosen === v}
              />
              <i
                style={
                  isColor
                    ? {
                        background: v,
                      }
                    : undefined
                }
              >
                {isColor ? '' : icon(v)}
              </i>
            </label>
          )),
        )}
      </div>
    )
    drawer(
      key ? 'Edit bucket' : 'New bucket',
      <>
        {input('Bucket name', 'name', key ? b.name : '', 'text', {
          required: true,
          maxLength: 32,
          placeholder: 'Travel',
        })}
        <small>Color</small>
        {opts(colors, key ? b.color : colors[i % colors.length], true)}
        <small>Icon</small>
        {opts(icons, key ? b.icon : icons[i % icons.length], false)}
        {key ? (
          pick(
            'Position',
            'order',
            active(a).map((_, j) => [j, j + 1]),
            active(a).indexOf(b),
          )
        ) : (
          <>
            {money('Allocate from Unallocated ('+currencyOf(a)+')', 'amount', 0)}
            <small>{moneyText(a,allocations(a).get(0))} available</small>
            {dateField('Starting date')}
          </>
        )}
      </>,
      key ? 'Save changes' : 'Create bucket',
      (d) => {
        change(
          a,
          key ? 'edit' : 'create',
          {
            bucket: key || 0,
            name: String(d.name).trim(),
            color: d.color,
            icon: d.icon,
            position: +d.order || 0,
            amount: d.amount || 0,
            day: d.date || TODAY,
          },
          key ? 'Bucket updated' : 'Bucket created',
        )
      },
    )
  }
  function transfer(id) {
    const a = A[id],
      values = allocations(a)
    const rows = sequence(
      items(a).map((b) => (
        <div
          className="bkPick"
          data-key={b.key}
          style={{
            '--ink': b.color,
          }}
        >
          {btn(
            <>
              <i></i>
              <span>{b.name}</span>
              <small>{moneyText(a,values.get(b.key))}</small>
              <b></b>
            </>,
            () => {
              Buckets.choose(b.key)
            },
            'bkChoose',
          )}
        </div>
      )),
    )
    drawer(
      'Move funds',
      <>
        <div id="movePicker">
          <div className="between">
            <strong aria-live="polite">Select source</strong>
            {btn('Reset', () => {
              Buckets.resetMove()
            })}
          </div>
          {chart(a, values, false, true)}
          {rows}
        </div>
        {money('Amount ('+currencyOf(a)+')', 'amount', '', 0.01)}
        {dateField()}
        <small>Your account balance stays the same.</small>
      </>,
      'Move funds',
      (d) => {
        if (target == null) throw Error('Select a source and destination.')
        change(
          a,
          'move',
          {
            origin: source,
            target,
            amount: d.amount,
            day: d.date,
          },
          'Funds moved',
        )
      },
    )
    resetMove()
  }
  let source, target
  function resetMove() {
    source = target = null
    highlight()
  }
  function choose(k) {
    if (source == null || target != null) {
      source = k
      target = null
    } else if (k === source) source = null
    else target = k
    highlight()
  }
  function highlight() {
    const root = $('#movePicker')
    root.querySelector('strong').textContent =
      source == null ? 'Move from' : target == null ? 'Move to' : 'Selected buckets'
    root.querySelector('button').disabled = source == null
    for (const row of root.querySelectorAll('[data-key]')) {
      const k = +row.dataset.key,
        role = k === source ? 'From' : k === target ? 'To' : ''
      row.querySelector('b').textContent = role
      row.classList.toggle('on', !!role)
      const slice = root.querySelector('[data-slice="' + k + '"]')
      if (slice) slice.style.opacity = source == null || role ? 1 : 0.48
    }
    modal.querySelector('[role=alert]').textContent = ''
  }
  function remove(id, k) {
    const a = A[id],
      b = get(a, k)
    if (!k || b === base) return
    drawer(
      'Delete bucket?',
      <>
        <p>
          Delete {b.name} and its allocation history? {moneyText(a,allocations(a).get(k))} will return to
          Unallocated. Your account balance and transactions will stay intact.
        </p>
        <p>This cannot be undone.</p>
      </>,
      'Delete bucket',
      () => {
        change(
          a,
          'delete',
          {
            bucket: k,
          },
          'Bucket deleted',
        )
      },
    )
    modal.querySelector('.end button').className = 'danger'
  }
  function archive(id, k) {
    const a = A[id],
      b = get(a, k),
      v = allocations(a).get(k)
    drawer(
      'Archive bucket',
      <p>
        {b.name} will return {moneyText(a,v)} to Unallocated. Its history will remain available.
      </p>,
      'Archive bucket',
      () => {
        change(
          a,
          'archive',
          {
            bucket: k,
          },
          'Bucket archived',
        )
      },
    )
  }
  function history(id, k, range = 180) {
    const a = A[id],
      b = get(a, k),
      last = b.closed || TODAY,
      first = b.created || a.start
    const span = Math.min(range, age(first) - age(last))
    const events = []
    for (const m of state(a).moves)
      if (m.from === k || m.to === k) {
        const incoming = m.to === k
        events.push([
          m.date,
          (incoming ? 'From ' : 'To ') + get(a, incoming ? m.from : m.to).name,
          (incoming ? 1 : -1) * m.amount,
        ])
      }
    for (const e of transactions(id)) {
      const part = partsFor(e, id)?.find(([key]) => key === k)
      if (part) events.push([e.date, e.type, part[1]])
      else if (!k && !partsFor(e, id)) {
        const sign =
          e.other === id ? (['Buy', 'Payment'].includes(e.type) ? -1 : 1) : inflows.includes(e.type) ? 1 : -1
        events.push([e.date, e.type, e.type === 'Valuation' ? null : sign * cents(e.other === id ? e.received ?? e.amount : e.amount)])
      }
    }
    if (!k) for (const mark of a.marks) events.push([mark.date, 'Opening balance', cents(mark.amount)])
    const days = [
      ...new Set([
        age(last) + span,
        age(last),
        ...events.map((e) => age(e[0])).filter((d) => d >= age(last) && d <= age(last) + span),
      ]),
    ].sort((x, y) => y - x)
    // Walk back from the current balance once, grouping same-day activity.
    const changes = new Map()
    for (const [date, , value] of events) changes.set(age(date), (changes.get(age(date)) || 0) + value)
    let balance = allocations(a, last).get(k) || 0
    const vals = Array(days.length)
    for (let i = days.length - 1; i >= 0; i--) {
      vals[i] = balance
      balance -= changes.get(days[i]) || 0
    }
    const x = (i) => (span ? 400 * (1 - (days[i] - age(last)) / span) : 400),
      low = Math.min(...vals),
      hi = Math.max(...vals)
    const y = (i) => (hi === low ? 64 : 116 - (104 * (vals[i] - low)) / (hi - low))
    const line = vals.map((_, i) => (i ? 'H' + x(i) + 'V' + y(i) : 'M0 ' + y(0) + 'H' + x(0))).join('')
    const links = sequence(
      [
        ['1M', 30],
        ['6M', 180],
        ['1Y', 365],
        ['All', Infinity],
      ].map(([t, r]) =>
        btn(
          t,
          () => {
            Buckets.history(id, k, Number(r))
          },
          range === r ? 'chosen' : '',
        ),
      ),
    )
    const list = sequence(
      events
        .sort((l, r) => r[0].localeCompare(l[0]))
        .map(([date, n, v]) => (
          <div className="bkEvent">
            <span>
              {n}
              <small>{fmt(date)}</small>
            </span>
            {v === null ? '—' : signed(v / 100, undefined, currencyOf(a))}
          </div>
        )),
    )
    const tools = b.closed ? (
      <small>Archived {fmt(last)}</small>
    ) : (
      <div className="row">
        {active(a).length
          ? btn(<>{icon('arrow-left-right')} Move funds</>, () => {
              Buckets.transfer(id)
            })
          : ''}
      </div>
    )
    const content = region(
      <div
        className="bkHistory"
        style={{
          '--ink': b.color,
        }}
      >
        <div className="between">
          <strong>{moneyText(a,vals.at(-1))}</strong>
          <div className="bkSwitch">{links}</div>
        </div>
        <svg viewBox="0 0 400 130">
          <path d="M0 12H400M0 64H400M0 116H400" stroke="#ffffff16" strokeDasharray="3 5" />
          <path d={`${line}V130H0Z`} fill="var(--ink)" opacity=".09" />
          <path d={line} stroke="var(--ink)" strokeWidth="2" fill="none" strokeLinejoin="round" />
          {sequence(
            vals.map((v, i) => (
              <circle cx={x(i)} cy={y(i)} r="3" fill="var(--ink)">
                <title>{`${fmt(ago(days[i]))} · ${moneyText(a,v)}`}</title>
              </circle>
            )),
          )}
        </svg>
        <div className="between">
          <small>{fmt(ago(days[0]))}</small>
          <small>{fmt(last)}</small>
        </div>
        {tools}
        <h3>Allocation history</h3>
        {list || <small>No activity yet</small>}
      </div>,
    )
    const current = modal.querySelector('.bkHistory')
    if (modal.open && current) {
      replaceContent(current, content)
      return
    }
    const footer = !k
      ? ''
      : b.closed
        ? act(
            'Restore bucket',
            () => {
              Buckets.restore(id, k)
            },
            'archive-restore',
            'primary',
          )
        : act(
            'Edit bucket',
            () => {
              Buckets.edit(id, k)
            },
            'pencil',
            'primary',
          )
    show(
      b.name,
      <>
        {content}
        {cardFooter(footer)}
      </>,
    )
    modal.className = 'drawer account-settings-drawer'
    if (k) cardActions('bucket', () => remove(id, k), b.closed ? null : () => archive(id, k))
  }
  function mount(a, t) {
    drafts.length = 0
    const transfer = t === 'Transfer',
      amount = field('amount')
    function setup(account, side, anchor) {
      drafts[side]?.root.remove()
      drafts[side] = null
      if (!account || !eligible(account) || !active(account).length) return
      const root = document.createElement('div')
      root.className = 'bucketEntry'
      anchor.closest('label').after(root)
      if (t === 'Interest') {
        mountContent(root, <small>Interest goes to Unallocated.</small>)
        return
      }
      const sign = side === 1 ? 1 : transfer || t === 'Withdraw' ? -1 : 1
      const title = transfer
        ? (side ? 'To' : 'From') + ' · ' + account.name
        : sign > 0
          ? 'Deposit into'
          : 'Withdraw from'
      const draft = {
        a: account,
        side,
        root,
        title,
        key: 0,
        split: false,
        parts: new Map(),
        sign,
        percent: false,
      }
      drafts[side] = draft
      update(draft)
    }
    if (!['Transfer', 'Interest', 'Deposit', 'Withdraw', ...earnedTypes].includes(t)) return
    setup(a, 0, amount)
    if (transfer) {
      const other = field('other')
      const receive = () => setup(other.value ? A[+other.value] : null, 1, other)
      other.addEventListener('input', receive)
      $('#specific').addEventListener('input', event => {
        if (event.target.name === 'received' && drafts[1]) update(drafts[1], false)
      })
      receive()
    }
    amount.addEventListener('input', () =>
      drafts.forEach((d) => {
        if (d) update(d, false)
      }),
    )
  }
  function compute(draft) {
    const { a, split, parts, percent, key, sign } = draft,
      total = cents((draft.side && field('received') || field('amount')).value)
    const values = allocations(a),
      entries = split ? [...parts] : [[key, total]]
    const assigned = sum(entries.map((x) => x[1]))
    const target = split && percent ? 10000 : total
    let error = '',
      used = 0,
      share = 0
    const result = []
    for (const [k, v] of entries) {
      share += v
      const portion = split && percent ? Math.round((total * share) / 10000) - used : v
      used += portion
      const next = values.get(k) + sign * portion
      if (next < 0)
        error =
          get(a, k).name +
          ' is short by ' +
          moneyText(a,-next) +
          '. Split the withdrawal or choose another bucket.'
      values.set(k, next)
      if (portion) result.push([k, sign * portion])
    }
    if (assigned !== target) {
      const n = Math.abs(target - assigned)
      error =
        (percent ? decimalText(n / 100, 2) + '%' : moneyText(a,n)) +
        (assigned > target ? ' over the total' : ' left to allocate')
    }
    return {
      result,
      values,
      error,
      total,
    }
  }
  function update(draft, rebuild = true) {
    const { a, sign, split, key, parts, percent } = draft
    const { root, side, title } = draft,
      balances = allocations(a)
    if (rebuild) {
      mountContent(
        root,
        <>
          <div className="between">
            <strong>{title}</strong>
          </div>
          <div className="bkGraphic"></div>
          <div className="between">
            {btn(split ? 'Single bucket' : '+ Split ' + (sign > 0 ? 'deposit' : 'withdrawal'), () => {
              Buckets.split(side)
            })}
            {split ? (
              <div className="bkSwitch">
                {btn(
                  currencyOf(a),
                  () => {
                    Buckets.unit(side, false)
                  },
                  percent ? '' : 'chosen',
                )}
                {btn(
                  'Percent',
                  () => {
                    Buckets.unit(side, true)
                  },
                  percent ? 'chosen' : '',
                )}
              </div>
            ) : (
              ''
            )}
          </div>
          {sequence(
            items(a).map((b) => {
              const on = split ? parts.has(b.key) : key === b.key
              return (
                <div
                  className={`bkPick ${on ? 'on' : ''}`}
                  style={{
                    '--ink': b.color,
                  }}
                >
                  {btn(
                    <>
                      <i></i>
                      <span>{b.name}</span>
                      <small data-after={b.key}></small>
                      {on ? icon('check') : ''}
                    </>,
                    () => {
                      Buckets.select(side, b.key)
                    },
                    'bkChoose',
                  )}
                  {split && on ? (
                    <input
                      type="number"
                      min="0"
                      step=".01"
                      inputMode="decimal"
                      aria-label={`${b.name} ${percent ? 'percentage' : currencyOf(a)}`}
                      placeholder={percent ? '%' : currencyOf(a)}
                      defaultValue={parts.get(b.key) / 100 || ''}
                      onInput={(event) => {
                        Buckets.amount(side, b.key, event.currentTarget.value)
                      }}
                    />
                  ) : (
                    ''
                  )}
                </div>
              )
            }),
          )}
          <div className="bkNotice" aria-live="polite"></div>
        </>,
      )
    }
    const { values, error, total } = compute(draft)
    const graphic = root.querySelector('.bkGraphic'),
      notice = root.querySelector('.bkNotice')
    const previous = new Map(
      [...graphic.querySelectorAll('path')].map((el) => [el.dataset.slice, el.getAttribute('d')]),
    )
    mountContent(graphic, chart(a, error ? balances : values, draft))
    if (!paused && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const path of graphic.querySelectorAll('path')) {
        const old = previous.get(path.dataset.slice),
          next = path.getAttribute('d')
        if (old && old !== next)
          path.animate(
            [
              {
                d: 'path("' + old + '")',
              },
              {
                d: 'path("' + next + '")',
              },
            ],
            {
              duration: 300,
              easing: 'ease-out',
            },
          )
      }
    }
    for (const [k, v] of balances) {
      const target = root.querySelector('[data-after="' + k + '"]')
      if (target)
        target.textContent = moneyText(a,v) + (values.get(k) !== v ? ' → ' + moneyText(a,values.get(k)) : '')
    }
    notice.textContent =
      error ||
      (!total
        ? 'Select a slice or bucket below.'
        : 'Balance after · ' + moneyText(a,cents(book(a).funds) + sign * total))
    notice.classList.toggle('loss', !!error)
  }
  function attach(e) {
    for (const draft of drafts) {
      if (!draft?.root.isConnected || e.type === 'Interest') continue
      const { a, side } = draft
      if (a.id !== (side ? e.other : e.id)) throw Error('Review the selected transfer accounts.')
      const { result, error } = compute(draft)
      if (error) throw Error(a.name + ' · ' + error)
      if (result.some(([k]) => k && e.date < get(a, k).created))
        throw Error(a.name + ' · The selected bucket did not exist on that date.')
      e[side ? 'otherParts' : 'parts'] = result
    }
  }
  function refresh() {
    const root = $('#accountBuckets')
    if (root && A[selected]) {
      mountContent(root, section(A[selected]))
    }
  }
  return {
    restore(id, k) {
      change(
        A[id],
        'restore',
        {
          bucket: k,
        },
        'Bucket restored',
      )
    },
    refresh,
    toggle,
    section,
    edit,
    history,
    transfer,
    archive,
    mount,
    attach,
    allocations,
    remove,
    choose,
    resetMove,
    split(side) {
      const draft = drafts[side]
      draft.split = !draft.split
      draft.parts = new Map([[draft.key, 0]])
      draft.percent = false
      update(draft)
    },
    unit(side, p) {
      const draft = drafts[side]
      if (draft.percent === p) return
      draft.percent = p
      for (const key of draft.parts.keys()) draft.parts.set(key, 0)
      update(draft)
    },
    amount(side, k, v) {
      const draft = drafts[side]
      draft.parts.set(k, cents(v))
      update(draft, false)
    },
    select(side, k) {
      const draft = drafts[side]
      const { parts, split } = draft
      if (split) {
        if (parts.has(k)) parts.delete(k)
        else parts.set(k, 0)
      } else draft.key = k
      update(draft)
    },
  }
})()
export { Buckets }
