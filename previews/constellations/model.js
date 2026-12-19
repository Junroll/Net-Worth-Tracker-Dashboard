const earnedTypes=['Paycheck','Freelance / Contract','Other income']
const inflows=['Deposit',...earnedTypes,'Interest','Dividend']
const TODAY="2026-12-16",day=86400000,ago=d=>new Date(Date.parse(TODAY)-d*day).toISOString().slice(0,10),age=s=>Math.round((Date.parse(TODAY)-Date.parse(s))/day)
const fmt=s=>new Date(s).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const round=v=>Math.round((v+Number.EPSILON)*100)/100,qty=v=>+v.toFixed(10),num=v=>v.toLocaleString('en-US',{maximumFractionDigits:10})
const investmentTypes=['Brokerage','Roth IRA','Traditional IRA','401(k)','Roth 401(k)','529 Plan','Crypto']
const cashTypes=['Checking','Savings','Physical cash']
const liabilityTypes=['Credit card','Loan','Other liability']
const assetTypes=['Vehicle','Property','Money owed to me','Other asset']
const accountTypes=[...investmentTypes,...cashTypes,'Other']
const inv=a=>investmentTypes.includes(a.type)||a.type==='Other investment'
const cash=a=>cashTypes.includes(a.type)||a.type==='Other cash'
const debt=a=>liabilityTypes.includes(a.type)
const typeLabel=a=>a.customLabel||a.type
const category=a=>inv(a)?'Investments':cash(a)?'Cash':debt(a)?'Liabilities':'Other assets'
const glyph=a=>({'Brokerage':'chart-candlestick','Crypto':'bitcoin','Checking':'wallet','Savings':'piggy-bank','Credit card':'credit-card','Vehicle':'car-front','Property':'house','Money owed to me':'hand-coins'})[a.type]||(inv(a)?'landmark':debt(a)?'receipt':'banknote')
const titles={VOO:'Vanguard S&P 500 ETF',VXUS:'Vanguard Total International Stock ETF',SCHD:'Schwab US Dividend Equity ETF',BTC:'Bitcoin',ETH:'Ethereum'}
function seed(){
 const list=[
 ['Brokerage','Brokerage','Fidelity Investments',0,{VOO:[24,573],VXUS:[70,68],SCHD:[70,25]}],
 ['Roth IRA','Roth IRA','Fidelity Investments',20,{VOO:[13,580],VXUS:[50,65]}],
 ['Savings','Savings','Ally Bank',7650,{},4.1],
 ['Checking','Checking','Chase',2250],
 ['Crypto','Crypto','Coinbase',0,{BTC:[.015,74000],ETH:[.2,2250]}],
 ['Travel card','Credit card','Chase',0],
 ['Personal loan','Money owed to me','',1500]]
 let accounts=list.map(([name,type,bank,opening,stocks={},apy=0],id)=>({id,name,type,bank,opening,stocks,apy,start:ago(900),checked:ago(id===6?125:id===5?41:1),include:id!==6,visible:true,remind:30}))
 const events=[
 ...Array.from({length:12},(_,i)=>({id:2,type:'Interest',amount:round(18+i*.51),date:ago(335-30*i)})),
 {id:0,type:'Dividend',amount:38.52,date:ago(8)},
 {id:0,type:'Dividend',amount:34.42,date:ago(101)},
 {id:1,type:'Interest',amount:1.85,date:ago(7)},
 ...[640,820,475,955,730,1250].flatMap((amount,i)=>{
  const month='2026-'+String(i+7).padStart(2,'0')+'-',key='bill'+i
  const income=[1050,1460,930,1150,1650,1250][i]
  return [{id:5,type:'Statement',date:month+'08',amount,key},
   {id:3,type:'Paycheck',date:month+'13',amount:income,source:'Studio'},
   ...(i<5?[{id:5,type:'Payment',statement:key,date:month+'20',amount,other:3},
   {id:3,type:'Withdraw',date:month+'22',amount:income-amount,note:'Expenses'}]:[])]
 }),
 {id:3,type:'Transfer',other:2,amount:350,date:ago(2)},
 {id:0,type:'Buy',symbol:'VOO',units:1,price:648,amount:648,date:ago(1)}]
 return {accounts,events,quotes:{VOO:650,VXUS:75,SCHD:27.15,BTC:90000,ETH:2500},tasks:[['Review credit card statement',1],['Monthly account review',16]]}
}
const db=seed()
const A=db.accounts,save=()=>{}
const live=()=>A.filter(a=>!a.closed),included=()=>live().filter(a=>a.include)
const transactions=id=>db.events.filter(e=>id==null||e.id===id||e.other===id).sort((a,b)=>a.date.localeCompare(b.date))
const priceAt=(s,d)=>{const p=db.quotes[s]??0;if(!d||!titles[s])return p
 let seed=s.charCodeAt(1)*.24,wiggle=0
 for(let [span,power] of [[36,.034],[13,.019],[5,.014],[2,.009],[1,.005]]){
 let x=d/span,k=Math.floor(x),r=x-k,f=i=>Math.sin(23.53*i+span+seed)*423.23%1
 wiggle+=power*((1-r)*f(k)+r*f(k+1)-f(0))}
 return p*Math.exp(-d*(.00075+.00022*Math.cos(seed)))*(1+wiggle*(['BTC','ETH'].includes(s)?2.8:1))}
