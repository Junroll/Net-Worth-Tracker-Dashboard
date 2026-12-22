import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceFor,renderer,markup} from './source.js'
import vm from 'node:vm'

function dashboard(){
 const context=vm.createContext({...renderer,lucide:{createIcons(){}},document:{querySelector:()=>null},window:{},matchMedia:()=>({matches:false})})
 const run=s=>markup(vm.runInContext(s,context))
 for(const file of ['model','accounts','app','earnings','views','markets','history','buckets','goals','api']){
  run(sourceFor(file))
 }
 run(`install({today:'2026-12-16',accounts:['Savings','Brokerage','Retirement','Crypto','Checking'].map((type,id)=>({
  id,key:'i'+id,name:type,type,include:id!==4,start:'2026-01-01',opening:1000,stocks:{},marks:[],apy:4
 })),prices:{},quotes:{},goals:['College','Retirement'].map((name,id)=>({id,name,kind:'links',links:['i'+id*2],target:5000,p:1,icon:'target',color:id})),events:[
  {id:0,date:'2026-11-16',type:'Interest',amount:5},
  {id:0,date:'2026-12-02',type:'Deposit',amount:300},
  {id:0,date:'2026-12-16',type:'Interest',amount:3},
  {id:1,date:'2026-12-15',type:'Dividend',amount:4},
  {id:2,date:'2026-12-14',type:'Interest',amount:2},
  {id:4,date:'2026-12-14',type:'Interest',amount:20}
 ]})`)
 return run
}

test('wealth separates included credits without double counting',()=>{
 const run=dashboard()
 assert.equal(run('recordedIncome(included(),30).total'),9)
 assert.deepEqual(Array.from(run('markup(wealth()).match(/[+]\\$[0-9.]+/g)')),['+$0.00','+$9.00','+$300.00','+$309.00'])
})
test('cash earnings weight closing balances, ignore current APY and suppress short estimates',()=>{
 const run=dashboard()
 assert.equal(run('cashAverages(A[0],30,3).average'),1155.1)
 assert.equal(run('cashAverages(A[0],7,3).yieldRate'),null)
 const rate=run('cashAverages(A[0],30,3).yieldRate')
 assert.equal(run('A[0].apy=8;cashAverages(A[0],30,3).yieldRate'),rate)
 assert.equal(run('incomeMonths(recordedIncome([A[0]],90)).length'),4)
})
test('account sections hide when empty and follow the graph',()=>{
 const run=dashboard()
 assert.match(run('page=1;selected=0;details()'),/Interest earnings.*Linked goals.*Transaction history/s)
 assert.match(run('selected=2;details()'),/Interest earnings.*Linked goals.*Retirement.*Transaction history/s)
 assert.doesNotMatch(run('selected=1;details()'),/Linked goals|No linked goals/)
 assert.doesNotMatch(run('period=0;details()'),/Dividend earnings/)
})
test('only the selected market renders and investment income combines accounts',()=>{
 const run=dashboard()
 const equity=run('page=2;investments()')
 assert.match(equity,/Investment income.*Total income.*\$6\.00/s)
 assert.doesNotMatch(equity,/id="crypto"/)
 assert.doesNotMatch(run("activeMarket='crypto';investments()"),/Investment income|id="investments"/)
 assert.doesNotMatch(run('A[3].closed=TODAY;investments()'),/class="marketSwitch"/)
})

test('switching markets keeps independent periods and redraws only the selected panel',()=>{
 const run=dashboard()
 run(`page=2;marketPeriods.investments=3;marketPeriods.crypto=1
 let drawn=[],panel={}
 document.querySelector=()=>panel
 panel.focus=()=>{}
 drawMarket=({kind,k})=>drawn.push(kind+' '+k)
 `)
 run("switchMarket('crypto');switchMarket('investments')")
 assert.equal(run('drawn.join()'),'crypto 1,investments 3')
})

