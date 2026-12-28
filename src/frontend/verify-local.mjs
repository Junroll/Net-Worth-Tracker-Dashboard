import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Exercise the same newline-delimited protocol as the native shell. No live prices needed.
export function verifyLedger(binary, info) {
  const root = mkdtempSync(join(tmpdir(), 'Lumen test '))
  const cwd = join(root, info.identifier)
  mkdirSync(cwd)
  const legacy = join(cwd, 'networth-dev.db')
  if (info.lab) writeFileSync(legacy, 'leave legacy alone')
  const path = '/api/dashboard'
  function request(...messages) {
    const input = messages.map(m => JSON.stringify(m)).join('\n') + '\n'
    const output = execFileSync(binary, [], {
      cwd, input, env: { ...process.env, LUMEN_TIMINGS: '1' }, encoding: 'utf8', timeout: 90000, windowsHide: true,
      stdio: ['pipe', 'pipe', 'inherit']
    })
    const replies = output.trim().split('\n').map(line => JSON.parse(line))
    assert.equal(replies.length, messages.length)
    return replies
  }
  try {
    const name = 'Café – 東京'
    const [empty, created, denied] = request(
      { path }, { path, payload: { op: 'create', type: 'Savings', name, amount: 12.34 } },
      { path: '/api/ledger/' }
    )
    assert.equal(empty.status, 200)
    assert.deepEqual(JSON.parse(empty.body).accounts, [])
    assert.equal(created.status, 200)
    assert.equal(denied.status, 404)
    const account = JSON.parse(created.body).key
    // Simulate an upgrade after the ledger has closed, then verify a second launch.
    const ledger = join(cwd, 'lumen.db')
    assert.ok(existsSync(ledger))
    if (!info.lab) {
      assert.ok(!existsSync(legacy))
      renameSync(ledger, legacy)
    }
    const [saved] = request({path, payload: {
      op: 'save_task', draft: {title: 'Review ' + name, date: '2027-01-31',
        repeat: 'Monthly', action: 'Review balance', account}
    }})
    assert.equal(saved.status, 200)
    assert.ok(existsSync(ledger))
    if (info.lab) assert.equal(readFileSync(legacy, 'utf8'), 'leave legacy alone')
    else assert.ok(!existsSync(legacy))
    const [reopened, policy] = request({ path }, {path: '/desktop/automatic', payload: {action:'status'}})
    assert.equal(policy.status, 200)
    assert.equal(JSON.parse(policy.body).enabled, false)
    assert.equal(reopened.status, 200)
    const snapshot = JSON.parse(reopened.body)
    assert.equal(snapshot.accounts.length, 1)
    assert.equal(snapshot.accounts[0].name, name)
    assert.equal(snapshot.accounts[0].key, JSON.parse(created.body).key)
    assert.equal(snapshot.events[0].amount, 12.34)
    assert.equal(snapshot.tasks.length, 1)
    assert.equal(snapshot.tasks[0].account, account)
    assert.equal(snapshot.tasks[0].date, '2027-01-31')
    assert.equal(snapshot.tasks[0].title, 'Review ' + name)
    const [storage] = request({ path: path + '/storage', payload: { action: 'usage' } })
    assert.equal(storage.status, 200)
    const usage = JSON.parse(storage.body)
    assert.ok(usage.groups['Ledger & system'] > 0)
    assert.equal(Object.values(usage.groups).reduce((sum, bytes) => sum + bytes, 0), usage.total)
    const [backup] = request({ path: path + '/storage', payload: { action: 'export', complete: true } })
    assert.equal(backup.status, 200)
    const file = JSON.parse(backup.body).file
    assert.equal(Buffer.from(file, 'base64').subarray(0, 8).toString(), 'LUMEN02\n')
    const [preview] = request({ path: path + '/storage', payload: { action: 'preview', file } })
    assert.equal(preview.status, 200)
    assert.equal(JSON.parse(preview.body).scheduled_tasks, 1)
    const [restored] = request({ path: path + "/storage", payload: { action: "restore", file, confirm: "RESTORE" } })
    assert.equal(restored.status, 200)
    assert.equal(JSON.parse(restored.body).accounts, 1)
    console.log('Verified v2 backup and preview in the bundled ledger.')
    console.log('Verified local ledger startup, private pipe, writes, restart and clean exit.')
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
