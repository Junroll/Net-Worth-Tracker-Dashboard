import { desktop, productName } from './edition'
import { UpdateNotice, useUpdates } from "./ui/Updates"
import { rateSources } from './ui/planningRates'
import { NorthStar } from './ui/NorthStar'
import { EmptyTab } from './ui/EmptyTab'
import { IncomeSchedules } from './ui/IncomeSchedules'
import { Income } from './ui/Income'
import { SupportButton } from './ui/Support'
import { displayTour, startTour } from './ui/Tour'
import { useActionUpdates } from './ui/actionUpdates'
import { currencyOf, exchange, requiredCodes, rateOn } from './core/fx'
import { display } from './core/preferences'
import { converted, nativeMoney, reporting, TODAY, db } from './core/model'
import { Settings } from './ui/Settings'
import { Icon } from './ui/Icon'
import { activitySummary } from './ui/activity'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { CSSProperties } from 'react'
import { nav, investList, badge, sum, tone } from './ui/app'
import { Tasks, more, pendingActions, newTask } from './ui/tasks'
import { create, trade } from './ui/forms'
import { chart, details, security, allocation, wealth, upcoming, alerts, stale, directoryActions } from './ui/views'
import { accountRail } from './ui/accounts'
import { prepareActivity, activityPanel, transactionHistory } from './ui/history'
import { Goals, goals } from './ui/goals'
import { investments } from './ui/markets'
import { Constellations } from './ui/constellations'
import {
  A,
  book,
  included,
  combined,
  inv,
  cash,
  totalAt,
  live,
  category,
  glyph,
  typeLabel,
} from './core/model'

const sidebar = createRoot(document.querySelector('aside')!)
const header = createRoot(document.querySelector('header')!)
const content = createRoot(document.getElementById('app')!)

type Navigation = {
  page: number
  sessionOpen: boolean
  pages: string[]
  icons: string[]
}

function Sidebar({ page, icons, sessionOpen, transition }: Navigation & { transition: string }) {
  function item(index: number) {
    const { marketOpen: open, label } = badge(index, sessionOpen)
    return (
      <button
        key={index}
        data-tab={index}
        aria-label={label}
        className={[index === page ? 'active' : '', open ? 'marketOpen' : ''].join(' ').trim()}
        onClick={() => nav(index)}
      >
        <Icon name={icons[index]} />
        <span>{label}</span>
      </button>
    )
  }
  return (
    <>
      <button className="logo" aria-label={productName + ' overview'} onClick={() => nav(0)}>
        <svg viewBox="0 0 32 48" fill="none">
          <defs>
            <linearGradient id="brand" x1="0%" x2="80%" y1="15%" y2="95%">
              <stop stopColor={desktop?.colors[0] ?? '#15dfbb'} />
              <stop offset=".52" stopColor={desktop?.colors[1] ?? '#168cf7'} />
              <stop offset="1" stopColor={desktop?.colors[2] ?? '#8c3ce7'} />
            </linearGradient>
          </defs>
          <path
            stroke="url(#brand)"
            strokeWidth="2.7"
            d="M16 3V25L28.6 15 23 9.5 16 21M21 8L16 2.8 10 9V22L3 15 7 11 M2.5 21V35L13.5 45V35Q13.5 30 9 27ZM3 35L8 30 M29.5 21V35L18.5 45V35Q18.5 30 23 27ZM29 35L24 30"
          />
        </svg>
        <span>{productName}</span>
      </button>
      <nav>
        {[0, 1, 2].map(item)}
        {[8,9].includes(page) ? (
          <div className={'stNav incomeNav '+transition}>
            {item(8)}
            {item(9)}
          </div>
        ) : item(8)}
        <div className="deskLinks">
          {item(3)}
          {[4,5].includes(page) ? (
            <div className={'stNav ' + transition}>
              {item(4)}
              {item(5)}
            </div>
          ) : item(4)}
          {item(6)}
          {item(10)}
        </div>
        <button className={'mobileMore '+([3,4,5,6,10].includes(page)?'active':'')} aria-label="More" onClick={more}>
          <Icon name="ellipsis"/><span>More</span>
        </button>
      </nav>
      <button className="plus" aria-label="Quick add" popoverTarget="createMenu">
        <Icon name="plus" />
        <span>Quick add</span>
      </button>
    </>
  )
}

