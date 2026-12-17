const earnedTypes=['Paycheck','Freelance / Contract','Other income']
const inflows=['Deposit',...earnedTypes,'Interest','Dividend']
let TODAY=new Date().toISOString().slice(0,10)
const day=86400000,ago=d=>new Date(Date.parse(TODAY)-d*day).toISOString().slice(0,10),age=s=>Math.round((Date.parse(TODAY)-Date.parse(s))/day)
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
let db,A=[]
const cache=new Map()
const live=()=>A.filter(a=>!a.closed),included=()=>live().filter(a=>a.include)
const transactions=id=>db.events.filter(e=>id==null||e.id===id||e.other===id).sort((a,b)=>a.date.localeCompare(b.date))
function priceAt(s,d,fallback){
 if(!d)return db.quotes[s]??fallback??0
 const rows=db.prices[s]||[]
 let l=0,r=rows.length
 while(l<r){const mid=(l+r)>>1;if(rows[mid][0]>=d)l=mid+1;else r=mid}
 return rows[l-1]?.[1]??fallback??rows[0]?.[1]??db.quotes[s]??0
}
function book(a,d=0){
 const key=a.id+':'+d
 if(cache.has(key))return cache.get(key)
 let funds=0,positions={},realized=0
 if(d<=age(a.start)){
 funds=a.opening
 for(const [s,[units,p]] of Object.entries(a.stocks))positions[s]={s,units,basis:units*p}
 for(const e of a.history){
 if(e.daysAgo<d)break
 if(e.other===a.id)funds+=['Buy','Payment'].includes(e.type)?-e.amount:e.amount
 else if(e.symbol){
 if(e.internal)funds+=['Buy','Payment'].includes(e.type)?-e.amount:e.amount
 let h=positions[e.symbol]??={s:e.symbol,units:0,basis:0}
 h.last=e.price
 if(e.type==='Buy'){h.units=qty(h.units+e.units);h.basis+=e.units*e.price}
 else {let cost=h.units?e.units/h.units*h.basis:0;realized+=e.amount-cost;h.units=qty(h.units-e.units);h.basis=h.units?h.basis-cost:0}
 }else if(e.type==='Valuation')funds=e.amount
 else funds+=(inflows.includes(e.type)||['Statement','Charge','Borrow'].includes(e.type))?e.amount:-e.amount
 funds=round(funds)
 }}
 let rows=Object.values(positions).filter(h=>h.units>0)
 for(let h of rows){h.price=priceAt(h.s,d,h.last);h.value=round(h.units*h.price);h.gain=round(h.value-h.basis)}
 const result={funds,rows,realized,value:round(funds+rows.reduce((v,h)=>v+h.value,0))}
 cache.set(key,result);return result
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
