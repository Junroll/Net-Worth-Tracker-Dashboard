// Match the graph's change between closing balances (start, end].
// Income belongs to the receiving account exactly once, even across linked events.
function recordedIncome(accounts,d,end=TODAY){
 const ids=new Set(accounts.map(a=>a.id))
 const first=ago(age(end)+d-1)
 const months=new Map()
 let interest=0,dividends=0
 for(const e of db.events){
  if(!ids.has(e.id)||e.date<first||e.date>end||!['Interest','Dividend'].includes(e.type))continue
  const key=e.date.slice(0,7)
  if(!months.has(key))months.set(key,{interest:0,dividends:0})
  const bucket=months.get(key)
  const cents=Math.round(e.amount*100)
  if(e.type==='Interest'){interest+=cents;bucket.interest+=cents}
  else{dividends+=cents;bucket.dividends+=cents}
 }
 return {first,end,months,interest:interest/100,dividends:dividends/100,total:(interest+dividends)/100}
}

// Cash balances only change on transaction days. Weight each closing balance
// by its span, without replaying the entire ledger for every calendar day.
function cashAverages(a,d,interest){
 const count=Math.min(d,age(a.start)+1)
 if(count<=0)return {average:0,yieldRate:null}
 const changes=new Set([count-1])
 for(const e of transactions(a.id)){
  const t=age(e.date)
  if(t>=0&&t<count)changes.add(t)
 }
 let next=-1,weighted=0,negative=false
 for(const t of [...changes].sort((a,b)=>a-b)){
  const balance=book(a,t).funds
  weighted+=balance*(t-next)
  negative||=balance<0
  next=t
 }
 const average=weighted/count
 const rate=count>=30&&average>0&&!negative?Math.expm1(Math.log1p(interest/average)*365/count):null
 return {average,yieldRate:Number.isFinite(rate)?rate:null}
}

function incomeMonths({first,end,months}){
 const points=[]
 const date=new Date(first.slice(0,7)+'-01T00:00:00Z')
 while(date.toISOString().slice(0,7)<=end.slice(0,7)){
  const key=date.toISOString().slice(0,7)
  const {interest,dividends}=months.get(key)||{interest:0,dividends:0}
  points.push({label:date.toLocaleDateString('en-US',{month:'short',year:'2-digit',timeZone:'UTC'}),interest:interest/100,dividends:dividends/100})
  date.setUTCMonth(date.getUTCMonth()+1)
 }
 return points
}
const expandedIncome=new Set()
function incomeChart(income,key,note){
 const points=incomeMonths(income)
 const peak=Math.max(...points.map(p=>p.interest+p.dividends))
 const bars=points.map(({label,interest,dividends})=>{
  const description=label+' · Interest '+usd(interest)+' · Dividends '+usd(dividends)
  return `<div class="incomeBar" tabindex="0" aria-label="${description}" title="${description}" onfocus="inspectIncome(this)" onpointerenter="inspectIncome(this)">
    <div><i style="height:${100*dividends/peak}%"></i><i style="height:${100*interest/peak}%"></i></div><small>${label}</small></div>`
 }).join('')
 return `<details class="incomeChart" ${expandedIncome.has(key)?'open':''} ontoggle="toggleIncome(this,'${key}')">
  <summary>Monthly breakdown ${icon('chevron-down')}</summary>
  <div class="incomeKey"><span>Interest</span>${income.dividends?'<span>Dividends</span>':''}<small>Peak ${usd(peak)}</small></div>
  <div class="incomeBars">${bars}</div><small class="incomeReadout"></small>${note}
 </details>`
}
function inspectIncome(bar){
 bar.closest('details').querySelector('.incomeReadout').textContent=bar.title
}
function toggleIncome(el,key){
 if(!el.isConnected)return
 if(!el.open){expandedIncome.delete(key);return}
 expandedIncome.add(key)
 const bars=el.querySelector('.incomeBars')
 bars.scrollLeft=bars.scrollWidth
 inspectIncome(bars.lastElementChild)
}
function earningsPanel(list,k,account=null){
 const savings=account&&cash(account)
 const d=days[k]
 const session=k===0&&!savings&&marketKind(list[0])==='investments'?marketWindow('investments'):null
 const end=session?new Date(session.start).toISOString().slice(0,10):TODAY
 const span=Math.min(d,Math.max(...list.map(a=>age(a.start)+1))-age(end))
 if(span<1)return ''
 const income=recordedIncome(list,span,end)
 if(!income.total)return ''
 const key=account?'account'+account.id:marketKind(list[0])
 const title=savings?(income.dividends?'Interest & dividends':'Interest earnings'):'Investment income'
 const metrics=[['Interest earned',usd(income.interest)]]
 if(!savings||income.dividends)metrics.push(['Dividends',usd(income.dividends)])
 if(savings){
  const {average,yieldRate}=cashAverages(account,d,income.interest)
  metrics.push(['Monthly avg. interest',span<30?'—':usd(income.interest*365/(12*span))],['Average daily balance',usd(average)],['Est. annualized yield',yieldRate==null?'—':(yieldRate*100).toFixed(2)+'%'])
 }else metrics.push(['Total income',usd(income.total)])
 const note=savings?'<small class="incomeNote">Based on recorded credits. Monthly interest is normalized to an average month. Yield compounds the period’s interest relative to the average daily balance. Both estimates require 30 days of history.</small>':''
 return block(title,stats(metrics)+incomeChart(income,key,note),'<small>'+fmt(income.first)+(income.first===income.end?'':' – '+fmt(income.end))+'</small>')
}
