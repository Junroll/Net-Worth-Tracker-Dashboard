import { EmptyTab } from './EmptyTab'
import { useState } from 'react'
import { A, db, live, cash, converted, fmt, reporting as money, earnedTypes } from '../core/model'
import { sources } from '../core/income'
import { showPoint, activityWindow, activityBuckets, monthIndex } from './activity'
import { historyPagination, timeframeTabs, openHistoryDates } from './history'
import { create, drawer, trade } from './forms'
import { commit } from './api'
import { Icon } from './Icon'
import '../styles/income.css'

function SourceEditor({names}:{names:string[]}) {
  const [from,setFrom]=useState(names[0])
  const [merge,setMerge]=useState(false)
  const scheduled=(db.orbits||[]).filter(o=>o.source===from).length
  const count=db.events.filter(e=>earnedTypes.includes(e.type)&&e.source===from).length
  return <>
    <label>Income source<select name="from" value={from} onChange={e=>setFrom(e.target.value)}>
      {names.map(n=><option key={n}>{n}</option>)}
    </select></label>
    <label>Action<select name="action" value={merge?'merge':'rename'} onChange={e=>setMerge(e.target.value==='merge')}>
      <option value="rename">Rename</option><option value="merge" disabled={names.length<2}>Merge into another source</option>
    </select></label>
    {merge ? <label>Merge into<select key={from} name="to" required defaultValue="">
      <option value="" disabled>Choose a source</option>
      {names.filter(n=>n!==from).map(n=><option key={n}>{n}</option>)}
    </select></label> : <label>New name<input name="to" key={from} defaultValue={from} required maxLength={100}/></label>}
    <small>This updates {count} {count===1?'transaction':'transactions'} across all accounts and dates.{scheduled>0&&(' This also updates '+scheduled+(scheduled===1?' schedule.':' schedules.'))} Interest and dividends are grouped automatically.</small>
    {merge && <label className="incCheck"><input type="checkbox" required/>I understand that merging cannot be undone automatically.</label>}
  </>
}
const colors=['#b7a2ff','#6fd7c1','#f4b38b','#88baff','#f09bc6','#e6d588']
const total=(items:{value:number}[])=>items.reduce((s,r)=>s+r.value,0)
const pct=(x:number)=>x>0&&x<.001?'<0.1%':Number((x*100).toFixed(1)).toLocaleString()+'%'
const kinds=[...earnedTypes,'Interest','Dividend']
const label=(t:string)=>t==='Dividend'?'Dividends':t

