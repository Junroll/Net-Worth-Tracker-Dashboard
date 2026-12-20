import { invoke, isTauri } from '@tauri-apps/api/core'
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

setupQuickMenu()
void start().then(() => {
  if (isTauri() && document.querySelector('aside .logo') && document.querySelector('#app .hero')) {
    void invoke('dashboard_ready')
  }
})
