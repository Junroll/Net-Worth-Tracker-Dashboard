import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { renderer, sourceFor, markup } from './source.js'
import { nextDate, upcomingPayments, reviewDue } from '../src/core/tasks.ts'

test('calendar schedules preserve the original day across February and leap years', () => {
  assert.equal(nextDate('2026-01-31', 'Monthly'), '2026-02-28')
  assert.equal(nextDate('2026-02-28', 'Monthly', 31), '2026-03-31')
  assert.equal(nextDate('2024-02-29', 'Annually'), '2025-02-28')
  assert.equal(nextDate('2027-02-28', 'Annually', 29), '2028-02-29')
  assert.equal(nextDate('2026-12-31', 'Biweekly'), '2027-01-14')
  assert.equal(nextDate('2026-10-31', 'Quarterly'), '2027-01-31')
  assert.equal(nextDate('2026-08-31', 'Semiannually'), '2027-02-28')
  assert.equal(nextDate('2026-03-08', 'Daily'), '2026-03-09')
  assert.equal(nextDate('2026-03-08', 'Never'), null)
})

test('seven-day payment totals use cents and exclude transfers and inactive rows', () => {
  const bill = { date: '2027-01-01', action: 'Payment', amount: 0.1 }
  const { rows, total } = upcomingPayments([
    bill, { ...bill, action: 'Withdraw', date: '2027-01-07', amount: 0.2 },
    { ...bill, date: '2027-01-08' }, { ...bill, date: '2026-12-31' },
    { ...bill, action: 'Transfer' }, { ...bill, done: true },
    { ...bill, template: true }, { ...bill, paused: true },
  ], bill.date)
  assert.equal(total, 0.3)
  assert.equal(rows.length, 2)
})

test('account review interval is inclusive and zero disables reviews', () => {
  assert.equal(reviewDue('2026-01-01', 30, '2026-01-30'), false)
  assert.equal(reviewDue('2026-01-01', 30, '2026-01-31'), true)
  assert.equal(reviewDue('2026-01-01', 0, '2026-12-31'), false)
})

test('empty dashboard has no sample actions and system reviews stay separate', () => {
  const context = vm.createContext({
    ...renderer, upcomingPayments, nextDate, usd: String, useState: v => [v],
    reminders: () => [], empty: x => x, tile: () => null,
  })
  const run = code => vm.runInContext(code, context)
  run(sourceFor('model'))
  run(sourceFor('tasks'))
  run("db={tasks:[]}; A=[]; TODAY='2027-01-11'")
  assert.equal(run('pendingActions()'), false)
  assert.match(markup(run('Tasks()')), /No personal tasks/)
  run("reminders=()=>[{id:0,name:'Checking',checked:'2026-09-01',remind:30}]")
  assert.match(markup(run('Tasks()')), /Account reviews/)
  assert.equal(run('pendingActions()'), true)
  run("db.tasks=[{id:1,title:'Pay rent',date:TODAY,action:'Withdraw',amount:500}]")
  assert.match(markup(run('Tasks()')), /Pay rent/)
  assert.match(markup(run('taskSummary(false)')), /My tasks/)
  assert.doesNotMatch(markup(run('taskSummary(true)')), /Pay rent/)
  run("layout='Calendar'")
  assert.match(markup(run('Tasks()')), /January 2027/)
  run("layout='List'; A=[{id:0,key:'i9',type:'Credit card',name:'Travel'}]; db.events=[{id:0,key:'b1',type:'Statement',amount:100,date:TODAY}]")
  assert.match(markup(run('Tasks()')), /100 remaining/)
  run("db.events.push({id:0,type:'Payment',statement:'b1',amount:60,date:TODAY})")
  assert.match(markup(run('Tasks()')), /40 remaining/)
  run("db.events.push({id:0,type:'Payment',statement:'b1',amount:40,date:TODAY})")
  assert.doesNotMatch(markup(run('Tasks()')), /Open statements/)
  run('db.events.pop()')
  assert.match(markup(run('Tasks()')), /40 remaining/)
  run("tab='Templates'")
  assert.match(markup(run('Tasks()')), /No saved templates/)
  assert.doesNotMatch(markup(run('Tasks()')), /Use template/)
  run("db.tasks.push({id:2,template:true,preset:'monthly',hidden:true,title:'Removed'})")
  assert.equal(run('library().length'), 0)
  run("db.tasks.push({id:3,template:true,preset:'taxes',title:'Customized'}, {id:4,template:true,title:'My own'})")
  assert.equal(run('library().length'), 2)
  const saved = markup(run('Tasks()'))
  assert.match(saved, /Customized/)
  assert.match(saved, /My own/)
  assert.doesNotMatch(saved, /Removed/)
  assert.match(saved, /Use template/)
})
