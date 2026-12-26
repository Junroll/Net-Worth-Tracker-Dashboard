import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceFor,renderer,markup} from './source.js'
import vm from 'node:vm'

function fixture(){
 const context=vm.createContext({...renderer,page:3,selected:-1,ticker:''})
 const run=code=>vm.runInContext(code,context)
 for(const file of ['model','history','activity'])run(sourceFor(file))
 run(`TODAY='2026-12-17'
 A=['Credit card','Credit card','Checking','Savings','Loan'].map((type,id)=>({type,id,name:type+id}))
 db={events:[
  [0,'Statement',50,'06-17'],[0,'Statement',200,'06-18'],[0,'Statement',50,'07-01'],
  [1,'Charge',42.31,'11-11'],[4,'Charge',35,'11-11'],[0,'Payment',50,'11-01'],
  [2,'Paycheck',100.10,'11-01'],[3,'Paycheck',50.23,'11-01'],[2,'Transfer',100,'11-02'],
  [3,'Deposit',450,'11-03'],[2,'Freelance / Contract',300,'12-17'],[2,'Other income',12,'12-16'],
  [3,'Interest',1.03,'12-01'],[2,'Dividend',2.15,'12-02']
 ].map(([id,type,amount,date])=>({id,type,amount,date:'2026-'+date}))}
 Object.assign(historyState,{analytics:true,range:'6M'})`)
 return run
}
test('activity aggregates cents, excludes payments, non-card charges and ordinary deposits',()=>{
 const run=fixture()
 const {window,series}=run("activityTotals('6M')")
 assert.equal(window.start,'2026-07-01')
 assert.equal(series[0].previous,5000)
 assert.deepEqual(Array.from(series,s=>s.total),[9231,46233,318])
 assert.equal(series[1].points[4].cents,15033)
 assert.equal(series[2].points[5].parts.get('Dividend'),215)
 for(const s of series)assert.equal(s.points.reduce((n,p)=>n+p.cents,0),s.total)
})
test('drill-down narrows history independently of chart totals and search',()=>{
 const run=fixture()
 run("historyState.drill={i:1,first:'2026-11-01',last:'2026-11-30'}")
 assert.equal(run('historyRows().length'),2)
 run("historyState.account='3'")
 assert.equal(run('historyRows().length'),1)
 run("historyState.query='none'")
 assert.equal(run('historyRows().length'),0)
 assert.equal(run("activityTotals('6M').series[1].total"),46233)
 run("historyState.analytics=false;historyState.query='';historyState.account='All'")
 assert.equal(run("historyRows().length"),14)
})
test('custom dates, leap years, all-time comparisons and bucket boundaries',()=>{
 const run=fixture()
 run("historyState.start='2026-11-01';historyState.end='2026-11-03'")
 assert.equal(run("activityTotals('Custom').series[1].points.length"),1)
 assert.equal(run("activityWindow('Custom').prior"),'2026-10-29')
 assert.equal(run("activityWindow('YTD','2024-02-29').until"),'2023-02-28')
 assert.equal(run("activityWindow('All').prior"),undefined)
 for(const range of ['1M','3M','6M','YTD','1Y','5Y','All','Custom']){
  const {window,series}=run("activityTotals('"+range+"')")
  const points=series[0].points
  assert.equal(points[0].first,window.start)
  assert.equal(points.at(-1).last,window.end)
  for(let j=1;j<points.length;j++)assert.equal(Date.parse(points[j].first)-Date.parse(points[j-1].last),86400000)
 }
})

test('chart intervals follow the inclusive calendar span, including leap days',()=>{
 const run=fixture()
 const bars=end=>run("activityBuckets({start:'2023-03-01',end:'"+end+"'})")
 assert.equal(bars('2025-02-28').length,24)
 assert.equal(bars('2025-03-01')[0].label,'Q1 ’23')
 assert.equal(bars('2028-02-29').at(-1).label,'Q1 ’28')
 assert.equal(bars('2028-03-01')[0].label,'2023')
 assert.equal(run("activityBuckets(activityWindow('5Y')).length"),20)
 assert.equal(run("activityBuckets(activityWindow('All',TODAY,{},[{date:'2025-07-01'}])).length"),18)
})
