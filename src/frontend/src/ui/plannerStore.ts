import { localRequest } from '../core/transport'
import { useSyncExternalStore } from 'react'

type Income = {id:string,name:string,plan:number,received:number,orbit?:string}
type Row = {id:string,name:string,value:number,percent:boolean,spent:number}
export type Budget = {currency:string,track:boolean,income:Income[],rows:Row[]}
export type Book = {revision:number,months:Record<string,Budget>,templates:{id:string,name:string,budget:Budget}[]}

let book:Book={revision:0,months:{},templates:[]}
let pending=false, writing=false, error=''
const listeners=new Set<()=>void>()
function notify(){for(const listener of listeners)listener()}
function subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener)}}
export const usePlannerStatus=()=>useSyncExternalStore(subscribe,()=>error||((pending||writing)?'Saving…':''))
export const plannerBook=()=>book
export function installPlanner(next?:Book){
  if(next && !pending && !writing && next.revision>=book.revision)book=next
}

// Snapshot each outgoing request and coalesce subsequent keystrokes while it is in flight.
export async function savePlanner(){
  pending=true
  if(writing||error)return
  writing=true
  notify()
  try{
    while(pending){
      pending=false
      const response=await localRequest('/api/dashboard/planner',structuredClone(book))
      if(!response.ok){
        error=response.status===409?'Budget changed elsewhere. Reload before editing.':'Budget could not be saved.'
        pending=true
        break
      }
      book.revision=(await response.json()).revision
    }
  }catch{
    pending=true
    error='Budget could not be saved.'
  }finally{
    writing=false
    notify()
  }
}
export function retryPlanner(){error='';void savePlanner()}
window.addEventListener('beforeunload',event=>{
  if(pending||writing){event.preventDefault();event.returnValue=true}
})
