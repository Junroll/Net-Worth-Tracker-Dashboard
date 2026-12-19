import { esc, A, db, titles, TODAY, fmt } from "../core/model.js"
const modal = document.querySelector("dialog")
import { icon, paint } from "./app.js"
import { options } from "./views.js"

const institutionField=(v='')=>searchField('Institution (optional)','bank',v,'Search or enter a name',50)
function searchField(label,name,v,hint,max){
 return `<div class="lookup"><label>${label}<input class="suggest" name="${name}" value="${esc(v)}" placeholder="${hint}" maxlength="${max}" ${name==='symbol'?'required':''} autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${name}-choices"></label><div class="choices" id="${name}-choices" role="listbox" hidden></div></div>`
}
function suggestions(el,all=false){
 const bank=el.name==='bank',query=all?'':el.value.trim().toLowerCase()
 const names=bank?[...new Set(['Fidelity Investments','Chase','Charles Schwab','Ally Bank','Coinbase','Vanguard','Capital One',...A.map(a=>a.bank).filter(Boolean)])]:Object.keys(db.quotes)
 const menu=el.closest('.lookup').lastElementChild
 const matches=names.filter(n=>(n+' '+(bank?'':titles[n]||'')).toLowerCase().includes(query))
 menu.innerHTML=matches.map((n,i)=>`<div role="option" id="${el.name}-opt-${i}" data-value="${esc(n)}" aria-selected="false">${esc(n)}${!bank&&titles[n]?'<small>'+esc(titles[n])+'</small>':''}</div>`).join('')
 menu.hidden=!matches.length
 el.removeAttribute('aria-activedescendant')
 el.setAttribute('aria-expanded',String(!menu.hidden))
 menu.classList.toggle('above',el.getBoundingClientRect().bottom>innerHeight-250)
}
function dismiss(el){
 el.closest('.lookup').lastElementChild.hidden=true
 el.setAttribute('aria-expanded','false')
 el.removeAttribute('aria-activedescendant')
}
function accept(el,opt){
 el.value=opt.dataset.value
 el.dispatchEvent(new Event('input',{bubbles:true}))
 dismiss(el)
}
modal.addEventListener('input',e=>{if(e.target.matches('.suggest'))suggestions(e.target)})
modal.addEventListener('focusin',e=>{if(e.target.matches('.suggest'))suggestions(e.target,true)})
modal.addEventListener('focusout',e=>{if(e.target.matches('.suggest'))dismiss(e.target)})
modal.addEventListener('mousedown',e=>{if(e.target.closest('.choices'))e.preventDefault()})
modal.addEventListener('click',e=>{
 const opt=e.target.closest('.choices [role=option]')
 if(opt)accept(opt.closest('.lookup').querySelector('input'),opt)
 if(e.target.matches('.suggest'))suggestions(e.target,true)
})
modal.addEventListener('keydown',e=>{
 const el=e.target
 if(!el.matches('.suggest'))return
 const menu=el.closest('.lookup').lastElementChild
 if(e.key==='Escape'&&!menu.hidden){e.preventDefault();dismiss(el);return}
 if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return
 const active=menu.querySelector('[aria-selected=true]')
 if(e.key==='Enter'){
  if(!menu.hidden&&active){e.preventDefault();accept(el,active)}
  return
 }
 e.preventDefault()
 if(menu.hidden)suggestions(el,true)
 const next=e.key==='ArrowDown'?active?.nextElementSibling||menu.firstElementChild:active?.previousElementSibling||menu.lastElementChild
 if(!next)return
 active?.setAttribute('aria-selected','false')
 next.setAttribute('aria-selected','true')
 el.setAttribute('aria-activedescendant',next.id)
 next.scrollIntoView({block:'nearest'})
})

