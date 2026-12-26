import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, ArrowRight, ArchiveRestore, Check, FolderOpen, Wallet, ShieldCheck } from 'lucide-react'
import { defaults, choices, currencyText, regionalDate, savePreferences } from '../core/preferences'
import { currencyName } from '../core/fx'
import { Automatic } from './Automatic'
import { isTauri } from '@tauri-apps/api/core'
import { chooseBackup } from './nativeBackup'
import { protectedFile, checkBackupFile, type BackupFile } from '../core/backup'
import { BackupTransfer } from './backupTransfer'
import '../styles/setup.css'

export type SetupChoice = boolean | 'tour' | 'restored'
export function runSetup():Promise<SetupChoice> {
  const host=document.createElement('div')
  host.id='lumenSetup'
  document.body.append(host)
  const root=createRoot(host)
  return new Promise(resolve=>root.render(<Setup finish={add=>{
    root.unmount()
    host.remove()
    resolve(add)
  }}/>))
}

function Landscape() {
  return <svg className="setupScene" aria-hidden="true" viewBox="0 0 620 820" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="sky" cx=".53" cy=".6" r=".65">
        <stop stopColor="#ffc597"/><stop offset=".26" stopColor="#af7de1"/><stop offset=".55" stopColor="#504291"/><stop offset="1" stopColor="#15132c"/>
      </radialGradient>
      <linearGradient id="sun" x2="0" y2="1"><stop stopColor="#fffbea"/><stop offset="1" stopColor="#ffd1c0"/></linearGradient>
      <linearGradient id="range" x2="0" y2="1"><stop stopColor="#342366"/><stop offset="1" stopColor="#17152c"/></linearGradient>
      <linearGradient id="lake" x2="0" y2="1"><stop stopColor="#c6a0ec"/><stop offset=".45" stopColor="#534587"/><stop offset="1" stopColor="#19182e"/></linearGradient>
    </defs>
    <rect width="620" height="820" fill="url(#sky)"/>
    {Array.from({length:105},(_,i)=><circle key={i} cx={(i*73.137)%620} cy={(i*i*11.67)%412} r={i%11===0?1.5:.65} fill="#fff" opacity={.25+i%5*.13}/>)}
    <g stroke="#fff" fill="none" strokeWidth=".8" opacity=".38">
      <circle cx="322" cy="431" r="174"/><circle cx="322" cy="431" r="239"/>
      <path d="M88 359 182 327 245 216 346 250 435 158 525 118" strokeDasharray="3 5"/>
    </g>
    {[[88,359],[182,327],[245,216],[346,250],[435,158],[525,118]].map(([x,y])=><g key={x} transform={'translate('+x+' '+y+')'} fill="#fff">
      <circle r="9" opacity=".12"/><path d="M0 -8 Q1 -1 7 0 Q1 1 0 8 Q-1 1 -7 0 Q-1 -1 0 -8"/>
    </g>)}
    <circle fill="url(#sun)" cx="322" cy="431" r="95"/>
    <path fill="#8463b5" d="M0 411 96 442 150 426 211 455 246 449 329 471 414 419 442 425 548 361 620 378V571H0Z"/>
    <path fill="#55418e" d="M0 365 79 390 158 456 198 465 315 506 389 475 423 473 565 419 620 387V575H0Z"/>
    <path fill="url(#range)" d="M0 403 46 423 135 484 187 490 311 543 420 492 450 490 538 430 620 412V573H0Z"/>
    <path fill="url(#lake)" d="M0 540H620V820H0Z"/>
    {Array.from({length:56},(_,i)=><rect key={i} x={315+Math.sin(i*91)*(i+17)-i*.7} y={541+i*4.7} width={12+i*1.6} height="1.7" rx="1" fill="#ffe5bc" opacity={.78-i*.013}/>)}
    <path fill="#191632" d="M0 457 48 476 109 525 235 549 113 564 196 580 0 631ZM620 464 526 511 409 545 536 552 455 577 620 609Z"/>
    <path fill="#11101e" d="M0 572 Q90 579 148 638 L276 678 98 715 178 821H0ZM620 544 544 582 429 620 552 646 413 707 385 757 290 820H620Z"/>
  </svg>
}

