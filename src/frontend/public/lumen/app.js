const $=s=>document.querySelector(s), icon=n=>'<i data-lucide="'+n+'"></i>', usd=(v,d=2)=>v.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:d,maximumFractionDigits:d}),pages=['Overview','Accounts','Investments','Activity','Goals','Constellations'],icons=['house','wallet','chart-no-axes-combined','arrow-left-right','target','waypoints'],colors=['#b5a1ff','#79c7ff','#62dfbf','#ffc080'],ranges=['1D','1W','1M','6M','YTD','1Y','5Y','15Y'],days=[1,7,30,183,1,365,1825,5475],sum=a=>a.reduce((x,y)=>x+y,0),paint=()=>lucide.createIcons({nameAttr:'data-lucide'} ),modal=$('dialog')
const logo='<button class="logo" aria-label="Lumen overview" onclick="nav(0)"><svg viewBox="0 0 32 48" fill="none"><defs><linearGradient id="brand" x1="0%" x2="80%" y1="15%" y2="95%"><stop stop-color="#15dfbb"/><stop offset=".52" stop-color="#168cf7"/><stop offset="1" stop-color="#8c3ce7"/></linearGradient></defs><path stroke="url(#brand)" stroke-width="2.7" d="M16 3V25L28.6 15 23 9.5 16 21M21 8L16 2.8 10 9V22L3 15 7 11 M2.5 21V35L13.5 45V35Q13.5 30 9 27ZM3 35L8 30 M29.5 21V35L18.5 45V35Q18.5 30 23 27ZM29 35L24 30"/></svg><span>Lumen</span></button>'
let orbit=[],bubbleHome=false
const targets=[]
let bubble=false,selected=-1,period=2,paused=matchMedia('(prefers-reduced-motion: reduce)').matches,added=[],locked=false
const tones=[colors[0],colors[1],colors[2],'#ffa4bb',colors[3]]
const button=(action,inner,label,cls='')=>`<button class="${cls}" onclick="${action}" aria-label="${label}">${inner}</button>`
const tile=(i,c)=>`<span class="tile" style="--c:${c}">${icon(i)}</span>`
const railLabel=(n,open)=>open?n+' · Market open':n
function badge(n,i){
 const open=i===2&&sessionOpen
 const label=railLabel(n,open)
 return button(`nav(${i})`,icon(icons[i])+`<span>${label}</span>`,label,
  [i===page?'active':'',open?'marketOpen':''].filter(Boolean).join(' '))
}
function shell(){
 const old=$('.stNav')
 const prior=old?.querySelector('.active')?.getAttribute('aria-label')
 $('aside').innerHTML=logo+`<nav>${pages.slice(0,4).map(badge).join('')+(page>=4?'<div class=stNav>'+badge(pages[4],4)+badge(pages[5],5)+'</div>':badge(pages[4],4))}</nav>${button('quick()',icon('plus')+'<span>Quick add</span>','Quick add','plus')}`
 const group=$('.stNav')
 if(group){
   if(!old&&page===4)group.classList.add('expand')
   else if(prior!==pages[page])group.classList.add('slide')
 }
 const switcher=`<div class="modes">${button('mode(false)',icon('chart-spline')+'Portfolio','Portfolio',bubbleHome?'':'active')}${button('mode(true)',icon('orbit')+'Bubbles','Bubbles',bubbleHome?'active':'')}</div>`
 $('header').innerHTML=`<strong><button class="wordmark" onclick="nav(0)">Lumen</button></strong>${pinned?switcher:''}<div class="tools"><button class="bell" popovertarget="notifications" aria-label="Notifications">${icon('bell')}</button><button class="avatar" popovertarget="profile" aria-label="Profile and settings">L</button></div>
 <div id="notifications" popover aria-label="Notifications"><h2>Notifications</h2>${alerts()}</div>
 <div id="profile" popover>
 <div class="person"><div class="avatar">L</div><div>Lumen<small>Local portfolio</small></div></div>
 <div class="label">Dashboard view</div>
 ${['Portfolio','Bubbles'].map((n,i)=>button('mode('+!!i+')',icon(i?'orbit':'chart-spline')+n+(i?'<em>Experimental</em>':'')+((!!i===bubbleHome)?icon('check'):''),n,!!i===bubbleHome?'current':'')).join('')}
 <label class="pin"><span>Pin view switcher<small>Show both views at the top</small></span><input type="checkbox" role="switch" onchange="pin(this.checked)" ${pinned?'checked':''}></label>
 </div>`
}
let pinned=false,physics=null
async function pin(v){
 if(!await preferences(bubbleHome,v))return
 shell();paint()
 $('.avatar').focus()
}
function pathFor(vals,h,w,lo,hi,xs){
 let pts=vals.map((v,k)=>[w*(xs?.[k]??k/(vals.length-1)),h*(hi-v)/(hi-lo)])
 // Share a tangent across each join. The harmonic mean keeps each
 // segment monotone, even when quotes are spaced unevenly.
 const slopes=pts.slice(1).map(([x,y],i)=>x===pts[i][0]?0:(y-pts[i][1])/(x-pts[i][0]))
 const tangents=pts.map((_,i)=>{
  const left=slopes[i-1]??slopes[i],right=slopes[i]??left
  return left*right>0?2*left*right/(left+right):0
 })
 let s='M'+pts[0].join(' ')
 for(let i=1;i<pts.length;i++){
  const [x,y]=pts[i-1],[u,v]=pts[i],dx=(u-x)/3
  s+=` C${x+dx} ${y+dx*tangents[i-1]} ${u-dx} ${v-dx*tangents[i]} ${u} ${v}`
 }
 return s
}
function spark(j){
 const svg='<svg class="spark" viewBox="0 0 120 32" preserveAspectRatio="none">'
 const intraday=period===0&&inv(A[j])
 const series=intraday?accountIntraday(A[j]):null
 if(intraday&&!series)return svg+'<title>Intraday quotes unavailable</title></svg>'
 const values=series?.values??Array.from({length:42},(_,k)=>balance(k/41,j))
 const low=Math.min(...values),high=Math.max(...values)
 const pad=low===high?1:0
 const path=pathFor(values,28,120,low-pad,high+pad,series?.x)
 return `${svg}<path d="${path}" stroke="currentColor" stroke-width="1.65" fill="none" vector-effect="non-scaling-stroke"/></svg>`
}
function shortRanges(){return page===2||selected>=0&&inv(A[selected])}
function rangeButtons(){return `<div class="ranges">${ranges.map((n,k)=>k<2&&!shortRanges()?'':button('range('+k+')',n,n,k===period?'active':'')).join('')}</div>`}
function range(k){
 if(!bubble){period=k;render();return}
 period=k
 $('.ranges').outerHTML=rangeButtons()
 document.querySelectorAll('.satellites:not(.wishes) .spark').forEach((el,i)=>el.outerHTML=spark(orbit[i].id))
 updateBubbleBody();drawCharts();paint()
}
function axisLabel(value,step){
 const v=round(value)
 if(step>=10000&&Math.abs(v)>=1e6)return '$'+round(v/1e6)+'m'
 if(step>=100&&Math.abs(v)>=1000)return '$'+round(v/1000)+'k'
 return usd(v,step<1?2:0)
}
function chartBounds(low,high,bank){
 const center=(low+high)/2
 const minimum=bank?Math.max(.1,Math.abs(center)*.015):high-low<.01?Math.max(.2,Math.abs(center)*.08):0
 if(high-low<minimum){low=center-minimum/2;high=center+minimum/2}
 return [low,high]
}
function draw(root=document,kRange=period,at=seriesAt,series=null,kind=''){
 const find=selector=>root.querySelector(selector)
 const p=find('.plot')
 const dateLabel=(t,year=false)=>new Date(ago(Math.round((1-t)*days[kRange]))).toLocaleDateString('en-US',{month:'short',day:'numeric',year:year?'numeric':undefined,timeZone:'UTC'})
 const count=Math.min(days[kRange],240)
 const a=series?.values??Array.from({length:count+1},(_,i)=>at(i/count))
 const n=a.length-1,xs=series?.x
 const baseline=series?series.daily.baseline:a[0]
 const showClose=series&&kind==='investments'&&baseline!==null
 let low=Math.min(...a),high=Math.max(...a)
 if(showClose){low=Math.min(low,baseline);high=Math.max(high,baseline)}
 let overlays=[]
 if(!page&&selected<0)for(const kind of extras){
 let values=a.map((_,i)=>totalAt(Math.round((1-i/n)*days[kRange]),kind))
 overlays.push([kind,values]);low=Math.min(low,...values);high=Math.max(high,...values)}
 ;[low,high]=chartBounds(low,high,selected>=0&&cash(A[selected]))
 const unit=(high-low)/4
 let step=[.01,.05,.1,.25,.5,1,2,5,10,20,25,50,100,200,250,500,1000,1500,2000,2500,3000,4000,5000,7500,10000,12500,15000].find(v=>v>=unit)||Math.ceil(unit/10000)*10000
 let lo=Math.floor(low/step)*step,hi=Math.ceil(high/step)*step
 if(hi===lo){hi+=step;lo-=step}
 const width=Math.max(axisLabel(lo,step).length,axisLabel(hi,step).length)
 p.style.setProperty('--axis-space',Math.max(60,width*8+16)+'px')
 let line=pathFor(a,300,1100,lo,hi,xs),axes='',grid=''
 for(let tick=0;tick<=Math.round((hi-lo)/step);tick++){let v=round(lo+tick*step)
 let y=100*(hi-v)/(hi-lo)
 axes+=`<span class="axis" style="top:${y}%">${axisLabel(v,step)}</span>`
 grid+=`<path d="M0 ${y*3}H1100" stroke="#bebce51e" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>`
 }
 if(showClose){
  const y=300*(hi-baseline)/(hi-lo)
  grid+=`<path class="previousClose" d="M0 ${y}H1100" stroke="#d4caff" stroke-opacity=".54" stroke-dasharray="6 5" vector-effect="non-scaling-stroke"><title>Previous close · ${usd(baseline)}</title></path>`
 }
 p.innerHTML=`${axes}<svg class="graph" viewBox="0 0 1100 300" preserveAspectRatio="none"><defs><linearGradient id="shade${kind}" x2="0" y2="100%"><stop stop-color="var(--accent)" stop-opacity=".32"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>${grid}${overlays.map(([kind,v])=>`<path d="${pathFor(v,300,1100,lo,hi)}" fill="none" stroke="${kind==='Assets'?'#63dbb4':'#fb8290'}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>`).join('')}<path class="fill" d="${line} V300H${1100*(xs?.[0]??0)}Z" fill="url(#shade${kind})"/><path class="trace" d="${line}" stroke="var(--accent)" stroke-width="2.5" vector-effect="non-scaling-stroke" fill="none"/></svg><div class="guide"></div><div class="point"></div><div class="tip"></div><div class="dates">${series?intradayLabels(series,kind):Array.from({length:7},(_,i)=>{
 const label=kRange>=6?ago(Math.round((1-i/6)*days[kRange])).slice(0,4):dateLabel(i/6)
 return '<span>'+label+'</span>'
 }).join('')}</div>`
 p.classList.toggle('intraday',!!series)
 let index=n
 function set(k){
 index=Math.min(n,Math.max(0,k))
 const latest=series&&index===n?series.daily:null
 const v=latest?latest.value:a[index]
 const delta=baseline===null?null:latest?latest.delta:round(v-baseline)
 const sign=delta<0?'−':'+',x=100*(xs?.[index]??index/n)
 find('.number').dataset.live=index===n?'headline':''
 find('.number').textContent=usd(v)
 find('.gain').title=showClose?'Previous close · '+usd(baseline):''
 find('.gain').innerHTML=delta===null?(kind==='crypto'?'24-hour comparison unavailable':'Previous close unavailable'):`<b style="color:${delta<0?'#ffa5bb':'#69dfb8'}">${liveValue(index===n?'delta':'',sign+usd(Math.abs(delta)))} ${baseline>0?`(${liveValue(index===n?'return':'',sign+Math.abs(100*delta/baseline).toFixed(2)+'%')})`:""}</b> <span>${series?(kind==='crypto'?'past 24 hours · ET':easternDay.format(series.start)+' · vs. previous close'):index===n?['past day','past week','past month','past 6 months','year to date','past year','past 5 years','past 15 years'][kRange]:'since '+dateLabel(0)}</span>`
 find('.point').style.cssText=`left:${x}%;top:${100*(hi-a[index])/(hi-lo)}%`
 find('.guide').style.cssText=`left:${x}%;opacity:${index===n?0:1}`
 find('.tip').style.cssText=`left:clamp(50px,${x}%,100% - 50px);opacity:${index===n?0:1}`
 find('.tip').style.left=overlays.length?'50%':find('.tip').style.left;find('.tip').textContent=(series?quoteTime(series.times[index]):dateLabel(index/n,true))+overlays.map(([kind,v])=>' · '+kind+' '+usd(v[index],0)).join('')
 }
 p.onpointermove=p.onpointerdown=e=>{let r=p.getBoundingClientRect();const t=(e.clientX-r.left)/r.width
 if(!xs)return set(Math.round(n*t))
 let left=0,right=n
 while(left<right){const mid=(left+right)>>1;if(xs[mid]<t)left=mid+1;else right=mid}
 set(left&&t-xs[left-1]<xs[left]-t?left-1:left)}
 p.onpointerleave=p.onblur=()=>set(n)
 p.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();set(index+(e.key==='ArrowLeft'?-1:1))}}
 set(n)
}
const plot='<div class="plot" tabindex="0" aria-label="Balance chart. Use arrow keys to explore history."></div>'
function orb(slot,goal=false){
 const a=orbit[slot],j=goal?slot:a.id,k=goal?slot+5:slot
 const c=goal?['#5cfed2','#ffb278','#ff8fce'][slot]:tone(j)
 const [n,v,m,ic]=goal?targets[slot]:[esc(a.name),book(a).value,null,glyph(a)]
 const amount=goal?Math.round(v/m*100)+'%':(debt(a)?'−':'')+usd(v,0)
 return `<div class="float o${k}" data-seat="${k+1}" style="--c:${c};--delay:-${k*1.173}s;--dur:${4+k%4*.8}s;--level:${goal?Math.min(1,v/m):.56}">${button((goal?'goal(':'choose(')+j+')',`<div>${icon(ic)}<span>${n}</span><b>${liveValue(goal?'orbGoal:'+j:'orb:'+a.key,amount)}</b>${goal?'':spark(j)}</div>`,goal?n:'Explore '+n,'orb '+(!goal&&selected===j?'chosen':''))}</div>`
}
function focusAccount(id){
 if(locked)return
 if(!orbit.some(a=>a.id===id)){
  resetHistory();selected=id;render()
 }else choose(id)
 $('.focus').scrollIntoView({block:'center',behavior:paused?'instant':'smooth'})
}
function bubbleTools(){
 return `<div class="bubbleTools">${status(A[selected])}${selected<0?act('Chart series','chartSettings()','sliders-horizontal','squared'):act('Open account','nav(1,selected)','arrow-up-right')}</div>`
}
function bubbleBody(){return selected<0?overview(false):details(false)+accountRail()}
function updateBubbleBody(){
 $('.bubbleBody').innerHTML=bubbleBody()
 setupRail()
}
function sea(){
 return `<div class="bubbletop"><div class="kicker">Accounts</div>${rangeButtons()}<div class="kicker">Goals</div></div>
 <div class="sea"><div class="float focus" style="--c:var(--accent)"><div class="orb globe"><div>${title()}${plot}</div></div></div>
 <div class="satellites">${orbit.map((_,i)=>orb(i)).join('')}</div><div class="satellites wishes">${targets.map((_,i)=>orb(i,true)).join('')}</div></div>
 <div class="hint">Select a bubble to explore. Hold an account to open it. Drag to rearrange.</div>
 <div class="controls">${button('pauseMotion()',icon(paused?'play':'pause')+(paused?'Resume motion':'Pause motion'),'Toggle motion','sub')}${button('choose(-1)',icon('layers')+'All accounts','Show all accounts','sub')}${button('physics.reset()',icon('rotate-ccw')+'Reset layout','Reset layout','sub')}</div>
 ${bubbleTools()}<div class="bubbleBody">${bubbleBody()}</div>`
}
function pauseMotion(){
 paused=!paused;document.body.classList.toggle('paused',paused)
 $('.controls button').innerHTML=icon(paused?'play':'pause')+(paused?'Resume motion':'Pause motion')
 physics.motion();paint()
}
async function choose(j){
 if(locked)return
 if(selected===j)j=-1
 if(!bubble){selected=j;render();return}
 let scene=physics
 if(!paused){
   locked=true
   try{await scene.merge(selected,j)}finally{locked=false}
   if(scene!==physics)return
 }
 resetHistory();selected=j
 if(period<2&&!shortRanges()){
  period=2
  document.querySelectorAll('.satellites:not(.wishes) .spark').forEach((el,i)=>el.outerHTML=spark(orbit[i].id))
 }
 $('.ranges').outerHTML=rangeButtons()
 $('.bubbleTools').outerHTML=bubbleTools()
 $('main').style.setProperty('--accent',selected<0?'#af99ff':tone(selected))
 $('.globe').outerHTML=`<div class="orb globe"><div>${title()}${plot}</div></div>`
 document.querySelectorAll('.satellites:not(.wishes) button').forEach((b,k)=>b.classList.toggle('chosen',j===orbit[k].id))
 updateBubbleBody()
 drawCharts();paint()
 if(innerWidth<=760) $('.focus').scrollIntoView({block:'center',behavior:paused?'instant':'smooth'})
}
let page=0,ticker='',grouping='Asset type',extras=[]
try{extras=JSON.parse(localStorage.getItem('lumen.series'))||[]}catch{}
const palette=[...tones,'#e78dff','#79cfc8','#eca97b'],tone=j=>palette[j%palette.length]
function balance(t,j){let d=Math.round((1-t)*days[period]);return j<0?totalAt(d):book(A[j],d).value}
const investList=()=>live().filter(inv)
function seriesAt(t){
 let d=Math.round((1-t)*days[period])
 if(bubble)return balance(t,selected)
 if(ticker)return priceAt(ticker,d)
 return balance(t,selected)
}
function title(){return `<div class="kicker">${ticker?ticker+' · Price':selected<0?page===2?'Invested value':'Net worth':esc(A[selected].name)} ${bubble&&selected>=0?button('choose(-1)',icon('x'),'Show net worth'):''}</div><div class="number" data-live="headline"></div><div class="gain"></div>`}
function route(){
 const [p,id,sym]=location.hash.slice(1).split('/')
 const entering=page!==2
 page=pages.indexOf(p);if(page<0)page=0
 selected=page===1?A.findIndex(a=>a.key===id):-1
 ticker=page===1&&selected>=0&&Object.hasOwn(db.quotes,sym)?sym:page===2&&Object.hasOwn(db.quotes,id)?id:''
 watchSession(entering)
 bubble=p==='Bubbles'||(!p&&bubbleHome);if(period<2&&!shortRanges())period=2;resetHistory()
 dismissDialog();render();window.scrollTo(0,0)
}
function go(p,id,sym){
 const dest='#'+[p,p==='Accounts'&&id!=null?A[id]?.key:id,sym].filter(x=>x!=null).join('/')
 if(location.hash===dest)route();else location.hash=dest
}
function nav(i,id,sym){go(i===0&&bubbleHome?'Bubbles':pages[i],id,sym)}
async function mode(v){if(await preferences(v,pinned))go(v?'Bubbles':'Overview')}
// Coalesce rapid navigation during the exit. route() reads the latest hash.
let exiting=false, entrance
window.onhashchange=async()=>{
 if(exiting)return
 const main=$('main')
 const animate=!paused&&!matchMedia('(prefers-reduced-motion: reduce)').matches
 if(animate&&main&&!bubble&&!modal.open){
  exiting=true
  const {opacity,transform}=getComputedStyle(main)
  entrance?.cancel()
  const exit=main.animate([{opacity,transform},{opacity:0,transform:'translateY(-5px)'}],
   {duration:105,easing:'ease-in',fill:'forwards'})
  try{await exit.finished}catch{}finally{exiting=false}
 }
 route()
 if(animate&&!bubble)entrance=$('main').animate(
  [{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],
  {duration:165,easing:'ease-out'})
}
// Stable keys keep values paired when holdings or movers change order.
const liveValue=(key,text)=>`<lumen-value data-live="${esc(key)}">${text}</lumen-value>`
function liveValues(){
 const values=new Map()
 if(!paused)for(const node of document.querySelectorAll('#app [data-live]')){
  if(node.dataset.live)values.set(node.dataset.live,node.querySelector(':scope > .profit,:scope > .loss')||node)
 }
 return values
}
function rollValue(node,from){
 const to=node.textContent
 if(paused||!from||from===to)return
 // Accept only formatted amounts and percentages, never labels or arbitrary markup.
 const numeric=text=>/^[+−-]?\$?[\d,]+(?:\.\d+)?%?$/.test(text)
  ?Number(text.replace(/[$,%]/g,'').replace('−','-')):NaN
 const delta=numeric(to)-numeric(from)
 if(!delta)return
 const slot=(a,b)=>`<roll-digit class="rollSlot"><roll-face aria-hidden="true">${a}</roll-face><roll-face>${b}</roll-face></roll-digit>`
 node.style.setProperty('--travel',delta>0?'.32em':'-.32em')
 node.innerHTML=from.length===to.length
  ?Array.from(to,(c,i)=>c===from[i]?c:slot(from[i],c)).join('')
  :slot(from,to)
 const first=node.firstElementChild
 setTimeout(()=>{if(node.firstElementChild===first)node.textContent=to},400)
}
// The full-width bar uses display:contents for nav. Measure its outer rail
// and the floating nav separately so the icons can move without stretching.
function mobileNavFrame(){
 const rail=$('aside'),sky=document.body.classList.contains('skyPage')
 const surface=rail.querySelector('.navSurface')|| (sky?rail.querySelector('nav'):rail)
 const rect=surface.getBoundingClientRect(),style=getComputedStyle(surface)
 const frame={left:rect.left+'px',bottom:(innerHeight-rect.bottom)+'px',width:rect.width+'px',height:rect.height+'px',
  backgroundColor:style.backgroundColor,borderRadius:style.borderRadius,borderColor:style.borderTopColor,boxShadow:style.boxShadow}
 const items=[...rail.querySelectorAll('nav>:is(button,.stNav),:scope>.plus')]
 return {frame,items:items.map(el=>({el,rect:el.getBoundingClientRect()}))}
}
function animateMobileNav(before){
 const rail=$('aside'),after=mobileNavFrame()
 const timing={duration:330,easing:'cubic-bezier(.22,.78,.24,1)'}
 const surface=document.createElement('div')
 surface.className='navSurface'
 surface.setAttribute('aria-hidden','true')
 rail.prepend(surface)
 const morph=surface.animate([before.frame,after.frame],{...timing,fill:'both'})
 morph.onfinish=morph.oncancel=()=>surface.remove()
 for(const [i,{el,rect}] of after.items.entries()){
  const previous=before.items[i]
  if(!previous)continue
  const from=previous.rect
  if(!rect.width){
   if(!from.width)continue
   const ghost=previous.el
   ghost.inert=true
   Object.assign(ghost.style,{position:'fixed',display:'flex',left:from.left+'px',top:from.top+'px',width:from.width+'px'})
   rail.append(ghost)
   const fade=ghost.animate([{opacity:1},{opacity:0,transform:'scale(.65)'}],{duration:135,fill:'both'})
   fade.onfinish=fade.oncancel=()=>ghost.remove()
  }else if(!from.width){
   el.animate([{opacity:0,transform:'scale(.65)'},{opacity:1,transform:'none'}],{duration:180,delay:95,fill:'backwards'})
  }else{
   const dx=from.left-rect.left+(Math.min(from.width,46)-Math.min(rect.width,46))/2
   el.animate([{translate:dx+'px '+(from.top-rect.top)+'px'},{translate:'0px 0px'}],timing)
  }
 }
}
function render(){
 const morphNav=document.body.classList.contains('skyPage')!==(page===5)&&$('aside nav')&&!paused&&matchMedia('(max-width:760px) and (prefers-reduced-motion:no-preference)').matches
 const before=morphNav&&mobileNavFrame()
 physics?.stop();physics=null
 document.body.className=(page===5?'skyPage ':bubble?'water ':'')+(paused?'paused':'')
 if(bubble){
  const visible=dashboardAccounts()
  if(!visible.some(a=>a.id===selected))selected=-1
  orbit=visible.slice(0,5)
  if(selected>=0&&!orbit.includes(A[selected]))orbit[4]=A[selected]
  if(period<2&&!shortRanges())period=2
 }
 targets.splice(0,targets.length,...Goals.featured().slice(0,3).map(({g,v})=>[esc(g.name),v,g.target,g.icon]))
 shell()
 if(before)animateMobileNav(before)
 const html=bubble?sea():ticker?security():selected>=0?details():[overview,directory,investments,activityPage,goalPage,Stars.pageView][page]()
 $('#app').innerHTML=`<main style="--accent:${selected<0?'#af99ff':tone(selected)}">${html}<footer>Lumen &nbsp; · &nbsp; ${fmt(TODAY)}</footer></main>`
 drawCharts()
 paint()
 setupRail()
 Stars.mount()
 if(bubble)physics=makePool()
}
function show(title,b,tools=''){resetExit();modal.className='';modal.innerHTML=`<div class="between"><h2>${title}</h2>${tools}${button('dismissDialog()',icon('x'),'Close')}</div>${b}`;if(!modal.open)modal.showModal();modal.scrollTop=0;paint()}

let exitMotion
function resetExit(){
 exitMotion?.cancel()
 exitMotion=null
}
function dismissDialog(){
 if(!modal.open||exitMotion)return
 if(paused||matchMedia('(prefers-reduced-motion: reduce)').matches){modal.close();return}
 const drawer=modal.classList.contains('drawer')
 exitMotion=modal.animate([{},drawer?{transform:'translateX(100%)'}:{opacity:0,transform:'translateY(12px)'}],{duration:180,easing:'ease-in',fill:'forwards'})
 exitMotion.onfinish=()=>{modal.close();resetExit()}
}
modal?.addEventListener?.('cancel',e=>{e.preventDefault();dismissDialog()})
function onBackdrop(e){
 const box=modal.getBoundingClientRect()
 return e.target===modal&&(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)
}
let outsidePress=false
modal?.addEventListener?.('pointerdown',e=>{outsidePress=onBackdrop(e)})
modal?.addEventListener?.('click',e=>{if(outsidePress&&onBackdrop(e))dismissDialog();outsidePress=false})

function cardActions(entity,remove,archive){
 const header=modal.querySelector(':scope > .between')
 header.classList.add('cardHeader')
 const close=header.lastElementChild
 const trigger=document.createElement('button')
 trigger.type='button'
 trigger.className='squared cardMore'
 trigger.setAttribute('aria-label','More actions for '+entity)
 trigger.innerHTML=icon('ellipsis')
 const menu=document.createElement('div')
 menu.className='cardMenu'
 menu.popover='auto'
 trigger.popoverTargetElement=menu
 header.insertBefore(trigger,close)
 header.append(menu)
 menu.onbeforetoggle=e=>{
  if(e.newState!=='open')return
  const b=trigger.getBoundingClientRect()
  menu.style.right=Math.max(10,innerWidth-b.right)+'px'
  menu.style.top=b.bottom+8+'px'
 }
 function option(label,symbol,callback){
  const item=document.createElement('button')
  item.type='button'
  item.innerHTML=icon(symbol)+label+' '+entity
  item.onclick=()=>{
   menu.hidePopover()
   confirmFromCard(trigger,callback)
  }
  menu.append(item)
 }
 if(archive)option('Archive','archive',archive)
 option('Delete','trash-2',remove)
 paint()
}

function confirmFromCard(trigger,callback){
 const header=modal.querySelector(':scope > .between')
 const children=[...modal.childNodes],style=modal.className
 const offsets=[modal,...modal.querySelectorAll('*')].filter(el=>el.scrollTop||el.scrollLeft).map(el=>[el,el.scrollLeft,el.scrollTop])
 callback()
 const bar=modal.querySelector(':scope > .between')
 if(bar===header)return
 const back=document.createElement('button')
 back.type='button'
 back.className='squared cardBack'
 back.setAttribute('aria-label','Back')
 back.title='Back'
 back.innerHTML=icon('arrow-left')
 back.onclick=()=>{
  resetExit()
  modal.className=style
  modal.replaceChildren(...children)
  for(const [el,x,y] of offsets)el.scrollTo(x,y)
  trigger.focus({preventScroll:true})
 }
 bar.classList.add('cardHeader')
 bar.prepend(back)
 paint()
 back.focus({preventScroll:true})
}
