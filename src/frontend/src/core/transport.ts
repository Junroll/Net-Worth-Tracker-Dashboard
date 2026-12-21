import { invoke, isTauri } from '@tauri-apps/api/core'

type Reply = {status:number, body:string}

/** Both transports terminate at the user's own ledger. Neither contacts a hosted Lumen API. */
export async function localRequest(path:string, payload?:unknown, startupCurrency?:string): Promise<Response> {
  if (isTauri()) {
    const {status,body} = await invoke<Reply>('dashboard',{message:{path,payload,startupCurrency}})
    return new Response(status===204?null:body,{status})
  }
  return fetch(path,payload ? {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
  } : {cache:'no-store'})
}
