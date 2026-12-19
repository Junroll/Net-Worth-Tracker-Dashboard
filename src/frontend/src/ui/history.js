import { TODAY, db, A, esc, fmt } from "../core/model.js"
import { page, selected, ticker, icon, $, paint, paused, usd } from "./app.js"
import { activityDates, activityMatches, activitySummary, activityChips } from "./activity.js"
import { block, activityRow, empty, act, heading, options, selector } from "./views.js"
import { calendarMonth } from "./pickers.js"

// History filters are local to this view. Chart periods and account metrics stay independent.
const historyRanges=['1M','3M','6M','YTD','1Y','All','Custom']
let historyState
function resetHistory(){
 historyState={range:'All',start:'',end:'',account:'All',type:'All',query:'',sort:'Newest first',size:50,number:1}
}
resetHistory()

function historyBounds(range,today=TODAY){
 const [year,month,date]=today.split('-').map(Number)
 const iso=(y,m,d)=>new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10)
 switch(range){
  case 'All':return ['','']
  case 'Custom':return [historyState.start,historyState.end]
  case 'This month':return [iso(year,month,1),today]
  case 'Last month':return [iso(year,month-1,1),iso(year,month,0)]
  case 'YTD':case 'This year':return [iso(year,1,1),today]
  case 'Last year':return [iso(year-1,1,1),iso(year-1,12,31)]
 }
 const target=month-(range==='1Y'?12:parseInt(range,10))
 return [iso(year,target,Math.min(date,Number(iso(year,target+1,0).slice(-2)))),today]
}

function historyAccount(){
 return page===3?(historyState.account==='All'?null:+historyState.account):selected<0?null:selected
}
function historyMatches(e,account){
 return (account==null||e.id===account||e.other===account)&&(!ticker||e.symbol===ticker)
}
function historyRows(recent=false){
 const account=historyAccount()
 const {range,type,query,sort}=historyState
 const overview=!recent&&page===3&&historyState.analytics
 const [start,end]=overview?activityDates(range):historyBounds(recent?'All':range)
 const drill=overview&&historyState.drill
 const needle=query.trim().toLowerCase()
 const rows=[]
 db.events.forEach((e,idx)=>{
  if(!historyMatches(e,account))return
  if(!recent){
   if(drill?.first&&(e.date<drill.first||e.date>drill.last))return
   if(drill?.i!=null&&!activityMatches(drill.i,e))return
   if((start&&e.date<start)||(end&&e.date>end)||(type!=='All'&&e.type!==type))return
   if(needle&&![e.symbol,e.type,e.note,e.source,A[e.id].name,A[e.other]?.name,e.amount,e.date].join(' ').toLowerCase().includes(needle))return
  }
  rows.push({e,idx})
 })
 const order=recent||sort==='Newest first'?-1:1
 return rows.sort((a,b)=>order*(a.e.date.localeCompare(b.e.date)||a.idx-b.idx))
}

function activityPanel(full=false){
 if(full)return transactionHistory()
 const rows=historyRows(true).slice(0,5)
 return block('Recent activity',rows.map(activityRow).join('')||empty('No recorded activity yet.'),act('View all','nav(3)'))
}
function prepareActivity(){
 if(!historyState.analytics){historyState.analytics=true;historyState.range='6M'}
}
function transactionHistory(){
 const h=historyState
 const scoped=db.events.filter(e=>historyMatches(e,page===3?null:historyAccount()))
 const types=[...new Set(scoped.map(e=>e.type))].sort()
 if(!types.includes(h.type))h.type='All'
 const filters=`<div class="filters historyFilters">
  <input type="search" aria-label="Search transactions" placeholder="Search transactions" oninput="filterHistory('query',this.value)" value="${esc(h.query)}">
  ${page===3?`<select aria-label="Filter account" onchange="filterHistory('account',this.value)">${options([['All','All accounts'],...A.map(a=>[a.id,a.name])],h.account)}</select>`:''}
  <select aria-label="Transaction type" onchange="filterHistory('type',this.value)">${options([['All','All types'],...types.map(t=>[t,t])],h.type)}</select>
  ${selector('Sort transactions',['Newest first','Oldest first'],h.sort,"filterHistory('sort',this.value)")}
 </div>`
 return `<section id="transactionHistory" aria-label="Transaction history">
  <div class="between"><h2>Transaction history</h2>${h.analytics?'':historyTabs()}</div>
  <div id="historyDates" popover role="dialog" aria-label="Custom date range"></div>
  ${h.analytics?'<div id="activityChips">'+activityChips()+'</div>':''}${filters}<div id="historyResults">${historyResults()}</div>
 </section>`
}
function historyTabs(){
 const {range,start,end}=historyState
 return `<div class="ranges historyTabs" role="group" aria-label="Transaction timeframe">${(historyState.analytics?['1M','3M','6M','YTD','1Y','5Y','All','Custom']:historyRanges).map(t=>{
  const active=t===range,custom=t==='Custom'
  const label=custom&&active?fmt(start)+' – '+fmt(end):t
  return `<button class="${active?'active':''}" aria-pressed="${active}" ${custom?'aria-haspopup="dialog"':''} onclick="${custom?'openHistoryDates(this)':"filterHistory('range','"+t+"')"}">${custom?icon('calendar-days'):''}${label}</button>`
 }).join('')}</div>`
}