test('monthly breakdown aligns to calendar months and clips new accounts',()=>{
 const run=dashboard()
 assert.equal(run("breakdownWindow(3,'2026-06-17',TODAY,'2024-05-13')"),'2026-07-01')
 assert.equal(run("breakdownWindow(3,'2026-06-17',TODAY,'2026-08-06')"),'2026-08-06')
 assert.equal(run("breakdownWindow(3,'2025-09-01','2026-02-15','2024-01-01')"),'2025-09-01')
 assert.equal(run("breakdownWindow(4,'2026-01-02',TODAY,'2024-01-01')"),'2026-01-01')
 assert.equal(run("breakdownWindow(5,'2025-12-17',TODAY,'2024-01-01')"),'2026-01-01')
})
test('legends, tooltips and titles use relevant credits and a separate balance scale',()=>{
 const run=dashboard()
 const panel=run('earningsPanel([A[1]],2,A[1])')
 assert.match(panel,/Dividend earnings/)
 assert.doesNotMatch(panel,/Interest|Total income/)
 const html=run('incomeChart([A[1]],recordedIncome([A[1]],30),false)')
 assert.doesNotMatch(html,/Interest/)
 assert.match(html,/Dividends \$4.00/)
 assert.match(html,/height:100%/)
 assert.match(html,/Average portfolio value/)
 const bank=run('incomeChart([A[0]],recordedIncome([A[0]],60),false)')
 assert.doesNotMatch(bank,/Dividends/)
 assert.match(bank,/Average balance/)
 assert.match(bank,/incomeBar partial/)
 const december=run('balancePoints([A[0]],recordedIncome([A[0]],60),false).at(-1)')
 assert.equal(december.average,(1005+1305*14+1308)/16)
 assert.equal(december.partial,true)
})
test('axis labels stay distinct at small intervals, with padding only on cash charts',()=>{
 const run=dashboard()
 for(const step of [.01,.05,.25,1,5,10,100,1000,10000]){
  const labels=run('Array.from({length:6},(_,i)=>axisLabel(1500000+i*'+step+','+step+'))')
  assert.equal(new Set(labels).size,6)
 }
 assert.equal(run('axisLabel(1521,1)'),'$1,521')
 const [low,high]=run('chartBounds(1520,1523.94,true)')
 assert.ok(high-low>=22)
 assert.deepEqual([...run('chartBounds(1520,1523.94,false)')],[1520,1523.94])
})

test('market defaults, quote indicators and user choices follow the session',()=>{
 const run=dashboard()
 run(`page=2;Date.now=()=>Date.parse('2026-12-17T14:30Z')
 const setTimeout=()=>1,clearTimeout=()=>{}
 watchSession(true)`)
 assert.match(run('investments()'),/marketPing.*class="active"[^>]*>1D/s)
 assert.match(run("activeMarket='crypto';investments()"),/marketPing.*class="active"[^>]*>1M/s)
 run("activeMarket='investments';document.querySelector=()=>({focus(){}});drawMarket=()=>{};setMarketPeriod('investments',3);syncSession(Date.parse('2026-12-17T21:00Z'))")
 assert.equal(run('marketPeriods.investments'),3)
 run("Date.now=()=>Date.parse('2026-12-17T21:00Z');watchSession(true)")
 assert.doesNotMatch(run('investments()'),/marketPing/)
 assert.equal(run('marketPeriods.investments'),2)
 assert.match(run("activeMarket='crypto';investments()"),/marketPing/)
})

test('net worth rolls only changed digits and respects motion preferences',()=>{
 const run=dashboard()
 run(`let finish,travel
 const setTimeout=fn=>{finish=fn}
 const node={textContent:usd(120.34),style:{setProperty:(_,v)=>travel=v}}
 rollValue(node,usd(120.33))`)
 assert.equal(run('travel'),'.32em')
 assert.equal(run('node.innerHTML.match(/rollSlot/g).length'),1)
 assert.equal(run("node.firstElementChild=null;node.textContent='Chart inspection';finish();node.textContent"),'Chart inspection')
 run('node.textContent=usd(120.34);rollValue(node,usd(120.35))')
 assert.equal(run('travel'),'-.32em')
 run('node.innerHTML=null;rollValue(node,usd(120.34))')
 assert.equal(run('node.innerHTML'),null)
 run('paused=true;rollValue(node,usd(119))')
 assert.equal(run('node.innerHTML'),null)
})

test('rail follows the bell on Overview without changing the active tab',()=>{
 const run=dashboard()
 run(`let tick,open,label
 const setTimeout=fn=>{tick=fn;return 1},clearTimeout=()=>{}
 Date.now=()=>Date.parse('2026-12-17T14:29Z')
 document.querySelector=()=>({classList:{toggle:(_,v)=>open=v},setAttribute:(_,v)=>label=v,querySelector:()=>({})})
 watchSession(false)`)
 assert.equal(run('badge(2,sessionOpen).marketOpen'),false)
 run("Date.now=()=>Date.parse('2026-12-17T14:30Z');tick()")
 assert.equal(run('open'),true)
 assert.equal(run('label'),'Investments · Market open')
 assert.equal(run('badge(2,sessionOpen).marketOpen'),true)
 assert.equal(run('badge(0,sessionOpen).marketOpen'),false)
 run("Date.now=()=>Date.parse('2026-12-17T21:00Z');tick()")
 assert.equal(run('open'),false)
 assert.equal(run('page'),0)
})

