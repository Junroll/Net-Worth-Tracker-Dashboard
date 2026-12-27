import { pageLabel } from '../core/preferences'
import { dueDeposits, IncomeNotices } from './IncomeSchedules'
import { currencyOf } from '../core/fx'
import { nativeMoney, converted, reporting } from '../core/model'
import { weekdays, weekIndex, regionalDate } from '../core/preferences'
import { dateField } from './pickers'
import { useState } from 'react';
import { Icon } from './Icon';
import { A, db, TODAY, age, ago, fmt, live, cash, inv, openStatements, book } from '../core/model';
import { nextDate, upcomingPayments, type TaskRecord } from '../core/tasks';
import type { Account } from '../core/ledger';
import { commit } from './api';
import { show, modal, dismissDialog, slideInSheet, cardActions, render, nav, page, pages, tile } from './app';
import { quick, trade, types } from './forms';
import { confirmCurrent, reminders, empty } from './views';
type Task = Omit<TaskRecord, 'account' | 'other'> & {
  account?: Account;
  other?: Account;
};
const colors = {
  Bills: '#ffbb83',
  Income: '#72ddbc',
  Investing: '#aa9aff',
  Savings: '#7ed5fa',
  Debt: '#ff9ba8',
  Taxes: '#ffcf79',
  General: '#a6adc4'
};
const make = (title: string, offset: number, cat: string, extra: Partial<Task> = {}): Task => ({
  id: 0,
  title,
  date: ago(-offset),
  cat,
  priority: 'Normal',
  repeat: 'Never',
  action: 'Reminder',
  checks: [],
  ...extra
});

function hydrate(row: TaskRecord): Task {
  const {
    account,
    other,
    ...fields
  } = row;
  return make(row.title, 0, 'General', {
    ...fields,
    account: A.find(a => a.key === account),
    other: A.find(a => a.key === other)
  });
}

function savedTemplate(t: TaskRecord) {
  return t.template && !t.hidden
}

function library() {
  return db.tasks.filter(savedTemplate).map(hydrate)
}

function persist(t: Task, message: string, remove = false, advance = false) {
  const {
    account,
    other,
    advanced,
    hidden,
    ...fields
  } = t;
  const draft = {
    ...fields,
    account: account?.key || '',
    other: other?.key || '',
    color: t.color || colors[t.cat],
    nextDate: advance && !advanced ? nextDate(t.date, t.repeat, t.anchor) : null
  };
  return commit({
    op: remove ? 'delete_task' : 'save_task',
    draft
  }, message);
}
const items = () => db.tasks.filter(t => !t.template).map(hydrate);
const ordered = () => items().filter(t => !t.done && !t.paused).sort((a, b) => a.date.localeCompare(b.date));
const short = d => regionalDate(new Date(d), undefined, d.slice(0, 4) !== TODAY.slice(0, 4));
const label = d => d === TODAY ? 'Today' : d === ago(-1) ? 'Tomorrow' : short(d);
const amount = t => t.amount ? nativeMoney(t.account,+t.amount) : '';
const I = ({
  n
}) => <span aria-hidden="true"><Icon name={n} /></span>;
let layout = 'List',
  tab = 'Upcoming',
  filter = '',
  month = 0,
  selectedDay = '';
function open(title, content) {
  show(title, content);
  modal.className = 'taskDialog';
}

function finish(t: Task, skip = false) {
  return persist({
    ...t,
    done: !t.done,
    skipped: skip
  }, skip ? 'Occurrence skipped' : t.done ? 'Task reopened' : 'Task completed', false, !t.done);
}

function record(t: Task, statement = '') {
  if (t.account.closed || t.other?.closed) return show('Archived account', <p>Update the linked account before recording a transaction.</p>);
  if (t.action === 'Sell' && !book(t.account).rows.some(r => !t.symbol || r.s === t.symbol)) return show('Holding unavailable', <p>Review the holding in this account before recording a sale.</p>);
  if (t.action === 'Review balance') return confirmCurrent(t.account.id);
  trade(t.account.id, t.action, t.symbol || '', inv(t.account) && ['Deposit', 'Withdraw'].includes(t.action));
  if (!modal.querySelector('form')) return;
  if (statement) {
    const select = modal.querySelector('[name=statement]');
    select.value = statement;
    select.dispatchEvent(new Event('input', {
      bubbles: true
    }));
    return;
  }
  const values = t.action === 'Payment' ? {
    amount: t.amount || undefined
  } : {
    other: t.other?.id,
    amount: t.amount || undefined,
    note: t.title.slice(0, 70)
  };
  for (const [key, val] of Object.entries(values)) {
    const el = modal.querySelector('[name="' + key + '"]');
    if (el && val != null) {
      el.value = String(val);
      el.dispatchEvent(new Event('input', {
        bubbles: true
      }));
    }
  }
}