export function Income(){
  const [range,setRange]=useState('6M')
  const [by,setBy]=useState<'source'|'type'>('source')
  const [filter,setFilter]=useState({source:'',type:'',query:'',bucket:'',frequency:''})
  const [page,setPage]=useState(1)
  const [size,setSize]=useState(50)
  const update=(patch:Partial<typeof filter>)=>{setFilter({...filter,...patch});setPage(1)}
  const clear=()=>{setFilter({source:'',type:'',query:'',bucket:'',frequency:''});setPage(1)}
  const names=sources([...db.events,...(db.orbits || [])])
  function manage(){
    drawer('Manage sources',<SourceEditor names={names}/>,'Save changes',d=>{
      const merge=d.action==='merge'
      commit({op:'rename_source',from:d.from,to:d.to,merge},merge?'Sources merged':'Source renamed')
    })
  }
  const [custom,setCustom]=useState({start:'',end:''})
  function selectRange(next:string){
    setRange(next)
    clear()
  }
  function chooseDates(trigger:HTMLButtonElement){
    const initial=range==='All'?activityWindow('1M'):period
    openHistoryDates(trigger,[initial.start,initial.end],([start,end])=>{
      setCustom({start,end})
      selectRange('Custom')
    })
  }
  const rows=db.events.flatMap((e,index)=>{
    if(!kinds.includes(e.type))return []
    const account=A[e.id]
    const source=e.type==='Dividend'?'Dividends':e.type==='Interest'?(account.bank?.trim()||account.name):e.source?.trim()||'Unspecified'
    const amount=converted(account,e.amount,e.date)
    return [{...e,index,source,account:account.name,value:Number.isFinite(amount)?amount:0,missing:!Number.isFinite(amount)}]
  }).sort((a,b)=>b.date.localeCompare(a.date)||b.index-a.index)
  if(!rows.length)return live().some(cash)
    ? <EmptyTab icon="banknote" title="Record your first income"
        description="Record a paycheck or classify a deposit in Activity to see it here."
        label="Record income" action={()=>trade(-1,'Paycheck')}/>
    : <EmptyTab icon="banknote" title="Start tracking income"
        description="Add a cash account to record paychecks and other income."
        label="Add account" action={()=>create()}/>
  const period=activityWindow(range,undefined,custom,rows)
  const current=rows.filter(e=>e.date>=period.start && e.date<=period.end)
  const prior=rows.filter(e=>period.prior && e.date>=period.prior && e.date<=period.until)
  const sum=total(current),previous=total(prior)
  const missing=current.some(e=>e.missing)
  const months=range==='1M'?1:monthIndex(period.end)-monthIndex(period.start)+1
  const buckets=activityBuckets(period)
  const keys=(field:'source'|'type')=>[...new Set(current.map(e=>e[field]))].sort()
  const groups=keys(by).map(name=>({name,value:total(current.filter(e=>e[by]===name))})).sort((a,b)=>b.value-a.value)
  const bars=buckets.map(b=>{
    const events=current.filter(e=>e.date>=b.first&&e.date<=b.last)
    return {...b,value:total(events),parts:groups.map(g=>total(events.filter(e=>e[by]===g.name)))}
  })
  function showIncomePoint(button:HTMLButtonElement, bar:typeof bars[number]){
    const parts=new Map<string,number>()
    const palette=new Map<string,string>()
    bar.parts.forEach((value,j)=>{
      if(value<=0)return
      const name=by==='type'?label(groups[j].name):groups[j].name
      parts.set(name,Math.round(value*100))
      palette.set(name,colors[j%colors.length])
    })
    showPoint(button,{name:'Total income',color:'#a09eaf',colors:palette},{
      first:bar.first,last:bar.last,cents:Math.round(bar.value*100),parts,
    })
  }
  function hideIncomePoint(event:React.SyntheticEvent<HTMLDivElement>){
    const tip=event.currentTarget.querySelector<HTMLElement>('.pointTip')
    if(tip)tip.hidden=true
  }
  const peak=Math.max(...bars.map(b=>b.value),1)
  const bucket=bars.find(b=>b.first===filter.bucket)
  const source=keys('source').includes(filter.source)?filter.source:''
  const type=keys('type').includes(filter.type)?filter.type:''
  const matches=current.filter(e=>(!source||source===e.source)&&(!type||type===e.type)&&
    (!bucket||e.date>=bucket.first&&e.date<=bucket.last)&&
    (!filter.frequency||(filter.frequency==='Recurring')===!!e.recurring)&&
    [e.source,e.type,e.account,e.note].join(' ').toLowerCase().includes(filter.query.trim().toLowerCase()))
  const focusHistory=()=>document.getElementById('incHistory')?.scrollIntoView({block:'start'})
  const {offset,footer}=historyPagination(matches.length,page,size,
    next=>{setPage(next);focusHistory()},
    next=>{setSize(next);setPage(1);focusHistory()},
  )
  const recurring=total(current.filter(e=>e.recurring))
  return <div className="incomePage">
    <div className="between incHead">
      <h1>Income</h1><div className="row">
        {!!names.length&&<button className="sub" onClick={manage}>Manage sources</button>}
        <button className="primary" onClick={()=>trade(-1,'Paycheck')}><Icon name="plus"/>Record income</button>
      </div>
    </div>
    <div className="between flowHead incDates"><small>{fmt(period.start)} – {fmt(period.end)}</small>
      {timeframeTabs({range,start:period.start,end:period.end,analytics:true},selectRange,chooseDates)}
    </div>
    <div id="historyDates" popover="auto" role="dialog" aria-label="Custom date range"></div>
    {missing&&<p role="status">Totals exclude transactions with unavailable exchange rates.</p>}
    {!current.length ? <section className="incEmpty"><Icon name="banknote"/><h2>No income in this period</h2>
      <button className="sub" onClick={()=>{setRange('All');clear()}}>View all dates</button></section> :
    <>
      <div className="incGrid">
        <section className="incCard incTrend">
          <div className="incStats">
            <div><small>Total income</small><strong>{money(sum)}</strong>
            {previous>0&&!missing&&!prior.some(e=>e.missing)?<small title={fmt(period.prior)+' – '+fmt(period.until)+' · '+money(previous)}><b style={{color:sum>=previous?'#78e1bd':'#ff98ac'}}>{sum>previous?'+':''}{pct(sum/previous-1)}</b> {range==='YTD'?'vs last year':'vs prior period'}</small>:<small>{current.length} {current.length===1?'transaction':'transactions'}</small>}</div>
            <div><small>Monthly average</small><strong>{money(sum/months)}</strong><small>{months===1?'This period':months+' months'}</small></div>
          </div>
          <div className="incChart" key={by+period.start+period.end}
            onPointerLeave={hideIncomePoint} onBlur={hideIncomePoint}>
            {bars.map((b,i)=><button key={b.first} aria-label={b.label+' '+money(b.value)}
              aria-pressed={bucket===b}
              onPointerEnter={event=>showIncomePoint(event.currentTarget,b)}
              onFocus={event=>showIncomePoint(event.currentTarget,b)}
              onClick={()=>{update({bucket:bucket===b?'':b.first});focusHistory()}}>
              <span className="incStack">{b.parts.map((v,j)=>v>0?<i key={j} style={{height:v/peak*100+'%',background:colors[j%colors.length]}}/>:null)}</span>
              <small>{i%Math.ceil(bars.length/6)===0?b.label:' '}</small>
            </button>)}
            <div className="pointTip" hidden></div>
          </div>
          <div className="incFreq">{['Recurring','Unscheduled'].map((name,i)=><button key={name} aria-pressed={filter.frequency===name} onClick={()=>{update({frequency:filter.frequency===name?'':name});focusHistory()}}>{name} <b>{money(i?sum-recurring:recurring)}</b></button>)}</div>
        </section>
        <section className="incCard incBreak"><div className="between"><h2>Breakdown</h2><div className="ranges">{(['source','type'] as const).map(k=><button key={k} className={k===by?'active':''} aria-pressed={k===by} onClick={()=>setBy(k)}>{k==='source'?'Source':'Type'}</button>)}</div></div>
          <div className="incGroups">{groups.map((g,i)=><button key={g.name} aria-pressed={filter[by]===g.name} onClick={()=>{update({[by]:filter[by]===g.name?'':g.name});focusHistory()}}>
            <span>{by==='type'?label(g.name):g.name}</span><b>{money(g.value)}</b><small>{pct(sum?g.value/sum:0)}</small>
            <span className="incTrack"><i style={{width:(sum?g.value/sum:0)*100+'%',background:colors[i%colors.length]}}/></span>
          </button>)}</div>
        </section>
      </div>
      <section id="incHistory" aria-label="Income history">
        <div className="between"><h2>Income history</h2><small>{matches.length} of {current.length} · {money(total(matches))}</small></div>
        <div className="incFilters">
          <input type="search" aria-label="Search income" placeholder="Search income" value={filter.query} onChange={e=>update({query:e.target.value})}/>
          <select aria-label="Income source" value={source} onChange={e=>update({source:e.target.value})}><option value="">All sources</option>{keys('source').map(n=><option key={n}>{n}</option>)}</select>
          <select aria-label="Income type" value={type} onChange={e=>update({type:e.target.value})}><option value="">All types</option>{keys('type').map(n=><option value={n} key={n}>{label(n)}</option>)}</select>
          {Object.values(filter).some(Boolean)&&<button onClick={clear}>Clear filters</button>}
        </div>
        {bucket&&<button onClick={()=>update({bucket:''})}>{fmt(bucket.first)} – {fmt(bucket.last)} ×</button>}
        {filter.frequency&&<button onClick={()=>update({frequency:''})}>{filter.frequency} ×</button>}
        <ul className="incHistoryRows">
          {matches.slice(offset,offset+size).map(e=>(
            <li className="incEvent" key={e.key}>
              <span><b>{e.source}</b><small>{label(e.type)}{e.recurring?' · Recurring':''}</small></span>
              <span>{e.account}<small>{fmt(e.date)}</small></span>
              <b>{e.missing?'—':money(e.value)}</b>
            </li>
          ))}
        </ul>
        {!matches.length&&<p>No income matches these filters.</p>}
        {footer}
      </section>
    </>}
  </div>
}
