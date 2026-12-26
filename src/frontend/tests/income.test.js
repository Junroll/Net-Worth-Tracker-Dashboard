import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceFor} from './source.js'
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
