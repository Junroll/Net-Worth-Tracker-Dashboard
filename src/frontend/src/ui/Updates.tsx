import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useState, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { updateStore, type Release } from '../core/updates'
import { usePlannerStatus } from './plannerStore'

const updates = updateStore(
  () => invoke<Release | null>('check_update'),
  version => invoke<void>('install_update', { version })
)
export const useUpdates = () => useSyncExternalStore(updates.subscribe, updates.snapshot)
function review() {
  document.getElementById('notifications')?.hidePopover()
  document.querySelector<HTMLDialogElement>('#reviewUpdate')?.showModal()
}

export function UpdateSettings() {
  const { release, message, busy, disabled } = useUpdates()
  if (!isTauri()) return null
  return <div className="prefRow updateRow">
    <span>Software updates<small role="status">{busy === 'checking' ? 'Checking…' :
      message || (release ? 'Version ' + release.version + ' is available.' : 'Checks automatically each day.')}</small></span>
    <button type="button" className="storageButton" disabled={!!busy || disabled}
      onClick={release ? review : updates.check}>{release ? 'View update' : 'Check for updates'}</button>
  </div>
}

// The header is remounted on every navigation. Keep one clock for this webview.
let monitoring = false
function monitor() {
  if (monitoring || !isTauri()) return
  monitoring = true
  void updates.check()
  window.setInterval(() => {
    if (!document.querySelector('#reviewUpdate[open]')) void updates.check()
  }, 86400000)
}

export function UpdateNotice() {
  const { release, busy, message } = useUpdates()
  const planner = usePlannerStatus()
  const dialog = useRef<HTMLDialogElement>(null)
  const [dirty, setDirty] = useState(false)
  const installing = busy === 'installing'
  useEffect(monitor, [])
  if (!release) return null
  return <>
    <button className="line updateNotice" disabled={!!busy} onClick={review}>
      <span>Lumen {release.version} available<small>View release notes and update</small></span>
    </button>
    {createPortal(<dialog ref={dialog} onToggle={() => setDirty(!!document.querySelector(".prefActions.pending"))} className="prefDialog updateDialog" id="reviewUpdate"
      aria-labelledby="updateTitle" onCancel={event => { if (installing) event.preventDefault() }}>
      <h2 id="updateTitle">Lumen {release.version}</h2>
      <div className="updateNotes">{release.notes || 'A new version of Lumen is ready.'}</div>
      <p role="status">{installing ? 'Downloading and verifying the update…' : dirty ? 'Save or discard your settings before updating.' : planner ||
        message || 'Save your work before restarting. Your ledger and preferences stay on this device.'}</p>
      <div className="updateActions">
        <button disabled={installing} onClick={() => dialog.current?.close()}>Later</button>
        <button className="primary" disabled={!!busy || !!planner || dirty} onClick={() => {
          if (document.querySelector('.prefActions.pending')) {
            dialog.current?.close()
            document.querySelector<HTMLElement>('.prefActions.pending button')?.focus()
            return
          }
          void updates.install()
        }}>{installing ? 'Updating…' : 'Update and restart'}</button>
      </div>
    </dialog>, document.body)}
  </>
}
