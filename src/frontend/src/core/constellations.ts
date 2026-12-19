interface Milestone {
  id: number
  parents: {id:number}[]
}

export function orderMilestones<T extends Milestone>(nodes:T[]):T[] {
  const out:T[] = []
  const seen = new Set<number>()
  while (out.length < nodes.length) {
    const batch = nodes.filter(n => !seen.has(n.id) && n.parents.every(p => seen.has(p.id)))
    if (!batch.length) throw Error('This connection creates a loop. Choose a different milestone.')
    for (const n of batch) {
      if (seen.has(n.id)) throw Error('Duplicate milestone.')
      seen.add(n.id)
      out.push(n)
    }
  }
  return out
}

export function arrangeMilestones(nodes:Milestone[], shown:Milestone[], vertical:boolean) {
  const levels:Record<number,number> = {}
  const counts:Record<number,number> = {}
  const out:Record<number,[number,number]> = {}
  const visible = new Set(shown)
  for (const n of orderMilestones(nodes).filter(n => visible.has(n))) {
    const level = Math.max(0,...n.parents.map(p => (levels[p.id]??-1)+1))
    levels[n.id] = level
    const index = counts[level] || 0
    counts[level] = index+1
    out[n.id] = vertical ? [index*188,level*180] : [level*223,index*165]
  }
  return out
}