type Finish=(add:SetupChoice)=>void
function Setup({finish}:{finish:Finish}) {
  const [restoring,setRestoring]=useState(false)
  const [step,go]=useState(0)
  const [prefs,set]=useState({...defaults})
  const heading=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{ heading.current?.focus() },[step])
  const done=(add:SetupChoice=false)=>{savePreferences(prefs);finish(add)}
  const title=['Welcome to Lumen','Make it yours','Add your first account','Restore a backup'][step]
  return <div className="setupPage">
    <div className="setupArt"><Landscape/><div className="setupBrand"><img src="/lumen/mark.svg" alt=""/>Lumen</div></div>
    <div className="setupBody">
      <div className="setupBar">{step>0?<button disabled={restoring} onClick={()=>go(step===3?0:step-1)}><ArrowLeft/> Back</button>:<span/>}
        {step<2&&<button onClick={()=>done()}>Skip setup</button>}</div>
      <div className="setupContent" key={step}>
        {step!==3&&<div className="setupProgress" aria-label={'Step '+(step+1)+' of 3'}>{[0,1,2].map(i=><i key={i} className={i<=step?'filled':''}/>)}</div>}
        <h1 tabIndex={-1} ref={heading}>{title}</h1>
        {step===0&&<>
          <p>See what you own, what you owe, and how your net worth changes over time.</p>
          <button className="setupPrimary" onClick={()=>go(1)}>Start fresh <ArrowRight/></button>
          <button className="setupSecondary" onClick={()=>go(3)}><ArchiveRestore/> Restore a backup</button>

        </>}
        {step===1&&<>
          <p>{isTauri()?'Choose your display formats and backup preferences.':'Choose how balances and dates appear.'} You can change these later in Settings.</p>
          {(['currency','date','number'] as const).map((key,i)=><label key={key}>{['Display currency','Date format','Number format'][i]}
            <select value={prefs[key]} onChange={e=>set({...prefs,[key]:e.target.value})}>
              {choices[key].map(v=><option key={v} value={v}>{key==='currency'?currencyName(v):v==='System'?'System default':v}</option>)}
            </select>
          </label>)}
          <div className="setupExample"><span>{currencyText(12345.67,prefs.currency,2,prefs)}</span>{regionalDate(new Date(),prefs,true,Intl.DateTimeFormat().resolvedOptions().timeZone)}</div>
          {isTauri()&&<Automatic preferences={prefs}/>}
          <button className="setupPrimary" onClick={()=>go(2)}>Continue <ArrowRight/></button>
        </>}
        {step===2&&<>
          <p>Start with a checking account, savings account or investment. Enter a balance manually to see your first net worth total.</p>
          <button className="setupPrimary" onClick={()=>done(true)}><Wallet/> Add account</button>
          <button className="setupSecondary" onClick={()=>done()}>Go to Overview <ArrowRight/></button>
          <button className="setupTour" onClick={()=>done('tour')}>Take a tour of Lumen <ArrowRight/></button>
        </>}
        {step===3&&<Restore finish={finish} busy={restoring} working={setRestoring}/>}
      </div>
      <div className="setupNote"><ShieldCheck/> <span>Your ledger stays on this device.</span></div>
    </div>
  </div>
}

function Restore({finish,busy,working}:{finish:Finish,busy:boolean,working:(value:boolean)=>void}) {
  const [file,setFile]=useState<BackupFile>()
  const [locked,lock]=useState(false)
  const [password,setPassword]=useState('')
  const [error,warn]=useState('')
  const [preview,show]=useState<any>()
  const [progress,report]=useState('')
  const transfer=useRef<BackupTransfer>(undefined)
  function release(){
    const current=transfer.current
    transfer.current=undefined
    if(current)void current.dispose()
  }
  useEffect(()=>release,[])
  useEffect(()=>()=>file?.close?.(),[file])
  async function select(pick:()=>Promise<BackupFile|null>){
    working(true)
    let selected:BackupFile|null=null
    try{
      selected=await pick()
      if(!selected)return
      checkBackupFile(selected)
      lock(protectedFile(new Uint8Array(await selected.slice(0,8).arrayBuffer())))
      setPassword('');setFile(selected);warn('')
    }catch(e){
      selected?.close?.()
      warn(e instanceof Error?e.message:String(e))
    }finally{working(false)}
  }
  async function perform(){
    working(true);warn('');report('')
    try{
      if(!preview){
        const current=transfer.current=new BackupTransfer(p=>report(p.label+' · '+p.percent+'%'))
        show(await current.inspect(file,password,''))
        setPassword('')
      }else{
        const restored=await transfer.current!.restore('RESTORE')
        release()
        savePreferences(restored.preferences)
        finish('restored')
      }
    }catch(e){
      release();show(undefined)
      warn(e instanceof Error?e.message:'Unable to read this file.')
    }finally{working(false)}
  }
  const label=<><FolderOpen/>{file?.name||'Choose a .lumen file'}</>
  return <>
    <p>Choose a .lumen file to preview your accounts and activity before restoring.</p>
    {!preview&&(isTauri()
      ? <button className="setupFile" disabled={busy} onClick={()=>select(chooseBackup)}>{label}</button>
      : <label className="setupFile">{label}
          <input type="file" accept=".lumen" disabled={busy} onChange={e=>{
            const selected=e.target.files?.[0]
            e.target.value=''
            if(selected)void select(async()=>selected)
          }}/>
        </label>)}
    {locked&&!preview&&<label>Password<input type="password" autoComplete="off" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>}
    {error&&<p role="alert">{error}</p>}
    {preview&&<p>{file?.name} · {preview.accounts} accounts · {preview.transactions} transactions · {preview.goals} goals. Restoring replaces this ledger and saves an unencrypted recovery copy on this device.</p>}
    <button className="setupPrimary" disabled={!file||busy} onClick={perform}>{busy?progress||'Working…':preview?'Restore and open':'Preview backup'} <Check/></button>
  </>
}
