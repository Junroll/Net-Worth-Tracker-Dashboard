import { useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import { choices, display, moneyUSD, regionalDate, regionalTime, savePreferences, weekStart } from '../core/preferences'
import { Icon } from './Icon'
import { applyMotion } from './app'
import '../styles/settings.css'

export function Settings() {
  const [draft, setDraft] = useState(display)
  const [feedback, setFeedback] = useState('')
  const confirm = useRef<HTMLDialogElement>(null)
  const destination = useRef('')
  const dirty = (Object.keys(draft) as (keyof typeof draft)[]).some(k => draft[k] !== display[k])
  useEffect(() => {
    if (!dirty) return
    function preventClose(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    function ask(event: CustomEvent<string>) {
      destination.current = event.detail
      confirm.current?.showModal()
    }
    window.addEventListener('beforeunload', preventClose)
    window.addEventListener('settings-leave', ask as EventListener)
    return () => {
      window.removeEventListener('beforeunload', preventClose)
      window.removeEventListener('settings-leave', ask as EventListener)
    }
  }, [dirty])

  function field(key: keyof typeof choices, label: string) {
    return <label className="prefRow"><span>{label}</span>
      <select aria-label={label} required value={draft[key]} onChange={e => {
        setFeedback('')
        setDraft({ ...draft, [key]: e.target.value })
      }}>
        {choices[key].map(option => <option key={option}>{option}</option>)}
      </select></label>
  }
  function toggle(key: 'reduce' | 'privateStart', label: string, hint: string) {
    return <label className="prefRow"><span>{label}<small>{hint}</small></span>
      <input type="checkbox" role="switch" checked={draft[key]} onChange={e => {
        setFeedback('')
        setDraft({ ...draft, [key]: e.target.checked })
      }}/></label>
  }
  const sample = new Date('2026-12-20T17:30:00Z')
  return <form className="settingsPage" data-dirty={dirty} onSubmit={e => {
    e.preventDefault()
    if (!dirty) return
    try {
      savePreferences(draft)
      applyMotion()
      setDraft(display)
      setFeedback('Changes saved')
    } catch {
      setFeedback('Could not save settings. Check that this device allows local storage and try again.')
    }
  }}>
    <div className="heading"><h1>Settings</h1><small>Local User · Preferences for this device</small></div>
    <section>
      <div><h2>General</h2><small>System follows your device’s regional preferences.</small></div>
      <div className="prefCard">
        {field('date', 'Date format')}
        {field('number', 'Number format')}
        {field('clock', 'Time format')}
        {field('week', 'First day of week')}
        <div className="prefSample" aria-live="polite">
          <small>Preview</small><strong>{moneyUSD(1234567.89, 2, draft)}</strong>
          <span>{regionalDate(sample, draft)} · {regionalTime(sample, draft, 'UTC')}</span>
          <small>Week starts on {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekStart(draft)]}</small>
        </div>
      </div>
    </section>
    <section>
      <div><h2>Appearance &amp; accessibility</h2></div>
      <div className="prefCard">
        {field('landing', 'Default landing page')}
        {toggle('reduce','Reduce animations','Limit motion across Lumen. System motion restrictions always apply.')}
        {toggle('privateStart','Hide balances on startup','Show a privacy screen until you choose to reveal your dashboard.')}
      </div>
    </section>
    <section id="aboutLumen"><div><h2>About</h2></div>
      <div className="prefCard"><div className="prefRow"><span>Lumen Local<small>Your ledger is stored on this device.</small></span>
        <span>v{version}</span></div></div>
    </section>
    <div className={dirty ? 'prefActions pending' : 'prefActions'}>
      <span role="status">{feedback || (dirty ? 'Unsaved changes' : '')}</span>
      {dirty && <><button type="button" onClick={() => { setDraft(display); setFeedback('') }}>Discard changes</button>
        <button className="primary" type="submit"><Icon name="save"/>Save changes</button></>}
    </div>
    <dialog ref={confirm} aria-labelledby="discardHeading" className="prefDialog">
      <h2 id="discardHeading">Discard unsaved changes?</h2>
      <p>Your saved preferences will stay the same.</p>
      <button type="button" onClick={() => confirm.current?.close()}>Keep editing</button>
      <button type="button" className="primary" onClick={() => {
        confirm.current?.close()
        setDraft(display)
        location.hash = destination.current
      }}>Discard and leave</button>
    </dialog>
  </form>
}
