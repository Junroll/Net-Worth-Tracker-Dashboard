const marketPeriods={investments:2,crypto:2}
const marketKind=a=>a.type==='Crypto'?'crypto':'investments'
const easternClock=new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})
const easternDay=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'})
const quoteTime=ms=>easternDay.format(ms)+' · '+easternClock.format(ms)+' ET'

function intradayLabels({start,end},kind){
 const minutes=(end-start)/60000
 const offsets=kind==='crypto'?[0,360,720,1080,1440]:minutes===210?[0,60,105,150,210]:[0,90,180,270,390]
 return offsets.map((m,i)=>{
  const anchor=i===0?0:i===4?100:50
  return `<span style="position:absolute;white-space:nowrap;left:${m/minutes*100}%;transform:translateX(-${anchor}%)">${easternClock.format(start+m*60000)}</span>`
 }).join('')
}

// Trades are date-only. Reprice today's units throughout the window rather
// than inventing execution times. Never draw a partial basket as a full one.
function intradaySeries(window,rows,cash=0){
 if(!window||!rows.length)return null
 const {start,end,prices}=window
 const streams=rows.map(h=>prices[h.s]||[])
 if(streams.some(s=>!s.length))return null
 const times=[...new Set(streams.flatMap(s=>s.map(p=>p[0])))].sort((a,b)=>a-b)
 const cursors=rows.map(()=>-1),x=[],values=[],timesUsed=[]
 let initial,last
 for(const time of times){
  if(time<start||time>end)continue
  for(const [i,s] of streams.entries()){
   while(s[cursors[i]+1]?.[0]<=time)cursors[i]++
  }
  if(cursors.includes(-1))continue
  last=streams.map((s,i)=>s[cursors[i]][1])
  initial??=last
  values.push(round(cash+sum(rows.map((h,i)=>round(last[i]*h.units)))))
  x.push((time-start)/(end-start))
  timesUsed.push(time)
 }
 if(x.length<2)return null
 const changes=rows.map((h,i)=>[h.s,(last[i]-initial[i])*h.units]).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))
 return {x,values,times:timesUsed,start,end,changes}
}

function marketWindow(kind){
 return db.windows?.[kind]
}
function marketData(kind){
 const list=investList().filter(a=>marketKind(a)===kind)
 const rows=combined(list),k=marketPeriods[kind]
 const window=marketWindow(kind)
 const series=k===0?intradaySeries(window,rows):null
 return {list,rows,k,kind,series,window}
}
function marketSection(data){
 const {list,rows,k,kind,series,window}=data
 const name=kind==='crypto'?'Crypto':'Investments'
 const times=rows.map(r=>window?.prices[r.s]?.at(-1)?.[0]).filter(Boolean)
 const stamp=times.length?quoteTime(Math.max(...times)):'No recent quotes'
 const controls=ranges.map((r,i)=>`<button aria-pressed="${i===k}" class="${i===k?'active':''}" onclick="setMarketPeriod('${kind}',${i})">${r}</button>`).join('')
 const header=`<div class="hero"><div class="between"><div><h2 class="kicker">${name}</h2><div class="number">${usd(sum(rows.map(h=>h.value)))}</div><div class="gain"></div></div>
 <div class="timebox">${act(stamp,'quotesInfo()','clock','status')}<div class="row"><div class="ranges" role="group" aria-label="${name} timeframe">${controls}</div></div></div></div>
 ${k===0&&!series?empty('Waiting for intraday quotes for all holdings.'):plot.replace('Balance chart',name+' chart')}</div>`
 const summary=stats([['Cost basis',usd(sum(rows.map(r=>r.basis)))],['Unrealized gain',signed(sum(rows.map(r=>r.gain)))],['Realized gain',signed(sum(list.map(a=>book(a).realized)))],['Accounts',list.length]])
 const movement=k===0?series?.changes||[]:movers(list,days[k])
 const leaders=block('Largest movers',movement.slice(0,5).map(([s,v])=>button(`nav(2,null,'${s}')`,`<span>${s}<small>${esc(titles[s]||'Manual security')}</small></span>${signed(v)}`,s+' performance','line')).join('')||empty('No price movements available.'),'<small>'+(k===0?'Current units · price movement':'Excludes purchases and sales')+'</small>')
 return `<div class="marketPanel" id="${kind}" style="--accent:${kind==='crypto'?'#ffc080':'#af99ff'}">${header}${summary}${holdings(rows,null,kind)}${rows.length?allocation(rows)+leaders:''}</div>`
}
// Reuse the same data for markup and plotting in a single render.
let marketPanels=[]
function investments(){
 marketPanels=Object.keys(marketPeriods).map(marketData).filter(data=>data.list.length)
 return marketPanels.map(marketSection).join('')||empty('Add an investment or crypto account to see your holdings.')+act('Create account','create()','plus','primary')
}
function setMarketPeriod(kind,k){
 marketPeriods[kind]=k
 const data=marketData(kind)
 $('#'+kind).outerHTML=marketSection(data)
 drawMarket(data)
 paint()
 $('#'+kind+' .ranges .active').focus({preventScroll:true})
}
function drawMarket({kind,list,k,series}){
 const root=$('#'+kind)
 if(!root?.querySelector('.plot'))return
 const at=t=>sum(combined(list,Math.round((1-t)*days[k])).map(h=>h.value))
 draw(root,k,at,series,kind)
}
function drawCharts(){
 if(page===2&&!ticker){
  marketPanels.forEach(drawMarket)
  marketPanels=[]
 }else if($('.plot')){
  if(period!==0||!ticker&&selected<0)return draw()
  const account=A[selected]||investList().find(a=>book(a).rows.some(r=>r.s===ticker))
  const kind=account?marketKind(account):'investments'
  const rows=ticker?[{s:ticker,units:1}]:book(account).rows
  const series=intradaySeries(marketWindow(kind),rows,ticker?0:book(account).funds)
  if(series)return draw(document,0,seriesAt,series,kind)
  $('.number').textContent=usd(seriesAt(1))
  $('.gain').textContent='Intraday quotes unavailable'
  const p=$('.plot')
  p.replaceChildren()
  p.onpointermove=p.onpointerdown=p.onpointerleave=p.onblur=p.onkeydown=null
 }
}
