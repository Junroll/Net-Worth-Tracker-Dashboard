import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { sourceFor, renderer, markup } from './source.js'

test('retired view links and preferences resolve to Overview without adding another history entry', () => {
  const location = { hash: '#Bubbles' }
  const context = vm.createContext({
    ...renderer,
    window: { scrollTo() {} },
    location,
    history: {
      replaceState(_, __, url) {
        location.hash = url
      },
    },
    document: { querySelector: () => null },
    matchMedia: () => ({ matches: false }),
    watchSession() {},
    resetHistory() {},
  })
  const run = (source) => vm.runInContext(source, context)
  run(sourceFor('model'))
  run(sourceFor('app'))
  run('db={preferences:{bubbles:true,pinned:true}};dismissDialog=render=()=>{};route()')
  assert.equal(location.hash, '#Overview')
  assert.equal(run('page'), 0)
  assert.equal(run('pages.includes("Bubbles")'), false)
})

test('goal editor only checks the saved account or bucket links', () => {
  const context = vm.createContext({
    ...renderer,
    pick: () => null,
    check: () => null,
    money: () => null,
    input: () => null,
  })
  const run = (source) => vm.runInContext(source, context)
  run(sourceFor('model'))
  run(sourceFor('goals'))
  run(
    "A=[{key:'a1',name:'Cash & <Trip>',type:'Checking',buckets:{items:[{key:2,name:'Travel'}]}},{key:'a2',name:'Savings',type:'Savings'}]",
  )
  assert.doesNotMatch(markup(run('Goals.settings({links:[]})')), /checked=/)
  const html = markup(run("Goals.settings({links:['a1:2']})"))
  assert.match(html, /Cash &amp; &lt;Trip&gt;/)
  const selected = html.match(/<input[^>]+checked=[^>]+>/g)
  assert.equal(selected.length, 1)
  assert.match(selected[0], /value="a1:2"/)
})
