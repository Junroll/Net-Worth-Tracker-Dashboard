import {
  isValidElement,
  cloneElement,
  Fragment,
  useState,
  type ReactNode,
  type ReactElement,
  type Ref,
} from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'

// Preserve the distinction between an empty list and a populated list for empty states.
export function sequence(items: ReactNode[]) {
  const rows = items
    .filter((row) => row != null && row !== false && row !== '')
    .map((row, index) => (isValidElement(row) && row.key === null ? cloneElement(row, { key: index }) : row))
  return rows.length ? rows : null
}

type Panel = ReactElement<{ ref?: Ref<Element> }>
const updates = new WeakMap<Element, (next: Panel) => void>()

// Updating the selected panel leaves nearby forms, focus and chart state in place.
function Region({ initial }: { initial: Panel }) {
  const [{ panel, revision }, set] = useState({ panel: initial, revision: 0 })
  return cloneElement(panel, {
    key: revision,
    ref: (el: Element | null) => {
      if (!el) return
      updates.set(el, (next) => set({ panel: next, revision: revision + 1 }))
      return () => {
        updates.delete(el)
      }
    },
  })
}
export function region(panel: Panel) {
  return <Region initial={panel} />
}
export function replaceContent(target: Element, next: ReactElement<{ initial: Panel }>) {
  const update = updates.get(target)
  if (!update) throw Error('Cannot update a detached panel')
  flushSync(() => update(next.props.initial))
}

// Interactive plots, menus and editors are independent React roots. A new dialog gets
// its own container so that Back can restore the previous form with its draft intact.
const roots = new WeakMap<Element, Root>()
let version = 0
export function mountContent(target: Element, content: ReactNode) {
  if (target instanceof HTMLDialogElement) {
    const host = document.createElement('div')
    host.dataset.dialogBody = ''
    target.replaceChildren(host)
    target = host
  }
  let root = roots.get(target)
  if (!root) {
    root = createRoot(target)
    roots.set(target, root)
  }
  const view = <Fragment key={++version}>{content}</Fragment>
  flushSync(() => root.render(view))
}
export function insertContent(target: Element, position: InsertPosition, content: ReactNode) {
  const host = document.createElement('div')
  host.style.display = 'contents'
  target.insertAdjacentElement(position, host)
  mountContent(host, content)
}
