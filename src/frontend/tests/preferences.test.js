import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { sourceFor } from './source.js'

function preferences(saved) {
  const context = vm.createContext({
    localStorage: {
      getItem: () => saved,
      setItem: (_, value) => { saved = value },
    },
  })
  vm.runInContext(sourceFor('model'), context)
  return expression => vm.runInContext(expression, context)
}

test('regional settings preview is separate from the saved settings', () => {
  const run = preferences('invalid')
  run("const draft = {...defaults, number:'12,34,567.89', date:'DD/MM/YYYY', clock:'24-hour'}")
  assert.match(run('moneyUSD(1234567.89, 2, draft)'), /12,34,567\.89/)
  assert.equal(run("regionalTime(new Date('2026-02-01T17:20Z'), draft, 'UTC')"), '17:20')
  assert.equal(run('display.date'), 'System')
  run('savePreferences(draft)')
  assert.equal(run("fmt('2026-02-01')"), '01/02/2026')
  assert.equal(run('readPreferences().date'), 'DD/MM/YYYY')
  assert.equal(run("regionalDate(new Date('2026-02-01'), display, true, 'America/New_York')"), '31/01/2026')
  assert.equal(run('num(1234567.89)'), '12,34,567.89')
  assert.throws(() => run("savePreferences({...draft, week:'invalid'})"))
  assert.equal(run('readPreferences().week'), 'System')
})

test('both calendars rotate headers and offsets together', () => {
  const run = preferences()
  run("savePreferences({...defaults,week:'Monday'})")
  assert.equal(run('weekdays()[0]'), 'Mo')
  assert.equal(run('weekIndex(0)'), 6)
  run("savePreferences({...defaults,week:'Sunday'})")
  assert.equal(run('weekdays()[0]'), 'Su')
  assert.equal(run('weekIndex(0)'), 0)
})

test('a failed write leaves preferences intact', () => {
  const run = preferences()
  run('localStorage.setItem = () => { throw Error("storage full") }')
  assert.throws(() => run('savePreferences({...defaults, reduce:true})'))
  assert.equal(run('display.reduce'), false)
})

test('income and schedules reopen as landing pages without shifting existing routes', () => {
  const run = preferences('invalid')
  assert.deepEqual(Array.from(run('choices.landing')), [
    'Overview', 'Accounts', 'Investments', 'Income', 'Schedules', 'Activity', 'Goals', 'Constellations', 'Tasks', 'NorthStar',
  ])
  for (const [landing, index] of [['Activity', 3], ['Tasks', 6], ['Income', 8], ['Schedules', 9], ['NorthStar', 10]]) {
    run(`savePreferences({...defaults, landing:'${landing}'})`)
    assert.equal(run('routePages.indexOf(readPreferences().landing)'), index)
  }
  assert.throws(() => run("savePreferences({...defaults, landing:'Settings'})"))
})
