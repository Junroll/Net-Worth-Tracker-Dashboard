import { $, orbit, paused, locked, nav, tone } from "./app.js"
import { book, A } from "../core/model.js"

// Positions are measured in local CSS pixels. A released bubble keeps its new resting point.
function makePool(){
 const pool=$('.sea'),focus=pool.querySelector('.focus')
 const bodies=[focus,...pool.querySelectorAll('.satellites .float')].map((el,i)=>({el,i,vx:0,vy:0,squash:0,angle:0}))
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
 let w,h,mobile,frame,last=0,drag=null,visible=true,disposed=false
 function reset(){
   w=pool.clientWidth;h=pool.clientHeight;mobile=innerWidth<=760
   const seats=mobile?
    [[.5,.445],[.22,1.13],[.565,1.1],[.845,1.2],[.38,1.44],[.705,1.47],[.185,1.91],[.51,1.94],[.828,1.87]]:
    [[.5,.272],[.155,.11],[.079,.273],[.223,.298],[.12,.443],[.26,.462],[.842,.108],[.911,.289],[.806,.436]]
   const values=orbit.map(a=>Math.max(0,book(a).value)),largest=Math.max(1,...values)
   for(const b of bodies){
     const i=Number(b.el.dataset.seat||0)
     let diameter=i===0?(mobile?.86:.433)*w:i<=5?
       (mobile?.21+.133*Math.sqrt(values[i-1]/largest):.095+.082*Math.sqrt(values[i-1]/largest))*w:
       (mobile?[.314,.266,.291]:[.181,.143,.165])[i-6]*w
     b.r=i?Math.max(mobile?78:90,diameter)/2:diameter/2
     b.el.style.width=2*b.r+'px'
     b.el.style.setProperty('--size',2*b.r+'px')
     b.x=b.ax=seats[i][0]*w;b.y=b.ay=seats[i][1]*w
     b.squash=b.vx=b.vy=0
   }
   for(let i=0;i<20;i++)resolve(false)
   paintBodies();motion()
 }
 function dent(b,angle,impact){
   if(!b.i||paused||b.squash>impact)return
   b.squash=Math.min(.12,impact);b.angle=angle
 }
 function resolve(impact){
   for(let i=0;i<bodies.length;i++){
     const a=bodies[i]
     for(let j=i+1;j<bodies.length;j++){
       const b=bodies[j],dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)||.001
       const overlap=a.r+b.r+(mobile?5:10)-d
       if(overlap<=0)continue
       const x=dx/d,y=dy/d,wa=!i?0:(a===drag?.b ? .025 : 1),wb=(b===drag?.b && i ? .025 : 1)
       const sa=wa/(wa+wb),sb=1-sa
       a.x-=overlap*x*sa;a.y-=overlap*y*sa
       b.x+=overlap*x*sb;b.y+=overlap*y*sb
       if(!impact)continue
       const speed=(a.vx-b.vx)*x+(a.vy-b.vy)*y
       if(speed>0){
         const impulse=Math.min(1000,1.57*speed)
         a.vx-=x*impulse*sa;a.vy-=y*impulse*sa
         b.vx+=x*impulse*sb;b.vy+=y*impulse*sb
         if(speed>32){dent(a,Math.atan2(y,x),speed/3300);dent(b,Math.atan2(y,x),speed/3300)}
       }
     }
   }
   for(const b of bodies.slice(1)){
     const x=clamp(b.x,b.r+1,w-b.r-1),y=clamp(b.y,b.r+1,h-b.r-1)
     if(x!==b.x){b.vx*=-.6;dent(b,0,Math.abs(b.vx)/2100)}
     if(y!==b.y){b.vy*=-.6;dent(b,Math.PI/2,Math.abs(b.vy)/2100)}
     b.x=x;b.y=y
   }
 }
 function paintBodies(){
   for(const b of bodies){
     b.el.style.transform=`translate3d(${b.x-b.r}px,${b.y-b.r}px,0) rotate(${b.angle}rad) scale(${1-b.squash},${1+b.squash}) rotate(${-b.angle}rad)`
   }
 }
 function tick(now){
   frame=null
   if(disposed||paused||!visible)return
   const dt=clamp((now-last)/1000,.001,.033);last=now
   for(const b of bodies){
     b.squash*=Math.exp(-dt*10)
     if(b===drag?.b)continue
     const t=now*.001*(.84+.059*b.i)+b.i*2.1
     let x=b.ax+Math.sin(t)*3.4,y=b.ay+Math.cos(t*1.1)*5
     b.vx+=(15*(x-b.x)-5.7*b.vx)*dt
     b.vy+=(15*(y-b.y)-5.7*b.vy)*dt
     b.x+=b.vx*dt;b.y+=b.vy*dt
   }
   resolve(true);resolve(false);resolve(false);paintBodies()
   frame=requestAnimationFrame(tick)
 }
 function motion(){
   cancelAnimationFrame(frame)
   if(!paused&&visible&&!disposed){last=performance.now();frame=requestAnimationFrame(tick)}
   else for(const b of bodies){b.vx=b.vy=b.squash=0}
 }
 for(const b of bodies.slice(1)){
   const button=b.el.querySelector('button')
   let swallow=false,hold,startShake,shake
   const account=orbit[b.i-1]
   const cancelHold=()=>{clearTimeout(hold);clearTimeout(startShake);shake?.cancel();shake=null;button.classList.remove('charging')}
   if(account)button.oncontextmenu=e=>e.preventDefault()
   button.addEventListener('click',e=>{if(swallow&&e.detail){e.stopImmediatePropagation();e.preventDefault()}swallow=false},true)
   button.onpointerdown=e=>{
     if(drag||locked||e.button!==0)return
     swallow=false
     if(account){
       // Allow a quick tap to preview before treating the gesture as a hold.
       startShake=setTimeout(()=>{
         if(disposed||drag?.b!==b||swallow)return
         button.classList.add('charging')
         if(!paused)shake=button.animate([{rotate:'-3deg'},{rotate:'3deg'}],{duration:70,iterations:Infinity,direction:'alternate'})
       },180)
       hold=setTimeout(async()=>{
         if(disposed||drag?.b!==b||swallow)return
         swallow=true;drag=null;cancelHold()
         if(!paused){
           const pop=button.animate([{transform:'scale(1.06)'},{transform:'scale(1.16)',opacity:1,offset:.3},{transform:'scale(.3)',opacity:0}],{duration:180,fill:'forwards'})
           await pop.finished
         }
         if(!disposed)nav(1,account.id)
       },1000)
     }
     drag={b,id:e.pointerId,x:e.clientX,y:e.clientY,ox:b.x,oy:b.y,time:e.timeStamp}
     button.setPointerCapture(e.pointerId);b.vx=b.vy=0
   }
   button.onpointermove=e=>{
     if(drag?.id!==e.pointerId||b!==drag.b)return
     const dx=e.clientX-drag.x,dy=e.clientY-drag.y
     if(!swallow&&Math.hypot(dx,dy)<5)return
     cancelHold();swallow=true
     const dt=Math.max(.008,(e.timeStamp-drag.time)/1000),x=drag.ox+dx,y=drag.oy+dy
     b.vx=clamp(.4*b.vx+.6*(x-b.x)/dt,-900,900)
     b.vy=clamp(.4*b.vy+.6*(y-b.y)/dt,-900,900)
     b.x=x;b.y=y;drag.time=e.timeStamp
     dent(b,Math.atan2(b.vy,b.vx)+Math.PI/2,Math.hypot(b.vx,b.vy)/11000)
     for(let n=0;n<6;n++)resolve(false)
     paintBodies()
   }
   button.onpointerup=button.onpointercancel=button.onlostpointercapture=e=>{
     if(drag?.id!==e.pointerId||drag.b!==b)return
     cancelHold()
     if(swallow){
       if(paused||e.timeStamp-drag.time>85)b.vx=b.vy=0
       b.ax=clamp(b.x+b.vx*.16,b.r,w-b.r);b.ay=clamp(b.y+b.vy*.16,b.r,h-b.r)
       for(const other of bodies.slice(1))if(other!==b){other.ax=other.x;other.ay=other.y}
     }
     if(account&&(e.type!=='pointerup'||e.timeStamp-drag.time>=180))swallow=true
     drag=null
   }
 }
 function droplet(a,b,c,delay,reverse){
   const drop=document.createElement('div')
   drop.className='transfer';drop.style.cssText=`--c:${c};width:${2*a.r}px;left:${a.x-a.r}px;top:${a.y-a.r}px`
   pool.append(drop)
   const dx=b.x-a.x,dy=b.y-a.y,angle=Math.atan2(dy,dx)
   const at=(p,x,y)=>`translate(${dx*p}px,${dy*p}px) rotate(${angle}rad) scale(${x},${y})`
   const effect=drop.animate([{transform:at(0,.86,.86),opacity:0},{transform:at(.14,1,.75),opacity:.83,offset:.26},{transform:at(.69,.72,.42),opacity:.95,offset:.68},{transform:at(1,.1,.1),opacity:0}],{duration:425,easing:'ease-in-out',delay,direction:reverse?'reverse':'normal'})
   effect.finished.finally(()=>drop.remove())
 }
 async function merge(old,next){
   const center=bodies[0],globe=focus.querySelector('.globe')
   if(next>=0)droplet(bodies[1+orbit.indexOf(A[next])],center,tone(next),0,false)
   if(old>=0)droplet(bodies[1+orbit.indexOf(A[old])],center,tone(old),205,true)
   const delay=next<0?0:145
   for(let k=0;k<14;k++){
     let angle=k*Math.PI/7,dot=document.createElement('i'),x=Math.cos(angle),y=Math.sin(angle)
     dot.className='mist';dot.style.cssText=`left:${50+46*x}%;top:${50+46*y}%;width:${4+k%5}px`
     focus.append(dot)
     dot.animate([{opacity:0},{opacity:.86,offset:.22},{transform:`translate(${x*center.r*.38}px,${y*center.r*.38}px) scale(.12)`,opacity:0}],{delay:delay+100,duration:360}).finished.finally(()=>dot.remove())
   }
   await globe.animate([{transform:'scale(1)'},{transform:'scale(.94,1.035)',offset:.46},{transform:'scale(1.075,.99)',opacity:0}],{duration:240,delay,fill:'forwards'}).finished
 }
 const observer=new ResizeObserver(()=>{if(w!==pool.clientWidth||h!==pool.clientHeight)reset()})
 const visibility=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;motion()})
 observer.observe(pool);visibility.observe(pool);reset()
 return {reset,motion,merge,stop(){disposed=true;cancelAnimationFrame(frame);observer.disconnect();visibility.disconnect()}}
}

export { makePool }
