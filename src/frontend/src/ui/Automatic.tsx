import {createPortal} from 'react-dom'
import {useEffect, useRef, useState} from 'react'
import {localRequest} from '../core/transport'
import {display, type DisplaySettings} from '../core/preferences'
import {decode, type BackupFile} from '../core/backup'
import '../styles/storage.css'

type Snapshot = {id:string,name:string,size:number,previous:boolean}
type Policy = {enabled:boolean,hours:number,keep:number,complete:boolean,protected:boolean,
  folder:string,last:number,next:number,paused:boolean,running:boolean,error:string,history:Snapshot[]}

async function call(action:string, options={}) {
  const response=await localRequest('/desktop/automatic',{action,preferences:display,...options})
  const result=await response.json()
  if(!response.ok)throw Error(result.detail||'Automatic backups unavailable.')
  return result
}

export function monitorBackups() {
  let seen=''
  const check=async()=>{
    const result=await call('tick').catch(()=>({error:'Could not check backups. Open Data & Storage.'}))
    if(!result.error){seen='';return}
    if(seen===result.error)return
    seen=result.error
    const notice=document.createElement('button')
    notice.type='button'
    notice.className='backupWarning'
    notice.setAttribute('role','alert')
    notice.textContent=seen+'   ×'
    notice.onclick=()=>notice.remove()
    document.body.append(notice)
    setTimeout(()=>notice.remove(),15000)
  }
  void check()
  window.setInterval(check,60000)
  window.addEventListener('lumen-preferences',check)
}

function managedFile({id,name,size}:Snapshot):BackupFile {
  return {name,size,slice:(start,end)=>({async arrayBuffer(){
    const {data}=await call('read',{id,offset:start,length:end-start})
    const bytes=decode(data)
    if(bytes.length!==Math.min(end,size)-start)throw Error('Backup changed while reading.')
    return bytes.buffer
  }})}
}

