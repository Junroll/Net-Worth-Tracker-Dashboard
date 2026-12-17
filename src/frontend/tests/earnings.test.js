import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

function dashboard(){
 const context=vm.createContext({lucide:{createIcons(){}},document:{querySelector:()=>null},window:{},matchMedia:()=>({matches:false})})
 const run=s=>vm.runInContext(s,context)
 for(const file of ['model','accounts','app','earnings','views','markets','history','api']){
  run(readFileSync(new URL('../public/lumen/'+file+'.js',import.meta.url),'utf8'))
 }
 run(`install({today:'2026-12-16',accounts:['Savings','Brokerage','Roth IRA','Crypto','Checking'].map((type,id)=>({
  id,name:type,type,include:id!==4,start:'2026-01-01',opening:1000,stocks:{},marks:[],apy:4
 })),prices:{},quotes:{},goals:[['College',0,2000,'target'],['Retirement',2,5000,'target']],events:[
  {id:0,date:'2026-11-16',type:'Interest',amount:5},
  {id:0,date:'2026-12-02',type:'Deposit',amount:300},
  {id:0,date:'2026-12-16',type:'Interest',amount:3},
  {id:1,date:'2026-12-15',type:'Dividend',amount:4},
  {id:2,date:'2026-12-14',type:'Interest',amount:2},
  {id:4,date:'2026-12-14',type:'Interest',amount:20}
 ]})`)
 return run
}

test('wealth separates included credits without double counting',()=>{
 const run=dashboard()
 assert.equal(run('recordedIncome(included(),30).total'),9)
 assert.deepEqual(Array.from(run('wealth().match(/[+]\\$[0-9.]+/g)')),['+$0.00','+$9.00','+$300.00','+$309.00'])
})
test('cash earnings weight closing balances, ignore current APY and suppress short estimates',()=>{
 const run=dashboard()
 assert.equal(run('cashAverages(A[0],30,3).average'),1155.1)
 assert.equal(run('cashAverages(A[0],7,3).yieldRate'),null)
 const rate=run('cashAverages(A[0],30,3).yieldRate')
 assert.equal(run('A[0].apy=8;cashAverages(A[0],30,3).yieldRate'),rate)
 assert.equal(run('incomeMonths(recordedIncome([A[0]],90)).length'),4)
})
test('account sections hide when empty and follow the graph',()=>{
 const run=dashboard()
 assert.match(run('page=1;selected=0;details()'),/Interest earnings.*Linked goals.*Transaction history/s)
 assert.match(run('selected=2;details()'),/Investment income.*Linked goals.*Retirement.*Transaction history/s)
 assert.doesNotMatch(run('selected=1;details()'),/Linked goals|No linked goals/)
 assert.doesNotMatch(run('period=0;details()'),/Investment income/)
})
test('only the selected market renders and investment income combines accounts',()=>{
 const run=dashboard()
 const equity=run('page=2;investments()')
 assert.match(equity,/Investment income.*Total income.*\$6\.00/s)
 assert.doesNotMatch(equity,/id="crypto"/)
 assert.doesNotMatch(run("activeMarket='crypto';investments()"),/Investment income|id="investments"/)
 assert.doesNotMatch(run('A[3].closed=TODAY;investments()'),/class="marketSwitch"/)
})

test('switching markets keeps independent periods and redraws only the selected panel',()=>{
 const run=dashboard()
 run(`page=2;marketPeriods.investments=3;marketPeriods.crypto=1
 let drawn=[],panel={}
 document.querySelector=()=>panel
 panel.focus=()=>{}
 drawMarket=({kind,k})=>drawn.push(kind+' '+k)
 `)
 run("switchMarket('crypto');switchMarket('investments')")
 assert.equal(run('drawn.join()'),'crypto 1,investments 3')
})
