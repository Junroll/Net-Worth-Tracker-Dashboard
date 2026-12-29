import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { compile, sourceFor, renderer } from './source.js'
import { updateStore } from '../src/core/updates.ts'

const fixture = JSON.parse(readFileSync(new URL('../../../tests/reference.json', import.meta.url)))
const base = '/api/dashboard'
const wire = value => JSON.parse(JSON.stringify(value))

function harness(native, extra = {}) {
  const calls = [], replies = []
  function answer() {
    assert.ok(replies.length, 'Unexpected request')
    return replies.shift()
  }
  const context = vm.createContext({
    ...renderer, Response, structuredClone, isTauri: () => native,
    display: fixture.preferences, A: [], TODAY: fixture.day,
    syncRates: async () => {}, requiredCodes: () => ['USD'], rateOn: () => ({ rate: 1 }),
    invoke: async (...args) => { calls.push(wire(args)); return answer() },
    fetch: async (...args) => {
      calls.push(wire(args))
      const { status, body } = answer()
      return new Response(status === 204 ? null : body, { status })
    },
    ...extra,
  })
  const run = code => vm.runInContext(code, context)
  run(compile('core/transport.ts'))
  return { calls, context, run, replies, reply: (body, status = 200) =>
    replies.push({ status, body: JSON.stringify(body) }) }
}

for (const native of [true, false]) {
  test((native ? 'desktop' : 'browser') + ' API controller through real localRequest', async () => {
    const { run, calls, context, reply, replies } = harness(native)
    run(sourceFor('api'))
    reply({ today: fixture.day })
    await run('start(true, async () => false)')
    assert.deepEqual(calls.pop(), native
      ? ['dashboard', { message: { path: base, payload: null, startupCurrency: 'CAD' } }]
      : [base, { cache: 'no-store' }])
    reply({}, 204)
    assert.equal(await run("request(null, 'a +/b')"), null)
    assert.deepEqual(calls.pop(), native
      ? ['dashboard', { message: { path: base + '?since_quotes=a%20%2B%2Fb', payload: null } }]
      : [base + '?since_quotes=a%20%2B%2Fb', { cache: 'no-store' }])
    for (const [suffix, payload, status, result] of fixture.steps) {
      if (suffix === '/planner' || suffix === '/rates') continue
      reply(result, status)
      const request = context.request(structuredClone(payload), null, suffix)
      if (status === 200) assert.deepEqual(await request, result)
      else await assert.rejects(request, { message: result.detail })
      assert.deepEqual(calls.pop(), native
        ? ['dashboard', { message: { path: base + suffix, payload } }]
        : [base + suffix, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload) }])
    }
    reply({ detail: [{ loc: ['body','draft','date'], msg: 'Invalid day' }] }, 422)
    await assert.rejects(context.request(), /draft.date Invalid day/)
    replies.push({ status: 503, body: '' })
    await assert.rejects(context.request(), /Could not reach the local ledger/)
  })
}

test('transact keeps array IDs separate from account tags and preserves source distinctions', async () => {
  const { run, context, reply, calls } = harness(true, {
    A: [{ key: 'a7' }, { key: 'i9' }], selected: 0, ticker: '',
    modal: { querySelector: () => null }, historyState: {}, done() {},
  })
  run(sourceFor('api'))
  run('install=()=>{}; setSelected=()=>{}')
  for (const field of [{}, {source:null}, {source:''}, {source:'null'}]) {
    reply({ key: 'i9' })
    reply({})
    const event = { id: 1, other: 0, date: fixture.day, amount: 7, type: 'Transfer', ...field }
    assert.equal(await context.transact(event), true)
    assert.deepEqual(calls.splice(0), [
      ['dashboard', { message: { path: base, payload: {
        ...event, other: 'a7', key: 'i9', op: 'transaction', day: fixture.day,
      } } }],
      ['dashboard', { message: { path: base } }],
    ])
  }
})

test('boot and Mac Escape report exact native metadata and panel state', async () => {
  let sync
  const { run, calls, replies } = harness(true, {
    display: { ...fixture.preferences, privateStart: false }, version: 'test', desktop: { identifier: 'app.lumen.lab' }, location: { hash: '#Overview' },
    setupQuickMenu() {}, monitorBackups() {}, applyMotion() {}, start: async () => {},
    window: { addEventListener() {} }, navigator: { platform: 'MacIntel' },
    document: { getElementById() {}, querySelector: () => ({}), querySelectorAll: () => [] },
    matchMedia: () => ({ addEventListener() {} }),
    performance: { mark() {}, measure: () => ({ duration: 12.5 }) },
    requestAnimationFrame: fn => fn(),
    MutationObserver: class { constructor(cb) { sync = cb } observe() {} },
  })
  replies.push(null, null, null)
  run(compile('main.tsx'))
  await new Promise(resolve => setImmediate(resolve))
  run('document.querySelectorAll=()=>[{}]')
  sync()
  assert.deepEqual(calls, [
    ['panel_open', { open: false }],
    ['dashboard_ready', { version: 'test', identifier: 'app.lumen.lab', viewMs: 12.5 }],
    ['panel_open', { open: true }],
  ])
})