test('narrow charts keep exact samples and monotone joins across unequal intervals',()=>{
 const run=dashboard()
 const path=run('pathFor([0,2,6,4,4],200,368,0,8,[0,.125,.375,.75,1])')
 const parts=path.split(' C').slice(1).map(s=>s.split(' ').map(Number))
 assert.deepEqual(parts.map(p=>p.slice(4)),[[46,150],[138,50],[276,100],[368,100]])
 assert.ok(parts[0][3]>150&&parts[1][1]<150)
 assert.equal(parts[1][3],50)
 assert.equal(parts[2][1],50)
 assert.deepEqual(parts[3].filter((_,i)=>i%2),[100,100,100])
})

test('daily holding movement uses the previous recorded session across weekends, independent of total gain',()=>{
 const run=dashboard()
 const html=run(`db.prices.ABC=[[5,100],[2,98]]
 db.windows={investments:{start:Date.parse('2026-12-14T14:30Z')}}
 const row={s:'ABC',price:98,units:2.5,basis:200,value:245,gain:45,ids:[1]}
 holdings([row],null,'investments')`)
 assert.match(html,/Value<.*Today’s gain \/ loss.*Total gain \/ loss.*Weight/)
 assert.match(html,/daily:ABC.*−\$5\.00.*gain:ABC.*\+\$45\.00/)
 assert.match(run("db.prices.ABC.shift();holdings([row],null,'investments')"),/Insufficient price history/)
})

test('crypto compares against the rolling window and skips incomplete coverage',()=>{
 const run=dashboard()
 const html=run(`db.windows={crypto:{start:0,end:86400000,prices:{BTC:[[300000,100],[86400000,110]]}}}
 const coin={s:'BTC',units:.25,price:110,value:27.5,basis:30,gain:-2.5,ids:[3]}
 holdings([coin],null,'crypto')`)
 assert.match(html,/24h gain \/ loss.*daily:BTC.*\+\$2\.50/)
 assert.equal(run("db.windows.crypto.prices.BTC.shift();dailyGain(coin,'crypto',db.windows.crypto)"),null)
})

test('1D gains include overnight movement on the chart, in movers and in individual accounts',()=>{
 const run=dashboard()
 run(`page=2
 const openTime=Date.parse('2026-12-16T14:30:00Z')
 const w={start:openTime,end:openTime+390*60000,prices:{}}
 const basket=[227.87,40.07,41.89,80.04,38.96,15.27].map((gain,i)=>{
  const s='STK'+i,close=i?2000:7677.44,price=round(close+gain)
  db.prices[s]=[[1,close],[0,price]]
  w.prices[s]=[[openTime,close+(i?0:223.22)],[openTime+60000,price]]
  return {s,units:1,price}
 })
 const nodes={}
 const root={querySelector:key=>nodes[key]??={dataset:{},classList:{toggle(){}},style:{setProperty(){}}}}
 function plotBasket(cash){
  const series=intradaySeries(w,basket,cash)
  series.daily=dailyPerformance(basket,'investments',w,cash)
  draw(root,0,null,series,'investments')
  return series.daily
 }
 const daily=plotBasket(0)`)
 assert.equal(run('daily.baseline'),17677.44)
 assert.equal(run('daily.value'),18121.54)
 assert.equal(run('daily.delta'),444.10)
 assert.equal(run('daily.changes[0][1]'),227.87)
 assert.equal(run('round(sum(daily.changes.map(x=>x[1])))'),444.10)
 assert.match(run("nodes['.plot'].innerHTML"),/previousClose.*Previous close · \$17,677\.44/)
 assert.match(run("nodes['.gain'].innerHTML"),/\+\$444\.10.*\+2\.51%/)
 assert.match(run("nodes['.plot'].onkeydown({key:'ArrowLeft',preventDefault(){}});nodes['.gain'].innerHTML"),/\+\$223\.22/)
 assert.equal(run('plotBasket(500).baseline'),18177.44)
 assert.match(run("nodes['.gain'].innerHTML"),/\+\$444\.10/)
 assert.equal(run('db.prices.STK0.shift();plotBasket(0).delta'),null)
 assert.doesNotMatch(run("nodes['.plot'].innerHTML"),/previousClose/)
 assert.match(run("nodes['.gain'].innerHTML"),/Previous close unavailable/)
})

