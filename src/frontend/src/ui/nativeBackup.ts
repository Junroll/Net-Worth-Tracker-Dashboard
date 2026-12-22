import { invoke } from '@tauri-apps/api/core'
import type { BackupFile } from '../core/backup'

export async function chooseBackup(): Promise<BackupFile | null> {
  const selected = await invoke<{id:number,name:string,size:number}|null>('choose_backup')
  if (!selected) return null
  const { id, name, size } = selected
  return {
    name, size,
    close: () => { void invoke('close_backup', {id}).catch(()=>{}) },
    slice(start, end) {
      return { arrayBuffer: () => invoke<ArrayBuffer>('read_backup',
        {id, offset:start, length:Math.min(end,size)-start}) }
    },
  }
}
