import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceFor,renderer,markup} from './source.js'
import vm from 'node:vm'

test('income tags preserve cash balances and remain separate from interest and dividends',()=>{
 const ctx=vm.createContext({})
 const run=code=>vm.runInContext(code,ctx)
 for(const name of ['model','earnings'])run(sourceFor(name))
 run(`TODAY='2026-12-17'
 const account={id:0,start:'2026-01-01',opening:0,stocks:{},type:'Checking'}
 db={events:earnedTypes.map(type=>({type,id:0,date:TODAY,daysAgo:0,amount:100}))}
 account.history=db.events`)
 assert.deepEqual(Array.from(run('earnedTypes')),['Paycheck','Freelance / Contract','Business income','Rental income','Gift','Other income'])
 assert.equal(run('book(account).value'),600)
 assert.equal(run('recordedIncome([account],30).total'),0)
})

test('Income paginates read-only rows and resets the page when searching',()=>{
 const state=[]
 let index=0
 const events=Array.from({length:101},(_,i)=>({key:String(i),id:0,date:'2026-12-15',amount:1,
  type:'Paycheck',source:i===0?'Studio':'Other',canClassify:true}))
 const ctx=vm.createContext({...renderer,db:{events},A:[{name:'Checking'}],
  earnedTypes:['Paycheck'],sources:()=>[],converted:(_,amount)=>amount,fmt:String,money:String,
  icon:()=>null,selector:(label,sizes,value,change)=>renderer.React.createElement('select',{'aria-label':label,onChange:change}),
  TODAY:'2026-12-16',document:{getElementById:()=>null},
  useState(initial){
   const slot=index++
   state[slot]??=initial
   return [state[slot],next=>{state[slot]=next}]
  }})
 for(const file of ['history','activity','Income'])vm.runInContext(sourceFor(file),ctx)
 function render(){
  index=0
  const view=ctx.Income()
  function find(v,label){
   if(Array.isArray(v)) return v.map(x=>find(x,label)).find(Boolean)
   if(!v?.props)return
   if(v.props['aria-label']===label || v.type===label)return v.props
   return find(v.props.children,label)
  }
  return {html:markup(view),control:label=>find(view,label)}
 }
 let view=render()
 assert.match(view.html,/Showing 1–50 of 101/)
 view.control('Transactions per page').onChange({currentTarget:{value:'25'}})
 view=render()
 assert.match(view.html,/Showing 1–25 of 101/)
 view.control('Next page').onClick()
 view=render()
 assert.match(view.html,/Showing 26–50 of 101/)
 view.control('Search income').onChange({target:{value:'Studio'}})
 view=render()
 assert.match(view.html,/Showing 1–1 of 1 transaction/)
 assert.match(view.html,/<li class="incEvent">/)
 view.control('Search income').onChange({target:{value:''}})
 assert.match(render().html,/Showing 1–25 of 101/)
})

test('empty Income and Schedules offer the next action without empty reports', () => {
  for (const [name, action] of [['Income', 'Record income'], ['IncomeSchedules', 'New schedule']]) {
    const accounts = []
    const ctx = vm.createContext({
      ...renderer, A: accounts, db: {events: [], orbits: []}, earnedTypes: ['Paycheck'], sources: () => [],
      useState: value => [value], live: () => accounts, cash: a => a.type === 'Checking',
    })
    for (const file of ['EmptyTab', name]) vm.runInContext(sourceFor(file), ctx)
    for (const label of ['Add account', action]) {
      const html = markup(ctx[name]())
      assert.match(html, /class="setupEmpty"/)
      assert.ok(html.includes(label))
      assert.doesNotMatch(html, /incCard|orbHero|Upcoming deposits/)
      accounts.push({type:'Checking'})
    }
  }
})

test('ended income stays accessible without due actions or forecast entries', () => {
  const former = {id:'past',source:'Past job',type:'Paycheck',account:'bank',amount:100,
    date:'2025-01-01',endedOn:'2025-01-01',repeat:'Weekly',paused:false,auto:false}
  const ctx = vm.createContext({
    ...renderer, db:{orbits:[former]}, TODAY:'2026-12-27', A:[{key:'bank',name:'Checking'}],
    live:()=>[], cash:()=>true, fmt:String, nativeMoney:(_,n)=>String(n), reporting:String,
    useState:v=>[v], forecast:()=>assert.fail('Ended income entered forecast'),
    advanceOrbit:()=>'', show:(_,view)=>{ctx.detailsView=markup(view)},
  })
  vm.runInContext(sourceFor('IncomeSchedules'),ctx)
  assert.equal(vm.runInContext('dueDeposits().length',ctx),0)
  const html=markup(ctx.IncomeSchedules())
  assert.match(html,/Past job/)
  assert.match(html,/Ended · 2025-01-01/)
  assert.doesNotMatch(html,/Ready to record|Next · /)
  ctx.details(former)
  assert.match(ctx.detailsView,/Link past transactions/)
  assert.match(ctx.detailsView,/Add account to reactivate/)
  assert.doesNotMatch(ctx.detailsView,/Record deposit|Skip next|Pause schedule/)
})
