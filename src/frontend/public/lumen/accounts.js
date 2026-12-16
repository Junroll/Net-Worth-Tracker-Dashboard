const dashboardAccounts=()=>live().filter(a=>a.visible)
let railObserver,railStart=0
function accountRail(){
 const cards=dashboardAccounts()
 const tools=`<div class="railActions">${act('View all','nav(1)')}<button hidden aria-label="Previous account" data-shift="-1">${icon('chevron-left')}</button><button hidden aria-label="Next account" data-shift="1">${icon('chevron-right')}</button></div>`
 return block('Accounts',cards.length?`<div class="cards" tabindex="0" role="region" aria-label="Account cards">${cards.map(card).join('')}</div>`:(A.length?empty('Select accounts to show here in account settings.'):act('Add your first account','create()','plus','primary')),tools)
}
function setupRail(){
 railObserver?.disconnect()
 const rail=$('.cards')
 if(!rail)return
 const [prev,next]=document.querySelectorAll('[data-shift]')
 let stride=0,drag=null,suppress=false,target=null
 const max=()=>rail.scrollWidth-rail.clientWidth
 const update=()=>{
  const width=rail.firstElementChild.getBoundingClientRect().width
  const left=rail.scrollLeft
  const right=left+rail.clientWidth
  for(const [i,card] of [...rail.children].entries()){
   const x=i*stride
   const clipped=x<left-1&&x+width>left?'left':x+width>right+1&&x<right?'right':''
   if(card.dataset.edge!==clipped)card.dataset.edge=clipped
   if(clipped){
    const amount=clipped==='left'?x+width-left:right-x
    card.style.setProperty('--edge-end',amount+'px')
    card.style.setProperty('--edge-start',Math.max(0,amount-width/3)+'px')
   }
  }
  prev.hidden=rail.scrollLeft<=1
  next.hidden=rail.scrollLeft>=max()-1
  railStart=Math.round(rail.scrollLeft/stride)
 }
 function layout(){
  const width=rail.clientWidth,gap=parseFloat(getComputedStyle(rail).columnGap)
  const count=rail.children.length
  const fit=Math.max(1,Math.min(5,Math.floor((width+gap)/(195+gap))))
  const overflow=count>fit
  const full=overflow?Math.max(1,Math.min(fit,Math.floor((width-66)/(195+gap)))):Math.min(count,fit)
  const size=overflow?(width-gap*full)/(full+1/3):Math.min(350,(width-gap*(full-1))/full)
  stride=size+gap
  rail.style.setProperty('--card-width',size+'px')
  prev.parentElement.classList.toggle('scrollable',overflow)
  rail.scrollLeft=Math.min(max(),railStart*stride)
  target=null;update()
 }
 function move(dir){
  const from=target??rail.scrollLeft
  const index=dir>0?Math.floor((from+1)/stride)+1:Math.ceil((from-1)/stride)-1
  target=Math.min(max(),Math.max(0,index*stride))
  rail.scrollTo({left:target,behavior:paused?'instant':'smooth'})
 }
 for(const b of [prev,next])b.onclick=()=>move(+b.dataset.shift)
 rail.onkeydown=e=>{
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();move(e.key==='ArrowRight'?1:-1)}
 }
 rail.onscroll=update
 rail.onscrollend=()=>target=null
 rail.onwheel=()=>target=null
 rail.onpointerdown=e=>{
  target=null;suppress=false
  if(e.pointerType==='mouse'&&e.button===0&&max()>1)drag={x:e.clientX,start:rail.scrollLeft,id:e.pointerId}
 }
 rail.onpointermove=e=>{
  if(!drag||drag.id!==e.pointerId||!(e.buttons&1))return
  const dx=e.clientX-drag.x
  if(!suppress&&Math.abs(dx)<5)return
  if(!suppress){rail.setPointerCapture(e.pointerId);rail.classList.add('dragging');suppress=true}
  rail.scrollLeft=drag.start-dx
 }
 rail.onpointerup=rail.onpointercancel=rail.onlostpointercapture=()=>{
  drag=null;rail.classList.remove('dragging')
 }
 rail.addEventListener('click',e=>{if(suppress&&e.detail){e.preventDefault();e.stopPropagation();suppress=false}},true)
 layout()
 railObserver=new ResizeObserver(layout);railObserver.observe(rail)
}