function Header() {
  useActionUpdates()
  const { release } = useUpdates()
  const pending=pendingActions() || !!release
  return (
    <>
      <strong>
        <button className="wordmark" onClick={() => nav(0)}>
          {productName}
        </button>
      </strong>
      <div className="tools">
        <button className="phoneAdd" aria-label="Quick add" popoverTarget="createMenu"><Icon name="plus"/></button>
        <button className={pending?'bell hasActions':'bell'} popoverTarget="notifications" aria-label={pending?'Notifications, actions pending':'Notifications'}>
          <Icon name="bell" />
        </button>
        <button className="profileButton" aria-label="Profile" popoverTarget="localProfile">
          <Icon name="user-round" />
        </button>
      </div>
      <div id="notifications" popover="auto" aria-label="Notifications">
        <h2>Notifications</h2>
        <UpdateNotice/>
        {alerts(!!release)}
      </div>
      <div id="localProfile" popover="auto" aria-label="Local profile">
        <div><Icon name="user-round"/><span>Local User<small>Stored on this device</small></span></div>
        <button onClick={startTour}><Icon name="book-open"/>Take a tour</button>
        <button onClick={e => { e.currentTarget.parentElement?.hidePopover(); nav(7) }}>
          <Icon name="settings-2"/>Settings
        </button>
        <SupportButton where="profile"/>
      </div>
    </>
  )
}

// The existing motion and chart controllers measure DOM nodes immediately after a commit.
let navigationVersion = 0
export function mountNavigation(props: Navigation) {
  const old = document.querySelector('.stNav')
  const prior = old?.querySelector('.active')?.getAttribute('aria-label')
  const transition = !old && [4,8].includes(props.page) ? 'expand' : prior !== props.pages[props.page] ? 'slide' : ''
  navigationVersion++
  flushSync(() => {
    sidebar.render(<Sidebar key={navigationVersion} {...props} transition={transition} />)
    header.render(<Header key={navigationVersion} />)
  })
}

function Stats({ values }: { values: [string, number][] }) {
  return (
    <div className="stats">
      {values.map(([label, value]) => (
        <div key={label}>
          <small>{label}</small>
          <strong data-live={'stat:' + label}>{reporting(value)}</strong>
        </div>
      ))}
    </div>
  )
}

function Upcoming() {
  useActionUpdates()
  return upcoming()
}

function Overview() {
  if(!A.length && !db.events.length)return <EmptyTab icon="wallet" title="Add your first account"
    description="Your net worth chart will appear here once you add a balance."
    label="Add account" action={()=>create()}>
    <button className="emptyLink setupTour" onClick={startTour}><Icon name="book-open"/>Take a tour</button>
  </EmptyTab>
  const invested = sum(combined(included().filter(inv)).map((row) => row.value))
  const available = sum(
    included()
      .filter((a) => cash(a) || inv(a))
      .map((a) => converted(a, book(a).funds)),
  )
  return (
    <>
      {chart()}
      <Stats
        values={[
          ['Total assets', totalAt(0, 'Assets')],
          ['Total liabilities', totalAt(0, 'Liabilities')],
          ['Available cash', available],
          ['Invested', exchange(invested,'USD',display.currency,TODAY)],
        ]}
      />
      {accountRail()}
      {allocation()}
      {wealth()}
      <div className="lower">
        {activityPanel()}
        <section>
          <div className="between">
            <h2>Goals</h2>
            <button className="sub" onClick={() => nav(4)}>
              View goals
            </button>
          </div>
          {goals(3) || <p className="empty">No active goals.</p>}
        </section>
      </div>
      <Upcoming />
    </>
  )
}

