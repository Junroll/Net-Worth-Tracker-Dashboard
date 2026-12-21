import { invoke, isTauri } from '@tauri-apps/api/core'
import { version } from '../package.json'
import "./core/model"
import './styles/style.css'
import './styles/round.css'
import './styles/buckets.css'
import './styles/goals.css'
import './styles/constellations.css'
import './styles/tasks.css'
import { setupQuickMenu } from './ui/forms'
import './ui/switches'
import { start } from './ui/api'

import { display } from './core/preferences'
import { applyMotion, render } from './ui/app'

async function launch() {
  if (display.privateStart) {
    const cover = document.createElement('div')
    cover.id = 'startupCover'
    cover.innerHTML = '<h1>Lumen</h1><p>Your balances are hidden.</p><button class="primary">Reveal dashboard</button>'
    document.body.append(cover)
    const reveal = cover.querySelector('button')!
    reveal.focus()
    await new Promise<void>(resolve => reveal.onclick = () => resolve())
    cover.remove()
  }
  if (!location.hash && display.landing !== 'Overview')
    history.replaceState(null, '', '#' + display.landing)
  setupQuickMenu()
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', applyMotion)
  await start()
  window.addEventListener('lumen-rates', () => {
    if (!document.querySelector('dialog[open]')) render()
  })
  if (isTauri() && document.querySelector('aside .logo') && document.querySelector('#app .hero')) {
    void invoke('dashboard_ready', { version })
  }
}
void launch()
