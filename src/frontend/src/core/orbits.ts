import {nextDate, type Repeat} from './tasks.ts'

export const frequencies = ['Weekly','Biweekly','Monthly','Quarterly','Semiannually','Annually'] as const
export type Orbit = {
  id:string
  source:string
  type:string
  amount:number
  account:string
  date:string
  repeat:Exclude<Repeat,'Never'|'Daily'>
  anchor:number
  variable?:boolean
  auto:boolean
  paused:boolean
  endedOn?:string
  last?:string
}
export function advanceOrbit(o:Orbit){
  return nextDate(o.date,o.repeat,o.anchor)!
}
export function forecast(o:Orbit,from:string,until:string){
  const dates:string[]=[]
  if(o.paused||o.endedOn)return dates
  for(let date=o.date;date<=until;date=advanceOrbit({...o,date})){
    if(date>=from)dates.push(date)
  }
  return dates
}
