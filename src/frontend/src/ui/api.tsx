import { installPlanner } from './plannerStore'
import { rateSources } from './planningRates'
import { notifyActionUpdates } from './actionUpdates'
import { rateOn, requiredCodes, syncRates } from '../core/fx'
import { display } from '../core/preferences'
import { localRequest } from '../core/transport.ts'
import { db, A, TODAY, age, cache, transactions, setDb, setA, setTODAY } from '../core/model'
import {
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
} from './app'
import { Goals } from './goals'
import { Constellations } from './constellations'
import { act, refreshLinkedGoals } from './views'
import { historyState } from './history'
import { notifySaved, done } from './forms'
import { Buckets } from './buckets'
let writing = false,
  revision = 0
async function request(payload?, since?, path = '', desktopStartup = false, processDue = true) {
  if ((path === '/goals' && payload) || payload?.create?.action === 'save') {
    await syncRates(A, 'USD', TODAY)
    const rates = Object.fromEntries(requiredCodes(A,'USD').map(code => [code,rateOn(code,TODAY)?.rate]))
    payload = path === '/goals' ? {...payload,rates} : {...payload,create:{...payload.create,rates}}
  }
  const query = since ? '?since_quotes=' + encodeURIComponent(since) : ''
  const res = await localRequest('/api/dashboard' + path + query, payload, desktopStartup ? display.currency : undefined)
  if (res.status === 204) return null
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail
    throw Error(
      Array.isArray(detail)
        ? detail.map((d) => d.loc.slice(1).join('.') + ' ' + d.msg).join(', ')
        : detail || 'Could not reach the local ledger.',
    )
  }
  const data = await res.json()
  if (processDue && data.orbits?.some(o => o.auto && !o.endedOn && !o.variable && !o.paused && o.date <= data.today)) {
    try {
      await request({op: 'process_orbits'})
    } catch (err) {
      // A failed deposit must not prevent the user from opening and fixing a schedule.
      notifySaved('Income schedule needs attention. Check Income → Schedules.')
      console.error(err)
      return request(null, null, '', desktopStartup, false)
    }
    return request(null, null, '', desktopStartup, false)
  }
  if (data.accounts && data.today) {
    await syncRates(rateSources(data.accounts,data.goals,data.today,data.planner), display.currency, data.today, true, false, desktopStartup || !!since)
  }
  return data
}
function install(data) {
  installPlanner(data.planner)
  setDb(data)
  setA(data.accounts)
  setTODAY(data.today)
  days[4] = Math.max(1, age(TODAY.slice(0, 4) + '-01-01'))
  cache.clear()
  for (const a of A) {
    a.history = transactions(a.id)
    a.history.unshift(
      ...a.marks.map((m) => ({
        ...m,
        type: m.symbol ? 'Buy' : 'Deposit',
      })),
    )
    a.history.sort((a, b) => a.date.localeCompare(b.date))
    for (const e of a.history) e.daysAgo = age(e.date)
  }
  for (const series of Object.values(db.prices) as [string | number, number][][])
    for (const row of series) row[0] = age(String(row[0]))
  if (data.goals) Goals.install()
  if (data.constellations) Constellations.install()
}
function failure(error) {
  // Native commands can reject with a string instead of a JavaScript Error.
  const message = (typeof error === 'string' ? error : error?.message) ||
    'The local ledger did not respond. Quit Lumen and reopen it.'
  const alert = modal.open && modal.querySelector('[role=alert]')
  if (alert) {
    alert.textContent = message
    alert.scrollIntoView({
      block: 'nearest',
    })
    return
  }
  show(
    'Ledger unavailable',
    <>
      <p>{message}</p>
      {act(
        'Reload',
        () => {
          location.reload()
        },
        'rotate-ccw',
      )}
    </>,
  )
}
async function commit(payload, message, destination?) {
  if (writing) return
  writing = true
  revision++
  const key = A[selected]?.key,
    submit = modal.querySelector('.end button')
  if (submit) submit.disabled = true
  try {
    const tracking = payload.op === 'trackGoal'
    if (tracking && payload.id) {
      const g = db.goals.find((x) => x.id === payload.id)
      if (!g) throw Error('Goal unavailable.')
      await g.pending
      payload.revision = g.revision
    }
    const result = await request(payload, null, tracking ? '/goals' : '')
    let fresh
    try {
      fresh = await request()
    } catch {
      dismissDialog()
      throw Error('Change saved. Reload to get the updated ledger before continuing.')
    }
    // Preserve account references, chart nodes, and in-progress page interactions.
    // Transactions (including balance adjustments) still use the full refresh below.
    if (!destination && fresh.today === TODAY && ['save_task', 'delete_task', 'confirm'].includes(payload.op)) {
      const account = A.find(a => a.key === payload.key)
      const checked = fresh.accounts.find(a => a.key === payload.key)?.checked
      if (payload.op !== 'confirm' || (account && checked)) {
        if (payload.op === 'confirm') account.checked = checked
        db.tasks = fresh.tasks
        dismissDialog()
        notifyActionUpdates()
        notifySaved(message)
        return true
      }
    }
    historyState.picks = null
    install(fresh)
    setSelected(A.findIndex((a) => a.key === key))
    if (tracking) Goals.afterSave(result.id)
    if (payload.op === 'create') destination = result.key
    if (ticker && !Object.hasOwn(db.quotes, ticker)) setTicker('')
    if (payload.op === 'delete_account') {
      dismissDialog()
      nav(1)
      notifySaved(message)
      return
    }
    if (payload.op === 'bucket') {
      dismissDialog()
      Buckets.refresh()
      refreshLinkedGoals()
      notifySaved(message)
      return
    }
    done(message, destination ? A.findIndex((a) => a.key === destination) : null)
    if (tracking && payload.action === 'save' && !payload.id && page !== 4) nav(4)
    return true
  } catch (err) {
    failure(err)
  } finally {
    writing = false
    if (submit) submit.disabled = false
  }
}
function transact(e) {
  return commit(
    {
      ...e,
      op: 'transaction',
      key: A[e.id].key,
      other: A[e.other]?.key || '',
      day: e.date,
    },
    e.type + ' recorded',
    e.symbol && ((ticker && ticker !== e.symbol) || page === 3 || (selected >= 0 && selected !== e.id))
      ? A[e.id].key
      : null,
  )
}
async function start(desktop = false, beforeDisplay?: (data: any) => Promise<void | false>) {
  try {
    const data = await request(null, null, '', desktop)
    if (beforeDisplay && await beforeDisplay(data) === false) return
    install(data)
    route()
  } catch (err) {
    failure(err)
    return
  }
  lastSnapshot = Date.now()
  setInterval(refreshDashboard, 15000)
  document.addEventListener('visibilitychange', refreshDashboard)
  modal.addEventListener('close', refreshDashboard)
}
let refreshing = false,
  lastSnapshot = 0
