import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { sourceFor } from './source.js'

function store(localRequest) {
  const context = vm.createContext({ localRequest, structuredClone, window: { addEventListener() {} } })
  return vm.runInContext(sourceFor('plannerStore') + '\n;({plannerBook, installPlanner, savePlanner})', context)
}

test('planner saves the latest edit after an in-flight write with the new revision', async () => {
  const writes = []
  const s = store(async (_, book) => {
    writes.push(book)
    return { ok: true, json: async () => ({ revision: book.revision + 1 }) }
  })
  const book = s.plannerBook()
  book.months['2026-12'] = { track: false }
  const saving = s.savePlanner()
  book.months['2026-12'].track = true
  s.savePlanner()
  s.savePlanner()
  await saving
  assert.deepEqual(writes.map(b => [b.revision, b.months['2026-12'].track]), [[0, false], [1, true]])
  assert.equal(book.revision, 2)
})

test('a revision conflict preserves local edits and stops automatic writes', async () => {
  let writes = 0
  const s = store(async () => {
    writes++
    return { ok: false, status: 409 }
  })
  const local = s.plannerBook()
  await s.savePlanner()
  s.installPlanner({ revision: 1, months: {}, templates: [] })
  await s.savePlanner()
  assert.equal(writes, 1)
  assert.equal(s.plannerBook(), local)
})