function dateField(label='Date',v=TODAY,future=false){
 return `<div class="dateControl"><label for="dateTrigger">${label}</label><input name="date" type="hidden" value="${v}" data-future="${future}"><button type="button" id="dateTrigger" aria-expanded="false" aria-controls="monthPane" onclick="toggleCalendar(this)"><span>${fmt(v)}</span>${icon('calendar-days')}</button><div id="monthPane" hidden></div></div>`
}
function syncCalendar(input){input.nextElementSibling.querySelector('span').textContent=fmt(input.value)}
function closeCalendar(pane){
 pane.hidden=true
 pane.previousElementSibling.setAttribute('aria-expanded','false')
}
function toggleCalendar(btn){
 const pane=btn.nextElementSibling
 if(!pane.hidden)return closeCalendar(pane)
 pane.hidden=false
 btn.setAttribute('aria-expanded','true')
 const [y,m]=btn.previousElementSibling.value.split('-').map(Number)
 calendarMonth(pane,y,m-1)
 pane.scrollIntoView({block:'nearest'})
}
function calendarMonth(pane,y,m,range=null){
 const input=range||pane.previousElementSibling.previousElementSibling
 const future=input.dataset?.future==='true'
 const iso=d=>new Date(Date.UTC(y,m,d)).toISOString().slice(0,10)
 const allowed=s=>future?s>=TODAY:s<=TODAY
 const first=iso(1),count=new Date(Date.UTC(y,m+1,0)).getUTCDate()
 const months=Array.from({length:12},(_,i)=>new Date(Date.UTC(2000,i,1)).toLocaleString('en-US',{month:'long',timeZone:'UTC'}))
 const current=+TODAY.slice(0,4),start=future?current:1900,end=future?current+100:current
 const years=Array.from({length:end-start+1},(_,i)=>[end-i,end-i])
 const navBtn=(step,label,off)=>`<button type="button" aria-label="${label} month" data-step="${step}" ${off?'disabled':''}>${icon(step<0?'chevron-left':'chevron-right')}</button>`
 pane.innerHTML=`<div class="monthNav">${navBtn(-1,'Previous',!allowed(iso(0))||y===start&&m===0)}
 <select aria-label="Month">${options(months.map((n,i)=>[i,n]),m)}</select><select aria-label="Year">${options(years,y)}</select>
 ${navBtn(1,'Next',!allowed(iso(count+1))||y===end&&m===11)}</div>
 <div class="dayGrid">${['Su','Mo','Tu','We','Th','Fr','Sa'].map(d=>'<small>'+d+'</small>').join('')}
 ${Array.from({length:count},(_,i)=>{
 const date=iso(i+1)
 return `<button type="button" ${i===0?'style="grid-column:'+(new Date(first).getUTCDay()+1)+'"':''} data-date="${date}" aria-label="${fmt(date)}" aria-pressed="${date===input.value}" ${date===TODAY?'aria-current="date"':''} ${allowed(date)?'':'disabled'}>${i+1}</button>`
 }).join('')}</div><div class="monthFoot" ${range?'hidden':''}><button type="button" data-date="${TODAY}">Today</button><button type="button" data-close>Cancel</button></div>`
 paint()
 const [month,year]=pane.querySelectorAll('select')
 const limit=+TODAY.slice(5,7)-1
 for(const o of month.options)o.disabled=y===current&&(future?+o.value<limit:+o.value>limit)
 pane.onchange=e=>{
  let next=+month.value
  if(+year.value===current)next=future?Math.max(next,limit):Math.min(next,limit)
  calendarMonth(pane,+year.value,next,range)
  pane.querySelectorAll('select')[e.target===year?1:0].focus()
 }
 pane.onclick=e=>{
  const b=e.target.closest('button')
  if(!b||b.disabled)return
  if(b.dataset.step){
   const d=new Date(Date.UTC(y,m+Number(b.dataset.step),1))
   calendarMonth(pane,d.getUTCFullYear(),d.getUTCMonth(),range)
   pane.querySelector('[data-step="'+b.dataset.step+'"]').focus()
   return
  }
  if(b.dataset.date&&allowed(b.dataset.date)){
   if(range)return range.choose(b.dataset.date)
   input.value=b.dataset.date;syncCalendar(input)
   input.dispatchEvent(new Event('input',{bubbles:true}))
  }
  if(range)return
  closeCalendar(pane);pane.previousElementSibling.focus()
 }
}
modal.addEventListener('keydown',e=>{
 const pane=modal.querySelector('#monthPane:not([hidden])')
 if(e.key==='Escape'&&pane){e.preventDefault();closeCalendar(pane);pane.previousElementSibling.focus()}
})
modal.addEventListener('click',e=>{
 const pane=modal.querySelector('#monthPane:not([hidden])')
 if(pane&&!e.composedPath().includes(pane.parentElement))closeCalendar(pane)
})

export { dateField, syncCalendar, searchField, institutionField, calendarMonth, toggleCalendar }
