import { planningSources } from '../core/planningFx'
import { db, TODAY, A } from '../core/model'
import { plannerBook } from './plannerStore'

export const rateSources=(accounts=A,goals=db.goals,today=TODAY,book=plannerBook())=>
  planningSources(accounts,goals||[],book,today)
