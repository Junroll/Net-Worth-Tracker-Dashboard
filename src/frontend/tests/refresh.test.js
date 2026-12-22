import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceFor,renderer} from './source.js'
import vm from 'node:vm'

async function dashboard(){
 const calls=[],events={},modal={open:false,addEventListener:(name,fn)=>events[name]=fn}
 const number={dataset:{live:'headline'},querySelector:()=>null,style:{setProperty(){}}}
 const document={hidden:false,querySelector:s=>s==='dialog'?modal:number,querySelectorAll:s=>s.includes('[data-live]')?[number]:[],
  addEventListener:(name,fn)=>events[name]=fn}
 const context=vm.createContext({...renderer,document,window:{},matchMedia:()=>({matches:false}),
  setInterval:(fn,ms)=>{events.tick=fn;events.delay=ms},setTimeout:()=>{},
  localRequest:async url=>{
   calls.push(url)
   const v=events.version||1
   if(url.endsWith('='+v))return {status:204,ok:true}
   return {status:200,ok:true,json:async()=>({preferences:{},today:'2026-12-17',
    accounts:[{id:0,key:'a1',start:'2026-01-01',type:'Brokerage',include:true,opening:0,stocks:{ABC:[2,10]},marks:[]}],
    events:[],prices:{},quotes:{ABC:10+v},quoteVersion:String(v),latest:v===1?'12:19':'12:24'})}
  }})
 const run=source=>vm.runInContext(source,context)
 for(const name of ['model','app','history','markets','api'])run(sourceFor(name))
 await run("let renders=0;render=route=()=>{renders++;$('.number').textContent=usd(totalAt(0))};start()")
 return {events,number,document,modal,calls,run}
}

test('a quote saved just after a poll reaches the next tick and rolls the overview total',async()=>{
 const {events,number,calls,run}=await dashboard()
 assert.equal(events.delay,15000)
 await events.tick()
 assert.equal(run('renders'),1)
 events.version=2
 await events.tick()
 assert.equal(run('db.latest'),'12:24')
 assert.equal(number.textContent,'$24.00')
 assert.match(number.innerHTML,/rollSlot/)
 await events.tick()
 assert.equal(run('renders'),2)
 assert.equal(calls.at(-1),'/api/dashboard?since_quotes=2')
 run('lastSnapshot-=300000')
 await events.tick()
 assert.equal(calls.at(-1),'/api/dashboard')
})

test('returning to the tab and closing dialogs catch up without concurrent or stale writes',async()=>{
 const {events,document,modal,calls,run}=await dashboard()
 document.hidden=true
 events.version=2
 await events.tick()
 assert.equal(calls.length,1)
 document.hidden=false
 await Promise.all([events.visibilitychange(),events.tick()])
 assert.equal(calls.length,2)
 assert.equal(run('db.quoteVersion'),'2')
 modal.open=true
 events.version=3
 await events.tick()
 assert.equal(calls.length,2)
 modal.open=false
 const pending=events.close()
 run('revision++')
 await pending
 assert.equal(run('db.quoteVersion'),'2')
 await events.close()
 assert.equal(run('db.quoteVersion'),'3')
})

test('background updates skip chart entrances on Investments and Crypto and retain the selected range',async()=>{
 const {events,document,number,run}=await dashboard()
 for(const kind of ['investments','crypto']){
  run(`page=2;activeMarket='${kind}';marketPeriods[activeMarket]=3`)
  const classes={trace:new Set(),fill:new Set()}
  document.querySelectorAll=selector=>selector.includes('[data-live]')?[number]:Object.entries(classes)
   .filter(([name])=>selector.includes('.'+name))
   .map(([,classList])=>({classList}))
  events.version=(events.version||1)+1
  await events.tick()
  assert.ok(classes.trace.has('quoteRefresh'))
  assert.ok(classes.fill.has('quoteRefresh'))
  assert.equal(run('activeMarket'),kind)
  assert.equal(run('marketPeriods[activeMarket]'),3)
  assert.equal(run('db.quoteVersion'),String(events.version))
  assert.match(number.innerHTML,/rollSlot/)
 }
})

test('reordered quotes roll by symbol, with independent directions and unchanged values left alone',async()=>{
 const {events,document}=await dashboard()
 const value=(live,textContent)=>({dataset:{live},textContent,querySelector:()=>null,
  style:{setProperty(_,travel){this.travel=travel}}})
 const before=[value('price:A','$1,002.00'),value('price:B','$200.00'),value('gain:A','−$8.20'),
  value('weight:A','25.0%'),value('weight:B','75.0%'),value('','$10.00')]
 const after=[value('price:B','$201.00'),value('price:A','$999.99'),value('gain:A','−$9.00'),
  value('weight:A','24.9%'),value('weight:B','75.0%'),value('headline','$30.00')]
 let pass=0
 document.querySelectorAll=s=>s.includes('[data-live]')?(pass++?after:before):[]
 events.version=2
 await events.tick()
 assert.deepEqual(after.map(n=>n.style.travel),['.32em','-.32em','-.32em','-.32em',undefined,undefined])
})

test('ledger errors include native rejection text and a fallback', () => {
  const results = []
  const context = vm.createContext({
    ...renderer, modal: { open: false }, act: () => null,
    show: (title, body) => results.push(renderer.markup(body))
  })
  vm.runInContext(sourceFor('api'), context)
  vm.runInContext("failure('Ledger process stopped'); failure(new Error('Request failed')); failure(null)", context)
  assert.match(results[0], /Ledger process stopped/)
  assert.match(results[1], /Request failed/)
  assert.match(results[2], /ledger did not respond/)
})

test('notification completions preserve charts while balance writes refresh them', async () => {
 const {run}=await dashboard()
 run(`
   let updates=0, original=A[0]
   modal.querySelector=()=>null
   globalThis.notifyActionUpdates=()=>updates++
   globalThis.notifySaved=()=>{}
   globalThis.done=()=>render()
   failure=err=>{throw err}
   const getData=request
   request=async payload=>payload ? {} : {
     ...await getData(), accounts:[{...original, checked:TODAY}], tasks:[{id:1,done:true}]
   }
 `)
 await run("commit({op:'save_task',draft:{done:true}},'Completed')")
 assert.equal(run('db.tasks[0].done'),true)
 await run("commit({op:'confirm',key:'a1'},'Confirmed')")
 assert.equal(run('original.checked===TODAY && original===A[0]'),true)
 assert.equal(run('updates'),2)
 assert.equal(run('renders'),1)
 await run("commit({op:'transaction',type:'Valuation',amount:85},'Updated')")
 assert.equal(run('renders'),2)
})

test('market clock distinguishes a successful refresh from the provider interval',async()=>{
 const {run}=await dashboard()
 const clock=receipts=>run(`clockDetails([${receipts}],1055,String)`)
 assert.equal(clock([1100,1090]).label,'Last refresh · 1100')
 assert.match(clock([1100]).details,/Latest quote · 1055/)
 assert.equal(clock([]).label,'Latest quote · 1055')
 assert.equal(run('clockDetails([],0,String).label'),'No market quotes yet')
})
