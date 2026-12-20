import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceFor,renderer,markup} from './source.js'
import vm from 'node:vm'

const source=sourceFor('history')
function fixture(events=[]){
 const context=vm.createContext({...renderer,
  db:{events},A:[{name:'Savings'},{name:'Checking'}],selected:-1,ticker:'',page:3,
  TODAY:'2024-03-31',activityRow:({idx})=>renderer.React.createElement('row',null,idx),
  icon:()=>'',selector:()=>'',empty:()=>'',period:3
 })
 vm.runInContext(source+'\nthis.filters=historyState',context)
 return context
}

test('rolling dates clamp to month ends, including leap years',()=>{
 const {historyBounds}=fixture()
 assert.equal(historyBounds('1M')[0],'2024-02-29')
 assert.equal(historyBounds('1Y','2024-02-29')[0],'2023-02-28')
 assert.equal(historyBounds('6M')[0],'2023-09-30')
 assert.equal(historyBounds('YTD')[0],'2024-01-01')
 assert.deepEqual([...historyBounds('Last month','2024-01-12')],['2023-12-01','2023-12-31'])
 assert.deepEqual([...historyBounds('Last year')],['2023-01-01','2023-12-31'])
})

test('custom dates are inclusive, preserve original event indices, and include both transfer legs',()=>{
 const c=fixture(['2024-02-28','2024-02-29','2024-03-01','2024-03-02'].map(date=>({
  date,id:0,other:1,type:'Transfer',note:'Monthly',amount:50
 })))
 Object.assign(c.filters,{account:'1',range:'Custom',start:'2024-02-29',end:'2024-03-01',query:'MONTH',type:'Transfer'})
 const ids=()=>Array.from(c.historyRows(),r=>r.idx)
 assert.deepEqual(ids(),[2,1])
 c.filters.account='0'
 c.filters.sort='Oldest first'
 c.period=7
 assert.deepEqual(ids(),[1,2])
 c.filters.end=c.filters.start
 assert.deepEqual(ids(),[1])
 c.filters.type='Interest'
 assert.deepEqual(ids(),[])
})

test('pagination clamps after deletion and renders at most the chosen size',()=>{
 const c=fixture(Array.from({length:101},()=>({id:0,type:'Deposit',date:'2024-01-01'})))
 assert.match(markup(c.historyResults()),/Showing 1–50 of 101/)
 c.filters.number=3
 assert.match(markup(c.historyResults()),/Showing 101–101 of 101/)
 c.db.events.pop()
 assert.match(markup(c.historyResults()),/Showing 51–100 of 100/)
 for(const size of [25,50,100]){
  Object.assign(c.filters,{size,number:1})
  assert.equal(markup(c.historyResults()).match(/<row>/g).length,size)
 }
 c.block=(_,body)=>body
 c.act=()=>""
 assert.equal(markup(c.activityPanel()).match(/<row>/g).length,5)
})

test('income sources are searchable and only eligible entries can be selected',()=>{
 const events=[
  {id:0,amount:350,type:'Paycheck',date:'2024-03-30',source:'Campus office',canClassify:true},
  {id:1,amount:50,type:'Transfer',date:'2024-03-29',canClassify:false}
 ]
 const c=fixture(events)
 c.filters.query='campus'
 assert.equal(c.historyRows().length,1)
 assert.equal(c.historyRows()[0].e,events[0])
 c.filters.query=''
 c.filters.picks=new Set([events[0]])
 Object.assign(c,{fmt:String,nativeMoney:(_,n)=>String(n),usd:String,esc:String})
 const html=markup(c.historyResults())
 assert.match(html,/1 selected/)
 assert.match(html,/data-pick="0"/)
 assert.doesNotMatch(html,/data-pick="1"/)
 c.historyPage=()=>{}
 c.filterHistory('sort','Oldest first')
 assert.equal(c.filters.picks.size,1)
 c.filterHistory('type','Transfer')
 assert.equal(c.filters.picks.size,0)
})