const when=(seconds:number)=>new Date(seconds*1000).toLocaleString()
export function Automatic({restore,disabled=false,preferences=display}:{
  preferences?:DisplaySettings,
  restore?:(file:BackupFile)=>void,disabled?:boolean
}) {
  const [policy,set]=useState<Policy>()
  const [draft,edit]=useState<Policy>()
  const [password,secret]=useState('')
  const [repeat,confirm]=useState('')
  const [error,fail]=useState('')
  const [pending,busy]=useState(false)
  const [remove,ask]=useState('')
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    let active=true
    const refresh=()=>call('status').then(p=>{if(active)set(p)}).catch(e=>{if(active)fail(e.message)})
    void refresh()
    const timer=setInterval(refresh,policy?.running?1500:30000)
    return ()=>{active=false;clearInterval(timer)}
  },[policy?.running])
  useEffect(()=>{
    if(draft && !dialog.current.open)dialog.current.showModal()
  },[draft])
  async function run(action:string, options={}) {
    busy(true);fail('')
    try{
      const result=await call(action,options)
      if(result.cancelled)return
      if(action==='folder')edit({...draft,folder:result.folder})
      else {
        set(result);ask('')
        if(action==='configure')dialog.current.close()
      }
    }catch(e){fail(e instanceof Error?e.message:'Backup operation failed.')}
    finally{busy(false)}
  }
  function configure(){
    if(draft.enabled && draft.protected && (password!==repeat || (!policy.protected&&!password))){
      fail('Enter a password and repeat it exactly.');return
    }
    const {enabled,complete,hours,keep}=draft
    void run('configure',{enabled,complete,hours,keep,protected:draft.protected,
      password:draft.protected?password:'',useSelection:draft.folder!==policy.folder,preferences})
  }
  const blocked=disabled||pending||policy?.running
  const button=(label:string,action:()=>void,off=false)=><button type="button"
    className="storageButton" disabled={blocked||off} onClick={action}>{label}</button>
  return <div className="prefCard autoCard">
    <div className="prefRow"><span>Automatic backups<small>{policy?.enabled?
      policy.paused?'Paused':policy.running?'Backing up…':policy.hours===24?'Daily':policy.hours===168?'Weekly':
      policy.hours===1?'Hourly':'Every '+policy.hours+' hours':'Off · Optional'}</small></span>
      {button(policy?.enabled?'Manage':'Set up',()=>{
        fail('');edit({...policy,enabled:true})
      },!policy)}</div>
    {policy?.enabled&&restore&&<div className="prefRow"><span>{policy.last?'Last saved '+when(policy.last):'No backup yet'}
      <small>{policy.folder}</small><small>{!policy.paused&&(policy.next?'Next check '+when(policy.next):'Due after startup refresh')}</small></span>
      {button('Back up now',()=>void run('now'),policy.paused)}</div>}
    {(policy?.error||(!draft&&error))&&<p role="alert">{policy?.error||error}</p>}
    {restore&&!!policy?.history.length&&<details><summary>Backup history ({policy.history.length})</summary>
      {policy.history.map(item=><div className="prefRow" key={item.id}>
        <span>{item.previous?'Previous ledger · ':''}{item.name.slice(11,26).replace(/(....)(..)(..)-(..)(..)(..)/,'$1-$2-$3 $4:$5:$6 UTC')}
          <small>{(item.size/1024).toLocaleString(undefined,{maximumFractionDigits:1})} KB</small></span>
        {remove===item.id?<>{button('Cancel',()=>ask(''))}{button('Delete file',()=>void run('delete',{id:item.id}))}</>:
          <>{button('Restore',()=>restore(managedFile(item)))}{button('Delete',()=>ask(item.id))}</>}
      </div>)}</details>}
    {createPortal(
      <dialog className="storageDialog autoDialog" ref={dialog} aria-label="Automatic backups"
        onCancel={e=>{if(pending)e.preventDefault()}} onClose={()=>{secret('');confirm('');edit(undefined);fail('')}}>
        {draft&&<>
          <h2>Automatic backups</h2>
          <div className="autoFields">
            <label className="prefRow">Enable automatic backups
              <input type="checkbox" role="switch" checked={draft.enabled}
                onChange={e=>edit({...draft,enabled:e.target.checked})}/>
            </label>
            {draft.enabled?<>
              <div className="autoFolder">
                <div><span>Backup folder</span>
                  <small>{draft.folder||'Choose a folder, ideally on another drive.'}</small>
                </div>
                {button(draft.folder?'Change folder':'Choose folder',()=>void run('folder'))}
              </div>
              <div className="autoSchedule">
                <label>Frequency
                  <select value={draft.hours} onChange={e=>edit({...draft,hours:+e.target.value})}>
                    {[1,6,12,24,168].map((n,i)=><option key={n} value={n}>{['Hourly','Every 6 hours','Every 12 hours','Daily','Weekly'][i]}</option>)}
                  </select>
                </label>
                <label>Keep latest
                  <select value={draft.keep} onChange={e=>edit({...draft,keep:+e.target.value})}>
                    {[1,3,5,10].map(n=><option key={n} value={n}>{n} {n===1?'copy':'copies'}</option>)}
                  </select>
                </label>
              </div>
              <div>
                <label>Contents
                  <select value={+draft.complete} onChange={e=>edit({...draft,complete:!!+e.target.value})}>
                    <option value="0">Standard</option><option value="1">Complete</option>
                  </select>
                </label>
                <small>{draft.complete?'Ledger, preferences and market history.':'Ledger and preferences only.'}</small>
              </div>
              <div className="autoProtect">
                <label className="prefRow">Protect with a password
                  <input type="checkbox" role="switch" checked={draft.protected}
                    onChange={e=>edit({...draft,protected:e.target.checked})}/>
                </label>
                <small>{draft.protected?'Saved in your system credential store. Keep a separate copy for restore.':'Anyone with a copy can read it.'}
                  {draft.protected&&policy.protected?' Leave both fields blank to keep your password.':''}</small>
              </div>
              {draft.protected&&<>
                <label>Password<input type="password" autoComplete="new-password" value={password} onChange={e=>secret(e.target.value)}/></label>
                <label>Repeat password<input type="password" autoComplete="new-password" value={repeat} onChange={e=>confirm(e.target.value)}/></label>
              </>}
              <small>Missed checks run when Lumen next opens. Unchanged data is skipped.</small>
            </>:<small>Existing files will stay in their folders. Keep your passwords for older backups.</small>}
          </div>
          <div className="autoActions">
            {error&&<p role="alert">{error}</p>}
            <div className="storageButtons">{button('Cancel',()=>dialog.current.close())}
              {button(pending?'Saving…':'Save',configure,draft.enabled&&!draft.folder)}</div>
          </div>
        </>}
      </dialog>,document.body)}
  </div>
}