function Accounts() {
  useActionUpdates()
  if(!A.length)return <EmptyTab icon="wallet" title="Add your first account"
    description="Start with a checking or savings account to see your balances in one place."
    label="Add account" action={()=>create()}/>
  return (
    <>
      <div className="heading between">
        <div>
          <h1>Accounts &amp; assets</h1>
          <small>Totals in {display.currency} · Individual balances in account currency · {live().length} active</small>
        </div>
        <div className="row">
          <button className="primary" onClick={() => create()}>
            <Icon name="plus" />
            New account
          </button>
        </div>
      </div>
      <Stats
        values={[
          ['Assets', totalAt(0, 'Assets')],
          ['Liabilities', totalAt(0, 'Liabilities')],
          ['Net worth', totalAt(0)],
        ]}
      />
      {['Cash', 'Investments', 'Other assets', 'Liabilities', 'Archived'].map((group) => {
        const list = A.filter((a) => (a.closed ? group === 'Archived' : category(a) === group))
        if (!list.length) return null
        return (
          <section key={group}>
            <div className="between">
              <h2>{group}</h2>
              {group !== 'Archived' && (
                <small>
                  <span data-live={'group:' + group}>
                    {reporting(sum(list.filter((a) => a.include).map((a) => converted(a, book(a).value))))}
                  </span>{' '}
                  included
                </small>
              )}
            </div>
            {list.map((a) => (
              <div className="directoryRow" key={a.key}>
                <button aria-label={a.name} className="line" onClick={() => nav(1, a.id)}>
                  <span className="tile" style={{ '--c': tone(a.id) } as CSSProperties}>
                    <Icon name={glyph(a)} />
                  </span>
                  <span>
                    {a.name}
                    <small>
                      {a.bank || typeLabel(a)} · {currencyOf(a)}
                      {!a.include && ' · Excluded from net worth'}
                      {stale(a) && !a.closed && ' · Review balance'}
                    </small>
                  </span>
                  <strong className="rowBalance" data-live={'row:' + a.key}>
                    {nativeMoney(a, book(a).value)}
                  </strong>
                </button>
                {directoryActions(a)}
              </div>
            ))}
          </section>
        )
      })}
    </>
  )
}

function Activity() {
  if(!db.events.length)return live().length
    ? <EmptyTab icon="arrow-left-right" title="Record your first transaction"
        description="Track money coming in, going out and moving between accounts."
        label="Add transaction" action={()=>trade()}/>
    : <EmptyTab icon="arrow-left-right" title="Start your activity history"
        description="Add an account first, then record deposits, withdrawals and transfers here."
        label="Add account" action={()=>create()}/>
  return (
    <>
      <div className="heading between">
        <div>
          <h1>Activity</h1>
          <small>Transactions across your portfolio</small>
        </div>
        <div className="row">
          <button className="primary" onClick={() => trade()}>
            <Icon name="plus" />
            Transaction
          </button>
        </div>
      </div>
      <div id="activitySummary">{activitySummary()}</div>
      {transactionHistory()}
    </>
  )
}

function GoalsPage() {
  if(!db.goals.length)return <EmptyTab icon="target" title="Set your first goal"
    description="Pick a target, like an emergency fund, and track your progress as you save."
    label="Create goal" action={()=>Goals.edit()}>
    <button className="emptyLink" onClick={()=>nav(5)}><Icon name="waypoints"/>Explore Constellations</button>
  </EmptyTab>
  const { tabs, tab, cards } = Goals.presentation()
  return (
    <>
      <div className="heading between">
        <div>
          <h1>Goals</h1>
          <small />
        </div>
        <div className="row">
          <button className="primary" onClick={() => Goals.edit(undefined)}>
            <Icon name="plus" />
            New goal
          </button>
        </div>
      </div>
      <div className="gTabs">
        {tabs.map(({ label, count }, i) => (
          <button key={label} aria-pressed={tab === i} onClick={() => Goals.switchTo(i)}>
            {label} <span>{count}</span>
          </button>
        ))}
      </div>
      <div className="gGrid">{cards}</div>
      {!cards && (
        <p className="empty">
          {tab === 4
            ? 'Create a goal in Constellations to see it here.'
            : 'No ' + tabs[tab].label.toLowerCase() + ' goals.'}
        </p>
      )}
    </>
  )
}

