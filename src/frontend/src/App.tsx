import {activitySummary} from './ui/activity'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { CSSProperties } from 'react'
import { nav, mode, pin, pauseMotion, choose, resetPool, bubblePresentation, investList, badge, usd, sum, tone } from './ui/app'
import { create, quick, trade } from './ui/forms'
import { chart, details, security, allocation, wealth, upcoming, stale, directoryActions } from './ui/views'
import { accountRail } from './ui/accounts'
import { prepareActivity, activityPanel, transactionHistory } from './ui/history'
import { Goals, goals } from './ui/goals'
import { investments } from './ui/markets'
import { Constellations } from './ui/constellations'
import { A, book, included, combined, inv, cash, totalAt, live, category, glyph, typeLabel } from './core/model'

const sidebar = createRoot(document.querySelector('aside')!)
const header = createRoot(document.querySelector('header')!)
const content = createRoot(document.getElementById('app')!)

type Navigation = {
  page: number
  pinned: boolean
  bubbleHome: boolean
  sessionOpen: boolean
  pages: string[]
  icons: string[]
  alerts: string
}

function Icon({name}: {name:string}) {
  return <i data-lucide={name} />
}

function Sidebar({page, icons, sessionOpen, transition}: Navigation & {transition:string}) {
  function item(index:number) {
    const {marketOpen:open,label} = badge(index,sessionOpen)
    return <button key={index} aria-label={label} className={[(index===page?'active':''), open?'marketOpen':''].join(' ').trim()}
      onClick={()=>nav(index)}>
      <Icon name={icons[index]}/><span>{label}</span>
    </button>
  }
  return <>
    <button className="logo" aria-label="Lumen overview" onClick={()=>nav(0)}>
      <svg viewBox="0 0 32 48" fill="none"><defs><linearGradient id="brand" x1="0%" x2="80%" y1="15%" y2="95%"><stop stopColor="#15dfbb"/><stop offset=".52" stopColor="#168cf7"/><stop offset="1" stopColor="#8c3ce7"/></linearGradient></defs><path stroke="url(#brand)" strokeWidth="2.7" d="M16 3V25L28.6 15 23 9.5 16 21M21 8L16 2.8 10 9V22L3 15 7 11 M2.5 21V35L13.5 45V35Q13.5 30 9 27ZM3 35L8 30 M29.5 21V35L18.5 45V35Q18.5 30 23 27ZM29 35L24 30"/></svg><span>Lumen</span>
    </button>
    <nav>{[0,1,2,3].map(item)}{page>=4
      ? <div className={'stNav '+transition}>{item(4)}{item(5)}</div> : item(4)}</nav>
    <button className="plus" aria-label="Quick add" onClick={()=>quick()}><Icon name="plus"/><span>Quick add</span></button>
  </>
}

function Header({pinned, bubbleHome, alerts}:Navigation) {
  function options(profile:boolean) {
    return ['Portfolio','Bubbles'].map((name,i)=>{
      const active = Boolean(i) === bubbleHome
      return <button key={name} aria-label={name} onClick={()=>mode(Boolean(i))}
        className={active?(profile?'current':'active'):''}>
        <Icon name={i?'orbit':'chart-spline'}/>{name}
        {profile && i===1 && <em>Experimental</em>}{profile && active && <Icon name="check"/>}
      </button>
    })
  }
  return <>
    <strong><button className="wordmark" onClick={()=>nav(0)}>Lumen</button></strong>
    {pinned && <div className="modes">{options(false)}</div>}
    <div className="tools">
      <button className="bell" popoverTarget="notifications" aria-label="Notifications"><Icon name="bell"/></button>
      <button className="avatar" popoverTarget="profile" aria-label="Profile and settings">L</button>
    </div>
    <div id="notifications" popover="auto" aria-label="Notifications"><h2>Notifications</h2><Widget html={alerts}/></div>
    <div id="profile" popover="auto">
      <div className="person"><div className="avatar">L</div><div>Lumen<small>Local portfolio</small></div></div>
      <div className="label">Dashboard view</div>{options(true)}
      <label className="pin"><span>Pin view switcher<small>Show both views at the top</small></span>
        <input type="checkbox" role="switch" checked={pinned} onChange={e=>pin(e.target.checked)}/></label>
    </div>
  </>
}

