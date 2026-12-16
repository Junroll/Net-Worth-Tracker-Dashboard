import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const source=readFileSync(new URL('../public/lumen/markets.js',import.meta.url),'utf8')
const context=vm.createContext({sum:a=>a.reduce((x,y)=>x+y,0),round:v=>Math.round(v*100)/100})
vm.runInContext(source,context)
const rows=[{s:'ABC',units:2},{s:'XYZ',units:.5}]
const window={start:0,end:100,prices:{ABC:[[0,10],[40,11],[70,12]],XYZ:[[10,4],[70,6]]}}

test('only complete baskets are plotted at actual times without stretching to close',()=>{
 const result=context.intradaySeries(window,rows)
 assert.deepEqual([...result.x],[.1,.4,.7])
 assert.deepEqual([...result.values],[22,24,27])
 assert.deepEqual([...result.changes[0]],['ABC',4])
 assert.deepEqual([...context.intradaySeries(window,rows,5).values],[27,29,32])
})
test('missing or single quotes cannot produce a one-day curve',()=>{
 assert.equal(context.intradaySeries(null,rows),null)
 assert.equal(context.intradaySeries(window,[...rows,{s:'DEF',units:1}]),null)
 assert.equal(context.intradaySeries({...window,prices:{ABC:[[1,10]]}},rows.slice(0,1)),null)
})
