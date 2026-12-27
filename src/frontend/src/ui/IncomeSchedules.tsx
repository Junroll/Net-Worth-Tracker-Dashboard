import { EmptyTab } from './EmptyTab'
import { useState } from 'react'
import { A, db, fmt, TODAY, ago, live, cash, nativeMoney, reporting, converted, earnedTypes } from '../core/model'
import { currencyOf } from '../core/fx'
import { frequencies, forecast, advanceOrbit, type Orbit } from '../core/orbits'
import { commit } from './api'
import { nav, show } from './app'
import { create, drawer, deleteDrawer } from './forms'
import { dateField, searchField } from './pickers'
import { Icon } from './Icon'
import '../styles/schedules.css'

const palette=['#b6a2ff','#77dfc4','#ffbf8e','#94c9ff','#f69fc7']
const account=(o:Orbit)=>A.find(a=>a.key===o.account)
const amount=(o:Orbit)=> (o.variable?'≈ ':'')+nativeMoney(account(o),o.amount)
const when=(date:string)=>date===TODAY?'Today':date===ago(-1)?'Tomorrow':fmt(date)
const color=(o:Orbit)=>palette[db.orbits.indexOf(o)%palette.length]
const cadence=(r:string)=>r==='Biweekly'?'Every 2 weeks':r==='Semiannually'?'Every 6 months':r
const sorted=()=>[...(db.orbits||[])].sort((a,b)=>{
  if(a.endedOn&&b.endedOn)return b.endedOn.localeCompare(a.endedOn)
  return Number(!!a.endedOn)-Number(!!b.endedOn)||Number(a.paused)-Number(b.paused)||a.date.localeCompare(b.date)
})
export const dueDeposits=()=>sorted().filter(o=>!o.endedOn&&!o.paused&&!o.auto&&o.date<=TODAY)