test('automatic policy, picker cancellation, clipped binary reads and close', async () => {
  const { run, calls, replies, reply } = harness(true)
  run(sourceFor('Automatic'))
  reply({ enabled: false })
  assert.deepEqual(await run("call('status')"), { enabled: false })
  assert.deepEqual(calls.pop(), ['dashboard', { message: { path: '/desktop/automatic',
    payload: { action: 'status', preferences: fixture.preferences } } }])
  run(compile('ui/nativeBackup.ts'))
  const part = new ArrayBuffer(2)
  replies.push(null, { id: 4, name: 'Example.lumen', size: 7 }, part, null)
  assert.equal(await run('chooseBackup()'), null)
  const file = await run('chooseBackup()')
  assert.equal(await file.slice(5, 20).arrayBuffer(), part)
  file.close()
  assert.deepEqual(calls, [['choose_backup'], ['choose_backup'],
    ['read_backup', { id: 4, offset: 5, length: 2 }], ['close_backup', { id: 4 }]])
})

test('production monitors once, passes the reviewed version and Lab stays inert', async () => {
  const timers = []
  const { run, calls, replies } = harness(true, {
    updateStore, document: { querySelector: () => null },
    window: { setInterval: (fn, ms) => timers.push([fn, ms]) },
  })
  replies.push({ version: 'fixture', notes: 'sample' }, null, null)
  run(sourceFor('Updates') + '\nmonitor(); monitor()')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [['check_update']])
  assert.equal(timers.length, 1)
  assert.equal(timers[0][1], 86400000)
  await run('updates.install()')
  assert.deepEqual(calls[1], ['install_update', { version: 'fixture' }])
  const lab = harness(true)
  lab.run(compile('ui/ManualUpdates.ts'))
  assert.equal(lab.run('UpdateNotice()'), null)
  assert.equal(lab.run('UpdateSettings()'), null)
  assert.deepEqual(lab.calls, [])
})

test('archive preferences and planner snapshot remain valid client inputs', async () => {
  assert.ok(vm.runInNewContext(sourceFor("model") + "\nvalidPreferences(prefs)", { prefs: fixture.preferences }))
  const { run, reply, calls, context } = harness(true, { window: { addEventListener() {} } })
  run(sourceFor('plannerStore'))
  const plan = fixture.steps.find(([path]) => path === '/planner')[1]
  context.installPlanner(structuredClone(plan))
  reply({ revision: 1 })
  await context.savePlanner()
  assert.deepEqual(calls, [['dashboard', { message: { path: base + '/planner', payload: plan } }]])
  assert.equal(run('plannerBook().revision'), 1)
})

test('desktop export uses transfer token, explicit offsets and handles picker cancellation', async () => {
  const { run, reply, calls } = harness(true, {
    backupWriter: async () => async bytes => bytes,
    decode: value => Buffer.from(value, 'base64'),
    encode: bytes => bytes.toString('base64'),
    Date: class extends Date { constructor() { super('2026-01-31T17:00:00Z') } },
  })
  run(compile('ui/backupTransfer.ts'))
  reply({ token: 'fake' })
  reply({ phase: 'download', size: 2 })
  reply({ file: 'QUI=' })
  reply({ cancelled: true })
  await assert.rejects(run("new BackupTransfer(()=>{}).save(true,'')"), /Cancelled/)
  const storage = base + '/storage'
  assert.deepEqual(calls.map(([, {message}]) => message), [
    { path: storage, payload: { action: 'transfer', step: 'export', token: '',
      complete: true, preferences: fixture.preferences } },
    { path: storage, payload: { action: 'transfer', step: 'status', token: 'fake' } },
    { path: storage, payload: { action: 'transfer', step: 'read', token: 'fake', offset: 0 } },
    { path: base + '/download', payload: { token: 'fake', offset: 0, file: 'QUI=', last: true,
      suggestion: 'Lumen-2026-01-31T17-00-00.lumen' } },
  ])
})

test('startup FX can use only the local dated cache', async () => {
  const { run, reply, calls } = harness(true)
  run(compile('core/fx.ts'))
  reply({ rates: { '2026-01-27': 2 }, ok: true })
  await run("updateSeries('CAD','2026-01-27','2026-01-31',false,true)")
  assert.deepEqual(calls, [['dashboard', { message: { path: base + '/rates',
    payload: { code: 'CAD', start: '2026-01-27', force: false, cached_only: true } } }]])
  assert.equal(run("exchange(10,'CAD','USD','2026-01-31')"), 5)
  assert.equal(run("rateOn('CAD','2026-01-26')"), null)
})
