import { goalInput, goalStorage, goalText, ensureRates } from '../core/planningFx'
import { display, currencyText } from '../core/preferences'
import { exchange, rateOn } from '../core/fx'
import { sequence } from './render'
import { A, db, TODAY, live, inv, ago, round, totalAt, converted, book, age, fmt, debt } from '../core/model'
import { request, commit } from './api'
import { sum, tile, icon, liveValue, button, show, modal, cardActions, $, render } from './app'
import { Buckets } from './buckets'
import { act, signed } from './views'
import { cardFooter, drawer, deleteDrawer, money, pick, check, input, field } from './forms'
import { Constellations } from './constellations'
import { dateField } from './pickers'
const Goals = (() => {
  const priorities = ['Essential', 'Important', 'Aspirational']
  const kinds = {
    links: 'Accounts & buckets',
    worth: 'Total net worth',
    invest: 'All investment accounts',
    assets: 'Total assets',
    manual: 'Manual contributions',
  }
  const tabs = ['Active', 'Achieved', 'Fulfilled', 'Archived', 'Constellations']
  let tab = 0,
    list = [],
    year
  const account = (x) => A.find((a) => a.key === x.split(':')[0])
  const linked = (g, id) => g.kind === 'links' && g.links.some((x) => account(x)?.id === id)
  function install() {
    list = db.goals || []
    year = TODAY.slice(0, 4)
    for (const g of list) {
      if (g.kind === 'links' && g.links.some((x) => !account(x))) g.kind = 'review'
      if (!g.first && !g.fulfilled && !g.archived && read(g).status === 1) {
        g.pending = request(
          {
            action: 'observe',
            id: g.id,
            revision: g.revision,
          },
          null,
          '/goals',
        )
          .then((r) => {
            g.revision = r.revision
            g.first = r.first
          })
          .catch((error) => console.warn('Could not record goal achievement', error))
      }
    }
  }
  function saveGoal(g, action, fields, message) {
    return commit(
      {
        op: 'trackGoal',
        action,
        id: g.id || 0,
        ...fields,
      },
      message,
    )
  }
  function afterSave(id) {
    const g = list.find((x) => x.id === id)
    if (g) tab = goalTab(g, read(g).status)
  }
  function sources(g) {
    if (g.kind === 'review') return []
    if (g.kind === 'invest')
      return live()
        .filter(inv)
        .map((a) => a.key)
    return g.links
  }
  function label(x) {
    const [, k] = x.split(':'),
      a = account(x)
    return a.name + (k ? ' · ' + (a.buckets?.items.find((b) => b.key === +k)?.name || 'Deleted bucket') : '')
  }
  function value(g, d = 0) {
    const date = ago(d)
    if (g.kind === 'manual')
      return round(
        sum(
          g.entries
            .filter((e) => e.date <= date && (!g.annual || e.date.slice(0, 4) === date.slice(0, 4)))
            .map((e) => e.amount),
        ),
      )
    if (g.kind === 'assets') return totalAt(d, 'Assets', 'USD')
    if (g.kind === 'worth') return totalAt(d, 'Net worth', 'USD')
    return round(
      sum(
        sources(g).map((x) => {
          const [, k] = x.split(':'),
            a = account(x)
          return converted(a, k ? (Buckets.allocations(a, date).get(+k) || 0) / 100 : book(a, d).value,date,'USD')
        }),
      ),
    )
  }
  const tint = (i) => ['#b4a0ff', '#7acaff', '#67dbb7', '#f7b980', '#f5a4bd'][list[i].color % 5]
  const cashText = (n) => goalText(n,TODAY)
  function read(g) {
    const v = g.frozen ?? value(g),
      gap = Math.max(0, round(g.target - v)),
      pct = Math.max(0, (v / g.target) * 100)
    const status = g.archived ? 3 : g.fulfilled ? 2 : gap || !Number.isFinite(v) ? 0 : 1
    const due = g.annual ? (g.fulfilled || year).slice(0, 4) + '-12-31' : g.due
    const months = due ? Math.ceil(-age(due) / 30.4375) : 0
    const need = months > 0 ? Math.ceil((gap / months) * 100) / 100 : gap
    return {
      v,
      gap,
      pct,
      status,
      due,
      need,
    }
  }
  function goalTab(g, status) {
    return g.constellation && !g.archived && !g.fulfilled ? 4 : status
  }
  function entries(t) {
    return list
      .map((g, i) => ({
        g,
        i,
        ...read(g),
      }))
      .filter((x) => goalTab(x.g, x.status) === t)
      .sort((a, b) => a.g.p - b.g.p || (a.due || 'z').localeCompare(b.due || 'z'))
  }
  const featured = () => [...entries(0), ...entries(1)].filter((x) => x.g.kind !== 'review')
  const description = (g) =>
    g.kind === 'links'
      ? g.links.map(label).join(' + ')
      : (kinds[g.kind] || 'Review tracking source') +
        (g.annual ? ' · ' + (g.fulfilled || year).slice(0, 4) : '')
  const meter = (pct) => (
    <span className="gMeter">
      <i
        style={{
          width: `${Math.min(100, pct || 0)}%`,
        }}
      ></i>
    </span>
  )
  function card({ g, i, v, pct, due, need, status }) {
    const note =
      !Number.isFinite(v) ? 'Exchange rate unavailable' : g.kind === 'review'
        ? 'Edit to reconnect'
        : status === 3
          ? 'Archived'
          : status === 2
            ? 'Fulfilled ' + fmt(g.fulfilled)
            : status === 1
              ? 'Target reached'
              : g.first
                ? 'Previously achieved'
                : due
                  ? due < TODAY
                    ? 'Past target date'
                    : due === TODAY
                      ? 'Due today'
                      : cashText(need) + ' / mo needed'
                  : g.pace
                    ? cashText(g.pace) + ' / mo planned'
                    : 'No target date'
    return (
      <button
        className="gCard"
        style={{
          '--gc': tint(i),
        }}
        onClick={() => {
          Goals.open(i)
        }}
      >
        <span className="between">
          <span className="gIdentity">
            {tile(g.icon, tint(i))}
            <span>
              <b>{g.name}</b>
              <small>{description(g)}</small>
            </span>
          </span>
          {icon('chevron-right')}
        </span>
        <span className="between gNumbers">
          <span>
            <strong>{liveValue('goal:' + g.id, cashText(v))}</strong> <small>of {cashText(g.target)}</small>
          </span>
          <b>{liveValue('progress:' + g.id, Number.isFinite(pct) ? Math.floor(pct) + '%' : '—')}</b>
        </span>
        {meter(pct)}
        <span className="between gMeta">
          <small>
            {priorities[g.p]}
            {due ? ' · Target ' + fmt(due) : ''}
          </small>
          <small>{note}</small>
        </span>
      </button>
    )
  }
  function presentation() {
    return {
      tab,
      tabs: tabs.map((label, i) => ({
        label,
        count: entries(i).length,
      })),
      cards: sequence(entries(tab).map(card)),
    }
  }
  function compact(limit, id) {
    return sequence(
      featured()
        .filter(({ g }) => id < 0 || linked(g, id))
        .slice(0, limit)
        .map(({ g, i, v, pct }) =>
          button(
            () => {
              Goals.open(i)
            },
            <>
              {tile(g.icon, tint(i))}
              <span
                style={{
                  '--gc': tint(i),
                }}
              >
                {g.name}
                <small>
                  {liveValue('goal:' + g.id, cashText(v))} of {cashText(g.target)}
                </small>
                {meter(pct)}
              </span>
              {liveValue('progress:' + g.id, Number.isFinite(pct) ? Math.floor(pct) + '%' : '—')}
            </>,
            g.name,
            'line',
          ),
        ),
    )
  }
  function graph(g) {
    if (g.kind === 'review') return <p>Edit this goal to select a tracking source.</p>
    const end = g.fulfilled || TODAY,
      span = g.annual ? Math.min(180, age(end.slice(0, 4) + '-01-01') - age(end)) : 180
    const vals = Array.from(
      {
        length: span + 1,
      },
      (_, i) => value(g, age(end) + span - i),
    )
    if (g.fulfilled) vals[span] = g.frozen
    for(let i=0;i<vals.length;i++) vals[i]=exchange(vals[i],'USD',display.currency,ago(age(end)+span-i))
    if(vals.some(v=>!Number.isFinite(v)))return <p>Historical exchange rates unavailable for this chart.</p>
    const lo = Math.min(...vals),
      hi = Math.max(...vals)
    const line = vals
      .map(
        (v, i) =>
          (i ? 'L' : 'M') +
          (400 * i) / (span || 1) +
          ' ' +
          (hi === lo ? 58 : 106 - (96 * (v - lo)) / (hi - lo)),
      )
      .join('')
    return (
      <>
        <svg
          className="gPlot"
          viewBox="0 0 400 120"
          role="img"
          aria-label={`Balance from ${currencyText(vals[0],display.currency)} to ${currencyText(vals.at(-1),display.currency)}`}
        >
          <path d={`${line}V120H0Z`} fill="currentColor" opacity=".08" />
          <path d={line} stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="round" />
        </svg>
        <div className="between">
          <small>{fmt(ago(age(end) + span))}</small>
          <small>{fmt(end)}</small>
        </div>
      </>
    )
  }
  function open(i) {
    const g = list[i],
      { v, pct, gap, status, due, need } = read(g)
    const row = (n, t) => (
      <div className="between gInfo">
        <small>{n}</small>
        <span>{t}</span>
      </div>
    )
    const action = (n, method, ic, cls = 'sub') => act(n, () => Goals[method](i), ic, cls)
    let details = (
      <>
        {row('Priority', priorities[g.p])}
        {row('Remaining', cashText(gap))}
      </>
    )
    if (due)
      details = (
        <>
          {details}
          {row('Target date', fmt(due))}
        </>
      )
    if (g.pace)
      details = (
        <>
          {details}
          {row('Monthly target', cashText(g.pace))}
        </>
      )
    if (gap && due > TODAY)
      details = (
        <>
          {details}
          {row('Needed per month', cashText(need))}
        </>
      )
    if (g.first)
      details = (
        <>
          {details}
          {row(gap ? 'Previously achieved' : 'Achieved', fmt(g.first))}
        </>
      )
    if (g.fulfilled)
      details = (
        <>
          {details}
          {row('Fulfilled', fmt(g.fulfilled))}
        </>
      )
    if (g.kind === 'manual') {
      const start = Math.min(
        90,
        Math.max(0, ...g.entries.map((e) => age(e.date))),
        g.annual ? age(year + '-01-01') : 90,
      )
      const added = sum(g.entries.filter((e) => age(e.date) <= start).map((e) => e.amount))
      if (start >= 30 && added > 0 && gap && !g.annual)
        details = (
          <>
            {details}
            {row('Estimated at recent pace', fmt(ago(-Math.ceil((gap * (start + 1)) / added))))}
          </>
        )
      details = (
        <>
          {details}
          <h3>Contributions</h3>
          {sequence([...g.entries].reverse().map((e) => row(fmt(e.date), signed(exchange(e.amount,'USD',display.currency,e.date), undefined, display.currency)))) || (
            <small>No contributions yet.</small>
          )}
        </>
      )
    }
    const footer = g.archived
      ? action('Restore goal', 'archive', 'archive-restore', 'primary')
      : g.fulfilled
        ? ''
        : action('Edit goal', 'edit', 'pencil', 'primary')
    const controls = g.archived ? (
      ''
    ) : (
      <>
        {g.kind === 'manual' && !g.fulfilled ? action('Record contribution', 'add', 'plus', 'primary') : ''}
        {status === 1 ? action('Mark fulfilled', 'fulfill', 'check', 'primary') : ''}
      </>
    )
    show(
      g.name,
      <>
        <div
          className="gDetail"
          style={{
            '--gc': tint(i),
          }}
        >
          <small>{description(g)}</small>
          <div className="between gNumbers">
            <span>
              <strong>{liveValue('goal:' + g.id, cashText(v))}</strong> <small>of {cashText(g.target)}</small>
            </span>
            <b>{liveValue('progress:' + g.id, Number.isFinite(pct) ? Math.floor(pct) + '%' : '—')}</b>
          </div>
          {meter(pct)}
          {graph(g)}
          {details}
          <div className="gControls">{controls}</div>
        </div>
        {cardFooter(footer)}
      </>,
    )
    modal.className = 'drawer account-settings-drawer'
    cardActions(
      'goal',
      () => remove(i),
      g.archived
        ? null
        : () => {
            drawer(
              'Archive goal?',
              <p>Move {g.name} to Archived? Its progress history and milestone links will be preserved.</p>,
              'Archive goal',
              () => Goals.archive(i),
            )
          },
    )
  }
  function remove(i) {
    const g = list[i]
    if (!g) return
    const history = g.entries.length ? 'progress history and manual contributions' : 'progress history'
    deleteDrawer(
      'Delete goal?',
      <>
        {Constellations.uses(g) ? (
          <p>Linked milestones will lose their tracking until you choose another goal.</p>
        ) : (
          ''
        )}
        <p>
          Delete <strong>{g.name}</strong> and its {history}? This cannot be undone.
        </p>
        <p>Your accounts, buckets, and transactions will stay unchanged.</p>
      </>,
      'Delete goal',
      () => {
        if (list[i] !== g) return
        saveGoal(g, 'delete', {}, 'Goal deleted')
      },
    )
  }
  function add(i) {
    const g = list[i]
    drawer(
      'Record contribution',
      <>
        <p>{g.name} · Updates only this goal.</p>
        {money('Amount ('+display.currency+')', 'amount', '', 0.01)}
        {dateField()}
      </>,
      'Record contribution',
      (d) => {
        if (d.date > TODAY) throw Error('Choose today or earlier.')
        if(!rateOn(display.currency,d.date)){
          const form=modal.querySelector('form')
          const alert=form.querySelector('[role=alert]')
          alert.textContent='Checking the exchange rate…'
          const submit=form.querySelector('button[type=submit],button.primary')
          if(submit)submit.disabled=true
          ensureRates([display.currency],d.date).then(ok=>{
            if(!modal.open||!form.isConnected)return
            if(submit)submit.disabled=false
            alert.textContent=''
            if(field('date').value!==d.date||field('amount').value!==d.amount)return
            if(ok)form.requestSubmit()
            else alert.textContent='No exchange rate available for '+d.date+'.'
          })
          return
        }
        saveGoal(
          g,
          'add',
          {
            day: d.date,
            amount: goalStorage(+d.amount,d.date),
          },
          'Contribution recorded',
        )
      },
    )
  }
  function settings(
    g: { links?: string[]; kind?: string; annual?: boolean; target?: number; p?: number; pace?: number } = {},
    inline = false,
  ) {
    const choices = live()
      .filter((a) => !debt(a))
      .flatMap((a) => [
        a.key,
        ...(a.buckets?.items || []).filter((b) => !b.closed).map((b) => a.key + ':' + b.key),
      ])
    const links = sequence(
      choices.map((x) => (
        <label key={x} className={`check ${x.includes(':') ? 'gChild' : ''}`}>
          <input type="checkbox" name="link" defaultValue={x} defaultChecked={g.links?.includes(x)} />
          {label(x)}
        </label>
      )),
    )
    return (
      <>
        {pick(inline ? 'Goal tracks' : 'Track', 'kind', Object.entries(kinds), g.kind || 'links')}
        <div id="gLinks">
          <small>Choose whole accounts or individual buckets.</small>
          {links || <p>No accounts available.</p>}
        </div>
        <div id="gManual">{check('Reset contributions each January', 'annual', g.annual)}</div>
        {money('Target ('+display.currency+')', 'target', goalInput(g.target,TODAY), 0.01)}
        {pick(
          'Priority',
          'priority',
          priorities.map((n, i) => [i, n]),
          g.p ?? 1,
        )}
        {input('Monthly target ('+display.currency+', optional)', 'pace', goalInput(g.pace,TODAY), 'number', {
          min: '0',
          step: '.01',
        })}
      </>
    )
  }
  function dateSettings(g) {
    return (
      <div id="gDated">
        {check('Set a target date', 'dated', g.due)}
        <div id="gDate">{dateField('Target date', g.due || ago(-365), true)}</div>
      </div>
    )
  }
  function syncSettings(enabled = true) {
    const manual = enabled && field('kind').value === 'manual'
    $('#gLinks').hidden = field('kind').value !== 'links'
    $('#gManual').hidden = !manual
    $('#gDated').hidden = manual && field('annual').checked
    $('#gDate').hidden = !field('dated').checked
  }
  function goalDraft(data, validate = true, original?:{target?:number,pace?:number}) {
    const d = Object.fromEntries(data)
    const name = String(d.name).trim(),
      kind = d.kind,
      annual = kind === 'manual' && !!d.annual
    const links = kind === 'links' ? data.getAll('link') : []
    if (validate) {
      if (!name) throw Error('Enter a goal name.')
      if (kind === 'links' && !links.length) throw Error('Select at least one account or bucket.')
      if (links.some((x) => x.includes(':') && links.includes(x.split(':')[0])))
        throw Error('Select the full account or its buckets to avoid counting money twice.')
      if (!(Number(d.target) > 0)) throw Error('Enter a target amount.')
    }
    return {
      name,
      kind,
      links,
      annual,
      target: goalStorage(+d.target,TODAY,original?.target,validate),
      pace: goalStorage(Number(d.pace||0),TODAY,original?.pace,validate),
      p: +d.priority,
      due: !annual && d.dated ? d.date : null,
    }
  }
  function edit(i?) {
    const g = list[i] || {
      name: '',
      kind: live().some(a=>!debt(a)) ? 'links' : 'manual',
      links: [],
      p: 1,
      entries: [],
      icon: 'target',
    }
    drawer(
      list[i] ? 'Edit goal' : 'New goal',
      <>
        {input('Name', 'name', g.name, 'text', {
          maxLength: 100,
          required: true,
        })}
        {settings(g)}
        {dateSettings(g)}
      </>,
      list[i] ? 'Save changes' : 'Create goal',
      () => {
        const { name, kind, links, annual, target, pace, p, due } = goalDraft(
          new FormData(modal.querySelector('form')), true, g,
        )
        if (g.entries.length && kind !== 'manual')
          throw Error('Keep manual tracking for recorded contributions.')
        saveGoal(
          g,
          'save',
          {
            name,
            kind,
            links,
            annual,
            amount: target,
            pace,
            priority: p,
            due,
          },
          'Goal saved',
        )
      },
    )
    for (const key of ['kind', 'annual', 'dated']) field(key).onchange = () => syncSettings()
    syncSettings()
  }
  return {
    settings,
    dateSettings,
    syncSettings,
    goalDraft,
    tint,
    all: () => list,
    balance: (g) => g.frozen ?? value(g),
    install,
    afterSave,
    open,
    remove,
    edit,
    add,
    compact,
    presentation,
    featured,
    switchTo(i) {
      tab = i
      render()
    },
    archive(i) {
      const g = list[i]
      saveGoal(g, g.archived ? 'restore' : 'archive', {}, g.archived ? 'Goal restored' : 'Goal archived')
    },
    fulfill(i) {
      const g = list[i]
      drawer(
        'Mark fulfilled?',
        <p>Keep {g.name} complete even if the balance drops later.</p>,
        'Mark fulfilled',
        () => saveGoal(g, 'fulfill', {}, 'Goal fulfilled'),
      )
    },
  }
})()
function goals(limit = 100, id = -1) {
  return Goals.compact(limit, id)
}
export { Goals, goals }
