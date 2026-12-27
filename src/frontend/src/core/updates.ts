export type Release = { version: string, notes: string }
type Status = { release?: Release, busy?: 'checking' | 'installing', message?: string, disabled?: boolean }
export function updateStore(check: () => Promise<Release | null>, install: (version: string) => Promise<void>) {
  let state: Status = {}
  const listeners = new Set<() => void>()
  function set(next: Status) {
    state = next
    listeners.forEach(notify => notify())
  }
  return {
    snapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
    async check() {
      if (state.busy || state.disabled) return
      set({ release: state.release, busy: 'checking' })
      try {
        const release = await check()
        set(release ? { release } : { message: 'Lumen is up to date.' })
      } catch (error) {
        set(error === 'disabled'
          ? { disabled: true, message: 'In-app updates are unavailable in this build.' }
          : { release: state.release, message: 'Couldn’t check for updates. Try again later.' })
      }
    },
    async install() {
      const release = state.release
      if (state.busy || !release) return
      set({ release, busy: 'installing' })
      try {
        await install(release.version)
      } catch (error) {
        if (error === 'install') {
          set({ release, message: 'Installation failed or was cancelled. Check permissions and try again.' })
          return
        }
        set(error === 'changed'
          ? { message: 'The release changed. Check again before installing.' }
          : { release, message: 'Update failed. Check your connection and try again.' })
      }
    }
  }
}
