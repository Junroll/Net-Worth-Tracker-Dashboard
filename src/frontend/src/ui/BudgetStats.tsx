import { useLayoutEffect, useRef } from 'react'

type Stat = {label:string, amount:string, warning?:boolean}

export function BudgetStats({items,code}:{items:Stat[],code:string}){
  const grid=useRef<HTMLDivElement>(null)
  const currency=code==='USD'?'':code
  const values=items.map(({amount})=>currency?amount.replace(currency,'').trim():amount)
  const signature=JSON.stringify(values)
  useLayoutEffect(()=>{
    const root=grid.current!
    const numbers=Array.from(root.querySelectorAll('strong'))
    let width=-1
    function fit(){
      width=root.clientWidth
      if(!width)return
      root.removeAttribute('data-columns')
      // Measure in the actual serif font after grouping, sign and decimals are formatted.
      for(const columns of (width<740?[2,1]:[4,2,1])){
        root.dataset.columns=String(columns)
        numbers.forEach(n=>n.style.removeProperty('font-size'))
        const sizes=numbers.map(n=>{
          const base=parseFloat(getComputedStyle(n).fontSize)
          return Math.min(base,base*(n.clientWidth-3)/Math.max(1,n.firstElementChild!.getBoundingClientRect().width))
        })
        const common=Math.min(...sizes.slice(1))
        if(columns>1 && Math.min(common,sizes[0])<18)continue
        numbers.forEach((n,i)=>n.style.fontSize=Math.floor((i?common:sizes[0])*10)/10+'px')
        break
      }
    }
    fit()
    const observer=new ResizeObserver(()=>{if(width!==root.clientWidth)fit()})
    observer.observe(root)
    document.fonts.addEventListener('loadingdone',fit)
    return ()=>{observer.disconnect();document.fonts.removeEventListener('loadingdone',fit)}
  },[signature])
  return <div className="nsStats" ref={grid}>{items.map((item,i)=>
    <div key={i} className={item.warning?'nsRed':''}>
      <span>{item.label}{currency&&<small> · {currency}</small>}</span>
      <strong aria-label={item.amount}><b>{values[i]}</b></strong>
    </div>)}</div>
}
