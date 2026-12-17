import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

test('income tags preserve cash balances and remain separate from interest and dividends',()=>{
 const ctx=vm.createContext({})
 const run=code=>vm.runInContext(code,ctx)
 for(const name of ['model','earnings'])run(readFileSync(new URL('../public/lumen/'+name+'.js',import.meta.url),'utf8'))
 run(`TODAY='2026-12-17'
 const account={id:0,start:'2026-01-01',opening:0,stocks:{},type:'Checking'}
 db={events:earnedTypes.map(type=>({type,id:0,date:TODAY,daysAgo:0,amount:100}))}
 account.history=db.events`)
 assert.equal(run('book(account).value'),300)
 assert.equal(run('recordedIncome([account],30).total'),0)
})
