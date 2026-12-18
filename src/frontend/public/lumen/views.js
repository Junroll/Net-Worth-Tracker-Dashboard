const act=(label,js,i='',cls='sub')=>button(js,(i?icon(i):'')+label,label,cls)
const block=(label,body,tools='')=>`<section><div class="between"><h2>${label}</h2>${tools}</div>${body}</section>`
const heading=(label,sub,tools='')=>`<div class="heading between"><div><h1>${label}</h1><small>${sub}</small></div><div class="row">${tools}</div></div>`
const empty=t=>`<p class="empty">${t}</p>`
const stats=arr=>`<div class="stats">${arr.map(([n,v])=>`<div><small>${n}</small><strong data-live="stat:${esc(n)}">${v}</strong></div>`).join('')}</div>`
const signed=(v,key)=>`<span${key?' data-live="'+esc(key)+'"':''} class="${v<0?'loss':'profit'}">${v<0?'−':'+'}${usd(Math.abs(v))}</span>`
const options=(arr,v)=>arr.map(([id,n])=>`<option value="${esc(id)}" ${String(v)===String(id)?'selected':''}>${esc(n)}</option>`).join('')
const selector=(label,arr,v,js)=>`<select aria-label="${label}" onchange="${js}">${options(arr.map(n=>[n,n]),v)}</select>`
const stale=a=>a.remind>0&&age(a.checked)>=a.remind
const reminders=()=>live().filter(stale)
function status(a){
 if(a&&(!inv(a)||a.closed))return act((a.closed?'Archived ':'Confirmed ')+fmt(a.closed||a.checked),a.closed?'manage()':'confirmCurrent('+a.id+')','clock','status')
 const account=a||(ticker&&investList().find(item=>book(item).rows.some(h=>h.s===ticker)))
 if(account)return marketStatus(marketKind(account),ticker?[{s:ticker}]:book(account).rows)
 return act(db.latest?'Latest quote · '+new Date(db.latest).toLocaleString():'No market quotes yet','quotesInfo()','clock','status')
}
function quotesInfo(){show('Price history','<p>One-day investment charts use current units and recorded quotes from the latest US session or the past 24 hours for crypto. Times are Eastern. The dashed line marks the previous recorded close for current units. Stock gains include overnight moves. Crypto compares the last 24 hours.</p><p>Daily prices come from your local market history. Where no previous quote is available, holdings use their transaction price.</p>')}
function chart(){return `<div class="hero"><div class="between"><div>${title()}</div><div class="timebox">${status(A[selected])}<div class="row">${rangeButtons()}${!page?act('Chart series','chartSettings()','sliders-horizontal','squared'):''}</div></div></div>${plot}</div>`}
function chartSettings(){show('Chart series','<p>Net worth stays visible in lavender.</p>'+['Assets','Liabilities'].map(k=>`<label class="check"><input type="checkbox" ${extras.includes(k)?'checked':''} onchange="toggleSeries('${k}',this.checked)">${k}<i style="background:${k==='Assets'?'#63dbb4':'#fb8290'}"></i></label>`).join(''))}
function toggleSeries(k,v){extras=v?[...extras,k]:extras.filter(n=>n!==k);try{localStorage.setItem('lumen.series',JSON.stringify(extras))}catch{}draw()}
function overview(withChart=true){
 let total=totalAt(0,'Assets'),deb=totalAt(0,'Liabilities'),invested=sum(combined(included().filter(inv)).map(r=>r.value)),available=sum(included().filter(a=>cash(a)||inv(a)).map(a=>book(a).funds))
 return (withChart?chart():'')+stats([['Total assets',usd(total)],['Total liabilities',usd(deb)],['Available cash',usd(available)],['Invested',usd(invested)]])+accountRail()+allocation()+wealth()+`<div class="lower">${activityPanel()}${block('Savings goals',goals(3),act('View goals','nav(4)'))}</div>`+upcoming()
}
function card(a){
 let j=a.id
 return `<div class="wrap">${button(bubble?`focusAccount(${j})`:`nav(1,${j})`,`<div style="--c:${tone(j)}"><div class="row">${tile(glyph(a),tone(j))}<span>${esc(a.name)}</span></div><b data-live="card:${esc(a.key)}">${debt(a)?'−':''}${usd(book(a).value)}</b>${spark(j)}</div>`,esc(a.name),bubble&&selected===j?'account chosen':'account')}${button('actions('+j+')',icon('ellipsis'),'Actions for '+esc(a.name),'more')}</div>`
}
function allocation(rows=null,funds=0){
 let bins=Object.create(null)
 const add=(s,n)=>{if(n>0)bins[s]=(bins[s]||0)+n}
 if(rows){
  rows.forEach(h=>add(h.s,h.value))
  add('Cash',funds)
  if(!Object.keys(bins).length)return ''
 }
 else for(let a of included().filter(a=>!debt(a))){
 const b=book(a)
 if(grouping==='Account')add(a.name,b.value)
 else if(grouping==='Institution')add(a.bank||'Independent',b.value)
 else {if(inv(a))add(a.type==='Crypto'?'Crypto':'Equities',sum(b.rows.map(h=>h.value)));add(inv(a)||cash(a)?'Cash':a.type,b.funds)}
 }
 const parts=Object.entries(bins).sort((x,y)=>y[1]-x[1]),total=sum(Object.values(bins))
 const hue=i=>rows?tone(i):({Cash:tones[2],Equities:tones[0],Crypto:tones[4]})[parts[i][0]]||tone(i)
 return block(rows?'Holdings allocation':'Asset allocation',total?`<div class="mixbar">${parts.map(([,v],i)=>`<div style="width:${v/total*100}%;background:${hue(i)}"></div>`).join('')}</div><div class="keys allocationKeys">${parts.map(([n,v],i)=>`<span><i style="background:${hue(i)}"></i>${esc(n)} <strong>${liveValue('allocation:'+n,usd(v))} · ${liveValue('share:'+n,(100*v/total).toFixed(1)+'%')}</strong></span>`).join('')}</div>`:empty('No positions yet.'),rows?'':selector('Group allocation',['Asset type','Account','Institution'],grouping,'grouping=this.value;render()'))
}
function wealth(){
 const d=days[period],change=totalAt(0)-totalAt(d),market=sum(movers(included().filter(inv)).map(x=>x[1]))
 const earnings=recordedIncome(included(),d).total
 return block('Change in wealth',stats([['Investment price movement',signed(market)],['Interest & dividends',signed(earnings)],['Cash flows & other changes',signed(round(change-market-earnings))],['Net change',signed(change)]]),`<small>${fmt(ago(d))} – ${fmt(TODAY)}</small>`)
}
function directory(){
 return heading('Accounts & assets','All balances in USD · '+live().length+' active',act('New account','create()','plus','primary'))+stats([['Assets',usd(totalAt(0,'Assets'))],['Liabilities',usd(totalAt(0,'Liabilities'))],['Net worth',usd(totalAt(0))]])+['Cash','Investments','Other assets','Liabilities','Archived'].map(k=>{
 let list=A.filter(a=>a.closed?k==='Archived':category(a)===k)
 return list.length?block(k,list.map(a=>'<div class="directoryRow">'+button('nav(1,'+a.id+')',tile(glyph(a),tone(a.id))+`<span>${esc(a.name)}<small>${esc(a.bank||typeLabel(a))}${!a.include?' · Excluded from net worth':''}${stale(a)&&!a.closed?' · Review balance':''}</small></span><strong class="rowBalance" data-live="row:${esc(a.key)}">${usd(book(a).value)}</strong>`,esc(a.name),'line')+directoryActions(a)+'</div>').join(''),k==='Archived'?'':`<small>${liveValue('group:'+k,usd(sum(list.filter(a=>a.include).map(a=>book(a).value))))} included</small>`):''
 }).join('')
}
function crumbs(a){
 return `<div class="between crumb"><div class="row">${act(page===2?'Investments':'Accounts','nav('+(bubble?1:page)+')')}${a?' / <select aria-label="Switch account" onchange="nav(1,this.value)">'+options(A.map(x=>[x.id,x.name]),selected)+'</select>':''}${ticker?' / '+ticker:''}</div><div class="row">${a&&!ticker?act('Settings','manage()','settings-2')+(!a.closed?(a.type==='Credit card'?act('Statement',`trade(${selected},'Statement')`,'receipt')+act('Payment',`trade(${selected},'Payment')`,'banknote','primary'):inv(a)?act('Cash','cashFlow('+selected+')','wallet')+act('Trade',`trade(${selected},'Buy')`,'arrow-left-right','primary'):act(cash(a)||debt(a)?'Transaction':'Update value','trade('+selected+')','plus','primary')):''):''}</div></div>`
}
function details(withChart=true){
 const a=A[selected],b=book(a),d=days[period],tx=transactions(selected).filter(e=>age(e.date)<d)
 let info
 if(inv(a))info=stats([['Available cash',usd(b.funds)],['Cost basis',usd(sum(b.rows.map(h=>h.basis)))],['Unrealized gain',signed(sum(b.rows.map(h=>h.gain)))],['Realized gain',signed(b.realized)]])+holdings(b.rows,a)+allocation(b.rows,b.funds)
 else if(cash(a)){
 let flow=tx.map(e=>e.id!==selected?(['Buy','Payment'].includes(e.type)?-1:1)*e.amount:(inflows.includes(e.type)?1:-1)*e.amount)
 info=stats([['Money in',usd(sum(flow.filter(v=>v>0)))],['Money out',usd(-sum(flow.filter(v=>v<0)))],['Net cash flow',signed(sum(flow))],[a.type==='Savings'||a.apy?'APY':'Average daily balance',a.type==='Savings'||a.apy?a.apy+'%':usd(cashAverages(a,d,0).average)]])
 }else if(a.type==='Credit card')info=cardStats(tx)
 else info=stats([[debt(a)?'Opening debt':'Original value',usd(a.opening)],['Change this period',signed(b.value-book(a,d).value)],['Tracking since',fmt(a.start)]])
 if(cash(a))info+='<div id="accountBuckets">'+Buckets.section(a)+'</div>'
 if(inv(a)||cash(a))info+=earningsPanel([a],period,a)
 if(db.goals.some(([,id])=>id===selected))info+=block('Linked goals',goals(Infinity,selected))
 return crumbs(a)+`<small>${esc(a.bank||'Independent')} · ${esc(typeLabel(a))}${!a.include?' · Excluded from net worth':''}</small>`+(withChart?chart():'')+info+activityPanel(true)
}
function tradeIcon(id,s){
 return `<button type="button" class="tradeIcon" aria-label="Trade ${s}" title="Trade ${s}" onclick="event.stopPropagation();trade(${id},'Buy','${s}')">${icon('arrow-left-right')}</button>`
}
function holdings(rows,a,kind='',daily=null){
 const market=kind||marketKind(a)
 daily??=dailyPerformance(rows,market,marketWindow(market),a?book(a).funds:0)
 const weight=value=>daily.value>0?(100*value/daily.value).toFixed(1)+'%':'—'
 const cashRow=daily.cash?`<tr class="cashHolding"><td>Cash</td>${a?.closed?'':'<td></td>'}${'<td>—</td>'.repeat(4)}<td data-live="holdingCash">${usd(daily.cash)}</td><td>—</td><td>—</td><td data-live="cashWeight">${weight(daily.cash)}</td></tr>`:''

 const label=market==='crypto'?'24h gain / loss':'Today’s gain / loss'
 const hint=market==='crypto'?'Current units × price change over the last 24 hours':'Current units × price change since the previous trading close'
 const dailyCell=h=>{
  const gain=daily.gains.get(h.s)
  return gain===null?'<td title="Insufficient price history">—</td>':`<td>${signed(gain,'daily:'+h.s)}</td>`
 }
 return block('Holdings',rows.length||cashRow?`<div class="scroll"><table class="holdingsTable"><thead><tr><th>Symbol</th>${a?.closed?'':'<th class="tradeSlot" aria-label="Trade"></th>'}${['Units','Avg. cost','Price','Total cost','Value',label,'Total gain / loss','Weight'].map(n=>n===label?`<th title="${hint}">${n}</th>`:'<th>'+n+'</th>').join('')}</tr></thead><tbody>${rows.map(h=>`<tr onclick="nav(${bubble?1:page},${a?a.id:'null'},'${h.s}')"><td><div class="symbolRow">${act(h.s,`event.stopPropagation();nav(${bubble?1:page},${a?a.id:'null'},'${h.s}')`)}</div><small>${a?esc(titles[h.s]||'Manual security'):h.ids.length+' account'+(h.ids.length===1?'':'s')}</small></td>${a?.closed?'':'<td class="tradeSlot">'+tradeIcon(a?a.id:-1,h.s)+'</td>'}<td>${num(h.units)}</td><td>${usd(h.basis/h.units)}</td><td data-live="price:${h.s}">${usd(h.price)}</td><td>${usd(h.basis)}</td><td data-live="value:${h.s}">${usd(h.value)}</td>${dailyCell(h)}<td>${signed(h.gain,'gain:'+h.s)}</td><td data-live="weight:${h.s}">${weight(h.value)}</td></tr>`).join('')}${cashRow}</tbody></table></div>`:empty('No holdings yet. Record a purchase to get started.'),a?.closed?'':act('Add holding',`trade(${a?a.id:-1},'Buy','',false,'${kind}')`,'plus'))
}
function movers(list,d=days[period]){
 let out=new Map()
 for(let a of list){
 let start=book(a,d).rows,end=book(a).rows
 for(let h of start)out.set(h.s,(out.get(h.s)||0)-h.value)
 for(let h of end)out.set(h.s,(out.get(h.s)||0)+h.value)
 for(let e of transactions(a.id))if(e.id===a.id&&e.symbol&&age(e.date)<d)out.set(e.symbol,(out.get(e.symbol)||0)+(e.type==='Sell'?1:-1)*e.amount)
 }
 return [...out].sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))
}
function security(){
 let a=A[selected],list=a?[a]:investList(),r=combined(list).find(x=>x.s===ticker)
 return crumbs(a)+heading(ticker,esc(titles[ticker]||'Manual security'),a?.closed?'':act('Trade',`trade(${selected},'Buy','${ticker}')`,'arrow-left-right','primary'))+chart()+(r?stats([['Units',num(r.units)],['Market value',usd(r.value)],['Average cost',usd(r.basis/r.units)],['Unrealized gain',signed(r.gain)]])+block('Positions',list.map(x=>{let h=book(x).rows.find(y=>y.s===ticker);return h?button(`nav(1,${x.id})`,tile(glyph(x),tone(x.id))+`<span>${esc(x.name)}<small>${num(h.units)} units</small></span>${liveValue('position:'+x.key,usd(h.value))}`,esc(x.name),'line'):''}).join('')):empty('No open position.'))+activityPanel(true)
}
const activityIcons={
 Paycheck:'briefcase','Freelance / Contract':'laptop','Other income':'banknote',Deposit:'arrow-down-left',Withdraw:'arrow-up-right',Interest:'percent',Dividend:'coins',
 Transfer:'arrow-left-right',Buy:'trending-up',Sell:'trending-down',Valuation:'scale',
 Statement:'receipt',Payment:'banknote',Charge:'credit-card',Borrow:'hand-coins',Repayment:'hand-coins'
}
function activityStyle(e,account){
 // Only sign cash movements when the direction is known for this view.
 let direction=inflows.includes(e.type)?1:e.type==='Withdraw'?-1:0
 if(e.type==='Transfer')direction=account===e.id?-1:account===e.other?1:0
 else if(account!=null&&account===e.other){
   if(['Buy','Payment'].includes(e.type))direction=-1
   if(['Sell','Repayment'].includes(e.type))direction=1
 }
 const color=direction>0?'#6be1b7':direction<0?'#ffa5b1':e.type==='Transfer'?colors[1]:colors[0]
 const amount=direction?signed(direction*e.amount):usd(e.amount)
 const label=(direction>0?'Plus ':direction<0?'Minus ':'')+usd(e.amount)
 return {badge:tile(activityIcons[e.type]||'receipt',color),amount,label}
}
function activityRow({e,idx}){
 const j=e.id,n=e.note||e.source||e.type+(e.symbol?' '+e.symbol:'')
 const account=historyAccount()
 const style=activityStyle(e,account)
 return button('eventDetails('+idx+')',style.badge+`<span>${esc(n)}<small>${(e.note||e.source)&&n!==e.type?esc(e.type)+' · ':''}${e.source&&e.note&&e.source!==e.note?esc(e.source)+' · ':''}${fmt(e.date)} · ${esc(A[j].name)}${e.other!=null?' · '+esc(A[e.other].name):e.internal?' · Account cash':''}</small></span>${style.amount}`,esc([n,...(e.note?[e.type]:[]),style.label].join(', ')),'line')
}
function eventDetails(i){
 const e=db.events[i]
 show(esc(e.type)+' '+(e.symbol||''),`<p>${fmt(e.date)} · ${esc(e.note||e.type)}</p>${e.source?'<p>Income source · '+esc(e.source)+'</p>':''}${stats([['Amount',usd(e.amount)],...(e.symbol?[['Units',num(e.units)],['Price',usd(e.price)]]:[])])}${[e.id,e.other].filter(j=>j!=null).map(j=>act(esc(A[j].name),'dismissDialog();nav(1,'+j+')')).join('')}<div class="removeAction">${e.type==='Payment'&&A[e.id].type==='Credit card'?act(e.statement?'Change linked statement':'Link statement','linkPayment('+i+')','link'):''}${e.canClassify?act('Edit transaction','editTransaction('+i+')','pencil'):''}${act('Delete transaction','confirmRemoval('+i+')','trash-2','danger')}</div>`)
}
function confirmRemoval(i){
 const e=db.events[i]
 const linked=[e.id,e.other].filter(id=>id!=null).map(id=>esc(A[id].name))
 show('Delete transaction?',`<p>${esc(e.type)} ${esc(e.symbol||'')} · ${usd(e.amount)} · ${fmt(e.date)}</p><p>This removes the entry from ${linked.join(' and ')} and recalculates balances and history. This cannot be undone.</p><div role="alert"></div><div class="reviewActions">${act('Cancel','eventDetails('+i+')','x') }${act('Delete','removeEntry('+i+')','trash-2','danger')}</div>`)
}
function removeEntry(i){commit({op:'delete',key:db.events[i].key},'Transaction deleted')}
function goals(limit=100,id=-1){return db.goals.map(([n,i,m,ic],k)=>{
 let v=book(A[i]).value
 return id>=0&&id!==i?'':button('goal('+k+')',tile(ic,tone(k))+`<span>${esc(n)}<small>${liveValue('goal:'+k,usd(v,0))} of ${usd(m,0)}</small><div class="track"><div style="width:${Math.min(100,v/m*100)}%;background:${tone(k)}"></div></div></span>${liveValue('progress:'+k,Math.round(v/m*100)+'%')}`,esc(n),'line')
 }).filter(Boolean).slice(0,limit).join('')||empty('No linked goals.')
}
function goal(k){let [n,i,m]=db.goals[k];show(esc(n),`<p>${usd(Math.max(0,m-book(A[i]).value))} remaining</p>${act(esc(A[i].name),'dismissDialog();nav(1,'+i+')','wallet','primary')}`)}
function upcoming(){
 return block('Upcoming',reminders().map(a=>button('confirmCurrent('+a.id+')',tile('clock',tones[4])+`<span>Review ${esc(a.name)}<small>Last checked ${age(a.checked)} days ago</small></span>Review`,'Review '+esc(a.name),'line')).join('')+db.tasks.map(([n,d,done],k)=>button(`commit({op:'complete',task:${db.tasks[k][3]},completed:${!done}},'Task updated')`,tile(done?'circle-check':'circle',tones[2])+`<span>${esc(n)}<small>${fmt(ago(-d))}</small></span>${done?'Completed':'Mark done'}`,esc(n),'line')).join(''),act('Add task',"plan(false)",'plus'))
}
function goalPage(){return heading('Goals','Savings progress and reminders',act('New goal','plan(true)','plus','primary'))+goals()+upcoming()}
function alerts(){
 const list=reminders()
 return list.length?`<div class="notices">${list.map(a=>button('this.closest(\'[popover]\').hidePopover();confirmCurrent('+a.id+')',tile('clock',tone(a.id))+`<span>Review ${esc(a.name)}<small>Last checked ${age(a.checked)} days ago</small></span>`,'Review '+esc(a.name),'line')).join('')}</div>`:empty('All balances are up to date.')
}
function confirmCurrent(id){
 const a=A[id]
 show('Review balance',`<div class="balanceSheet"><div class="row">${tile(glyph(a),tone(id))}<div>${esc(a.name)}<small>${esc(a.bank||typeLabel(a))}</small></div></div>
 <strong>${usd(book(a).value)}</strong><small>Last checked ${fmt(a.checked)}</small></div>
 <div class="reviewActions">${act('Confirm balance',`commit({op:'confirm',key:A[${id}].key},'Balance confirmed')`,'check','primary')}${act(inv(a)?'Review holdings':'Update balance',inv(a)?`dismissDialog();nav(1,${id})`:`updateBalance(${id})`,'pencil','outline')}</div>`)
}
function updateBalance(id){
 const a=A[id],before=book(a).value
 drawer('Update balance',`<div class="balanceSheet"><div class="row">${tile(glyph(a),tone(id))}<div>${esc(a.name)}<small>Current balance · ${usd(before)}</small></div></div></div>`+money('New balance ($)','amount',before)+dateField('As of')+'<div id="preview"></div>','Save balance',d=>{
 transact({id,type:'Valuation',amount:round(+d.amount),date:d.date,note:'Balance updated'})

 })
 const refresh=()=>{$('#preview').innerHTML=`<p>Balance change ${signed(+field('amount').value-book(a,age(field('date').value||TODAY)).value)}</p>`}
 field('amount').oninput=field('date').oninput=refresh;refresh();field('amount').focus();field('amount').select()
}