test('cash counts once in combined charts, balances and weights without changing security gains',()=>{
 const run=dashboard()
 run(`A[1].stocks={ABC:[10,90]}
 db.quotes.ABC=100
 db.prices.ABC=[[1,95],[0,100]]
 const bell=Date.parse('2026-12-16T14:30Z')
 db.windows={investments:{start:bell,end:bell+390*60000,prices:{ABC:[[bell,98],[bell+60000,100]]}}}
 marketPeriods.investments=0
 const combinedData=marketData('investments')
 const individual=book(A[1])`)
 assert.equal(run('individual.value'),2004)
 assert.equal(run('combinedData.daily.cash'),2006)
 assert.equal(run('combinedData.daily.value'),3006)
 assert.equal(run('combinedData.daily.baseline'),2956)
 assert.equal(run('combinedData.daily.delta'),50)
 assert.equal(run('combinedData.series.values.at(-1)'),3006)
 assert.equal(run('marketValue(combinedData.list,0)'),3006)
 assert.equal(run('marketValue(combinedData.list,1)'),2956)
 assert.match(run('marketSection(combinedData)'),/cashHolding.*\$2,006\.00.*66\.7%/s)
 assert.match(run('holdings(individual.rows,A[1])'),/cashHolding.*\$1,004\.00.*50\.1%/)
 assert.match(run('allocation(individual.rows,individual.funds)'),/Cash.*50\.1%/)
 assert.match(run("marketSection(marketData('crypto'))"),/cashHolding.*100\.0%/s)
 assert.doesNotMatch(run("holdings(combinedData.rows,null,'investments')"),/cashHolding/)
})

