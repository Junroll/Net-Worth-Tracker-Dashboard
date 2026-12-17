import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

async function dashboard(){
 const calls=[],events={},modal={open:false,addEventListener:(name,fn)=>events[name]=fn}
 const number={style:{setProperty(){}}}
 const document={hidden:false,querySelector:s=>s==='dialog'?modal:number,querySelectorAll:()=>[],
  addEventListener:(name,fn)=>events[name]=fn}
 const context=vm.createContext({document,window:{},matchMedia:()=>({matches:false}),
  setInterval:(fn,ms)=>{events.tick=fn;events.delay=ms},setTimeout:()=>{},
  fetch:async url=>{
   calls.push(url)
   const v=events.version||1
   if(url.endsWith('='+v))return {status:204,ok:true}
   return {status:200,ok:true,json:async()=>({preferences:{},today:'2026-12-17',
    accounts:[{id:0,key:'a1',start:'2026-01-01',type:'Brokerage',include:true,opening:0,stocks:{ABC:[2,10]},marks:[]}],
    events:[],prices:{},quotes:{ABC:10+v},quoteVersion:String(v),latest:v===1?'12:19':'12:24'})}
  }})
 const run=source=>vm.runInContext(source,context)
 for(const name of ['model','app','history','api'])run(readFileSync(new URL('../public/lumen/'+name+'.js',import.meta.url),'utf8'))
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
