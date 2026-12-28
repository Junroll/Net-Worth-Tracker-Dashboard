import { desktop, productName } from './edition'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { version } from '../package.json'
import "./core/model"
import './styles/style.css'
import './styles/round.css'
import './styles/buckets.css'
import './styles/goals.css'
import './styles/constellations.css'
import './styles/tasks.css'
import { needsSetup, rememberSetup } from './core/setup'
import { monitorBackups } from './ui/Automatic'
import { startTour } from './ui/Tour'
import { runSetup } from './ui/Onboarding'
import { create, setupQuickMenu } from './ui/forms'
import './ui/switches'
import { start } from './ui/api'

import { display } from './core/preferences'
import { applyMotion, render } from './ui/app'

async function launch() {
  const screen = document.getElementById('launchScreen')
  if (display.privateStart) {
    const cover = document.createElement('div')
    cover.id = 'startupCover'
    cover.innerHTML = '<h1>' + productName + '</h1><p>Your balances are hidden.</p><button class="primary">Reveal dashboard</button>'
    document.body.append(cover)
    const reveal = cover.querySelector('button')!
    if (screen) screen.style.display = 'none'
    reveal.focus()
    await new Promise<void>(resolve => reveal.onclick = () => resolve())
    cover.remove()
    if (screen) screen.style.display = 'grid'
  }
  if (!location.hash && display.landing !== 'Overview')
    history.replaceState(null, '', '#' + display.landing)
  setupQuickMenu()
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', applyMotion)
  performance.mark('ledger-request')
  try {
    let afterSetup: (() => void) | undefined
    await start(isTauri(), async data => {
      if (!needsSetup(data)) {
        rememberSetup()
        return
      }
      screen?.remove()
      history.replaceState(null, '', '#Overview')
      const choice = await runSetup()
      rememberSetup()
      if (choice === 'restored') {
        // Reload the new ledger and its privacy settings before rendering any balances.
        location.replace(location.pathname + location.search)
        return false as const
      }
      if (choice === 'tour') afterSetup = startTour
      else if (choice) afterSetup = () => create()
    })
    afterSetup?.()
  } finally {
    screen?.remove()
  }
  performance.measure('ledger-to-view', 'ledger-request')
  window.addEventListener('lumen-rates', () => {
    if (!document.querySelector('dialog[open]')) render()
  })
  if (isTauri() && document.querySelector('aside .logo') && document.querySelector('#app .hero, #app .setupEmpty')) {
    requestAnimationFrame(() => {
      const frame = performance.measure('ledger-to-frame', 'ledger-request')
      void invoke('dashboard_ready', { version, identifier: desktop?.identifier, viewMs: frame.duration })
    })
  }
}
if (isTauri()) monitorBackups()
void launch()

// Let focused pickers consume Escape before asking the active dialog to close.
function openPanel() {
  const focused = document.activeElement?.closest<HTMLDialogElement>('dialog[open]')
  if (focused) return focused
  const panels = document.querySelectorAll<HTMLDialogElement>('dialog[open]')
  return panels[panels.length - 1]
}
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  const panel = openPanel()
  if (!panel) return
  event.preventDefault()
  if (event.repeat) return
  const menu = CSS.supports('selector(:popover-open)') && panel.querySelector<HTMLElement>(':popover-open')
  if (menu) return menu.hidePopover()
  if (panel.dispatchEvent(new Event('cancel', {cancelable:true}))) panel.close()
})
if (isTauri() && /Mac/.test(navigator.platform)) {
  window.addEventListener('lumen-escape', () => {
    const target = document.activeElement || document
    target.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
  })
  const sync = () => void invoke('panel_open',{open:!!openPanel()})
  new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['open'],subtree:true})
  sync()
}