function historyResults(){
 const h=historyState,rows=historyRows(),total=rows.length
 const count=Math.max(1,Math.ceil(total/h.size))
 h.number=Math.max(1,Math.min(h.number,count))
 const offset=(h.number-1)*h.size
 const visible=rows.slice(offset,offset+h.size)
 const list=visible.map(row=>h.picks?selectableRow(row):activityRow(row)).join('')
 const tools=h.picks?bulkTools(visible):total?'<button class="sub" onclick="toggleBulk(true)">Select transactions</button>' : ''
 const pageButton=(n,label,body)=>`<button aria-label="${label}" ${n===h.number?'aria-current="page"':''} ${n<1||n>count?'disabled':''} onclick="historyPage(${n})">${body}</button>`
 const numbers=[...new Set([1,h.number-1,h.number,h.number+1,count])].filter(n=>n>=1&&n<=count)
 const pager=count===1?'':`<nav aria-label="Transaction pages">
  ${pageButton(h.number-1,'Previous page',icon('chevron-left'))}
  ${numbers.map((n,i)=>(n-numbers[i-1]>1?'<span>…</span>':'')+pageButton(n,'Page '+n,n)).join('')}
  ${pageButton(h.number+1,'Next page',icon('chevron-right'))}
 </nav>`
 return '<div class="bulkTools">'+tools+'</div>'+(list||empty('No transactions match this selection.'))+`<div class="historyFoot">
  <small role="status">${total?'Showing '+(offset+1)+'–'+Math.min(offset+h.size,total)+' of '+total:'0'} transaction${total===1?'':'s'}</small>
  <label>Per page ${selector('Transactions per page',[25,50,100],h.size,"filterHistory('size',+this.value)")}</label>${pager}</div>`
}
function filterHistory(key,value){
 if(!['size','sort'].includes(key))historyState.picks?.clear()
 historyState[key]=value
 if(key==='range'&&historyState.analytics){
  historyState.drill=null
  $('#activityChips').innerHTML=''
  $('#activitySummary').innerHTML=activitySummary()
 }else if(key==='range')$('.historyTabs').outerHTML=historyTabs()
 historyPage(1,key==='size')
}
function historyPage(n,scroll=true){
 historyState.number=n
 $('#historyResults').innerHTML=historyResults()
 paint()
 if(scroll){
  const region=$('#transactionHistory')
  region.scrollIntoView({block:'start',behavior:paused?'instant':'smooth'})
  region.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
 }
}