function book(a,d=0,validate=false){
 let funds=0,positions={},realized=0
 if(d<=age(a.start)){
 funds=a.opening
 for(const [s,[units,p]] of Object.entries(a.stocks))positions[s]={s,units,basis:units*p}
 for(const e of transactions(a.id)){
 if(age(e.date)<d)continue
 if(e.date<a.start&&validate)throw Error('Choose a date on or after the account opened.')
 if(e.other===a.id)funds+=['Buy','Payment'].includes(e.type)?-e.amount:e.amount
 else if(e.symbol){
 if(e.internal)funds+=['Buy','Payment'].includes(e.type)?-e.amount:e.amount
 let h=positions[e.symbol]??={s:e.symbol,units:0,basis:0}
 if(e.type==='Buy'){h.units=qty(h.units+e.units);h.basis+=e.amount}
 else {if(e.units>h.units)throw Error('Insufficient shares on '+e.date+'.');let cost=e.units/h.units*h.basis;realized+=e.amount-cost;h.units=qty(h.units-e.units);h.basis=h.units?h.basis-cost:0}
 }else if(e.type==='Valuation')funds=e.amount
 else funds+=(inflows.includes(e.type)||['Statement','Charge','Borrow'].includes(e.type))?e.amount:-e.amount
 funds=round(funds)
 if(validate&&funds<0)throw Error('Insufficient balance in '+a.name+' on '+e.date+'.')
 }}
 let rows=Object.values(positions).filter(h=>h.units>0)
 for(let h of rows){h.price=priceAt(h.s,d);h.value=round(h.units*h.price);h.gain=round(h.value-h.basis)}
 return {funds,rows,realized,value:round(funds+rows.reduce((v,h)=>v+h.value,0))}
}
function combined(list,d=0){
 let map=new Map()
 for(let a of list)for(let h of book(a,d).rows){
 let r=map.get(h.s)??{s:h.s,price:h.price,value:0,units:0,basis:0,ids:[]}
 r.value+=h.value;r.units=qty(r.units+h.units);r.basis+=h.basis;r.gain=r.value-r.basis;r.ids.push(a.id);map.set(h.s,r)}
 return [...map.values()].sort((a,b)=>b.value-a.value)
}
function totalAt(d,what='Net worth'){
 let total=0
 for(let a of A){
 if(!a.include||a.closed&&d<=age(a.closed)||what==='Assets'&&debt(a)||what==='Liabilities'&&!debt(a))continue
 total+=book(a,d).value*(debt(a)&&what==='Net worth'?-1:1)
 }return round(total)
}
function transact(e){
 if(e.symbol&&(!inv(A[e.id])||!['Buy','Sell'].includes(e.type)))throw Error('Choose Buy or Sell for a holding.')
 if(['Buy','Sell'].includes(e.type)&&!e.symbol)throw Error('Select a holding.')
 if(!e.date||e.date>TODAY||e.date<A[e.id].start)throw Error('Choose a valid date within the account history.')
 if(e.units&&(!Number.isFinite(e.units)||e.units>1e12||!Number.isFinite(e.price)||e.price>1e12))throw Error('Price or quantity out of range.')
 if(!Number.isFinite(e.amount)||e.amount<0||(!e.amount&&e.type!=='Valuation'))throw Error('Enter an amount of at least one cent.')
 if(e.type==='Statement')e.key=crypto.randomUUID()
 if(e.statement){
  const bill=openStatements(e.id).find(b=>b.key===e.statement)
  if(!bill||bill.date>e.date||bill.remaining<e.amount)throw Error('Check the statement date and remaining amount.')
 }
 db.events.push(e)
 try{for(let i of [e.id,e.other])if(i!=null){book(A[i],0,true);Buckets.checkHistory(A[i])}}catch(err){db.events.pop();throw err}
 if(e.symbol)db.quotes[e.symbol]??=e.price
 for(let i of [e.id,e.other])if(i!=null)A[i].checked=TODAY
 save()
}
function deleteTransaction(i){
 if(!Number.isInteger(i)||!db.events[i])throw Error('Transaction unavailable.')
 if(db.events[i].key&&db.events.some(e=>e.statement===db.events[i].key))throw Error('Unlink payments first.')
 const [entry]=db.events.splice(i,1)
 try{
  for(const id of [entry.id,entry.other])if(id!=null){book(A[id],0,true);Buckets.checkHistory(A[id])}
 }catch(error){
  db.events.splice(i,0,entry)
  throw error
 }
 save()
}

function openStatements(id,skip=null){
 const pending=new Map()
 for(const e of transactions(id)){
  if(e.id!==id||e===skip)continue
  if(e.type==='Statement')pending.set(e.key,{...e,remaining:e.amount})
  if(e.type==='Payment'&&pending.has(e.statement)){
   const bill=pending.get(e.statement)
   bill.remaining=round(bill.remaining-e.amount)
  }
 }
 return [...pending.values()].filter(b=>b.remaining>0)
}
function statementOptions(bills){
 return [['','No linked statement'],...bills.map(b=>[b.key,fmt(b.date)+' · '+usd(b.remaining)+' remaining'])]
}
function cardNote(date,type){
 return new Date(date).toLocaleDateString('en-US',{month:'long',timeZone:'UTC'})+' '+type
}