function edit(t: Task = make('', 0, 'General'), template = false) {
  const existing = !!t.id,
    entity = template ? 'template' : 'task';
  open((existing ? 'Edit ' : 'New ') + entity, <Editor {...{
    t,
    template,
    existing
  }} />);
  if (existing) cardActions(entity, () => open('Delete ' + entity + '?', <>
    <p>Delete “{t.title}”? This cannot be undone.</p>
    <button className="danger" onClick={() => persist(t, 'Deleted', true)}>Delete {entity}</button>
  </>));
}

function useTemplate(t: Task) {
  edit({
    ...t,
    id: 0,
    revision: 0,
    preset: '',
    template: false,
    date: TODAY,
    anchor: undefined,
    checks: t.checks.map(x => ({
      ...x,
      done: false
    }))
  });
}

function Editor({
  t,
  template,
  existing
}: {
  t: Task;
  template: boolean;
  existing: boolean;
}) {
  const palette = {
    ...colors
  };
  for (const task of db.tasks) if (task.cat && task.color && !Object.hasOwn(palette, task.cat)) Object.defineProperty(palette, task.cat, {
    value: task.color,
    enumerable: true
  });
  const [v, set] = useState<Task>({
      ...t
    }),
    [custom, change] = useState(false),
    [color, tint] = useState('#baa8ff');
  const patch = (x: Partial<Task>) => set(old => ({
    ...old,
    ...x
  }));
  const choices = (title, key, values) => <label>
    {title}
    <select value={v[key]} onChange={e => patch({
      [key]: e.target.value
    })}>
      {values.map(x => <option key={x}>{x}</option>)}
    </select>
  </label>;
  function save(e) {
    e.preventDefault();
    if (!v.title.trim()) return;
    const cat = custom ? e.currentTarget.elements.category.value.trim() : v.cat;
    if (!cat || custom && Object.hasOwn(palette, cat)) return;
    const row = {
      ...v,
      template,
      cat,
      color: custom ? color : palette[cat],
      title: v.title.trim(),
      checks: v.checks.filter(x => x.name.trim()),
      amount: Number(v.amount || 0)
    };
    if (row.date !== t.date) delete row.anchor;
    if (row.repeat === 'Never') row.paused = false;
    persist(row, template ? 'Template saved' : 'Task saved');
  }
  const eligible = live().filter(a => ['Reminder', 'Review balance'].includes(v.action) || types(a).includes(v.action));
  return <form className="taskForm" onSubmit={save} onInput={e => {
    if (e.target instanceof HTMLInputElement && e.target.name === 'date') patch({ date: e.target.value })
  }}>
    {!existing && !template && db.tasks.some(savedTemplate) && <button type="button" className="tLink" onClick={() => open('Use a template', <Library choose />)}><I n="copy" />Use a template</button>}
    <label>Name<input name="title" required pattern=".*\S.*" maxLength={200} value={v.title} onChange={e => patch({
        title: e.target.value
      })} placeholder="What needs doing?" /></label>
    <div className="pair">
      {!template && dateField('Due date', v.date, 'any')}
      {choices('Repeat', 'repeat', ['Never', 'Daily', 'Weekly', 'Biweekly', 'Monthly', 'Quarterly', 'Semiannually', 'Annually'])}
    </div>
    <div className="pair">
      <label>Category<select value={custom ? '' : v.cat} onChange={e => {
          change(!e.target.value);
          if (e.target.value) patch({
            cat: e.target.value
          });
        }}>
          {Object.keys(palette).map(c => <option key={c}>{c}</option>)}
          <option value="">+ New category</option>
        </select></label>
      {choices('Priority', 'priority', ['Low', 'Normal', 'High'])}
    </div>
    {custom && <div className="categoryPick">
      <label>Category name<input name="category" required maxLength={25} onChange={e => e.target.setCustomValidity(Object.hasOwn(palette, e.target.value.trim()) ? 'Choose a different name' : '')} /></label>
      <label className="colorDisc" title="Category color" style={{
        background: color
      }}>
        <input aria-label="Category color" type="color" value={color} onChange={e => tint(e.target.value)} />
      </label>
    </div>}
    <label>Financial action<select value={v.action} onChange={e => patch({
        action: e.target.value,
        account: null,
        other: null,
        symbol: ''
      })}>
        {['Reminder', 'Review balance', 'Deposit', 'Withdraw', 'Transfer', 'Buy', 'Sell', 'Payment'].map(a => <option key={a}>{a}</option>)}
      </select></label>
    <div className="pair">
      <label>Account<select required={!template && v.action !== 'Reminder'} value={v.account?.id ?? ''} onChange={e => patch({
          account: A[e.target.value],
          other: null
        })}>
          <option value="">Select account</option>
          {eligible.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>
      <label>Amount ({currencyOf(v.account)})<input type="number" min="0" step=".01" placeholder="Optional" value={v.amount ?? ''} onChange={e => patch({
          amount: e.target.value === '' ? undefined : e.target.valueAsNumber
        })} /></label>
    </div>
    {v.action === 'Transfer' && <label>Destination<select required={!template} value={v.other?.id ?? ''} onChange={e => patch({
        other: A[e.target.value]
      })}>
        <option value="">Choose account</option>
        {live().filter(a => cash(a) && a !== v.account).map(a => <option value={a.id} key={a.id}>{a.name}</option>)}
      </select></label>}
    {['Buy', 'Sell'].includes(v.action) && <label>Ticker<input maxLength={31} pattern="[A-Z0-9.\-]+" value={v.symbol || ''} onChange={e => patch({
        symbol: e.target.value.toUpperCase()
      })} /></label>}
    <label>Notes<input maxLength={4000} placeholder="Optional" value={v.notes || ''} onChange={e => patch({
        notes: e.target.value
      })} /></label>
    {v.checks.map((x, i) => <div className="row" key={i}>
      <input aria-label="Subtask" maxLength={200} placeholder="Subtask" value={x.name} onChange={e => patch({
        checks: v.checks.map((c, j) => i === j ? {
          ...c,
          name: e.target.value
        } : c)
      })} />
      <button type="button" aria-label="Remove subtask" onClick={() => patch({
        checks: v.checks.filter(c => c !== x)
      })}>×</button>
    </div>)}
    <button className="tLink" type="button" onClick={() => patch({
      checks: [...v.checks, {
        name: '',
        done: false
      }]
    })}>＋ Add subtask</button>
    <div role="alert" />
    <button className="primary">Save {template ? 'template' : 'task'}</button>
  </form>;
}

function detail(t: Task) {
  open('Task details', <div className="tDetails">
    <h3>{t.title}</h3>
    <p>{t.cat} · {t.priority} priority · {fmt(t.date)}</p>
    {t.account && <p>{t.account.name} {t.other ? ' → ' + t.other.name : ''} · {amount(t)}</p>}
    {t.notes && <p>{t.notes}</p>}
    {t.checks.length > 0 && <div className="tSubs">
      <small>Subtasks · {t.checks.filter(x => x.done).length} of {t.checks.length}</small>
      {t.checks.map((x, i) => <button key={i} role="checkbox" aria-checked={x.done} onClick={() => {
        void persist({
          ...t,
          checks: t.checks.map(c => c === x ? {
            ...c,
            done: !c.done
          } : c)
        }, 'Subtask updated').then(ok => {
          if (ok) {
            const fresh = items().find(r => r.id === t.id);
            if (fresh) detail(fresh);
          }
        });
      }}>
        <I n={x.done ? 'circle-check' : 'circle'} />
        {x.name}
      </button>)}
    </div>}
    <div className="tTools">
      <button onClick={() => edit(t)}><I n="pencil" />Edit</button>
      <button onClick={() => edit({
        ...t,
        id: 0,
        revision: 0,
        done: false,
        advanced: false,
        skipped: false,
        paused: false,
        anchor: undefined
      }, true)}><I n="copy" />Save as template</button>
    </div>
    {!t.done && t.repeat !== 'Never' && <button onClick={() => finish(t, true)}>Skip this occurrence</button>}
    <div className="taskFoot">
      {!t.done && t.action !== 'Reminder' && A.includes(t.account) && <button className="primary" onClick={() => record(t)}>
        {t.action === 'Review balance' ? t.action : 'Record ' + t.action.toLowerCase()}
      </button>}
      <button className="outline" onClick={() => finish(t)}>{t.done ? 'Reopen task' : 'Mark complete'}</button>
    </div>
  </div>);
}

function Library({
  choose = false
}) {
  const templates = library();
  const cats = [...new Set(templates.map(t => t.cat))].sort((a, b) => a.localeCompare(b));
  return <div>
    {!cats.length && <p>No saved templates.</p>}
    {cats.map(cat => <div className="tGroup" style={{
      '--cat': templates.find(t => t.cat === cat)?.color || colors[cat]
    }} key={cat}>
      <h3><i />{cat}</h3>
      <div className="tLibrary">
        {templates.filter(t => t.cat === cat).map(t => <div className="tCard" key={t.id}>
          <h3>{t.title}</h3>
          <p>{t.checks.length} {t.checks.length === 1 ? 'subtask' : 'subtasks'} · {t.repeat === 'Never' ? 'One-time' : t.repeat}</p>
          <div className="tActions">
            {!choose && <button onClick={() => edit(t, true)}><I n="pencil" />Edit</button>}
            <button className="useTemplate" onClick={() => useTemplate(t)}>Use template</button>
          </div>
        </div>)}
      </div>
    </div>)}
  </div>;
}

function Schedules({
  list
}: {
  list: Task[];
}) {
  return [false, true].map(paused => {
    const rows = list.filter(t => !!t.paused === paused);
    return rows.length ? <div className="tGroup" key={String(paused)}>
    <h3>{paused ? 'Paused' : 'Active'} · {rows.length}</h3>
    {rows.map(t => <Row t={t} key={t.id} rec />)}
  </div> : null;
  });
}

function Row({
  t,
  rec = false
}: {
  t: Task;
  rec?: boolean;
}) {
  return <div className={'tRow ' + (t.done ? 'tDone' : '')}>
    {!rec && <button className="tCheck" aria-label={(t.done ? 'Reopen ' : 'Complete ') + t.title} onClick={() => finish(t)}>
      <I n={t.skipped ? 'circle-minus' : t.done ? 'circle-check' : 'circle'} />
    </button>}
    <button className="tBody" onClick={() => rec ? edit(t) : detail(t)}>
      <span>
        <b>{t.title}</b>
        {t.priority === 'High' && <em title="High priority"><I n="flag" /></em>}
        <small>
          <i style={{
            background: t.color || colors[t.cat]
          }} />
          {t.cat}
          {t.account ? ' · ' + t.account.name : ''}
          {t.checks.length > 0 && <> · {t.checks.filter(x => x.done).length}/{t.checks.length}</>}
          {t.repeat !== 'Never' && <> <I n="repeat-2" />{rec ? t.repeat : ''}</>}
        </small>
      </span>
      <span className="tPrice">
        {amount(t)}
        <small style={{
          color: t.date < TODAY && !t.done ? '#ff9caa' : ''
        }}>
          {t.skipped ? 'Skipped' : label(t.date)}
        </small>
      </span>
    </button>
    {rec && <button className={t.paused ? "tResume" : "tPause"} onClick={() => {
      void persist({
        ...t,
        paused: !t.paused
      }, t.paused ? 'Schedule resumed' : 'Schedule paused');
    }}>
      {t.paused ? 'Resume' : 'Pause'}
    </button>}
  </div>;
}

function Calendar() {
  const entries = ordered();
  const start = new Date(Date.UTC(+TODAY.slice(0, 4), +TODAY.slice(5, 7) - 1 + month, 1)),
    count = new Date(Date.UTC(+TODAY.slice(0, 4), +TODAY.slice(5, 7) + month, 0)).getUTCDate();
  return <>
    <div className="between">
      <h2>{start.toLocaleString('en-US', {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC'
        })}</h2>
      <div>
        <button aria-label="Previous month" onClick={() => {
          month--;
          selectedDay = '';
          render();
        }}>‹</button>
        <button onClick={() => {
          month = 0;
          selectedDay = TODAY;
          render();
        }}>Today</button>
        <button aria-label="Next month" onClick={() => {
          month++;
          selectedDay = '';
          render();
        }}>›</button>
      </div>
    </div>
    <div className="tCal">
      {weekdays().map((x, i) => <small key={i}>{x[0]}</small>)}
      {Array.from({
        length: weekIndex(start.getUTCDay())
      }, (_, i) => <span key={'pad' + i} />)}
      {Array.from({
        length: count
      }, (_, i) => {
        const d = new Date(+start + i * 86400000).toISOString().slice(0, 10);
        return <button key={d} className={(d === TODAY ? 'now ' : '') + (d === selectedDay ? 'active' : '')} onClick={() => {
          selectedDay = d;
          render();
        }}>
        {i + 1}
        <div>
          {entries.filter(t => t.date === d).map(t => <span style={{
              color: t.color || colors[t.cat]
            }} key={t.id}>{t.title}</span>)}
        </div>
      </button>;
      })}
    </div>
    {selectedDay && <>
      <div className="between">
        <h3>{fmt(selectedDay)}</h3>
        <button onClick={() => edit({
          ...make('', 0, 'General'),
          date: selectedDay
        })}>＋ Add task</button>
      </div>
      {entries.filter(t => t.date === selectedDay).map(t => <Row key={t.id} t={t} />)}
    </>}
  </>;
}
// Derive current reviews from account settings so confirmation and interval changes
// take effect across Tasks, Overview and the bell without copying account state.
function accountReviews() {
  return reminders().map(a => ({
    id: a.id,
    name: a.name,
    elapsed: age(a.checked),
    interval: a.remind
  })).sort((a, b) => b.elapsed - b.interval - (a.elapsed - a.interval));
}
// Use the ledger's linked payments. A partial payment changes the remaining
// balance and reversing it restores the reminder without a duplicate task.
function statements() {
  return live().filter(a => a.type === 'Credit card').flatMap(account => openStatements(account.id).map(bill => ({
    account,
    bill
  })));
}

function Statements() {
  const bills = statements();
  if (!bills.length) return null;
  return <details className="accountReviews" open>
    <summary>
      <h2>Open statements</h2>
      <small>{bills.length}</small>
      <b>System</b>
      <span className="reviewArrow"><I n="chevron-down" /></span>
    </summary>
    {bills.map(({
      account,
      bill
    }) => <button className="reviewItem" key={account.key + ':' + bill.key} onClick={() => record(make(account.name, 0, 'Debt', {
      action: 'Payment',
      account
    }), bill.key)}>
      <I n="credit-card" />
      <span>{account.name}<small>{fmt(bill.date)} · {nativeMoney(account,bill.remaining)} remaining</small></span>
      <b>Record payment</b>
    </button>)}
  </details>;
}
let showReviews = true;
function Reviews() {
  const reviews = accountReviews();
  if (!reviews.length) return null;
  return <details className="accountReviews" open={showReviews} onToggle={e => {
    showReviews = e.currentTarget.open;
  }}>
    <summary>
      <h2>Account reviews</h2>
      <small>{reviews.length}</small>
      <b>System</b>
      <span className="reviewArrow"><I n="chevron-down" /></span>
    </summary>
    {reviews.map(r => <button key={r.id} className="reviewItem" onClick={() => confirmCurrent(r.id)}>
      <I n="clock" />
      <span>{r.name}<small>Last checked {r.elapsed} days ago · Every {r.interval} days</small></span>
      <b>Review</b>
    </button>)}
  </details>;
}

export function Tasks() {
  const rows = ordered(),
    week = rows.filter(t => t.date >= TODAY && t.date <= ago(-6)),
    {
      rows: payments
    } = upcomingPayments(rows, TODAY);
  const metrics: [string, Task[]][] = [['Overdue', rows.filter(t => t.date < TODAY)], ['Due today', rows.filter(t => t.date === TODAY)], ['Next 7 days', week], ['Payments · 7 days', payments]];
  const visible = filter ? metrics.find(x => x[0] === filter)[1] : rows;
  const groups = ['Overdue', 'Today', 'Tomorrow', 'Later this week', 'Next week', 'Later'];
  const endOfWeek = 6 - weekIndex(new Date(TODAY).getUTCDay());
  const group = t => {
    const d = -age(t.date);
    return d < 0 ? 0 : d < 2 ? d + 1 : d <= endOfWeek ? 3 : d <= endOfWeek + 7 ? 4 : 5;
  };
  const list = items().filter(t => tab === 'Completed' ? t.done : !t.done && t.repeat !== 'Never');
  return <div className="tasks">
    <div className="heading between">
      <div><h1>Tasks</h1><small>{fmt(TODAY)}</small></div>
      <button className="primary" onClick={() => edit(undefined, tab === 'Templates')}><I n="plus" />New {tab === 'Templates' ? 'template' : 'task'}</button>
    </div>
    <div className="tMetrics">
      {metrics.map(([name, set], i) => <button key={name} aria-pressed={filter === name} onClick={() => {
        layout = 'List';
        filter = filter === name ? '' : name;
        tab = 'Upcoming';
        render();
      }}>
        <small>{name}</small>
        <strong>{i === 3 ? reporting(payments.reduce((sum,t) => sum + converted(t.account,t.amount || 0), 0)) : set.length}</strong>
      </button>)}
    </div>
    <div className="tBar">
      <div className="gTabs">
        {['Upcoming', 'Repeating', 'Completed', 'Templates'].map(n => <button key={n} aria-pressed={tab === n} onClick={() => {
          tab = n;
          filter = '';
          render();
        }}>{n}</button>)}
      </div>
      {tab === 'Upcoming' && <div className="marketSwitch" aria-label="Task view">
        {['List', 'Calendar'].map(mode => <button key={mode} aria-pressed={layout === mode} onClick={() => {
          layout = mode;
          filter = '';
          render();
        }}>
          {mode}
        </button>)}
      </div>}
    </div>
    {tab === 'Upcoming' && !filter && <><Reviews /><Statements /></>}
    {tab === 'Templates' ? <Library /> : tab === 'Upcoming' && layout === 'Calendar' ? <Calendar /> : tab === 'Upcoming' ? <>
      {filter && <button className="tLink" onClick={() => {
        filter = '';
        render();
      }}>{filter} ×</button>}
      {!visible.length && <p>No personal tasks due in this period.</p>}
      {groups.map((n, i) => {
        const matches = visible.filter(t => group(t) === i);
        return matches.length ? <details open key={n}>
        <summary><h2>{n}</h2><small>{matches.length}</small><I n="chevron-down" /></summary>
        {matches.map(t => <Row key={t.id} t={t} />)}
      </details> : null;
      })}
    </> : list.length && tab === 'Repeating' ? <Schedules list={list} /> : list.length ? list.map(t => <Row key={t.id} t={t} rec={tab === 'Repeating'} />) : <p>No {tab.toLowerCase()} tasks yet.</p>}
  </div>;
}

export function pendingActions() {
  return dueDeposits().length > 0 || reminders().length > 0 || personal(true).length > 0;
}

function personal(bell: boolean) {
  if (!bell) return ordered().slice(0, 3);
  const nextWeek = ago(-7);
  return ordered().filter(t => t.date < nextWeek && ['Reminder', 'Review balance'].includes(t.action));
}

export function taskSummary(bell: boolean, hasUpdate = false) {
  const reviews = accountReviews(),
    tasks = personal(bell);
  const deposits = bell ? dueDeposits() : []
  if (!reviews.length && !tasks.length && !deposits.length) return hasUpdate ? null : empty(bell ? 'No pending notifications.' : 'Nothing upcoming.');
  const hide = () => {
    if (bell) document.querySelector<HTMLElement>('#notifications')?.hidePopover();
  };
  return <div className={bell ? 'notices' : ''}>
    <IncomeNotices rows={deposits} hide={hide}/>
    {!!reviews.length && <div className="reviewLabel">Account reviews <b>System</b></div>}
    {reviews.map(r => <button key={'account' + r.id} className="line" onClick={() => {
      hide();
      confirmCurrent(r.id);
    }}>{tile('clock', '#ffc080')}<span>{r.name}<small>Last checked {r.elapsed} days ago</small></span>Review</button>)}
    {!!(reviews.length || deposits.length) && !!tasks.length && <div className="reviewLabel">My tasks</div>}
    {tasks.map(t => <div key={t.id} className="tNotice">
      <button className="line" onClick={() => {
        hide();
        detail(t);
      }}>
        {tile(bell ? 'bell' : 'circle', t.color || colors[t.cat])}
        <span>{t.title}<small>{label(t.date)}</small></span>
        {!bell && amount(t)}
      </button>
      {bell && <button aria-label={'Complete ' + t.title} className="tNoticeDone" onClick={() => finish(t)}>
        <I n="circle-check" />
      </button>}
    </div>)}
  </div>;
}

export function newTask() {
  edit();
}

export function more() {
  const link = (i:number, glyph:string) => (
    <button className={i === page ? 'active' : ''} aria-current={i === page ? 'page' : undefined}
      onClick={() => nav(i)}>
      <I n={glyph} />{pageLabel(pages[i])}<I n="chevron-right" />
    </button>
  )
  open('More', <div className="moreList">
    {link(3,'arrow-left-right')}
    <div className="moreGroup" role="group" aria-label="Goals">
      {link(4,'target')}
      <div className="moreChild">{link(5,'waypoints')}</div>
    </div>
    {link(6,'list-checks')}
    {link(10,'star')}
    <button onClick={() => dismissDialog(quick)}><I n="plus" />Quick add</button>
  </div>);
  slideInSheet();
}