function directoryActions(a){
 if(a.closed)return ''
 const id=a.id
 const [name,glyphName,run]=a.type==='Credit card'?
  (book(a).value>0?['Record payment','banknote',`trade(${id},'Payment')`]:['Record statement','receipt',`trade(${id},'Statement')`]):
  inv(a)?['Trade','arrow-left-right',`trade(${id},'Buy')`]:
  cash(a)?['Deposit or withdraw','arrow-down-up',`cashFlow(${id})`]:
  debt(a)?['Record payment','banknote',`trade(${id},'Payment')`]:
  ['Update valuation','pencil',`trade(${id},'Valuation')`]
 return `<button class="rowShortcut" title="${name}" aria-label="${name} for ${esc(a.name)}" onclick="${run}">${icon(glyphName)}</button>`+
  button('actions('+id+')',icon('ellipsis'),'Actions for '+esc(a.name),'rowMenu')
}
function cardStats(tx){
 const bills=tx.filter(e=>e.type==='Statement').map(e=>e.amount)
 const paid=tx.filter(e=>e.type==='Payment')
 return stats([['Average statement',bills.length?usd(sum(bills)/bills.length):'—'],
  ['Highest statement',bills.length?usd(Math.max(...bills)):'—'],
  ['Last payment',paid.length?usd(paid.at(-1).amount):'—'],
  ['Total payments',usd(sum(paid.map(e=>e.amount)))]])
}
