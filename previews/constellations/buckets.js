// Preview-only allocations. Internal moves never create ledger transactions.
const Buckets=(()=>{
 const colors=['#b49aff','#71c6fe','#65dbbb','#ffb681','#f397bb','#e5cc72']
 const icons=['shield-check','car','plane','house','graduation-cap','gift','wallet','heart','shopping-bag','umbrella']
 const base={key:0,name:'Unallocated',color:'#83849b',icon:'wallet'}
 const cents=x=>Math.round(+x*100),moneyText=x=>usd(x/100)
 const state=a=>a.buckets??={items:[],moves:[],next:1}
 const active=a=>state(a).items.filter(x=>!x.closed)
 const items=a=>[...active(a),base]
 const get=(a,k)=>state(a).items.find(x=>x.key===k)||base
 const eligible=a=>cash(a)&&!a.closed
 const btn=(text,action,cls='sub')=>`<button type="button" class="${cls}" onclick="Buckets.${action}">${text}</button>`
 const badge=b=>`<i class="bkIcon" style="--ink:${b.color}">${icon(b.icon)}</i>`
 const preview=A[2]
 preview.buckets={next:4,items:['Emergency fund','Car fund','Travel'].map((name,i)=>({key:i+1,name,color:colors[i],icon:icons[i],created:ago(180)})),moves:[]}
 ;[[180,2700,800,400],[150,300,300,200],[122,500,200,150],[96,0,350,-250],[65,350,200,250],[33,150,300,150],[8,0,100,200]].forEach(([d,...xs])=>xs.forEach((v,i)=>{
  if(v)state(preview).moves.push({from:v>0?0:i+1,to:v>0?i+1:0,amount:Math.abs(v)*100,date:ago(d)})
 }))
 function allocations(a,date=TODAY){
  const m=new Map(state(a).items.map(b=>[b.key,0]))
  const add=(k,v)=>{if(k)m.set(k,(m.get(k)||0)+v)}
  for(const e of state(a).moves)if(e.date<=date){add(e.from,-e.amount);add(e.to,e.amount)}
  for(const e of db.events)if(e.date<=date)for(const [k,v] of partsFor(e,a.id)||[])add(k,v)
  m.set(0,cents(book(a,age(date)).funds)-sum([...m.values()]))
  return m
 }
 function checkHistory(a){
  if(!a.buckets?.items.length)return
  const dates=new Set([...state(a).moves,...transactions(a.id)].map(e=>e.date).concat(TODAY))
  for(const date of dates)for(const [k,v] of allocations(a,date)){
   if(v<0)throw Error(get(a,k).name+' is short by '+moneyText(-v)+' on '+fmt(date)+'. Adjust the split or move funds first.')
   if(k&&get(a,k).closed&&date>=get(a,k).closed&&v)throw Error('Restore the archived bucket before changing this entry.')
  }
 }
 function move(a,from,to,amount,date){
  if(!amount||amount<0||from===to)throw Error('Choose different buckets and a positive amount.')
  if(!date||date>TODAY||date<a.start||[from,to].some(k=>k&&date<get(a,k).created))throw Error('Choose a date when both buckets were available.')
  state(a).moves.push({from,to,amount,date})
  try{checkHistory(a)}catch(e){state(a).moves.pop();throw e}
 }
 const drafts=[]
 const partsFor=(e,id)=>e.id===id?e.parts:e.other===id?e.otherParts:null
 function finish(a,msg){
  done(msg,null,()=>{const root=$('#accountBuckets');if(root){root.innerHTML=section(a);paint()}})
 }
 function chart(a,values,draft=null,moving=false){
  const interactive=!!draft
  const total=sum([...values.values()]),hole=68
  const pt=(r,t)=>[110+r*Math.sin(t),110-r*Math.cos(t)].join(' ')
  let start=0
  const slices=items(a).map(b=>{
   const v=values.get(b.key)
   if(v<=0||total<=0)return ''
   const end=start+Math.PI*2*v/total-.00001,large=end-start>Math.PI?1:0
   const path='M'+pt(101,start)+' A101 101 0 '+large+' 1 '+pt(101,end)+' L'+pt(hole,end)+(hole?' A68 68 0 '+large+' 0 '+pt(hole,start):'')+' Z'
   start=end+.00001
   const on=interactive&&(draft.split?draft.parts.has(b.key):draft.key===b.key)
   const label=esc(b.name)+' · '+moneyText(v)
   return `<path data-slice="${b.key}" d="${path}" fill="${b.color}" opacity="${interactive&&!on ? .56 : 1}" onclick="Buckets.${moving?'choose('+b.key+')':interactive?'select('+draft.side+','+b.key+')':'history('+a.id+','+b.key+')'}"><title>${label}</title></path>`
  }).join('')
  return `<div class="bkDisc"><svg viewBox="0 0 220 220" aria-hidden="true"><circle cx="110" cy="110" r="84" stroke="#ffffff12" stroke-width="34" fill="none"/>${slices}</svg>${hole?`<div><small>${interactive?'After':'Balance'}</small><strong>${moneyText(total)}</strong></div>`:''}</div>`
 }
 function section(a){
  if(!eligible(a))return ''
  if(!active(a).length&&!state(a).items.length)return '<div class="bkStart">'+btn(icon('plus')+' Create bucket','edit('+a.id+')')+'</div>'
  const values=allocations(a),total=cents(book(a).funds)
  const rows=items(a).map(b=>btn(badge(b)+`<span>${esc(b.name)}</span><small>${total?(100*values.get(b.key)/total).toFixed(1):0}%</small><strong>${moneyText(values.get(b.key))}</strong>`+icon('chevron-right'),`history(${a.id},${b.key})`,'bkRow')).join('')
  const past=state(a).items.filter(b=>b.closed)
  return block('Buckets',`<div class="bkPanel"><div>${chart(a,values)}</div><div>${rows}${past.length?'<details><summary>Archived buckets</summary>'+past.map(b=>btn(esc(b.name),'history('+a.id+','+b.key+')')).join('')+'</details>':''}</div></div>`,`<div class="row">${active(a).length?btn(icon('arrow-left-right')+' Move funds','transfer('+a.id+')'):''}${btn(icon('plus')+' New bucket','edit('+a.id+')')}</div>`)
 }
 function edit(id,key){
  const a=A[id],s=state(a),b=get(a,key),i=s.items.length
  const opts=(list,chosen,isColor)=>'<div class="bkChoices">'+list.map(v=>`<label title="${v}"><input type="radio" aria-label="${v}" name="${isColor?'color':'icon'}" value="${v}" ${chosen===v?'checked':''}><i ${isColor?'style="background:'+v+'"':''}>${isColor?'':icon(v)}</i></label>`).join('')+'</div>'
  drawer(key?'Edit bucket':'New bucket',input('Bucket name','name',key?b.name:'','text','required maxlength="32" placeholder="Travel"')+'<small>Color</small>'+opts(colors,key?b.color:colors[i%colors.length],true)+'<small>Icon</small>'+opts(icons,key?b.icon:icons[i%icons.length],false)+(key?pick('Position','order',active(a).map((_,j)=>[j,j+1]),active(a).indexOf(b)):money('Allocate from Unallocated ($)','amount',0)+'<small>'+moneyText(allocations(a).get(0))+' available</small>'+dateField('Starting date')),key?'Save changes':'Create bucket',d=>{
   const name=d.name.trim()
   if(!name||items(a).some(x=>x.key!==key&&x.name.toLowerCase()===name.toLowerCase()))throw Error('Enter a unique name.')
   const next={name,color:d.color,icon:d.icon}
   if(key){
    Object.assign(b,next)
    const list=active(a).filter(x=>x!==b)
    list.splice(+d.order,0,b);s.items=[...list,...s.items.filter(x=>x.closed)]
   }else{
    if(d.date<a.start||d.date>TODAY)throw Error('Choose a date within this account’s history.')
    s.items.push({...next,key:s.next,created:d.date})
    try{if(+d.amount)move(a,0,s.next,cents(d.amount),d.date)}catch(e){s.items.pop();throw e}
    s.next++
   }
   finish(a,key?'Bucket updated':'Bucket created')
  })
 }
 function transfer(id){
  const a=A[id],values=allocations(a)
  const rows=items(a).map(b=>`<div class="bkPick" data-key="${b.key}" style="--ink:${b.color}">${btn('<i></i><span>'+esc(b.name)+'</span><small>'+moneyText(values.get(b.key))+'</small><b></b>','choose('+b.key+')','bkChoose')}</div>`).join('')
  drawer('Move funds',`<div id="movePicker"><div class="between"><strong aria-live="polite">Select source</strong>${btn('Reset','resetMove()')}</div>${chart(a,values,false,true)}${rows}</div>`+money('Amount ($)','amount','',.01)+dateField()+'<small>Your account balance stays the same.</small>','Move funds',d=>{
   if(target==null)throw Error('Select a source and destination.')
   move(a,source,target,cents(d.amount),d.date);finish(a,'Funds moved')
  })
  resetMove()
 }
 let source,target
 function resetMove(){source=target=null;highlight()}
 function choose(k){
  if(source==null||target!=null){source=k;target=null}
  else if(k===source)source=null
  else target=k
  highlight()
 }
 function highlight(){
  const root=$('#movePicker')
  root.querySelector('strong').textContent=source==null?'Move from':target==null?'Move to':'Selected buckets'
  root.querySelector('button').disabled=source==null
  for(const row of root.querySelectorAll('[data-key]')){
   const k=+row.dataset.key,role=k===source?'From':k===target?'To':''
   row.querySelector('b').textContent=role
   row.classList.toggle('on',!!role)
   const slice=root.querySelector('[data-slice="'+k+'"]')
   if(slice)slice.style.opacity=source==null||role?1:.48
  }
  modal.querySelector('[role=alert]').textContent=''
 }
 function remove(id,k){
  const a=A[id],s=state(a),b=get(a,k)
  if(!k||b===base)return
  deleteDrawer('Delete bucket?',`<p>Delete ${esc(b.name)} and its allocation history? ${moneyText(allocations(a).get(k))} will return to Unallocated. Your account balance and transactions will stay intact.</p><p>This cannot be undone.</p>`,'Delete bucket',()=>{
   const remap=x=>x===k?0:x
   s.moves=s.moves.map(m=>({...m,from:remap(m.from),to:remap(m.to)})).filter(m=>m.from!==m.to)
   for(const e of db.events)if(partsFor(e,id)?.some(([key])=>key===k)){
    const parts=new Map()
    for(const [key,v] of partsFor(e,id))parts.set(remap(key),(parts.get(remap(key))||0)+v)
    e[e.id===id?'parts':'otherParts']=[...parts]
   }
   s.items=s.items.filter(x=>x!==b)
   finish(a,'Bucket deleted')
  })
 }
 function archive(id,k){
  const a=A[id],b=get(a,k),v=allocations(a).get(k)
  drawer('Archive bucket','<p>'+esc(b.name)+' will return '+moneyText(v)+' to Unallocated. Its history will remain available.</p>','Archive bucket',()=>{
   if(v)move(a,k,0,v,TODAY)
   b.closed=TODAY;finish(a,'Bucket archived')
  })
 }
 function history(id,k,range=180){
  const a=A[id],b=get(a,k),last=b.closed||TODAY,first=b.created||a.start
  const span=Math.min(range,age(first)-age(last))
  const events=[]
  for(const m of state(a).moves)if(m.from===k||m.to===k){
   const incoming=m.to===k
   events.push([m.date,(incoming?'From ':'To ')+get(a,incoming?m.from:m.to).name,(incoming?1:-1)*m.amount])
  }
  for(const e of transactions(id)){
   const part=partsFor(e,id)?.find(([key])=>key===k)
   if(part)events.push([e.date,e.type,part[1]])
   else if(!k&&!partsFor(e,id)){
    const sign=e.other===id?(['Buy','Payment'].includes(e.type)?-1:1):inflows.includes(e.type)?1:-1
    events.push([e.date,e.type,e.type==='Valuation'?null:sign*cents(e.amount)])
   }
  }
  if(!k)events.push([a.start,'Opening balance',cents(a.opening)])
  const days=[...new Set([age(last)+span,age(last),...events.map(e=>age(e[0])).filter(d=>d>=age(last)&&d<=age(last)+span)])].sort((x,y)=>y-x)
  const vals=days.map(d=>allocations(a,ago(d)).get(k)||0)
  const x=i=>span?400*(1-(days[i]-age(last))/span):400,low=Math.min(...vals),hi=Math.max(...vals)
  const y=i=>hi===low?64:116-104*(vals[i]-low)/(hi-low)
  const line=vals.map((v,i)=>i?'H'+x(i)+'V'+y(i):'M0 '+y(0)+'H'+x(0)).join('')
  const links=[['1M',30],['6M',180],['1Y',365],['All',Infinity]].map(([t,r])=>btn(t,`history(${id},${k},${r})`,range===r?'chosen':'')).join('')
  const list=events.sort((l,r)=>r[0].localeCompare(l[0])).map(([date,n,v])=>`<div class="bkEvent"><span>${esc(n)}<small>${fmt(date)}</small></span>${v===null?'—':signed(v/100)}</div>`).join('')
  const tools=b.closed?'<small>Archived '+fmt(last)+'</small>':'<div class="row">'+(active(a).length?btn(icon('arrow-left-right')+' Move funds',`transfer(${id})`):'')+'</div>'
  const content=`<div class="bkHistory" style="--ink:${b.color}"><div class="between"><strong>${moneyText(vals.at(-1))}</strong><div class="bkSwitch">${links}</div></div>
  <svg viewBox="0 0 400 130"><path d="M0 12H400M0 64H400M0 116H400" stroke="#ffffff16" stroke-dasharray="3 5"/><path d="${line}V130H0Z" fill="var(--ink)" opacity=".09"/><path d="${line}" stroke="var(--ink)" stroke-width="2" fill="none" stroke-linejoin="round"/>${vals.map((v,i)=>`<circle cx="${x(i)}" cy="${y(i)}" r="3" fill="var(--ink)"><title>${fmt(ago(days[i]))} · ${moneyText(v)}</title></circle>`).join('')}</svg>
  <div class="between"><small>${fmt(ago(days[0]))}</small><small>${fmt(last)}</small></div>${tools}<h3>Allocation history</h3>${list||'<small>No activity yet</small>'}</div>`
  const current=modal.querySelector('.bkHistory')
  if(modal.open&&current){
   const tmp=document.createElement('div')
   tmp.innerHTML=content
   current.querySelector('svg').replaceWith(tmp.querySelector('svg'))
   current.querySelector('svg').nextElementSibling.replaceWith(tmp.querySelector('.bkHistory>.between:nth-child(2)'))
   current.querySelectorAll('.bkSwitch button').forEach((el,i)=>el.className=tmp.querySelectorAll('.bkSwitch button')[i].className)
   return
  }
  const footer=!k?'':b.closed?act('Restore bucket',`Buckets.restore(${id},${k})`,'archive-restore','primary'):act('Edit bucket',`Buckets.edit(${id},${k})`,'pencil','primary')
  show(esc(b.name),content+cardFooter(footer))
  modal.className='drawer account-settings-drawer'
  if(k)cardActions('bucket',()=>remove(id,k),b.closed?null:()=>archive(id,k))
 }
 function restore(id,k){
  const a=A[id]
  delete get(a,k).closed
  finish(a,'Bucket restored')
 }
 function mount(a,t){
  drafts.length=0
  const transfer=t==='Transfer',amount=field('amount')
  function setup(account,side,anchor){
   drafts[side]?.root.remove()
   drafts[side]=null
   if(!account||!eligible(account)||!active(account).length)return
   const root=document.createElement('div')
   root.className='bucketEntry'
   anchor.closest('label').after(root)
   if(t==='Interest'){root.innerHTML='<small>Interest goes to Unallocated.</small>';return}
   const sign=side===1?1:transfer||t==='Withdraw'?-1:1
   const title=transfer?(side?'To':'From')+' · '+esc(account.name):sign>0?'Deposit into':'Withdraw from'
   const draft={a:account,side,root,title,key:0,split:false,parts:new Map(),sign,percent:false}
   drafts[side]=draft
   update(draft)
  }
  if(!['Transfer','Interest','Deposit','Withdraw',...earnedTypes].includes(t))return
  setup(a,0,amount)
  if(transfer){
   const other=field('other')
   const receive=()=>setup(other.value?A[+other.value]:null,1,other)
   other.addEventListener('change',receive)
   receive()
  }
  amount.addEventListener('input',()=>drafts.forEach(d=>{if(d)update(d,false)}))
 }
 function compute(draft){
  const {a,split,parts,percent,key,sign}=draft,total=cents(field('amount').value)
  const values=allocations(a),entries=split?[...parts]:[[key,total]]
  const assigned=sum(entries.map(x=>x[1]))
  const target=split&&percent?10000:total
  let error='',used=0,share=0
  const result=[]
  for(const [k,v] of entries){
   share+=v
   const portion=split&&percent?Math.round(total*share/10000)-used:v
   used+=portion
   const next=values.get(k)+sign*portion
   if(next<0)error=get(a,k).name+' is short by '+moneyText(-next)+'. Split the withdrawal or choose another bucket.'
   values.set(k,next)
   if(portion)result.push([k,sign*portion])
  }
  if(assigned!==target){
   const n=Math.abs(target-assigned)
   error=(percent?(n/100).toFixed(2)+'%':moneyText(n))+(assigned>target?' over the total':' left to allocate')
  }
  return {result,values,error,total}
 }
 function update(draft,rebuild=true){
  const {a,sign,split,key,parts,percent}=draft
  const {root,side,title}=draft,balances=allocations(a)
  if(rebuild){
   root.innerHTML=`<div class="between"><strong>${title}</strong></div><div class="bkGraphic"></div><div class="between">${btn(split?'Single bucket':'+ Split '+(sign>0?'deposit':'withdrawal'),'split('+side+')')}${split?`<div class="bkSwitch">${btn('Dollars','unit('+side+',false)',percent?'':'chosen')}${btn('Percent','unit('+side+',true)',percent?'chosen':'')}</div>`:''}</div>
   ${items(a).map(b=>{
    const on=split?parts.has(b.key):key===b.key
    return `<div class="bkPick ${on?'on':''}" style="--ink:${b.color}">${btn('<i></i><span>'+esc(b.name)+'</span><small data-after="'+b.key+'"></small>'+(on?icon('check'):''),'select('+side+','+b.key+')','bkChoose')}${split&&on?`<input type="number" min="0" step=".01" inputmode="decimal" aria-label="${esc(b.name)} ${percent?'percentage':'dollars'}" placeholder="${percent?'%':'$'}" value="${parts.get(b.key)/100||''}" oninput="Buckets.amount(${side},${b.key},this.value)">`:''}</div>`
   }).join('')}<div class="bkNotice" aria-live="polite"></div>`
   paint()
  }
  const {values,error,total}=compute(draft)
  const graphic=root.querySelector('.bkGraphic'),notice=root.querySelector('.bkNotice')
  const previous=new Map([...graphic.querySelectorAll('path')].map(el=>[el.dataset.slice,el.getAttribute('d')]))
  graphic.innerHTML=chart(a,error?balances:values,draft)
  if(!paused&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   for(const path of graphic.querySelectorAll('path')){
    const old=previous.get(path.dataset.slice),next=path.getAttribute('d')
    if(old&&old!==next)path.animate([{d:'path("'+old+'")'},{d:'path("'+next+'")'}],{duration:300,easing:'ease-out'})
   }
  }
  for(const [k,v] of balances){
   const target=root.querySelector('[data-after="'+k+'"]')
   if(target)target.textContent=moneyText(v)+(values.get(k)!==v?' → '+moneyText(values.get(k)):'')
  }
  notice.textContent=error||(!total?'Select a slice or bucket below.':'Balance after · '+moneyText(cents(book(a).funds)+sign*total))
  notice.classList.toggle('loss',!!error)
 }
 function attach(e){
  for(const draft of drafts){
   if(!draft?.root.isConnected||e.type==='Interest')continue
   const {a,side}=draft
   if(a.id!==(side?e.other:e.id))throw Error('Review the selected transfer accounts.')
   const {result,error}=compute(draft)
   if(error)throw Error(a.name+' · '+error)
   if(result.some(([k])=>k&&e.date<get(a,k).created))throw Error(a.name+' · The selected bucket did not exist on that date.')
   e[side?'otherParts':'parts']=result
  }
 }
 return {section,edit,history,transfer,archive,restore,mount,attach,checkHistory,allocations,
  remove,choose,resetMove,
  split(side){const draft=drafts[side];draft.split=!draft.split;draft.parts=new Map([[draft.key,0]]);draft.percent=false;update(draft)},
  unit(side,p){const draft=drafts[side];if(draft.percent===p)return;draft.percent=p;draft.parts.forEach((v,k)=>draft.parts.set(k,0));update(draft)},
  amount(side,k,v){const draft=drafts[side];draft.parts.set(k,cents(v));update(draft,false)},
  select(side,k){const draft=drafts[side];const {parts,split}=draft;if(split){if(parts.has(k))parts.delete(k);else parts.set(k,0)}else draft.key=k;update(draft)}
 }
})()
