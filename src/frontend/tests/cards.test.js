import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

function ledger(type){
 const context=vm.createContext({})
 const run=s=>vm.runInContext(s,context)
 run(readFileSync(new URL('../public/lumen/model.js',import.meta.url),'utf8'))
 run(`TODAY='2026-12-17'
 db={events:[
 {key:'a',id:0,date:'2026-11-10',type:'${type}',amount:206.10},
 {key:'b',id:0,date:'2026-12-01',type:'Payment',statement:'a',amount:100.01,other:1},
 {key:'c',id:0,date:'2026-12-02',type:'Charge',amount:20}
 ]}
 A=['Credit card','Checking'].map((type,id)=>({id,type,include:true,start:'2026-01-01',stocks:{},opening:id?500:0,
 history:transactions(id).map(e=>({...e,daysAgo:age(e.date)}))}))`)
 return run
}
test('statement conversion preserves net worth across the payment cycle',()=>{
 const before=ledger('Charge'),after=ledger('Statement')
 for(let d=0;d<=40;d++)assert.equal(before('totalAt('+d+')'),after('totalAt('+d+')'))
 assert.equal(after('totalAt(16)'),after('totalAt(17)'))
})
test('statement remainder excludes new purchases and retains original month',()=>{
 const run=ledger('Statement')
 assert.equal(run('openStatements(0)[0].remaining'),106.09)
 assert.equal(run('book(A[0]).value'),126.09)
 assert.equal(run("cardNote(openStatements(0)[0].date,'Payment')"),'November Payment')
 assert.equal(run("openStatements(0,db.events[1])[0].remaining"),206.1)
})