// The existing motion and chart controllers measure DOM nodes immediately after a commit.
let navigationVersion = 0
export function mountNavigation(props: Navigation) {
  const old = document.querySelector('.stNav')
  const prior = old?.querySelector('.active')?.getAttribute('aria-label')
  const transition = !old && props.page===4 ? 'expand' : prior!==props.pages[props.page]?'slide':''
  navigationVersion++
  flushSync(()=>{
    sidebar.render(<Sidebar key={navigationVersion} {...props} transition={transition}/>)
    header.render(<Header key={navigationVersion} {...props}/>)
  })
}

// Only trusted widget renderers may supply HTML here. Never pass raw ledger strings.
function Widget({html}:{html:string}) {
  return <div style={{display:'contents'}} dangerouslySetInnerHTML={{__html:html}}/>
}

function Stats({values}:{values: [string, number][]}) {
  return <div className="stats">{values.map(([label,value])=>
    <div key={label}><small>{label}</small><strong data-live={'stat:'+label}>{usd(value)}</strong></div>)}</div>
}

function Overview() {
  const invested = sum(combined(included().filter(inv)).map(row=>row.value))
  const available = sum(included().filter(a=>cash(a)||inv(a)).map(a=>book(a).funds))
  return <>
    <Widget html={chart()}/>
    <Stats values={[['Total assets',totalAt(0,'Assets')],['Total liabilities',totalAt(0,'Liabilities')],
      ['Available cash',available],['Invested',invested]]}/>
    <Widget html={accountRail()}/><Widget html={allocation()}/><Widget html={wealth()}/>
    <div className="lower"><Widget html={activityPanel()}/>
      <section><div className="between"><h2>Goals</h2><button className="sub" onClick={()=>nav(4)}>View goals</button></div>
        <Widget html={goals(3)||'<p class="empty">No active goals.</p>'}/></section>
    </div>
    <Widget html={upcoming()}/>
  </>
}

function Accounts() {
  return <>
    <div className="heading between"><div><h1>Accounts &amp; assets</h1><small>All balances in USD · {live().length} active</small></div>
      <div className="row"><button className="primary" onClick={()=>create()}><Icon name="plus"/>New account</button></div></div>
    <Stats values={[['Assets',totalAt(0,'Assets')],['Liabilities',totalAt(0,'Liabilities')],['Net worth',totalAt(0)]]}/>
    {['Cash','Investments','Other assets','Liabilities','Archived'].map(group=>{
      const list=A.filter(a=>a.closed?group==='Archived':category(a)===group)
      if(!list.length)return null
      return <section key={group}><div className="between"><h2>{group}</h2>
        {group!=='Archived' && <small><span data-live={'group:'+group}>{usd(sum(list.filter(a=>a.include).map(a=>book(a).value)))}</span> included</small>}</div>
        {list.map(a=><div className="directoryRow" key={a.key}>
          <button aria-label={a.name} className="line" onClick={()=>nav(1,a.id)}>
            <span className="tile" style={{'--c':tone(a.id)} as CSSProperties}><Icon name={glyph(a)}/></span>
            <span>{a.name}<small>{a.bank||typeLabel(a)}{!a.include && ' · Excluded from net worth'}{stale(a)&&!a.closed && ' · Review balance'}</small></span>
            <strong className="rowBalance" data-live={'row:'+a.key}>{usd(book(a).value)}</strong>
          </button><Widget html={directoryActions(a)}/>
        </div>)}
      </section>
    })}
  </>
}

function Activity() {
  return <>
    <div className="heading between"><div><h1>Activity</h1><small>Transactions across your portfolio</small></div>
      <div className="row"><button className="primary" onClick={()=>trade()}><Icon name="plus"/>Transaction</button></div></div>
    <div id="activitySummary" dangerouslySetInnerHTML={{__html:activitySummary()}}/>
    <Widget html={transactionHistory()}/>
  </>
}

function GoalsPage() {
  const {tabs,tab,cards} = Goals.presentation()
  return <>
    <div className="heading between"><div><h1>Goals</h1><small/></div>
      <div className="row"><button className="primary" onClick={()=>Goals.edit(undefined)}><Icon name="plus"/>New goal</button></div></div>
    <div className="gTabs">{tabs.map(({label,count},i)=>
      <button key={label} aria-pressed={tab===i} onClick={()=>Goals.switchTo(i)}>{label} <span>{count}</span></button>)}</div>
    <div className="gGrid" dangerouslySetInnerHTML={{__html:cards}}/>
    {!cards && <p className="empty">{tab===4?'Create a goal in Constellations to see it here.':'No '+tabs[tab].label.toLowerCase()+' goals.'}</p>}
  </>
}