function refreshBlocked() {
  return (
    document.hidden ||
    modal.open ||
    (typeof Constellations !== 'undefined' && Constellations.busy()) ||
    writing ||
    historyState.picks
  )
}
async function refreshDashboard() {
  if (refreshing || refreshBlocked()) return
  const prev = revision,
    key = A[selected]?.key
  // Keep the five-minute full sync for edits made outside this tab.
  const full = Date.now() - lastSnapshot >= 300000
  if (!full && !db.quoteVersion) return
  refreshing = true
  try {
    const fresh = await request(null, full ? null : db.quoteVersion)
    if (!fresh || prev !== revision || refreshBlocked() || A[selected]?.key !== key) return
    const previous = new Map()
    for (const [key, node] of liveValues()) previous.set(key, node.textContent)
    install(fresh)
    lastSnapshot = Date.now()
    setSelected(A.findIndex((a) => a.key === key))
    render()
    // Only the newly rendered nodes skip their entrance. User navigation still animates.
    document.querySelectorAll('#app .trace,#app .fill').forEach((el) => el.classList.add('quoteRefresh'))
    for (const [key, node] of liveValues()) rollValue(node, previous.get(key))
  } catch (err) {
    console.warn('Ledger refresh failed', err)
  } finally {
    refreshing = false
  }
}
function bumpRevision() {
  revision++
}
export { commit, transact, request, install, bumpRevision, start }
