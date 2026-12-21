import { useSyncExternalStore } from 'react'

// Task changes and review confirmations have no effect on chart data.
let version = 0
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const snapshot = () => version
export function useActionUpdates() {
  useSyncExternalStore(subscribe, snapshot)
}
export function notifyActionUpdates() {
  version++
  listeners.forEach(listener => listener())
}