function send(o:Orbit,op:string,message:string){
  return commit({op,scheduleId:o.id,expected:o.date,paused:!o.paused},message)
}
function record(o:Orbit){
  if(o.variable)return drawer('Record deposit',<>
    <p>{o.source} · {account(o).name} · {fmt(o.date)}</p>
    <label>Amount received ({currencyOf(account(o))})<input name="actual" type="number" step="0.01" min="0.01" required placeholder="0.00"/></label>
    <small>Estimated {nativeMoney(account(o),o.amount)}. This entry only affects this deposit.</small>
  </>,'Record deposit',d=>{
    const actual=Number(d.actual)
    commit({op:'record_orbit',scheduleId:o.id,expected:o.date,actual},nativeMoney(account(o),actual)+' recorded in '+account(o).name)
  })
  return send(o,'record_orbit',amount(o)+' recorded in '+account(o).name)
}
function skip(o:Orbit){
  drawer('Skip deposit',<p>Skip {amount(o)} from {o.source} on {fmt(o.date)}? The next deposit will be due {fmt(advanceOrbit(o))}.</p>,
    'Skip this deposit',()=>send(o,'skip_orbit','Deposit skipped'))
}
function remove(o:Orbit){
  deleteDrawer('Delete schedule',<p>Stop future deposits from {o.source}? Recorded transactions will stay in your history.</p>,
    'Delete schedule',()=>send(o,'delete_orbit','Schedule deleted'))
}
function ScheduleFields({o}:{o?:Orbit}){
  const hasOpenAccount=live().some(cash)
  const [ended,setEnded]=useState(!hasOpenAccount)
  const accounts=(ended?A:live()).filter(cash)
  const [key,setKey]=useState(accounts.find(a=>a.key===o?.account)?.key||accounts[0].key)
  const [variable,setVariable]=useState(!!o?.variable)
  const [auto,setAuto]=useState(!!o?.auto)
  const destination=accounts.find(a=>a.key===key)
  return <>
    {!o&&<label>Schedule status<select name="status" value={ended?'ended':'active'} onChange={e=>{
      const past=e.target.value==='ended'
      setEnded(past)
      if(!past&&destination?.closed)setKey(live().filter(cash)[0].key)
    }}>
      <option value="active" disabled={!hasOpenAccount}>Active</option><option value="ended">Ended</option>
    </select></label>}
    {searchField('Income source','source',o?.source||'','Search or enter a name',100)}
    <label>Income type<select name="type" defaultValue={o?.type||'Paycheck'}>
      {earnedTypes.map(t=><option key={t}>{t}</option>)}
    </select></label>
    <label>{ended?'Deposited into':'Deposit into'}<select name="account" value={key} onChange={e=>setKey(e.target.value)}>
      {accounts.map(a=><option key={a.key} value={a.key}>{a.name} · {currencyOf(a)}{a.closed?' (closed)':''}</option>)}
    </select></label>
    <div role="group" aria-label="Income amount" className="scheduleKind">
      <input type="hidden" name="kind" value={variable?'variable':'fixed'}/>
      <button type="button" aria-pressed={!variable} onClick={()=>setVariable(false)}>Fixed income</button>
      <button type="button" aria-pressed={variable} onClick={()=>{setVariable(true);setAuto(false)}}>Variable income</button>
    </div>
    <label>{variable?'Estimated amount':'Amount'} ({currencyOf(destination)})<input type="number" name="amount" min="0.01" step="0.01" required placeholder="0.00" defaultValue={o?.amount}/></label>
    <label>Frequency<select name="repeat" defaultValue={o?.repeat||'Monthly'}>
      {frequencies.map(r=><option value={r} key={r}>{cadence(r)}</option>)}
    </select></label>
    <div key={ended?'past':'next'}>{ended?dateField('End date',TODAY):
      dateField(o?'Next deposit':'First deposit',o?.endedOn?ago(-1):o?.date||TODAY,true)}</div>
    {ended?<small>For previous income only. Link past transactions after saving. No deposits or reminders will be created.</small>:variable?<small>The estimate is used for forecasts. When a deposit is due, enter the actual amount to record it.</small>:<>
    <label>Recording mode<select name="mode" value={auto?'auto':'confirm'} onChange={e=>setAuto(e.target.value==='auto')}>
      <option value="confirm">Ask me to confirm</option><option value="auto">Record automatically</option>
    </select></label>
    <small>{auto?'Lumen records due deposits when the ledger opens or you save this schedule. No money moves at your bank.':'A reminder appears in the bell on the due date. Record the deposit once it arrives.'}</small></>}
    {o?.paused&&<small>This schedule will remain paused.</small>}
  </>
}
export function newSchedule(){ edit() }
function edit(o?:Orbit){
  if(!A.some(cash)||(o&& !live().some(cash)))return create()
  drawer(o?.endedOn?'Reactivate schedule':o?'Edit schedule':'New schedule',<ScheduleFields o={o}/>,o?.endedOn?'Reactivate schedule':o?'Save changes':'Create schedule',d=>{
    if(!d.source?.trim())throw Error('Enter an income source.')
    const variable=d.kind==='variable'
    const ended=d.status==='ended'
    const auto=!ended&&!variable&&d.mode==='auto'
    if(o?.endedOn&&d.date<=o.endedOn)throw Error('Choose a deposit date after the end date.')
    const draft={account:d.account,type:d.type,source:d.source,amount:Number(d.amount),date:d.date,repeat:d.repeat,auto,variable,ended}
    commit({op:o?.endedOn?'reactivate_orbit':'save_orbit',scheduleId:o?.id,expected:o?.date,schedule:draft},auto&&!o?.paused&&d.date<=TODAY?'Schedule saved and deposit recorded':'Schedule saved')
  })
}
function PastIncome({schedule}:{schedule:Orbit}){
  const [query,setQuery]=useState('')
  const [changed,setChanged]=useState(new Set<string>())
  const activeIds=new Set((db.orbits||[]).map(s=>s.id))
  const normalized=(s='')=>s.trim().replace(/\s+/g,' ').toLowerCase()
  const candidates=db.events.filter(e=>e.canClassify&&e.date<=TODAY&&earnedTypes.includes(e.type)&&
    (!e.orbitId||e.orbitId===schedule.id||!activeIds.has(e.orbitId)))
    .sort((a,b)=>b.date.localeCompare(a.date))
  const linked=candidates.filter(e=>e.orbitId===schedule.id)
  const eligible=candidates.filter(e=>e.orbitId!==schedule.id)
  const suggested=eligible.filter(e=>e.type===schedule.type&&A[e.id].key===schedule.account&&
    normalized(e.source)===normalized(schedule.source))
  const [tab,setTab]=useState(suggested.length?'Suggested':eligible.length?'All eligible':'Linked')
  const removing=tab==='Linked'
  const list=removing?linked:tab==='Suggested'?suggested:eligible
  const shown=list.filter(e=>normalized([e.source,e.note,A[e.id].name,e.type,e.date,fmt(e.date),e.amount,
    nativeMoney(A[e.id],e.amount)].join(' ')).includes(normalized(query)))
  const all=shown.length>0&&shown.every(e=>changed.has(e.key))
  const selected=(rows:typeof candidates)=>rows.filter(e=>changed.has(e.key)).map(e=>e.key)
  const add=selected(eligible),remove=selected(linked)
  function toggle(rows:typeof candidates,check:boolean){
    const next=new Set(changed)
    for(const e of rows)if(check)next.add(e.key);else next.delete(e.key)
    setChanged(next)
  }
  return <div className="pastIncome">
    <strong>{schedule.source} · {account(schedule).name}</strong>
    <p>Linking marks past income as recurring. Amounts, balances and future deposits stay the same.</p>
    <div className="scheduleKind" role="group" aria-label="Transaction list">
      {['Suggested','All eligible','Linked'].map(name=><button type="button" key={name}
        aria-pressed={tab===name} onClick={()=>{setTab(name);setQuery('')}}>{name}</button>)}
    </div>
    <small>{removing?'Select transactions to unlink from this schedule.':tab==='Suggested'?
      'Matches the source, income type and deposit account.':
      'Choose income from any source or account. Classify plain deposits in Activity first.'}</small>
    <input type="search" placeholder="Search transactions" aria-label="Search transactions"
      value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}/>
    <div className="between"><small>{shown.length} {shown.length===1?'transaction':'transactions'}</small>
      {!!shown.length&&<button type="button" onClick={()=>toggle(shown,!all)}>{all?'Clear selection':'Select all'}</button>}</div>
    <div className="pastList" key={tab+query}>
      {shown.map(e=><label key={e.key}>
        <input type="checkbox" checked={changed.has(e.key)} onChange={ev=>toggle([e],ev.target.checked)}/>
        <span>{e.source||e.type}<small>{fmt(e.date)} · {A[e.id].name}</small><small>{e.type}{e.note?' · '+e.note:''}</small></span>
        <b>{nativeMoney(A[e.id],e.amount)}</b>
      </label>)}
      {!shown.length&&<p>{query?'No results for this search.':removing?'No transactions linked yet.':
        tab==='Suggested'?'No matches. Try All eligible.':'No eligible income to link.'}</p>}
    </div>
    <div className="pastSummary" role="status">{add.length} to link · {remove.length} to unlink</div>
    <input type="hidden" name="changes" value={JSON.stringify({keys:add,unlinkKeys:remove})}/>
  </div>
}