function openHistoryDates(trigger){
 const pane=$('#historyDates')
 if(pane.matches(':popover-open'))return pane.hidePopover()
 const initial=historyState.range==='All'?'1M':historyState.range
 let dates=historyState.analytics?activityDates(initial):historyBounds(initial)
 pane.innerHTML=`<div class="quickDates">${['This month','Last month','This year','Last year'].map(t=>`<button data-range="${t}">${t}</button>`).join('')}</div>
 <div class="dateEnds"><button><small>Start date</small><span></span></button><button><small>End date</small><span></span></button></div>
 <div class="historyMonth"></div><div role="alert"></div>
 <div class="between"><button data-cancel>Cancel</button><button class="primary" data-apply>Apply range</button></div>`
 const ends=pane.querySelectorAll('.dateEnds button')
 const apply=pane.querySelector('[data-apply]')
 function edit(i){
  ends.forEach((btn,k)=>{
   btn.setAttribute('aria-pressed',String(i===k))
   btn.querySelector('span').textContent=fmt(dates[k])
  })
  apply.disabled=dates[0]>dates[1]
  pane.querySelector('[role=alert]').textContent=apply.disabled?'End date must be on or after start date.':''
  const [year,month]=dates[i].split('-').map(Number)
  calendarMonth(pane.querySelector('.historyMonth'),year,month-1,{value:dates[i],choose(date){
   dates[i]=date
   edit(1-i)
   ends[1-i].focus({preventScroll:true})
  }})
 }
 ends.forEach((btn,i)=>btn.onclick=()=>edit(i))
 pane.querySelectorAll('[data-range]').forEach(btn=>btn.onclick=()=>{dates=historyBounds(btn.dataset.range);edit(0)})
 pane.querySelector('[data-cancel]').onclick=()=>pane.hidePopover()
 apply.onclick=()=>{
  if(apply.disabled)return
  pane.hidePopover()
  ;[historyState.start,historyState.end]=dates
  filterHistory('range','Custom')
  $('.historyTabs button:last-child').focus({preventScroll:true})
 }
 edit(0)
 pane.showPopover()
 const rect=trigger.getBoundingClientRect()
 pane.style.left=Math.max(8,Math.min(innerWidth-8,rect.right)-pane.offsetWidth)+'px'
 pane.style.top=Math.max(8,Math.min(rect.bottom+6,innerHeight-pane.offsetHeight-8))+'px'
}

function toggleBulk(active){
 historyState.picks=active?new Set():null
 historyPage(historyState.number,false)
}
function eligible(e){return e.canClassify}
function selectableRow(row){
 const {e,idx}=row
 const check=eligible(e)?`<input type="checkbox" data-pick="${idx}" aria-label="Select ${esc(e.note||e.source||e.type)} · ${fmt(e.date)} · ${usd(e.amount)}" ${historyState.picks.has(e)?'checked':''} onchange="pickEntry(this)">`:'<span></span>'
 return '<div class="pickRow">'+check+activityRow(row)+'</div>'
}
function bulkTools(visible){
 const available=visible.filter(r=>eligible(r.e))
 const all=available.length&&available.every(r=>historyState.picks.has(r.e))
 const n=historyState.picks.size
 return `<label><input type="checkbox" id="pickPage" ${all?'checked':''} ${available.length?'':'disabled'} onchange="pickPageRows(this.checked)"> Select eligible on page</label>
 <small role="status" id="pickCount">${n} selected · 500 max</small>
 <button class="sub" onclick="toggleBulk(false)">Cancel</button>
 <button class="primary" id="editPicked" onclick="editTransaction()" ${!n||n>500?'disabled':''}>Reclassify</button>`
}
function pickEntry(box){
 const event=db.events[+box.dataset.pick]
 if(!eligible(event))return
 const picks=historyState.picks
 if(box.checked)picks.add(event)
 else picks.delete(event)
 const boxes=[...document.querySelectorAll('#historyResults [data-pick]')]
 $('#pickPage').checked=boxes.every(b=>b.checked)
 $('#pickPage').indeterminate=!$('#pickPage').checked&&boxes.some(b=>b.checked)
 $('#pickCount').textContent=picks.size+' selected · 500 max'
 $('#editPicked').disabled=!picks.size||picks.size>500
}
function pickPageRows(checked){
 for(const box of document.querySelectorAll('#historyResults [data-pick]')){
  const e=db.events[+box.dataset.pick]
  if(checked)historyState.picks.add(e)
  else historyState.picks.delete(e)
 }
 historyPage(historyState.number,false)
}

export { historyState, historyTabs, transactionHistory, historyPage, resetHistory, activityPanel, historyAccount, prepareActivity, filterHistory, openHistoryDates, toggleBulk, pickEntry, pickPageRows }
