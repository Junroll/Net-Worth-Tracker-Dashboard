import { earnedTypes } from './ledger.ts'

export const requiredSources = ['Paycheck','Freelance / Contract','Business income','Rental income']
type Entry = {type:string, source?:string}
const clean = (s = '') => (s || '').trim().replace(/\s+/g,' ')
const key = (s?:string) => clean(s).toLowerCase()
export function sources(events:Entry[]) {
  const names = new Map<string,string>()
  for(const e of events) if(earnedTypes.includes(e.type) && key(e.source))
    names.set(key(e.source),clean(e.source))
  return [...names.values()].sort((a,b)=>a.localeCompare(b))
}
export function assigned(events:Entry[],type:string,input?:string){
  if(!earnedTypes.includes(type)) return ''
  const name = clean(input)
  if(!name && requiredSources.includes(type)) throw Error('Enter an income source for '+type+'.')
  if(name.length>100) throw Error('Use a source name of up to 100 characters.')
  return sources(events).find(n=>key(n)===key(name)) ?? name
}
export function changeSource(events:Entry[],from:string,to:string,merge:boolean){
  const names = sources(events)
  const target = names.find(n=>key(n)===key(to))
  if(!names.includes(from)||!clean(to)||clean(to).length>100) throw Error('Check the source names.')
  if(merge && (!target || target===from)) throw Error('Choose a different source.')
  if(!merge && target && target!==from) throw Error('That name already exists. Choose Merge to combine sources.')
  for(const e of events) if(earnedTypes.includes(e.type)&&key(e.source)===key(from))
    e.source=merge?target:clean(to)
}
