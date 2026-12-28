import { desktop, isLab } from '../edition'
import { UpdateSettings } from "./Updates"
import { rateSources } from './planningRates'
import { SupportButton } from './Support'
import { startTour, cancelPendingTour, tourLength } from './Tour'
import { Storage } from './Storage'
import { currencyName, requiredCodes, rateOn, syncRates } from '../core/fx'
import { TODAY } from '../core/model'
import { currencyText } from '../core/preferences'
import { useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import { choices, pageLabel, display, regionalDate, regionalTime, savePreferences, weekStart } from '../core/preferences'
import { Icon } from './Icon'
import { applyMotion } from './app'
import '../styles/settings.css'

const sections = ['General', 'Currency', 'Appearance', 'Data & Storage', 'Maintenance', 'About', 'Danger Zone']
function JumpBar() {
  const [active, setActive] = useState(0)
  useEffect(() => {
    function follow() {
      const blocks = [...document.querySelectorAll<HTMLElement>('.settingsPage > section')]
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 3
      setActive(atEnd ? blocks.length - 1 : Math.max(0, blocks.filter(b => b.getBoundingClientRect().top <= innerHeight * .32).length - 1))
    }
    follow()
    window.addEventListener('scroll', follow, { passive: true })
    window.addEventListener('resize', follow)
    return () => {
      window.removeEventListener('scroll', follow)
      window.removeEventListener('resize', follow)
    }
  }, [])
  return <nav className="settingsJump" aria-label="Settings sections">
    {sections.map((name,i) => <button type="button" key={name} aria-current={active === i ? 'location' : undefined}
      onClick={() => {
        const target = document.querySelectorAll<HTMLElement>('.settingsPage > section')[i]
        target.focus({preventScroll:true})
        target.scrollIntoView({behavior:document.body.classList.contains('paused') ? 'instant' : 'smooth'})
      }}>{name}</button>)}
  </nav>
}

function ProfileCard({name, detail, tier}: {name: string, detail: string, tier: string}) {
  return <div className="settingsProfile" role="group" aria-label="Profile">
    <span className="settingsAvatar"><Icon name="user-round" /></span>
    <div className="settingsIdentity">
      <strong>{name}</strong>
      <small>{detail}</small>
    </div>
    <span className="settingsTier"><Icon name="laptop" />{tier}</span>
  </div>
}

export function Settings() {
  const [refreshing, setRefreshing] = useState(false)
  const [rateInfo, setRateInfo] = useState('')
  async function refresh(currency: string, force = false) {
    setRefreshing(true)
    const ok = await syncRates(rateSources(), currency, TODAY, true, force)
    setRateInfo(ok && requiredCodes(rateSources(),currency).every(code => rateOn(code,TODAY)) ? 'Rate check complete' : 'Offline or unavailable · showing cached rates')
    setRefreshing(false)
  }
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
      <select disabled={refreshing} aria-label={label} required value={draft[key]} onChange={e => {
        setFeedback('')
        setDraft({ ...draft, [key]: e.target.value })
      }}>
        {choices[key].map(option => <option key={option} value={option}>{key === 'currency' ? currencyName(option) : key === 'landing' ? pageLabel(option) : option}</option>)}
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
  return <div className="settingsLayout"><JumpBar/><form className="settingsPage" data-dirty={dirty} onSubmit={e => {
    e.preventDefault()
    if (!dirty) return
    try {
      const changedCurrency = draft.currency !== display.currency
      savePreferences(draft)
      if (changedCurrency) void refresh(draft.currency).then(() => window.dispatchEvent(new Event('lumen-rates')))
      applyMotion()
      setDraft(display)
      setFeedback('Changes saved')
    } catch {
      setFeedback('Could not save settings. Check that this device allows local storage and try again.')
    }
  }}>
    <div className="heading"><h1>Settings</h1></div>
    <ProfileCard name="Local User" detail="Preferences for this device" tier={isLab ? 'Lumen Lab' : 'Lumen Local'} />
    <section tabIndex={-1}>
      <div><h2>General</h2><small>System follows your device’s regional preferences.</small></div>
      <div className="prefCard">
        {field('date', 'Date format')}
        {field('number', 'Number format')}
        {field('clock', 'Time format')}
        {field('week', 'First day of week')}
        <div className="prefSample" aria-live="polite">
          <small>Preview</small><strong>{currencyText(1234567.89, draft.currency, undefined, draft)}</strong>
          <span>{regionalDate(sample, draft)} · {regionalTime(sample, draft, 'UTC')}</span>
          <small>Week starts on {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekStart(draft)]}</small>
        </div>
      </div>
    </section>
    <section tabIndex={-1}>
      <div><h2>Currency</h2><small>Applies to reporting totals, historical net worth, goals, milestones and budgets. Account balances stay in their original currency.</small></div>
      <div className="prefCard">
        {field('currency', 'Display currency')}
        <div className="fxDetails">
          <strong>Frankfurter · Daily reference rates</strong>
          <small>Rates are cached on this device. Gaps use the last available rate for up to seven days. Investment quotes use USD. Changing display currency preserves stored amounts.</small>
          {draft.currency !== display.currency ? <small>Save to load rates for {draft.currency}.</small> : <>
            {requiredCodes(rateSources(), display.currency).map(code => {
              const row = rateOn(code, TODAY)
              return <div key={code}><span>1 USD · {code}</span><span>{row ? row.rate + ' · ' + regionalDate(new Date(row.date)) : 'Unavailable'}</span></div>
            })}
            {requiredCodes(rateSources(), display.currency).length > 0 ?
              <button type="button" disabled={refreshing} className="sub" onClick={() => refresh(display.currency, true).then(() => window.dispatchEvent(new Event('lumen-rates')))}>
                <Icon name="rotate-ccw"/>{refreshing ? 'Checking…' : 'Refresh rates'}
              </button> : <small>No conversion needed.</small>}
            <small role="status">{rateInfo}</small>
          </>}
        </div>
      </div>
    </section>
    <section tabIndex={-1}>
      <div><h2>Appearance &amp; accessibility</h2></div>
      <div className="prefCard">
        {field('landing', 'Default landing page')}
        {toggle('reduce','Reduce animations','Limit motion across Lumen. System motion restrictions always apply.')}
        {toggle('privateStart','Hide balances on startup','Show a privacy screen until you choose to reveal your dashboard.')}
      </div>
    </section>
    <Storage dirty={dirty}>
    <section tabIndex={-1} id="aboutLumen"><div><h2>About</h2></div>
      <div className="prefCard">{desktop?.lab ? <>
        <div className="prefRow"><span>Lumen <b style={{color:'#19dcc9'}}>Lab</b>
          <small>Development build · {desktop.run ? 'Build #' + desktop.run : 'Local build'}</small></span>
          <span>v{version}-dev</span></div>
        <div className="prefRow"><span title={desktop.commit}>Commit {desktop.commit.slice(0, 12)}
          <small>Built {new Date(desktop.built).toLocaleString()}</small></span></div>
        <div className="prefRow"><span>Software updates<small>Development builds are updated manually through GitHub Actions.</small></span></div>
      </> : <div className="prefRow"><span>Lumen Local<small>Your ledger is stored on this device.</small></span>
        <span>v{version}</span></div>}
        <UpdateSettings/>
        <div className="prefRow"><span>Guided tour<small>Explore Lumen in {tourLength} steps.</small></span>
          <button type="button" className="storageButton" onClick={startTour}><Icon name="book-open" />Take a tour</button>
        </div>
        <div className="prefRow supportAbout"><span>Independent development<small>Help keep Lumen Local free.</small></span><SupportButton where="about"/></div>
      </div>
    </section>
    </Storage>
    <div className={dirty ? 'prefActions pending' : 'prefActions'}>
      <span role="status">{feedback || (dirty ? 'Unsaved changes' : '')}</span>
      {dirty && <><button type="button" onClick={() => { setDraft(display); setFeedback('') }}>Discard changes</button>
        <button className="primary" type="submit"><Icon name="save"/>Save changes</button></>}
    </div>
    <dialog ref={confirm} onCancel={cancelPendingTour} aria-labelledby="discardHeading" className="prefDialog">
      <h2 id="discardHeading">Discard unsaved changes?</h2>
      <p>Your saved preferences will stay the same.</p>
      <button type="button" onClick={() => { cancelPendingTour(); confirm.current?.close() }}>Keep editing</button>
      <button type="button" className="primary" onClick={() => {
        confirm.current?.close()
        setDraft(display)
        location.hash = destination.current
      }}>Discard and leave</button>
    </dialog>
  </form></div>
}
