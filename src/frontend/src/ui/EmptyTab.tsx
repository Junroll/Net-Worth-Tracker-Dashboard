import { Icon } from './Icon'

export function EmptyTab({icon,title,description,label,action,children}:{
  icon:string; title:string; description:string; label:string; action:()=>void; children?:React.ReactNode
}){
  return <section className="setupEmpty">
    <Icon name={icon}/><h2>{title}</h2>
    <p>{description}</p>
    <button className="primary" onClick={action}><Icon name="plus"/>{label}</button>
    {children}
  </section>
}
