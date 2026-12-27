import {createRoot} from 'react-dom/client'
import {useLayoutEffect, useRef} from 'react'
import {ArrowLeft,ArrowRight,Check,X} from 'lucide-react'
import {nav} from './app'
import '../styles/tour.css'

const stops = [
  {page:0,title:'Overview',text:'Start here for your net worth. As you add accounts, use the chart ranges to see how your balances change over time.'},
  {page:1,title:'Accounts',text:'Add cash, investments, assets and debts here. Open an account to review its balance and record a transaction.'},
  {page:2,title:'Investments',text:'Compare your holdings with what you paid. Select a ticker for its price history and your trades.'},
  {page:3,title:'Activity',text:'Review transactions across accounts. Use Income to compare sources and open Schedules for upcoming deposits.',mobile:'Open More → Activity to find payments, deposits and transfers across accounts. Tap Income in the bottom bar to reveal Schedules.'},
  {page:4,title:'Goals',text:'Set a target and track progress manually or link an account. Opening Goals also reveals the connected stars icon for Constellations.',mobile:'Open More → Goals to set a target and track progress manually or link an account.'},
  {page:5,title:'Constellations',text:'Build a pathway from smaller milestones. For example, connect saving a down payment to buying a home. To return, open Goals first.',mobile:'Find Constellations beneath Goals in More to connect your milestones.'},
  {page:6,title:'Tasks',text:'Schedule reminders and payments here. Open Repeating to review ongoing tasks.',mobile:'Open More → Tasks for reminders and repeating payments. Use Repeating to review ongoing tasks.'},
  {page:6,title:'Quick add',text:'Click the + at the bottom of the sidebar to record a transaction or add an account, holding, asset, liability, goal, task or income schedule.',mobile:'Tap the + next to the bell to record a transaction or add an account, holding, asset, liability, goal, task or income schedule.'},
  {page:7,title:'Settings',text:'Open your profile in the upper right and choose Settings to change currency, date formats and motion preferences or manage backups.'},
]
let index=-1
let showing=-1
const host=document.createElement('div')
host.id='tabTour'
host.popover='manual'
document.body.append(host)
const root=createRoot(host)
const profile=()=>document.querySelector<HTMLElement>('#localProfile')
const quickAddStep=7

function hide(){
  showing=-1
  host.hidePopover()
  root.render(null)
  document.querySelectorAll('.tourTarget').forEach(el=>el.classList.remove('tourTarget'))
  document.body.classList.remove('tourRunning')
}
function close(){
  index=-1
  hide()
}
function visit(next:number){
  const same=stops[index]?.page===stops[next]?.page
  hide()
  index=next
  if(next===stops.length){
    close()
    nav(0)
  }else if(same)displayTour(stops[next].page)
  else nav(stops[next].page)
}
export function cancelPendingTour(){
  if(index===0 && showing===-1)index=-1
}
export function startTour(){
  profile()?.hidePopover()
  visit(0)
}
export function displayTour(page:number){
  if(index<0)return
  if(stops[index]?.page!==page){close();return}
  hide()
  showing=index
  document.body.classList.add('tourRunning')
  host.showPopover()
  root.render(<Guide key={index} n={index}/>)
}

function Guide({n}:{n:number}){
  const stop=stops[n], last=n===stops.length-1
  const next=useRef<HTMLButtonElement>(null)
  useLayoutEffect(()=>{
    function place(){
      if(showing!==n)return
      const small=matchMedia('(max-width:760px)').matches
      const target=document.querySelector<HTMLElement>(n===quickAddStep?(small?'.phoneAdd':'aside > .plus'):last?'.profileButton':
        small&&[3,4,5,6].includes(stop.page)?'.mobileMore':'[data-tab="'+stop.page+'"]')
      document.querySelectorAll('.tourTarget').forEach(el=>el.classList.remove('tourTarget'))
      target?.classList.add('tourTarget')
      const rect=target?.getBoundingClientRect()
      const y=rect?rect.top+rect.height/2:innerHeight/2
      const top=Math.max(12,Math.min(innerHeight-host.offsetHeight-12,y-host.offsetHeight/2))
      host.dataset.placement=small?'bottom':last?'left':'right'
      host.style.setProperty('--tour-top',top+'px')
      host.style.setProperty('--tour-tip',Math.min(host.offsetHeight-22,Math.max(22,y-top))+'px')
      host.style.setProperty('--tour-right',(innerWidth-(rect?.left||innerWidth)+28)+'px')
    }
    function key(e:KeyboardEvent){
      if(e.key==='Escape'){e.preventDefault();close()}
    }
    function outside(e:Event){
      if(!(e.target instanceof Element)||host.contains(e.target))return
      if(n===4&&e.target.closest('[data-tab="5"]')){index=5;return}
      close()
    }
    place()
    next.current?.focus({preventScroll:true})
    window.addEventListener('resize',place)
    document.addEventListener('keydown',key,true)
    document.addEventListener('click',outside,true)
    return ()=>{
      window.removeEventListener('resize',place)
      document.removeEventListener('keydown',key,true)
      document.removeEventListener('click',outside,true)
    }
  },[n])
  return <div role="dialog" aria-labelledby="tourHeading" aria-describedby="tourText">
    <div className="tourTop"><span>Lumen tour · {n+1} of {stops.length}</span><button aria-label="End tour" onClick={close}><X/></button></div>
    <h2 id="tourHeading">{stop.title}</h2>
    <p id="tourText">{stop.mobile?<><span className="tourDesktop">{stop.text}</span><span className="tourPhone">{stop.mobile}</span></>:stop.text}</p>
    <div className="tourBottom">
      {n?<button onClick={()=>visit(n-1)}><ArrowLeft/> Back</button>:<button onClick={close}>Skip tour</button>}
      <button className="primary" ref={next} onClick={()=>visit(n+1)}>{last?'Finish tour':'Next'}{last?<Check/>:<ArrowRight/>}</button>
    </div>
  </div>
}
