import { isTauri } from '@tauri-apps/api/core'
import { localRequest } from '../core/transport'
import { type BackupFile, backupReader, backupWriter, decode, encode } from '../core/backup'
import { display, validPreferences } from '../core/preferences'

export type Progress = {label:string,percent:number}
type Report = (progress:Progress)=>void
async function call(step:string,token='',options={}) {
  const response=await localRequest('/api/dashboard/storage',{action:'transfer',step,token,...options})
  const data=await response.json()
  if(!response.ok)throw Error(data.detail || 'Backup operation failed.')
  return data
}
const pause=()=>new Promise(resolve=>setTimeout(resolve,160))

export class BackupTransfer {
  token=''
  cancelled=false
  report:Report
  constructor(report:Report){this.report=report}
  check(){
    if(this.cancelled)throw Error('Cancelled.')
  }
  cancel(){
    this.cancelled=true
    if(this.token)void call('interrupt',this.token).catch(()=>{})
  }
  async dispose(){
    const token=this.token
    this.token=''
    if(token)await call('cancel',token).catch(()=>{})
  }
  async wait(){
    for(;;){
      const state=await call('status',this.token)
      if(state.phase==='done')return state
      if(state.phase==='error')throw Error(state.error)
      if(state.phase!=='working'){
        this.check()
        return state
      }
      if(this.cancelled)await call('interrupt',this.token)
      this.report({percent:state.percent,label:this.cancelled?'Cancelling…':state.label})
      await pause()
    }
  }
  async save(complete:boolean,password:string){
    this.report({label:'Preparing export',percent:0})
    this.token=(await call('export','',{complete,preferences:display})).token
    const seal=await backupWriter(password)
    const {size}=await this.wait()
    let root:FileSystemDirectoryHandle|undefined
    let sink:FileSystemWritableFileStream|undefined
    let handle:FileSystemFileHandle|undefined
    let written=0
    const temp='export-'+this.token
    try {
      if(!isTauri()){
        // Spool to browser-managed disk rather than retaining an array of frames.
        root=await navigator.storage.getDirectory()
        handle=await root.getFileHandle(temp,{create:true})
        sink=await handle.createWritable()
      }
      for(let offset=0;offset<size;){
        this.check()
        const bytes=decode((await call('read',this.token,{offset})).file)
        if(!bytes.length)throw Error('Incomplete export.')
        offset+=bytes.length
        const last=offset===size
        const data=await seal(bytes,last)
        this.check()
        this.report({label:password?'Encrypting and saving':'Saving backup',percent:80+Math.floor(offset/size*19)})
        if(sink)await sink.write(data)
        else{
          const res=await localRequest('/api/dashboard/download',{token:this.token,offset:written,file:encode(data),last,suggestion:'Lumen-'+new Date().toISOString().slice(0,19).replaceAll(':','-')+'.lumen'})
          if(!res.ok)throw Error('Could not save the backup. Check disk space and permissions.')
          const reply=await res.json()
          if(reply.cancelled){this.cancelled=true;this.check()}
          written+=data.length
          if(last)return 'Saved '+reply.name+'.'
        }
      }
      await sink!.close()
      sink=undefined
      this.check()
      const link=document.createElement('a')
      link.href=URL.createObjectURL(await handle!.getFile())
      link.download='Lumen-'+(complete?'complete':'standard')+'-'+new Date().toISOString().slice(0,10)+'.lumen'
      link.click()
      const directory=root!
      setTimeout(()=>{URL.revokeObjectURL(link.href);void directory.removeEntry(temp).catch(()=>{})},60000)
      root=undefined
      return 'Backup prepared. Check your downloads.'
    }finally{
      if(sink)await sink.abort().catch(()=>{})
      if(root)await root.removeEntry(temp).catch(()=>{})
    }
  }
  async inspect(file:BackupFile|undefined,password:string,recovery:string){
    this.report({label:'Opening backup',percent:0})
    if(recovery)this.token=(await call('recover','',{recovery})).token
    else{
      if(!file?.size)throw Error('Choose a Lumen backup first.')
      this.token=(await call('upload','',{size:file.size})).token
      let offset=0
      for await(const data of backupReader(file,password)){
        this.check()
        await call('append',this.token,{file:encode(data),offset})
        offset+=data.length
        this.report({label:password?'Unlocking backup':'Reading backup',percent:Math.floor(35*offset/file.size)})
      }
      this.check()
      await call('inspect',this.token)
    }
    const {info}=await this.wait()
    if(!validPreferences(info.preferences))throw Error('This file contains incompatible preferences.')
    return info
  }
  async restore(confirm:string){
    this.report({label:'Preparing restore',percent:0})
    await call('restore',this.token,{preferences:display,confirm})
    return this.wait()
  }
}
