const key = 'lumen.setup.completed'

interface Ledger {
  planner?: {months: Record<string, unknown>, templates: unknown[]}
  accounts: unknown[]
  events: unknown[]
  goals: unknown[]
  tasks: unknown[]
  constellations: {graph: {nodes?: unknown[], paths?: unknown[]}}
}

// An existing ledger must never be treated as a new install after an upgrade.
export function needsSetup(data: Ledger) {
  if (data.planner && (Object.keys(data.planner.months).length || data.planner.templates.length)) return false
  const graph = data.constellations?.graph
  if ([data.accounts, data.events, data.goals, data.tasks, graph?.nodes ?? [], graph?.paths ?? []]
    .some(rows => !Array.isArray(rows) || rows.length)) return false
  try { return localStorage.getItem(key) !== '1' } catch { return true }
}

export function rememberSetup() {
  try { localStorage.setItem(key, '1') } catch { /* Private browsing may disable storage. */ }
}

export function restartSetup() {
  localStorage.removeItem(key)
  history.replaceState(null, '', location.pathname + location.search)
  location.reload()
}
