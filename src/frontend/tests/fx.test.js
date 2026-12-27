import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { sourceFor } from './source.js'

function fixture(storage = new Map()) {
  const requests = []
  const ctx = vm.createContext({
    URLSearchParams, AbortSignal,
    localStorage: { getItem:k=>storage.get(k), setItem:(k,v)=>storage.set(k,v) },
    localRequest: async (path, {code}) => {
      assert.equal(path,'/api/dashboard/rates')
      if (!storage.has(code)) {
        requests.push(code)
        storage.set(code,{'2026-12-01':100,'2026-12-02':code==='EUR'?0.9:90})
      }
      return {ok:true,json:async()=>({ok:true,rates:storage.get(code)})}
    },
  })
  const run = code => vm.runInContext(code, ctx)
  run(sourceFor('model'))
  run("TODAY='2026-12-02';A=['INR','USD'].map((currency,id)=>({id,currency,include:true,start:'2026-12-01',opening:id?100:10000,stocks:{},history:[]}));db={prices:{},quotes:{}}")
  return {run,requests}
}
test('FX is date-specific, cached and independent of native balances',async()=>{
  const store=new Map()
  const {run,requests}=fixture(store)
  await run("syncRates([A[0]],'INR',TODAY)")
  assert.equal(requests.length,0)
  await run("syncRates(A,'INR',TODAY)")
  assert.equal(requests.length,1)
  assert.equal(run("totalAt(1,'Net worth','INR')"),20000)
  assert.equal(run("totalAt(0,'Net worth','INR')"),19000)
  assert.equal(run("totalAt(0,'Net worth','USD')"),211.11)
  assert.equal(run('book(A[0]).value'),10000)
  assert.equal(run("rateOn('INR','2026-11-30')"),null)
  assert.equal(run("rateOn('INR','2026-12-05').date"),'2026-12-02')
  assert.equal(run("rateOn('INR','2026-12-10')"),null)
  const offline=fixture(store)
  await offline.run("syncRates(A,'USD',TODAY)")
  assert.equal(offline.requests.length,0)
  assert.equal(offline.run("totalAt(0,'Net worth','USD')"),211.11)
  await run("syncRates(A,'EUR',TODAY)")
  assert.equal(run("exchange(1000,'INR','EUR',TODAY)"),10)
})
test('posted transfer amounts are independent of subsequent reference rates',()=>{
  const {run}=fixture()
  run("for(const a of A)a.history=[{id:1,type:'Transfer',other:0,amount:25,received:2230,daysAgo:0}]")
  assert.equal(run('book(A[0]).funds'),12230)
  assert.equal(run('book(A[1]).funds'),75)
  assert.equal(run('Number.isNaN(totalAt(0))'),true)
})

test('daily cache supports native balances and dated conversion, leaving today live',async()=>{
  const {run}=fixture()
  await run("syncRates(A,'USD',TODAY)")
  run("db.historyCache={totals:{'2026-12-01':[17,20,3],'2026-12-02':[1,1,0]},balances:{example:{'2026-12-01':9}}}")
  assert.equal(run("totalAt(1,'Net worth','INR')"),1700)
  assert.equal(run("totalAt(1,'Liabilities','USD')"),3)
  assert.equal(run("historicalBalance({key:'example'},1)"),9)
  assert.equal(run("totalAt(0,'Net worth','USD')"),211.11)
})

test('startup cache read does not suppress the next online rate check', async () => {
  const {run} = fixture()
  run('var flags=[]; localRequest=async (_, q)=>{flags.push(q.cached_only);return {ok:true,json:async()=>({ok:true,rates:{"2026-12-02":90}})}}')
  await run("syncRates(A,'USD',TODAY,false,false,true)")
  assert.equal(run("rateOn('INR',TODAY).rate"),90)
  await run("syncRates(A,'USD',TODAY)")
  assert.deepEqual([...run('flags')],[true,false])
})

test('planning dates and inverse edits preserve stored targets, historical rates and rounding', async()=>{
  const {run}=fixture(new Map([['EUR',{'2026-11-30':.82,'2026-12-02':.9}]]))
  await run("display.currency='EUR';syncRates(A,'EUR',TODAY)")
  assert.equal(run("budgetDate('2024-02',TODAY)"),'2024-02-29')
  assert.equal(run("budgetDate('2026-11',TODAY)"),'2026-11-30')
  assert.equal(run("budgetDate('2027-01',TODAY)"),'2026-12-02')
  assert.equal(run("goalStorage(82,'2026-11-30')"),100)
  assert.equal(run("goalStorage(90,TODAY)"),100)
  assert.equal(run("goalStorage(goalInput(125.05,TODAY),TODAY,125.05)"),125.05)
  assert.throws(()=>run("goalStorage(82,'2026-01-01')"),/unavailable/)
})