test('account quote indicators follow the relevant market and ignore unrelated quotes',()=>{
 const run=dashboard()
 run(`A[1].stocks={ABC:[1,10]}
 db.windows={investments:{prices:{ABC:[[Date.parse('2026-12-16T15:00Z'),10]],XYZ:[[Date.parse('2026-12-16T17:00Z'),5]]}}}
 syncSession(Date.parse('2026-12-16T15:00Z'))`)
 assert.match(run('status(A[1])'),/marketQuote investments.*Latest quote · Dec 16 · 10:00 AM ET.*marketPing/s)
 run(`db.refreshed={investments:{ABC:Date.parse('2026-12-16T15:05Z'),XYZ:Date.parse('2026-12-16T17:05Z')}}`)
 const status=run('status(A[1])')
 assert.match(status,/title="Last refresh · Dec 16 · 10:05 AM ET · Latest quote · Dec 16 · 10:00 AM ET/)
 assert.match(status,/<\/i>Last refresh · Dec 16 · 10:05 AM ET<span class="marketPing"/)
 assert.doesNotMatch(status,/12:05 PM/)
 assert.doesNotMatch(run('status(A[0])'),/marketPing/)
 run("syncSession(Date.parse('2026-12-16T21:00Z'))")
 assert.doesNotMatch(run('status(A[1])'),/marketPing/)
 assert.match(run('status(A[3])'),/marketQuote crypto.*marketPing/s)
})

test('1D account sparklines follow actual session and crypto timestamps and refresh with the ledger',()=>{
 const run=dashboard()
 run(`period=0
 A[1].stocks={ABC:[2,10]}
 A[3].stocks={BTC:[1,10]}
 const equity={start:0,end:400,prices:{ABC:[[0,10],[40,13],[200,11]]}}
 const crypto={start:0,end:800,prices:{BTC:[[0,10],[600,8],[800,11]]}}
 db.windows={investments:equity,crypto}
 const first=accountIntraday(A[1])`)
 assert.deepEqual([...run('first.values')],[1024,1030,1026])
 assert.equal(run('first===accountIntraday(A[1])'),true)
 const stock=run('spark(1)')
 assert.equal(stock.match(/ C/g).length,2)
 assert.match(stock,/ 12 0 C.* 60 [\d.]+"/)
 assert.match(run('spark(3)'),/ 90 28 C.* 120 0"/)
 assert.doesNotMatch(run('db.windows.investments=null;spark(1)'),/<path/)
 assert.match(run('period=2;spark(1)'),/<path/)
 assert.match(run('period=0;equity.prices.ABC.push([300,15]);db.windows.investments=equity;cache.clear();spark(1)'),/ 90 0"/)
})

test('transfer allocations are account-specific and interest stays unallocated',()=>{
 const run=dashboard()
 run(`for(const a of [A[0],A[4]])a.buckets={items:[{name:'Travel',key:1,icon:'plane',color:'#ffffff'}],moves:[{from:0,to:1,amount:5000,date:'2026-12-01'}]}
 db.events.push({type:'Transfer',id:4,other:0,amount:25,parts:[[1,-2500]],otherParts:[[1,2000],[0,500]],date:TODAY})
 install(db)`)
 assert.equal(run('Buckets.allocations(A[4]).get(1)'),2500)
 assert.equal(run('Buckets.allocations(A[0]).get(1)'),7000)
 assert.equal(run('Buckets.allocations(A[0]).get(0)'),126300)
 assert.equal(run('Buckets.allocations(A[0],ago(1)).get(1)'),5000)
 assert.match(run('Buckets.section(A[0])'),/Travel/)
 assert.equal(run('Buckets.section(A[1])'),'')
})

test('bucket disclosure survives rerenders and reloads independently per account',()=>{
 const run=dashboard()
 run(`const prefs=new Map()
 const localStorage={getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)}
 const panel={hidden:false}
 document.getElementById=id=>id==='bucketPanel'?panel:null
 const disclosure={dataset:{account:'i42'},getAttribute:()=> 'bucketPanel',setAttribute(k,v){this[k]=v}}
 for(const a of [A[0],A[4]]){
  a.key=a.id?'i43':'i42'
  a.buckets={items:[{key:1,name:'Trip',color:'#abcdef',icon:'plane'}],moves:[]}
 }`)
 assert.match(run('Buckets.section(A[0])'),/aria-expanded="true"/)
 run('Buckets.toggle(disclosure)')
 assert.equal(run('panel.hidden'),true)
 assert.equal(run("disclosure['aria-expanded']"),'false')
 assert.match(run('Buckets.section(A[0])'),/class="bkPanel" hidden/)
 assert.match(run('Buckets.section(A[4])'),/aria-expanded="true"/)
 run(sourceFor('buckets').replace('const Buckets =', 'const Reloaded ='))
 assert.match(run('Reloaded.section(A[0])'),/aria-expanded="false"/)
 run('Reloaded.toggle(disclosure)')
 assert.equal(run('panel.hidden'),false)
 assert.match(run('Reloaded.section(A[0])'),/aria-expanded="true"/)
})

test('goals follow stable account and bucket keys and retain previous achievement',()=>{
 const run=dashboard()
 run(`A[0].buckets={items:[{key:1,name:'Trip'}],moves:[{date:TODAY,from:0,to:1,amount:12345}]}
 db.goals=[{id:10,name:'Linked',links:['i0:1','i4'],kind:'links',first:TODAY,target:2000,color:1,p:0,icon:'target'},
 {id:11,name:'Invested',links:[],kind:'invest',target:5000,color:2,p:1,icon:'target'},
 {id:12,name:'Annual',links:[],kind:'manual',target:300,annual:true,color:3,p:2,icon:'target',
 entries:[{date:'2025-12-31',amount:150},{date:TODAY,amount:50}]}]
 Goals.install()`)
 assert.equal(run('Goals.featured()[0].v'),1143.45)
 assert.equal(run('Goals.featured()[1].v'),3006)
 assert.equal(run('Goals.featured()[2].v'),50)
 assert.match(run('Goals.presentation().cards'),/Previously achieved/)
 assert.match(run('goals(3,4)'),/Linked/)
 assert.equal(run('goals(3,1)'),null)
 assert.equal(run('db.goals[0].frozen=2020;db.goals[0].fulfilled=TODAY;Goals.featured().length'),2)
})

test('goal cards show dates alongside priority without losing the monthly amount',()=>{
 const run=dashboard()
 assert.match(run('Goals.presentation().cards'),/No target date/)
 assert.match(run("db.goals[0].due='2035-10-01';Goals.presentation().cards"),/Important · Target Oct 1, 2035<\/small><small>.*?\/ mo needed/)
 assert.match(run("db.goals[0].annual=true;Goals.presentation().cards"),/Target Dec 31, 2026/)
})

test('small negative amounts remain plotted below the zero tick',()=>{
 const run=dashboard()
 const scale=run('chartScale(-298,29500)')
 assert.equal(scale.firstTick,0)
 assert.equal(scale.hi,30000)
 assert.ok(scale.lo < -298 && scale.lo > -1500)
 assert.ok(run('chartScale(-8500,29500).firstTick')<=-8500)
 assert.equal(run('chartScale(0,29500).lo'),0)
})

test('price history separates the two times and starts with the chart guide collapsed',()=>{
 const run=dashboard()
 const panel=run(`let panel; show=(_,body)=>{panel=body}
 quotesInfo(clockDetails([1100],1055,String)); panel`)
 assert.match(panel,/<dt>Last refresh<\/dt><dd>1100<\/dd>/)
 assert.match(panel,/<dt>Latest quote<\/dt><dd>1055<\/dd>/)
 assert.match(panel,/<details><summary>Chart intervals<\/summary>/)
})
