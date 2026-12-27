import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BackupTransfer, type Progress } from './backupTransfer'
import { localRequest } from '../core/transport'
import { defaults, savePreferences, regionalDate } from '../core/preferences'
import { Automatic } from './Automatic'
import { isTauri } from '@tauri-apps/api/core'
import { chooseBackup } from './nativeBackup'
import { protectedFile, checkBackupFile, type BackupFile } from '../core/backup'
import { restartSetup } from '../core/setup'
import '../styles/storage.css'

const labels = {
  export:'Export data',restore:'Restore backup',verify:'Verify financial history',
  optimize:'Optimize database',rebuild:'Rebuild market data',reset:'Reset preferences',delete:'Delete all data',
}
type Action = keyof typeof labels
const details = {
  verify:'Recalculate daily account balances and net worth from the beginning. Any discrepancies will be corrected.',
  optimize:'Remove duplicate and expired prices where daily coverage exists, then reclaim unused disk space. No downloads required.',
  rebuild:'Download up to 15 years of daily prices, 30 days of hourly prices and 5 days of five-minute prices. Lumen keeps existing prices if a download fails.',
  reset:'Return regional formats, appearance and startup options to their defaults. Your financial records stay intact.',
  delete:'Permanently erase accounts, transactions, goals, tasks, constellations, budgets, settings and cached prices on this device. Files already exported and recovery copies remain on disk. Lumen will return to the welcome screen.',
}
const colors=['#b29bff','#74c8ff','#69d8b8','#e1b079','#ed9fc3','#535264']
const size=(value:number)=>value<1024 ? value+' B' : value<1048576 ? (value/1024).toFixed(1)+' KB' : (value/1048576).toFixed(2)+' MB'
const dateText=(value:string)=>regionalDate(new Date(value))
const noticeKey='lumen.restore.notice'
const demo = false
async function request(action:string,options={}) {
  const response=await localRequest('/api/dashboard/storage',{action,...options})
  const data=await response.json()
  if(!response.ok) throw Error(typeof data.detail==='string'?data.detail:'Unable to complete this operation.')
  return data
}
function reload(message:string) {
  sessionStorage.setItem(noticeKey,message)
  location.hash='Settings'
  location.reload()
}
function clearViews() {
  Object.keys(localStorage).filter(k=>k.startsWith('lumen.buckets.')||k.startsWith('lumen.fx.')||k==='lumen.series')
    .forEach(k=>localStorage.removeItem(k))
}
export function Storage({children,dirty}:{children:ReactNode,dirty:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [stats,setStats]=useState<any>()
  const [action,setAction]=useState<Action>('export')
  const [complete,setComplete]=useState(false)
  const [locked,setLocked]=useState(false)
  const [password,setPassword]=useState('')
  const [repeat,setRepeat]=useState('')
  const [confirm,setConfirm]=useState('')
  const [file,setFile]=useState<BackupFile>()
  useEffect(()=>()=>file?.close?.(),[file])
  const transfer=useRef<BackupTransfer>(undefined)
  const [progress,setProgress]=useState<Progress>()
  const [recovery,setRecovery]=useState('')
  function release(){
    const current=transfer.current
    transfer.current=undefined
    if(current)void current.dispose()
  }
  useEffect(()=>release,[])
  const [preview,setPreview]=useState<any>()
  const [pending,setPending]=useState(false)
  const [message,setMessage]=useState(()=>sessionStorage.getItem(noticeKey)||'')
  const [error,setError]=useState('')
  const operation=useRef(0)
  const job=stats?.job
  const groups=Object.entries<number>(stats?.groups||{})
  const check=stats?.check
  async function update(poll=false){
    const id=++operation.current
    try {
      if(poll){
        const state=await request('status')
        if(state.running){
          if(id===operation.current)setStats(prev=>({...prev,job:state}))
          return
        }
      }
      const result=await request('usage')
      if(id===operation.current)setStats(result)
    } catch {
      setMessage('Could not read storage usage. Reopen Settings to retry.')
      if(poll)setStats(prev=>({...prev,job:{running:false}}))
    }
  }
  useEffect(()=>{sessionStorage.removeItem(noticeKey);void update()},[])
  useEffect(()=>{
    if(!job?.running)return
    const timer=setTimeout(()=>update(true),1800)
    return ()=>clearTimeout(timer)
  },[stats])
  async function selectBackup(pick:()=>Promise<BackupFile|null>){
    setPending(true)
    let selected:BackupFile|null=null
    try{
      selected=await pick()
      if(!selected)return
      checkBackupFile(selected)
      const header=new Uint8Array(await selected.slice(0,8).arrayBuffer())
      if(!dialog.current?.open){selected.close?.();return}
      setError('');setPassword('');setLocked(protectedFile(header));setFile(selected)
    }catch(err){
      selected?.close?.()
      setFile(undefined);setLocked(false);setPassword('')
      setError(err instanceof Error?err.message:String(err))
    }finally{setPending(false)}
  }
  function resetDialog(){
    setPassword('');setRepeat('');setConfirm('');setFile(undefined);setLocked(false)
    release();setRecovery('');setProgress(undefined)
    setPreview(undefined);setError('');setComplete(false)
  }
  function launch(next:Action){
    resetDialog()
    setAction(next)
    dialog.current?.showModal()
  }
  function button(next:Action,label=labels[next]){
    return <button type="button" className="storageButton" disabled={pending||job?.running||dirty}
      onClick={()=>launch(next)}>{label}</button>
  }
  const count=(n:number,label:string)=>n.toLocaleString()+' '+label+(n===1?'':'s')
  const word=action==='delete'?'DELETE':preview?'RESTORE':''
  async function perform(){
    if(pending)return
    setPending(true);setError('')
    try{
      if(word && confirm!==word)throw Error('Type '+word+' to confirm.')
      if(action==='export'){
        if(locked&&(!password||password!==repeat))throw Error('Enter a password and repeat it exactly.')
        const current=transfer.current=new BackupTransfer(setProgress)
        setMessage(await current.save(complete,locked?password:''))
        release()
      }else if(action==='restore'){
        if(!preview){
          const current=transfer.current=new BackupTransfer(setProgress)
          setPreview(await current.inspect(file,password,recovery))
          setPassword('')
          return
        }
        const restored=await transfer.current!.restore(confirm)
        release()
        clearViews()
        savePreferences(restored.preferences)
        if(demo){setMessage('Sample ledger restored.');window.dispatchEvent(new Event('lumen-storage'))}
        else return reload('Restored. Previous ledger saved at '+restored.recovery)
      }else if(action==='reset'||action==='delete'){
        if(action==='delete' && !(await request('delete',{confirm})).deleted)throw Error('Deletion was not confirmed.')
        clearViews()
        savePreferences(defaults)
        if(action==='delete'){
          sessionStorage.removeItem(noticeKey)
          restartSetup()
          return
        }
        return reload('Preferences reset.')
      }else{
        await request(action)
        setMessage('')
      }
      dialog.current?.close()
      void update()
    }catch(e){
      const cancelled=transfer.current?.cancelled
      release()
      setPreview(undefined);setConfirm('')
      if(cancelled){
        setMessage('Operation cancelled. Your ledger is unchanged.')
        dialog.current?.close()
      }else setError(e instanceof Error?e.message:'Unable to complete this operation.')
    }finally{setPending(false);setProgress(undefined)}
  }
  return <>
    <section tabIndex={-1} id="storage">
      <div><h2>Data &amp; Storage</h2><small>{demo?'Sample data only. Reload to reset.':'Stored locally on this device.'}</small></div>
      <div className="storageStack">
        <div className="prefCard diskCard">
          <div className="diskTitle"><span>{demo?'Sample size':'Database size'}</span><strong>{stats?size(stats.total):'…'}</strong></div>
          {groups.length>0&&<>
            <div className="diskBar">{groups.map(([name,value],i)=><span key={name} style={{background:colors[i],flexGrow:value}}/>)}</div>
            <div className="diskLegend">{groups.map(([name,value],i)=><div key={name}><i style={{background:colors[i]}}/>{name}<b>{size(value)}</b></div>)}</div>
          </>}
          {stats?.estimated&&<small>Category sizes are estimates. Database size and unused space are measured.</small>}
          {stats&&<small>{count(stats.counts.equity_history+stats.counts.crypto_history,'cached price')} · {count(stats.counts.transactions,'transaction')}</small>}
        </div>
        <div className="prefCard">
          <div className="prefRow"><span>Export data<small>Standard export or complete offline backup.</small></span>{button('export','Export')}</div>
          <div className="prefRow"><span>Restore backup<small>Preview a .lumen file before replacing your data.</small></span>{button('restore','Import')}</div>
        </div>
        {isTauri()&&<Automatic disabled={pending||job?.running||dirty} restore={file=>{
          launch('restore');void selectBackup(async()=>file)
        }}/>}
        {dirty&&<small>Save or discard your preference changes to use these controls.</small>}
        {message&&<div className="storageNotice" role="status">{message}</div>}
      </div>
    </section>
    <section tabIndex={-1} id="maintenance"><div><h2>Maintenance</h2><small>Background checks run every six months.</small></div>
      <div className="storageStack"><div className="prefCard">
        <div className="prefRow"><span>Financial history<small>{check?.last_full_reconciliation?
          'Last checked '+dateText(check.last_full_reconciliation)+' · Next '+dateText(check.next_full_reconciliation):'Check daily balances against the ledger.'}</small>
          {check?.last_full_reconciliation&&<small>{check.discrepancies?check.discrepancies+' rows corrected':'No discrepancies found'}</small>}</span>{button('verify','Verify')}</div>
        <div className="prefRow"><span>Optimize database<small>Remove redundant prices and reclaim space offline.</small></span>{button('optimize','Optimize')}</div>
        <div className="prefRow"><span>Rebuild market data<small>Refresh prices in batches over the internet.</small></span>{button('rebuild','Rebuild')}</div>
      </div>
      {job?.message&&<div className="storageNotice" role="status">{job.message}{job.finished&&<small>{dateText(job.finished)}</small>}
        {job.running&&<progress aria-label="Maintenance in progress"/>}
        {job.before!==undefined&&<small>{size(job.before)} → {size(job.after)} · {job.removed.toLocaleString()} net rows removed</small>}
      </div>}</div>
    </section>
    {children}
    <section tabIndex={-1} className="dangerZone"><div><h2>Danger Zone</h2></div><div className="prefCard">
      <div className="prefRow"><span>Reset preferences<small>Restore default settings and keep your records.</small></span>{button('reset','Reset')}</div>
      <div className="prefRow"><span>Delete all data<small>Erase this device’s ledger and preferences.</small></span>{button('delete','Delete all data')}</div>
    </div></section>
    <dialog ref={dialog} className="prefDialog storageDialog" aria-labelledby="storageHeading"
      onCancel={e=>{if(pending){e.preventDefault();transfer.current?.cancel()}}} onClose={resetDialog}
      onKeyDown={e=>{if(e.key==='Enter'&&e.target instanceof HTMLInputElement)e.preventDefault()}}>
      <h2 id="storageHeading">{labels[action]}</h2>
      {action==='export'?<>
        <label>Backup type<select value={complete?'complete':'standard'} disabled={pending} onChange={e=>setComplete(e.target.value==='complete')}>
          <option value="standard">Standard export</option><option value="complete">Complete backup</option></select></label>
        <small>{complete?'Includes your ledger, preferences, exchange rates, price history and daily balances for offline use.':'Includes your ledger, preferences and exchange rates. Market history downloads again after restore.'}</small>
        <label className="protectToggle"><input type="checkbox" checked={locked} disabled={pending} onChange={e=>setLocked(e.target.checked)}/>Protect with a password</label>
        {!locked&&<small>Anyone with the file can read your data.</small>}
      </>:action==='restore'?<>
        {!preview?<>{!!stats?.recoveries?.length&&<label>Restore from<select disabled={pending} value={recovery} onChange={e=>{
          setRecovery(e.target.value);setFile(undefined);setLocked(false);setPassword('');setError('')
        }}>
          <option value="">A .lumen file</option>
          {stats.recoveries.map((item:string)=><option key={item} value={item}>{item.replace(/^before-(.+)-(....)(..)(..)-(..)(..)(..)-.*$/, 'Before $1 · $2-$3-$4 $5:$6:$7 UTC')}</option>)}
        </select></label>}
        {!recovery&&<label>Choose backup
          {isTauri()?<button type="button" className="storageButton" disabled={pending}
            onClick={()=>void selectBackup(chooseBackup)}>Choose .lumen file…</button>:
            <input type="file" accept=".lumen" disabled={pending} onChange={e=>{
              const f=e.target.files?.[0]
              e.target.value=''
              if(f)void selectBackup(async()=>f)
            }}/>}
          {file&&<small>{file.name} · {size(file.size)}</small>}</label>}</>:<>
          <p>{preview.kind==='complete'?'Complete backup':'Standard export'} · {dateText(preview.created)}</p>
          <div className="prefSample">{count(preview.accounts,'account')} · {count(preview.transactions,'transaction')}<br/>{count(preview.goals,'goal')} · {count(preview.scheduled_tasks,'task')}</div>
          <small>{demo?'Replaces this sample session only.':'Replaces this ledger. Lumen saves an unencrypted local copy first. You can select it here to undo the restore.'}</small>
        </>}
      </>:<p>{demo&&action!=='reset'?'This action only affects simulated data. ':''}{details[action]}</p>}
      {locked&&!preview&&<>
        <label>Password<input type="password" disabled={pending} autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)}/></label>
        {action==='export'&&<><label>Repeat password<input type="password" disabled={pending} autoComplete="off" value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>
          <small>Keep your password safe. Lumen cannot recover it.</small></>}
      </>}
      {word&&<label>Type {word} to confirm<input autoComplete="off" disabled={pending} value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>}
      {progress&&<div className="transferProgress" role="status">
        <span>{progress.label}</span><b>{progress.percent}%</b>
        <progress aria-label={progress.label} value={progress.percent} max="100"/>
      </div>}
      {error&&<p role="alert">{error}</p>}
      <div className="storageButtons"><button type="button" disabled={pending&&(!progress||progress.percent>=99)} onClick={()=>pending?transfer.current?.cancel():dialog.current?.close()}>Cancel</button>
        <button type="button" className={action==='delete'?'eraseButton':'primary'} disabled={pending||!!word&&confirm!==word}
          onClick={perform}>{pending?'Working…':action==='restore'&&!preview?'Preview backup':labels[action]}</button></div>
    </dialog>
  </>
}
