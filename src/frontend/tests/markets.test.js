import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceFor} from './source.js'
import vm from 'node:vm'

const source=sourceFor('markets')
const context=vm.createContext({sum:a=>a.reduce((x,y)=>x+y,0),round:v=>Math.round(v*100)/100})
vm.runInContext(source,context)
const rows=[{s:'ABC',units:2},{s:'XYZ',units:.5}]
const window={start:0,end:100,prices:{ABC:[[0,10],[40,11],[70,12]],XYZ:[[10,4],[70,6]]}}

test('only complete baskets are plotted at actual times without stretching to close',()=>{
 const result=context.intradaySeries(window,rows)
 assert.deepEqual([...result.x],[.1,.4,.7])
 assert.deepEqual([...result.values],[22,24,27])
 assert.deepEqual([...result.times],[10,40,70])
 assert.deepEqual([...context.intradaySeries(window,rows,5).values],[27,29,32])
})
test('missing or single quotes cannot produce a one-day curve',()=>{
 assert.equal(context.intradaySeries(null,rows),null)
 assert.equal(context.intradaySeries(window,[...rows,{s:'DEF',units:1}]),null)
 assert.equal(context.intradaySeries({...window,prices:{ABC:[[1,10]]}},rows.slice(0,1)),null)
})

test('scheduled market hours use Eastern time, holidays and shortened sessions',()=>{
 for(const stamp of ['2026-12-17T14:30','2026-07-06T13:30','2026-11-27T17:59','2027-03-25T19:59'])
  assert.equal(context.equityOpen(Date.parse(stamp+'Z')),true,stamp)
 for(const stamp of ['2026-12-17T14:29','2026-12-17T21:00','2026-07-06T20:00','2026-07-03T16:00','2026-11-26T15:00','2026-11-27T18:00','2026-12-19T16:00','2027-03-26T16:00','2026-04-03T15:00','2026-12-24T18:00'])
  assert.equal(context.equityOpen(Date.parse(stamp+'Z')),false,stamp)
})

test('one week shows hourly prices and live endpoint',()=>{
  const start=Date.parse('2026-01-01')
  const ctx=vm.createContext({db:{windows:{cryptoWeek:{start,end:start+7*86400000,
    prices:{BTC:[[start+3600000,50],[start+7200000,51]]}}}},priceAt:()=>54,
    age:()=>1,round:x=>x,sum:a=>a.reduce((x,y)=>x+y,0)})
  vm.runInContext(source,ctx)
  assert.deepEqual([...ctx.weekSeries('crypto',[],'BTC').values],[50,51,54])
})

test('equity week compresses closures and stops at the final real quote',()=>{
  const times=['2026-12-11T14:30','2026-12-11T15:30','2026-12-11T21:00',
    '2026-12-14T14:30','2026-12-14T15:30'].map(t=>Date.parse(t+'Z'))
  const ctx=vm.createContext({db:{windows:{investmentsWeek:{start:times[0],end:times.at(-1)+86400000,
    prices:{ABC:times.map((t,i)=>[t,100+i])}}}}, age:()=>1,round:x=>x,sum:a=>a.reduce((x,y)=>x+y,0)})
  vm.runInContext(source,ctx)
  const series=ctx.weekSeries('investments',[],'ABC')
  assert.deepEqual([...series.times],times)
  assert.deepEqual(series.sessions.map(s=>s.day).join(','),'2026-12-11,2026-12-14')
  assert.ok(series.x[3]-series.x[2] < series.x[1]-series.x[0])
  assert.equal(series.x.at(-1),1)
})
