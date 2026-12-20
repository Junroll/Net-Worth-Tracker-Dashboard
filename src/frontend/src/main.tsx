import { invoke, isTauri } from '@tauri-apps/api/core'
import "./core/model"
import './styles/style.css'
import './styles/round.css'
import './styles/buckets.css'
import './styles/goals.css'
import './styles/constellations.css'
import './ui/switches'
import { start } from './ui/api'

void start().then(() => {
  if (isTauri() && document.querySelector('aside .logo') && document.querySelector('#app .hero')) {
    void invoke('dashboard_ready')
  }
})
