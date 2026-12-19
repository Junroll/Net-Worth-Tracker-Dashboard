import {test} from 'node:test'
import assert from 'node:assert/strict'
import {valueAccount} from '../src/core/ledger.ts'
import {orderMilestones,arrangeMilestones} from '../src/core/constellations.ts'

test('average basis and cash on partial sale, including historical replay',()=>{
  const a={id:1,opening:50,stocks:{ABC:[2,10]},history:[
    {type:'Buy',internal:true,symbol:'ABC',daysAgo:4,amount:40,units:2,price:20},
    {type:'Sell',internal:true,symbol:'ABC',daysAgo:2,amount:25,units:1,price:25}
  ]}
  const now=valueAccount(a,0,6,()=>30)
  assert.equal(now.rows[0].basis,45)
  assert.equal(now.realized,10)
  assert.equal(now.value,125)
  assert.equal(valueAccount(a,3,6,()=>20).value,90)
  assert.equal(valueAccount(a,7,6,()=>20).value,0)
})
test('layout follows prerequisites across shared paths and rejects cycles',()=>{
  const a={id:1,parents:[]}, b={id:2,parents:[]}, c={id:3,parents:[a,b]}
  const nodes=[c,a,b]
  assert.deepEqual(orderMilestones(nodes),[a,b,c])
  assert.deepEqual(arrangeMilestones(nodes,nodes,false)[3],[223,0])
  assert.deepEqual(arrangeMilestones(nodes,nodes,true)[3],[0,180])
  assert.throws(()=>orderMilestones([{...a,parents:[c]},b,c]),/loop/)
})