function linkHistory(o:Orbit){
  drawer('Link past transactions',<PastIncome schedule={o}/>,'Save changes',d=>{
    const changes=JSON.parse(d.changes)
    const count=changes.keys.length+changes.unlinkKeys.length
    if(!count)throw Error('Select at least one transaction to link or unlink.')
    if(count>500)throw Error('Select up to 500 transactions at a time.')
    commit({op:'link_orbit',scheduleId:o.id,expected:o.date,...changes},'Income links updated')
  })
}

function endSchedule(o:Orbit){
  drawer('End schedule',<>
    <p>Stop future deposits and reminders for {o.source}. Linked income and saved budgets will stay in place.</p>
    {dateField('End date',TODAY)}
    <small>You can still link past transactions or reactivate this schedule later.</small>
  </>,'End schedule',d=>{
    commit({op:'end_orbit',scheduleId:o.id,expected:o.date,day:d.date},'Schedule ended')
  })
}
function details(o:Orbit){
  const next=advanceOrbit(o)
  const dates=o.endedOn||o.paused?[]:[o.date,next,advanceOrbit({...o,date:next})]
  show('Schedule details',<div className="orbDetails">
    <h3>{o.source}</h3><strong>{amount(o)}</strong>
    <p>{o.variable?'Variable':'Fixed'} · {o.type} · {cadence(o.repeat)} · {account(o).name}</p>
    <small>{o.endedOn?'Ended on '+fmt(o.endedOn)+'. Future deposits and reminders are off.':o.paused?'Paused. Resuming skips past dates.':o.variable?'Enter the amount received on each due date.':o.auto?'Recorded automatically in Lumen.':'Confirmation required on each due date.'}</small>
    {!o.endedOn&&!o.paused&&<div className="orbDates">{dates.map((date,i)=><div key={date}><span>{i===0?'Next deposit':'Then'}</span>{when(date)}</div>)}</div>}
    {o.last&&<p>Last recorded · {fmt(o.last)}</p>}
    {!o.endedOn&&!o.paused&&o.date<=TODAY&&<button className="primary" onClick={()=>record(o)}>Record deposit</button>}
    <button onClick={()=>linkHistory(o)}><Icon name="link"/>Link past transactions</button>
    {o.endedOn?<button onClick={()=>edit(o)}><Icon name="archive-restore"/>{live().some(cash)?'Reactivate schedule':'Add account to reactivate'}</button>:<>
    <button onClick={()=>edit(o)}><Icon name="pencil"/>Edit schedule</button>
    {!o.endedOn&&!o.paused&&<button onClick={()=>skip(o)}><Icon name="skip-forward"/>Skip next deposit</button>}
    <button onClick={()=>send(o,'pause_orbit',o.paused?'Schedule resumed':'Schedule paused')}><Icon name={o.paused?'play':'pause'}/>{o.paused?'Resume':'Pause'} schedule</button>
    <button onClick={()=>endSchedule(o)}><Icon name="archive"/>End schedule</button>
    </>}
    <button className="orbRemove" onClick={()=>remove(o)}><Icon name="trash-2"/>Delete schedule</button>
    <div role="alert"/>
  </div>)
}
export function IncomeNotices({rows,hide}:{rows:Orbit[],hide:()=>void}){
  if(!rows.length)return null
  return <>
    <div className="reviewLabel">Income due · {rows.length}</div>
    {rows.map(o=><div key={o.id} className="tNotice">
      <button className="line" onClick={()=>{hide();details(o)}}>
        <Icon name="calendar-days"/><span>{o.source}<small>{amount(o)} · {account(o).name} · {when(o.date)}</small></span>
      </button>
      <button className="orbRecord" aria-label={'Record deposit from '+o.source} onClick={()=>{hide();record(o)}}>Record</button>
    </div>)}
  </>
}
export function IncomeSchedules(){
  const rows=sorted()
  const [tab,setTab]=useState('All')
  const [expanded,setExpanded]=useState(false)
  const due=dueDeposits()
  const active=rows.filter(o=>!o.endedOn&&!o.paused)
  const payments=active.flatMap(o=>forecast(o,TODAY,ago(-29)).map(date=>({o,date}))).sort((a,b)=>a.date.localeCompare(b.date))
  const sum=payments.reduce((n,{o})=>n+converted(account(o),o.amount),0)
  const visible=rows.filter(o=>tab==='All'||(o.endedOn?'Ended':o.paused?'Paused':'Active')===tab)
  if(!rows.length)return A.some(cash)
    ? <EmptyTab icon="calendar-days" title="Schedule your first deposit"
        description="Set up fixed or variable income to see upcoming deposits and your 30-day forecast."
        label="New schedule" action={newSchedule}/>
    : <EmptyTab icon="calendar-days" title="Start scheduling income"
        description="Add a cash account to schedule recurring deposits."
        label="Add account" action={()=>create()}/>
  return <div className="incomeSchedules">
    <div className="heading between">
      <div><h1>Schedules</h1><small>Recurring income</small></div>
      <button className="primary" onClick={newSchedule}><Icon name="plus"/>New schedule</button>
    </div>
    <section className="orbHero">
      <div className="orbForecast">
        <small>Expected income · Next 30 days</small>
        <strong>{reporting(sum)}</strong>
        <p>{payments.length} {payments.length===1?'deposit':'deposits'} · {active.length} active {active.length===1?'schedule':'schedules'}{payments.some(({o})=>o.variable)&&' · Includes estimates'}</p>
        <button className="orbLink" onClick={()=>nav(8)}>View recorded income <Icon name="arrow-right"/></button>
      </div>
      <div className="orbTimeline">
        <h2>Upcoming deposits</h2>
        {payments.length ? <>
          {payments.slice(0,expanded?payments.length:4).map(({o,date})=>
            <button key={o.id+date} onClick={()=>details(o)}><i style={{background:color(o)}}/><span>{when(date)}</span><b>{o.source}</b><em>{amount(o)}</em></button>)}
          {payments.length>4&&<button className="orbExpand" onClick={()=>setExpanded(!expanded)}>{expanded?'Show fewer':'Show all '+payments.length+' deposits'}</button>}
        </> : <p className="orbEmpty">No deposits expected in this period.</p>}
      </div>
    </section>
    {!!due.length&&<section className="orbDue">
      <h2>Ready to record <small>{due.length}</small></h2>
      {due.map(o=><div key={o.id}>
        <div><b>{o.source} · {amount(o)}</b><small>{when(o.date)} · {account(o).name}</small></div>
        <button onClick={()=>skip(o)}>Skip</button>
        <button className="primary" onClick={()=>record(o)}>Record deposit</button>
      </div>)}
    </section>}
    <div className="between orbTitle"><h2>Income schedules</h2><div className="ranges">
      {['All','Active','Paused','Ended'].map(t=><button key={t} className={t===tab?'active':''} aria-pressed={t===tab} onClick={()=>setTab(t)}>{t}</button>)}
    </div></div>
    {visible.map(o=><button className="orbRow" key={o.id} onClick={()=>details(o)}>
      <span><b>{o.source}</b><small>{o.variable?'Variable':'Fixed'} · {o.type} · {account(o).name}</small></span>
      <span>{cadence(o.repeat)}<small>{o.endedOn?'Ended · '+fmt(o.endedOn):o.paused?'Paused':'Next · '+when(o.date)}</small></span>
      <span className={'orbMode '+(o.endedOn?'ended':o.paused?'paused':o.auto?'auto':'')}>{o.endedOn?'Ended':o.paused?'Paused':o.auto?'Automatic':'Confirm'}</span>
      <strong>{amount(o)}</strong><Icon name="chevron-right"/>
    </button>)}
    {!visible.length&&<p className="orbEmpty">No {tab.toLowerCase()} schedules.</p>}
    <small className="orbNote">Deposits update Lumen only. No bank transfers are made.</small>
  </div>
}
