import { exchange, rateOn, syncRates } from './fx'
import { round } from './ledger'
import { currencyText, display } from './preferences'

export function budgetDate(month:string,today:string){
  if(month>=today.slice(0,7))return today
  return new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)
}

type MoneySource={currency?:string,start:string}
type Planner={months:Record<string,{currency:string}>,templates:{budget:{currency:string}}[]}
type GoalDates={entries?:{date:string}[],fulfilled?:string}
export function planningSources(accounts:MoneySource[],goals:unknown[],planner:Planner,today:string){
  const sources=[...accounts]
  const history=(date:string)=>new Date(Date.parse(date)-180*86400000).toISOString().slice(0,10)
  // A first goal can be created even without a USD account.
  sources.push({currency:'USD',start:history(today)})
  for(const g of goals as GoalDates[]){
    if(g.fulfilled)sources.push({currency:'USD',start:history(g.fulfilled)})
    for(const e of g.entries||[])sources.push({currency:'USD',start:e.date})
  }
  for(const [month,b] of Object.entries(planner.months))
    sources.push({currency:b.currency,start:budgetDate(month,today)})
  for(const t of planner.templates)sources.push({currency:t.budget.currency,start:today})
  return sources
}

export async function ensureRates(codes:string[],date:string){
  const missing=[...new Set(codes)].filter(c=>!rateOn(c,date))
  if(missing.length)await syncRates(missing.map(currency=>({currency,start:date})),'USD',date,true,true)
  return missing.every(c=>rateOn(c,date))
}
export function goalText(value:number,date:string){
  const amount=round(exchange(value,'USD',display.currency,date))
  return currencyText(amount,display.currency,Number.isInteger(amount)?0:2)
}
export function goalInput(value:number|undefined,date:string){
  if(!value)return ''
  const result=round(exchange(value,'USD',display.currency,date))
  return Number.isFinite(result)?result:''
}
export function goalStorage(input:number,date:string,original?:number,validate=true){
  if(original && input===goalInput(original,date))return original
  const value=round(exchange(input,display.currency,'USD',date))
  if(!Number.isFinite(value)||input>0&&value===0){
    if(!validate)return 0
    throw Error(!Number.isFinite(value)?'Exchange rate unavailable for '+date+'. Check rates in Settings.':'Amount is below one US cent.')
  }
  return value
}
