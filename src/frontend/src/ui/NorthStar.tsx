import { BudgetStats } from './BudgetStats'
import { exchange } from '../core/fx'
import { budgetDate, ensureRates } from '../core/planningFx'
import { useState, useEffect } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Layers, Link2, Plus, X, Settings2, CalendarDays, Check } from 'lucide-react'
import { A, db, TODAY, converted, earnedTypes } from '../core/model'
import { currencyText, display } from '../core/preferences'
import { forecast, type Orbit } from '../core/orbits'
import { plannerBook, savePlanner, retryPlanner, usePlannerStatus, type Budget, type Book } from './plannerStore'
import { show, dismissDialog, nav } from './app'
import '../styles/north.css'

const uid=()=>crypto.randomUUID()
const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100
const palette=['#b099ff','#70d9c1','#83baff','#ffc58a','#f59fc4','#9798ff','#ddd685']
const monthDate=(m:string,offset=0)=>new Date(+m.slice(0,4),+m.slice(5)-1+offset,1)
const shift=(m:string,n:number)=>{const d=monthDate(m,n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')}
const title=(m:string)=>monthDate(m).toLocaleString('en',{month:'long',year:'numeric'})
const blank=():Budget=>({currency:display.currency,track:false,income:[],rows:[]})
function deposits(id:string,m:string,currency:string){
  const events=db.events.filter(e=>e.orbitId===id&&e.date.startsWith(m)&&e.date<=TODAY&&earnedTypes.includes(e.type))
  const received=events.reduce((n,e)=>n+converted(A.find(a=>a.id===e.id),e.amount,e.date,currency),0)
  return {events,received:round(received)}
}
function linked(o:Orbit,m:string,currency:string){
  const account=A.find(a=>a.key===o.account)
  const {events,received}=deposits(o.id,m,currency)
  const due=forecast(o,m+'-01',m+'-31').filter(date=>!events.some(e=>e.date===date))
  const count=due.length+events.length
  return {id:o.id,orbit:o.id,name:o.source,received:round(received),plan:count?round(converted(account,o.amount,budgetDate(m,TODAY),currency)*count):0}
}
function Field({label,value,change,auto=false}:{label:string,value:string|number,change:(v:any)=>void,auto?:boolean}){
  const numeric=typeof value==='number'
  const [draft,set]=useState<string|null>(null)
  if(numeric&&!Number.isFinite(value))return <span aria-label={label}>—</span>
  return <input aria-label={label} autoFocus={auto} maxLength={60} placeholder={numeric?'0.00':'Name'}
    inputMode={numeric?'decimal':'text'} value={draft??(numeric?value.toFixed(2):value)}
    onFocus={e=>{set(String(value));e.target.select()}}
    onChange={e=>{const v=e.target.value
      if(numeric&&(!/^\d*\.?\d{0,2}$/.test(v)||+v>1e12))return
      set(v);change(numeric?Number(v)||0:v)}}
    onBlur={()=>set(null)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
}
function Sky(){
  return <svg className="nsSky" aria-hidden="true" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMin slice">
    {Array.from({length:720},(_,i)=><circle key={i} cx={Math.abs(Math.sin(i*434.9))*1450} cy={(i*583.71)%900} r={i%17===0?1.4:.7} fill="white" opacity={.15+i%6*.1}/>)}
  </svg>
}
function Star(){
  return <svg className="nsStar" aria-hidden="true" viewBox="-50 -50 100 100">
    <circle r="30" fill="none" stroke="#cabfff66"/><circle r="38" fill="none" stroke="#cabfff33"/>
    <path d="M-24 -24L0 -6 24 -24 6 0 24 24 0 6 -24 24 -6 0Z" fill="#b49fff"/>
    <path d="M0 -49Q3 -5 9 -4L42 0 9 4Q3 5 0 49Q-3 5 -9 4L-42 0 -9 -4Q-3 -5 0 -49" fill="#fff"/>
  </svg>
}
function MonthPicker({selected,saved,choose}:{selected:string,saved:string[],choose:(value:string)=>void}){
  const [year,setYear]=useState(Number(selected.slice(0,4)))
  const [years,setYears]=useState(false)
  const [start,setStart]=useState(year)
  const current=TODAY.slice(0,7)
  const first=1900+12*Math.floor((start-1900)/12)
  const last=Math.min(first+11,2100)
  function move(by:number){
    if(years)setStart(first+12*by)
    else setYear(year+by)
  }
  return <div className="nsPicker">
    <div className="monthNav">
      <button aria-label={years?'Previous 12 years':'Previous year'} disabled={(years?first:year)<=1900} onClick={()=>move(-1)}><ChevronLeft/></button>
      <button aria-expanded={years} onClick={()=>{setStart(year);setYears(!years)}}>{years?first+' – '+last:year}<ChevronDown/></button>
      <button aria-label={years?'Next 12 years':'Next year'} disabled={(years?last:year)>=2100} onClick={()=>move(1)}><ChevronRight/></button>
    </div>
    <div className="nsMonths" key={years?first+'years':year}>
      {years?Array.from({length:last-first+1},(_,i)=>first+i).map(y=>
        <button key={y} aria-pressed={year===y} onClick={()=>{setYear(y);setYears(false)}}>{y}</button>):
        Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0')).map(v=>
          <button key={v} aria-label={title(v)} aria-pressed={selected===v} aria-current={current===v?'date':undefined}
            onClick={()=>choose(v)}>{title(v).slice(0,3)}{saved.includes(v)&&<i/>}</button>)}
    </div>
    <button className="nsCurrent" onClick={()=>choose(current)}>Current month · {title(current)}</button>
    {!!saved.length&&<div className="nsSaved"><span>Saved budgets</span>
      {saved.map(v=><button key={v} onClick={()=>choose(v)}>{title(v)}{selected===v&&<Check/>}</button>)}</div>}
  </div>
}
function Welcome({month,first,start}:{month:string,first:boolean,start:()=>void}){
  return <section className="stWelcome nsWelcome">
    <svg viewBox="0 0 184 104" aria-hidden="true">
      <g fill="none" stroke="#b59cfb" strokeOpacity=".32">
        <circle cx="92" cy="50" r="35"/><circle cx="92" cy="50" r="46" strokeDasharray="1 5"/>
        <ellipse cx="92" cy="50" rx="87" ry="22" transform="rotate(-16 92 50)"/>
      </g>
      <g fill="#c6b5ff">
        <circle cx="9" cy="75" r="2.7"/><circle cx="56" cy="40" r="3"/>
        <circle cx="126" cy="60" r="2.4"/><circle cx="169" cy="18" r="3"/>
        <path d="M70 28L92 43 114 28 99 50 114 72 92 57 70 72 85 50Z"/>
        <path fill="#fff" d="M92 7Q95 47 129 50Q95 53 92 93Q89 53 55 50Q89 47 92 7"/>
      </g>
    </svg>
    <h2>{first?'Welcome to North Star':'Plan for '+title(month)}</h2>
    <p>Start with your income, then decide how much to set aside for each category.</p>
    <button className="primary" onClick={start}><Plus/>Create budget</button>
  </section>
}
const sky=<Sky/>
export function NorthStar(){
  const book:Book=plannerBook()
  const status=usePlannerStatus()
  const [m,setMonth]=useState(TODAY.slice(0,7))
  const [editing,setEditing]=useState(false)
  function month(value:string){setMonth(value);setEditing(false)}
  const [,refresh]=useState(0)
  const b=book.months[m]??blank()
  function save(next:Budget=b){book.months[m]=next;void savePlanner();refresh(n=>n+1)}
  const code=display.currency,date=budgetDate(m,TODAY)
  const rate=exchange(1,b.currency,code,date)
  const available=Number.isFinite(rate)
  const [problem,warn]=useState('')
  useEffect(()=>{
    warn('')
    let active=true
    if(date<TODAY)ensureRates([code,b.currency,...book.templates.map(t=>t.budget.currency),...A.map(a=>a.currency||'USD')],date).then(()=>{if(active)refresh(n=>n+1)})
    return ()=>{active=false}
  },[date,b.currency,code])
  const view=(n:number)=>round(n*rate)
  function write(n:number,update:(amount:number)=>void){
    if(!available)return
    const stored=round(n/rate)
    if(n>0&&!stored){warn('Amount is too small to store in '+b.currency+'.');return}
    warn('')
    update(stored);save()
  }
  const money=(n:number)=>currencyText(n,code,Number.isInteger(n)?0:2)
  const orbits:Orbit[]=db.orbits||[]
  const schedule=(id:string)=>orbits.find(o=>o.id===id)
  const actual=b.income.map(i=>i.orbit?deposits(i.orbit,m,code).received:view(i.received))
  const basePlan=round(b.income.reduce((n,i)=>n+i.plan,0))
  const planned=round(b.income.reduce((n,i)=>n+view(i.plan),0)),received=round(actual.reduce((n,v)=>n+v,0))
  const amounts=b.rows.map(r=>r.percent?round(planned*r.value/100):view(r.value))
  const allocated=round(amounts.reduce((n,v)=>n+v,0)),left=round(planned-allocated)
  const spent=round(b.rows.reduce((n,r)=>n+view(r.spent),0))
  function confirmAction(label:string,detail:string,action:()=>void){
    show(label,<div className="nsOptions"><p>{detail}</p><button className="primary" onClick={()=>{action();dismissDialog()}}>{label}</button></div>)
  }
  function apply(source:Budget){
    const next={...source,rows:source.rows.map(r=>({...r,spent:0})),income:source.income.filter(i=>!i.orbit||!schedule(i.orbit)?.endedOn).map(i=>{
      if(!i.orbit)return {...i,received:0}
      const o=schedule(i.orbit)
      return o?linked(o,m,source.currency):{...i,orbit:undefined,received:0}
    })}
    if(next.income.some(i=>!Number.isFinite(i.plan))||!Number.isFinite(exchange(1,source.currency,code,date))){
      show('Exchange rate unavailable',<p>Check rates in Settings before applying this plan for {title(m)}.</p>);return
    }
    if(b.rows.length||b.income.length)confirmAction('Replace budget','This replaces the plan and clears manual entries for '+title(m)+'.',()=>save(next))
    else {save(next);dismissDialog()}
  }
  function templates(){
    const prev=shift(m,-1)
    show('Budget templates',<div className="nsOptions">
      <p>Reuse a plan with fresh spending totals and this month’s scheduled income. Manual receipts reset to zero. Ended schedules are excluded.</p>
      {book.months[prev]&&<button onClick={()=>apply(book.months[prev])}>Copy {title(prev)}</button>}
      {book.templates.map(t=><div className="nsTemplateRow" key={t.id}><button onClick={()=>apply(t.budget)}>{t.name}</button>
        <button aria-label={'Delete '+t.name} onClick={()=>confirmAction('Delete template',t.name,()=>{book.templates=book.templates.filter(v=>v!==t);void savePlanner()})}><X/></button></div>)}
      <form onSubmit={e=>{e.preventDefault();const name=String(new FormData(e.currentTarget).get('name')).trim()
        if(!name)return
        book.templates.push({id:uid(),name,budget:structuredClone(b)});void savePlanner();dismissDialog()}}>
        <input name="name" aria-label="Template name" placeholder="Template name" maxLength={48} required/>
        <button className="primary" disabled={!b.rows.length&&!b.income.length}>Save as template</button>
      </form></div>)
  }
  function choose(){
    show('Link income',<div className="nsOptions"><p>Planned amounts start from the schedule for {title(m)}. Adjust them here without changing the schedule. Received amounts follow linked deposits.</p>
      {orbits.filter(o=>!o.endedOn).map(o=>{
        const item=linked(o,m,b.currency),exists=b.income.some(i=>i.orbit===o.id)
        return <button key={o.id} disabled={!available||exists||!Number.isFinite(item.plan)} onClick={()=>{b.income.push(item);save();dismissDialog()}}>
          {exists?<Check/>:<Link2/>}{o.source} · {o.paused?'Paused':o.repeat}<strong>{money(view(item.plan))}</strong></button>
      })}
      <button onClick={()=>dismissDialog(()=>nav(9))}><CalendarDays/>Manage schedules</button></div>)
  }
  function options(){
    show('Budget settings',<div className="nsOptions"><p>Spending is entered manually. Hiding it preserves your entries.</p>
      <button onClick={()=>{b.track=!b.track;save();dismissDialog()}}>{b.track?'Hide spending':'Track spending'}</button>
      <button onClick={()=>confirmAction('Clear month','Remove all budget entries for '+title(m)+'? Schedules and transactions stay unchanged.',()=>{setEditing(false);save(blank())})}>Clear month</button></div>)
  }
  function months(){
    const saved=Object.keys(book.months).filter(v=>book.months[v].rows.length||book.months[v].income.length).sort().reverse()
    show('Choose month',<MonthPicker selected={m} saved={saved} choose={v=>{month(v);dismissDialog()}}/>)
  }
  return <div className="north">{sky}<div className="nsWrap">
    <div className="nsHead"><div className="nsBrand"><Star/><div><h1>North Star</h1><span>Budget Planner</span></div></div>
      <div className="nsMonth"><button disabled={m==='1900-01'} aria-label="Previous month" onClick={()=>month(shift(m,-1))}><ChevronLeft/></button>
        <button onClick={months}>{title(m)}</button><button disabled={m==='2100-12'} aria-label="Next month" onClick={()=>month(shift(m,1))}><ChevronRight/></button></div>
      <div className="nsTools"><button onClick={templates}><Layers/>Templates</button><button aria-label="Budget settings" onClick={options}><Settings2/></button></div>
    </div>
    {status&&status!=='Saving…'&&<div role="alert" className="nsNote">{status} <button onClick={retryPlanner}>Retry</button></div>}
    {!editing&&!b.rows.length&&!b.income.length?
      <Welcome key={m} month={m} first={!Object.values(book.months).some(v=>v.rows.length||v.income.length)} start={()=>setEditing(true)}/>:
    <div key={m+code} className={code==='USD'?'':'nsFx'}>
    {(!available||!Number.isFinite(received)||problem)&&<p role="alert">{problem||'Some exchange rates are unavailable for '+title(m)+'. Check rates in Settings.'}</p>}
    <div className="nsSummary">
      <BudgetStats code={code} items={[
        {label:left<0?'Over budget':'Left to allocate',amount:money(Math.abs(left)),warning:left<0},
        {label:'Planned income',amount:money(planned)},
        {label:'Allocated',amount:money(allocated)},
        {label:b.track?'Spent':'Received',amount:money(b.track?spent:received),warning:b.track&&spent>allocated},
      ]}/>
      <div className="nsBar">{amounts.map((v,i)=>v>0&&<i key={i} title={b.rows[i].name+' · '+money(v)} style={{background:palette[i%palette.length],width:100*v/Math.max(planned,allocated)+'%'}}/>)}</div>
      <div className="between"><span>{!available?'Rate unavailable':planned?+(100*allocated/planned).toFixed(1)+'% allocated':allocated?'No planned income':'No allocations yet'}</span><span><bdi>{money(received)}</bdi> received of <bdi>{money(planned)}</bdi></span></div>
    </div>
    <div className="nsGrid">
      <section className="nsPanel"><div className="between"><h2>Allocations</h2><button aria-pressed={b.track} onClick={()=>{b.track=!b.track;save()}}><i className="nsToggle"/>Track spending</button></div>
      <div className="nsScroll"><div className={'nsSheet '+(b.track?'tracking':'')}>
      <div className="nsLine nsLabels"><span>Category</span><span>Rule</span><span>Planned</span>{b.track&&<><span>Spent</span><span>Left</span></>}</div>
      {b.rows.map((r,i)=><div className="nsLine" key={r.id}>
        <div className="nsName"><i style={{background:palette[i%palette.length]}}/><Field auto={!r.name} label={'Category '+(i+1)} value={r.name} change={v=>{r.name=v;save()}}/></div>
        <div className="nsRule"><Field label={r.name+' allocation'} value={r.percent?r.value:view(r.value)} change={v=>{if(r.percent){r.value=v;save()}else write(v,n=>r.value=n)}}/>
        <button disabled={!available} title="Switch between fixed amount and percent of planned income" aria-label={'Change rule for '+r.name} onClick={()=>{r.value=r.percent?round(basePlan*r.value/100):basePlan?round(r.value*100/basePlan):0;r.percent=!r.percent;save()}}>{r.percent?'%':code==='USD'?'$':code}</button></div>
        <span>{money(amounts[i])}</span>
        {b.track&&<><Field label={r.name+' spent'} value={view(r.spent)} change={v=>write(v,n=>r.spent=n)}/><span className={amounts[i]<view(r.spent)?'nsRed':''}>{money(round(amounts[i]-view(r.spent)))}</span></>}
        <button aria-label={'Remove '+r.name} onClick={()=>confirmAction('Remove category',r.name+' will be removed from '+title(m)+'.',()=>{b.rows.splice(i,1);save()})}><X/></button>
      </div>)}
      </div></div>
      {!b.rows.length&&<p>Add a category and set a fixed amount or a percentage of planned income.</p>}
      <button className="nsAdd" onClick={()=>{b.rows.push({id:uid(),name:'',value:0,percent:false,spent:0});save()}}><Plus/>Add category</button>
      </section>
      <section className="nsPanel"><div className="between"><h2>Income</h2><button className="nsLink" onClick={choose}><Link2/>Link schedule</button></div>
      <div className="nsScroll"><div className="nsSheet nsIncome">
      <div className="nsLine nsLabels"><span>Source</span><span>Planned</span><span>Received</span></div>
      {b.income.map((r,i)=><div className="nsLine" key={r.id}>
        {r.orbit?<button className="nsSource" title="View schedules" onClick={()=>nav(9)}><Link2/>{schedule(r.orbit)?.source||r.name+' (removed)'}</button>:<Field auto={!r.name} label={'Source '+(i+1)} value={r.name} change={v=>{r.name=v;save()}}/>}
        <Field label={r.name+' planned'} value={view(r.plan)} change={v=>write(v,n=>r.plan=n)}/>
        {r.orbit?<span className={actual[i]?'nsGreen':''}>{money(actual[i])}</span>:<Field label={r.name+' received'} value={view(r.received)} change={v=>write(v,n=>r.received=n)}/>}
        <button aria-label={'Remove '+r.name} onClick={()=>confirmAction('Remove income','Remove '+r.name+' from this budget only?',()=>{b.income.splice(i,1);save()})}><X/></button>
      </div>)}
      {!!b.income.length&&<div className="nsLine nsTotal"><span>Total</span><span>{money(planned)}</span><span>{money(received)}</span></div>}
      </div></div>
      {!b.income.length&&<p>Link a schedule or enter income manually to start planning.</p>}
      <button className="nsAdd" onClick={()=>{b.income.push({id:uid(),name:'',plan:0,received:0});save()}}><Plus/>Add manual income</button>
      </section>
    </div>
    <div className="nsNote">{code} · {status||'Saved locally'}</div>
    </div>}
  </div></div>
}
