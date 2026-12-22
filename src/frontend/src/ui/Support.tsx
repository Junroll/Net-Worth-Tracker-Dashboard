/// <reference types="vite/client" />
import { useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import supportUrl from '../core/support-url.txt?raw'
import {ArrowUpRight,Coffee,Heart,LockKeyhole,X} from "lucide-react"
import {modal,resetExit,dismissDialog} from './app'
import {mountContent} from './render'
import '../styles/support.css'

export function SupportButton({where}:{where:'profile'|'about'|'footer'}){
  function open(){
    document.getElementById('localProfile')?.hidePopover()
    resetExit()
    modal.className='drawer supportPane'
    mountContent(modal,<Support/>)
    modal.showModal()
    modal.scrollTop=0
  }
  return <button type="button" className={'supportLink '+where} onClick={open}>
    {where==='footer'?<Heart/>:<Coffee/>} Support Lumen
  </button>
}

// Only a public, hosted Payment Link belongs here. No Stripe scripts load in Lumen.
const paymentLink = supportUrl.trim()

function Support(){
  const desktop = isTauri()
  const [failed, setFailed] = useState(false)
  const [opening, setOpening] = useState(false)
  async function openCheckout() {
    setOpening(true)
    setFailed(false)
    try { await invoke('open_support_checkout') }
    catch { setFailed(true) }
    finally { setOpening(false) }
  }
  const label=<>Continue to Stripe <ArrowUpRight aria-hidden="true"/></>
  return <div className="supportFlow" role="group" aria-labelledby="supportTitle">
    <div className="supportBar">
      <span><Heart/> Support Lumen</span>
      <button className="squared" aria-label="Close support" onClick={()=>dismissDialog()}><X/></button>
    </div>
    <div className="supportStep">
      <div className="supportArt" aria-hidden="true"><div><Coffee/></div></div>
      <h2 id="supportTitle">Buy me a coffee</h2>
      <p>If Lumen makes managing your money a little easier, a one-time contribution helps me keep building it.</p>
      <div className="supportDetails">
        <p>Contributions start at <strong>$2</strong> to help cover payment processing fees. Thank you for supporting Lumen.</p>
        {desktop
          ? <button type="button" disabled={opening} className="primary supportCta" onClick={openCheckout}>{label}</button>
          : <a className="primary supportCta" href={paymentLink} target="_blank" rel="noopener noreferrer">{label}</a>}
        {failed && <label role="alert">Couldn’t open your browser. Copy this link to continue.
          <input readOnly value={paymentLink} onFocus={e=>e.currentTarget.select()}/>
        </label>}
        <div className="supportStripe"><LockKeyhole aria-hidden="true"/> Secure payments by Stripe</div>
        <small>Choose your amount and pay in {desktop?'your browser':'a new tab'}.</small>
      </div>
      <p className="supportPolicy">Support payments are generally nonrefundable, except where required by law. Discretionary refunds may exclude actual nonrefundable processing fees where permitted.</p>
    </div>
  </div>
}