function ConstellationMap() {
  const {current, editing, welcome, library} = Constellations.presentation()
  return <div className="stSky">
    <div id="stView"><div id="stWorld"/></div>
    {welcome && <Widget html={welcome}/>}
    <div className="stTop">
      <div className="stTitle"><h1>Constellations</h1>
        <button id="stTrigger" popoverTarget="stLibrary"><i style={{background:current?.[1]||'#bca7ff'}}/>
          <span>{current?.[0]||'All pathways'}</span><Icon name="chevron-down"/></button>
      </div>
      <div className="stActions">
        <button popoverTarget="stKey" aria-label="Map key and guide"><Icon name="circle-help"/></button>
        <button className="sub" onClick={()=>Constellations.toggle()}><Icon name={editing?'check':'move'}/>{editing?'Done':'Edit map'}</button>
        <button className="sub" onClick={()=>Constellations.path(undefined)}><Icon name="git-branch-plus"/>New pathway</button>
        <button className="primary" onClick={()=>Constellations.edit(undefined,undefined)}><Icon name="plus"/>Milestone</button>
      </div>
    </div>
    <Widget html={library}/>
    <div id="stKey" popover="auto" aria-label="Map key">
      <p><strong>Prerequisite</strong>All required steps must be completed once.</p>
      <p><strong>Progression</strong>Reach these steps in either order.</p>
      <button onClick={e=>{e.currentTarget.parentElement?.hidePopover();Constellations.guide()}}>Open map guide <Icon name="arrow-right"/></button>
    </div>
    <div id="stDock"/><span id="stDockTip" aria-hidden="true" hidden/>
  </div>
}

function Bubbles() {
  const {ranges,focus,accounts,targets,tools,body,paused} = bubblePresentation()
  return <>
    <div className="bubbletop"><div className="kicker">Accounts</div><Widget html={ranges}/><div className="kicker">Goals</div></div>
    <div className="sea">
      <div className="float focus" style={{'--c':'var(--accent)'} as CSSProperties}>
        <div className="orb globe"><div dangerouslySetInnerHTML={{__html:focus}}/></div>
      </div>
      <div className="satellites" dangerouslySetInnerHTML={{__html:accounts}}/>
      <div className="satellites wishes" dangerouslySetInnerHTML={{__html:targets}}/>
    </div>
    <div className="hint">Select a bubble to explore. Hold an account to open it. Drag to rearrange.</div>
    <div className="controls">
      <button className="sub" aria-label="Toggle motion" onClick={pauseMotion}><Icon name={paused?'play':'pause'}/>{paused?'Resume motion':'Pause motion'}</button>
      <button className="sub" aria-label="Show all accounts" onClick={()=>choose(-1)}><Icon name="layers"/>All accounts</button>
      <button className="sub" onClick={resetPool}><Icon name="rotate-ccw"/>Reset layout</button>
    </div>
    <Widget html={tools}/><div className="bubbleBody" dangerouslySetInnerHTML={{__html:body}}/>
  </>
}

function Investments() {
  if (!investList().length) return <>
    <p className="empty">Add an investment or crypto account to see your holdings.</p>
    <button className="primary" onClick={()=>create()}><Icon name="plus"/>Create account</button>
  </>
  return <Widget html={investments()}/>
}

const routes = [Overview, Accounts, Investments, Activity, GoalsPage, ConstellationMap]

type Route = { page:number, bubble:boolean, ticker:string, selected:number, accent:string, date:string }
function Page({page,bubble,ticker,selected,accent,date}:Route) {
  const Screen = bubble ? Bubbles : routes[page]
  const style = {'--accent':accent} as CSSProperties
  return <main style={style}>
    {!bubble && (ticker || selected>=0) ? <Widget html={ticker?security():details()}/> : <Screen/>}
    <footer>Lumen &nbsp; · &nbsp; {date}</footer>
  </main>
}

let pageVersion = 0
export function mountPage(props:Route) {
  if(props.page===3)prepareActivity()
  flushSync(()=>content.render(<Page key={++pageVersion} {...props}/>))
}