function ConstellationMap() {
  const { current, editing, welcome, library } = Constellations.presentation()
  return (
    <div className="stSky">
      <div id="stView">
        <div id="stWorld" />
      </div>
      {welcome}
      <div className="stTop">
        <div className="stTitle">
          <h1>Constellations</h1>
          <button id="stTrigger" popoverTarget="stLibrary">
            <i style={{ background: current?.[1] || '#bca7ff' }} />
            <span>{current?.[0] || 'All pathways'}</span>
            <Icon name="chevron-down" />
          </button>
        </div>
        <div className="stActions">
          <button popoverTarget="stKey" aria-label="Map key and guide">
            <Icon name="circle-help" />
          </button>
          <button className="sub" onClick={() => Constellations.toggle()}>
            <Icon name={editing ? 'check' : 'move'} />
            {editing ? 'Done' : 'Edit map'}
          </button>
          <button className="sub" onClick={() => Constellations.path(undefined)}>
            <Icon name="git-branch-plus" />
            New pathway
          </button>
          <button className="primary" onClick={() => Constellations.edit(undefined, undefined)}>
            <Icon name="plus" />
            Milestone
          </button>
        </div>
      </div>
      {library}
      <div id="stKey" popover="auto" aria-label="Map key">
        <p>
          <strong>Prerequisite</strong>All required steps must be completed once.
        </p>
        <p>
          <strong>Progression</strong>Reach these steps in either order.
        </p>
        <button
          onClick={(e) => {
            e.currentTarget.parentElement?.hidePopover()
            Constellations.guide()
          }}
        >
          Open map guide <Icon name="arrow-right" />
        </button>
      </div>
      <div id="stDock" />
      <span id="stDockTip" aria-hidden="true" hidden />
    </div>
  )
}

function Investments() {
  if (!investList().length)return <EmptyTab icon="chart-no-axes-combined" title="Start your portfolio"
    description="Add a brokerage, retirement or crypto account to see your holdings and track returns."
    label="Add investment account" action={()=>create()}/>
  return investments()
}

function TasksPage() {
  useActionUpdates()
  if(!db.tasks.length)return <EmptyTab icon="list-checks" title="Create your first task"
    description="Set a reminder for a bill, a savings transfer or a balance review."
    label="Create task" action={newTask}/>
  return <Tasks />
}

const routes = [Overview, Accounts, Investments, Activity, GoalsPage, ConstellationMap, TasksPage, Settings, Income, IncomeSchedules, NorthStar]

type Route = { page: number; ticker: string; selected: number; accent: string; date: string }
function RateNotice() {
  const codes = requiredCodes(rateSources(), display.currency)
  const warnings = codes.flatMap(code => {
    const row = rateOn(code, TODAY)
    return !row ? [code + ' unavailable'] : row.date < TODAY ? [code + ' as of ' + row.date] : []
  })
  if (!warnings.length) return null
  return <div role="status" className="fxNotice">Exchange rates · {warnings.join(' · ')}. Missing values appear as —.
    <button onClick={() => nav(7)}>Review rates</button></div>
}
function Page({ page, ticker, selected, accent }: Route) {
  const Screen = routes[page]
  const style = { '--accent': accent } as CSSProperties
  return (
    <main style={style}>
      {page !== 7 && <RateNotice/>}
      {ticker || selected >= 0 ? ticker ? security() : details() : <Screen />}
      {page !== 7 && page !== 10 && <footer>{productName} &nbsp; · &nbsp; <SupportButton where="footer"/></footer>}
    </main>
  )
}

let pageVersion = 0
export function mountPage(props: Route) {
  if (props.page === 3) prepareActivity()
  flushSync(() => content.render(<Page key={props.page === 10 ? 'north' : props.page === 7 ? 'settings' : props.page === 8 ? 'income' : props.page === 9 ? 'schedules' : ++pageVersion} {...props} />))
  displayTour(props.page)
}
