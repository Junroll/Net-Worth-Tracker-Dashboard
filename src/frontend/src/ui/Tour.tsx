import {createRoot} from 'react-dom/client'
import {useLayoutEffect, useRef} from 'react'
import {ArrowLeft,ArrowRight,Check,X} from 'lucide-react'
import {nav} from './app'
import '../styles/tour.css'

const stops = [
  {page:0,title:'Overview',text:'Start here for your net worth. As you add accounts, use the chart ranges to see how your balances change over time.'},
  {page:1,title:'Accounts',text:'Add cash, investments, assets and debts here. Open an account to review its balance and record a transaction.'},
  {page:2,title:'Investments',text:'Compare your holdings with what you paid. Switch to Crypto for digital assets, or select a ticker to see its price history and your trades.'},
  {page:8,title:'Income',text:'Record a paycheck or other income, then compare earnings by source or type. Opening Income reveals the calendar icon for Schedules.',mobile:'Tap Income in the bottom bar to record earnings and compare sources. Schedules appears beside it.'},
  {page:9,title:'Schedules',text:'Set up recurring income and review upcoming deposits. Open a schedule and choose “Link past transactions” to include earlier payments without recording them twice.'},
  {page:3,title:'Activity',text:'Review payments, deposits and transfers across accounts. Use filters to narrow the list and open a transaction to see its details.',mobile:'Open More → Activity to find payments, deposits and transfers across accounts. Tap a transaction to see its details.'},
  {page:4,title:'Goals',text:'Set a target and track progress manually or link an account. Opening Goals reveals the connected stars icon for Constellations.',mobile:'Open More → Goals to set a target and track progress manually or link an account.'},
  {page:5,title:'Constellations',text:'Connect milestones into a pathway. For example, saving a down payment can lead to buying a home. Find Constellations beside Goals in the sidebar.',mobile:'Open More → Constellations beneath Goals to connect milestones into a pathway, like saving a down payment before buying a home.'},
  {page:6,title:'Tasks',text:'Schedule reminders and payments here. Open Repeating to review ongoing tasks.',mobile:'Open More → Tasks for reminders and repeating payments. Use Repeating to review ongoing tasks.'},
  {page:10,title:'North Star',text:'Plan a monthly budget. Link an income schedule or enter income manually, then allocate fixed amounts or percentages. Track spending by entering it yourself.',mobile:'Open More → North Star to plan a monthly budget. Link a schedule or enter income, allocate amounts or percentages, and enter spending manually.'},
  {page:0,target:'quick',title:'Quick add',text:'Click the + at the bottom of the sidebar to record a transaction or create an account, goal, task or income schedule.',mobile:'Tap the + beside the bell or choose Quick add in More to record a transaction or create an account, goal, task or income schedule.'},
  {page:7,target:'profile',title:'Settings',text:'Open your profile in the upper right and choose Settings to change your display currency, default landing page and other preferences. You can replay this tour under About.'},
]
export const tourLength=stops.length
let index=-1
let showing=-1
const host=document.createElement('div')
host.id='tabTour'
host.popover='manual'
document.body.append(host)
const root=createRoot(host)
const profile=()=>document.querySelector<HTMLElement>('#localProfile')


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
      const target=document.querySelector<HTMLElement>(stop.target==='quick'?(small?'.phoneAdd':'aside > .plus'):stop.target==='profile'?'.profileButton':
        small&&[3,4,5,6,10].includes(stop.page)?'.mobileMore':'[data-tab="'+stop.page+'"]')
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
      const tab=e.target.closest<HTMLElement>('[data-tab]')?.dataset.tab
      if(tab && stops[n+1]?.page===Number(tab) && stops[n+1].page!==stop.page){
        index=n+1
        return
      }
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
    <p id="tourText">{stop.mobile?<><span className="tourDesktop">{stop.text}</span><span className="tourPhone">{stop.mobile}</span></>:stop.text}
      {stop.target==='quick'&&<span className="tourKeys">Open Quick add with <kbd>⌘ K</kbd> on Mac or <kbd>Ctrl + K</kbd> on Windows and Linux.</span>}
    </p>
    <div className="tourBottom">
      {n?<button onClick={()=>visit(n-1)}><ArrowLeft/> Back</button>:<button onClick={close}>Skip tour</button>}
      <button className="primary" ref={next} onClick={()=>visit(n+1)}>{last?'Finish tour':'Next'}{last?<Check/>:<ArrowRight/>}</button>
    </div>
  </div>
}
