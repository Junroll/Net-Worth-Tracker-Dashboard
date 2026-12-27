import test from 'node:test'
import assert from 'node:assert/strict'
import { updateStore } from '../src/core/updates.ts'
import { assets } from '../release.mjs'

test('only a reviewed update can install, overlapping checks are skipped',async()=>{
  const called=[]
  const store=updateStore(async()=>{called.push('check');return {version:'4',notes:'new'}},async v=>called.push(v))
  await store.install()
  await Promise.all([store.check(),store.check()])
  assert.equal(store.snapshot().release.notes,'new')
  await Promise.all([store.install(),store.install()])
  assert.deepEqual(called,['check','4'])
})
test('offline check keeps last offer, changed release requires another review',async()=>{
  let offline=false
  const store=updateStore(async()=>{if(offline)throw Error();return {version:'4'}},async()=>{throw 'changed'})
  await store.check()
  offline=true
  await store.check()
  assert.equal(store.snapshot().release.version,'4')
  await store.install()
  assert.equal(store.snapshot().release,undefined)
  assert.match(store.snapshot().message,/changed/)
})
test('unsigned builds do not offer updates',async()=>{
  const store=updateStore(async()=>{throw 'disabled'},async()=>assert.fail())
  await store.check()
  assert.equal(store.snapshot().disabled,true)
  await store.install()
})
test('all installers and both finished Mac apps must be present exactly once',()=>{
  const files=['aarch64.dmg','x86_64.dmg','aarch64.app.tar.gz','x86_64.app.tar.gz','amd64.deb','x64-setup.exe'].map(x=>'Lumen_3.11.0_'+x)
  const map=assets(files,'3.11.0')
  assert.equal(map['darwin-aarch64'],files[2])
  assert.equal(map['darwin-x86_64'],files[3])
  assert.equal(map['linux-x86_64'],files[4])
  assert.equal(map['windows-x86_64'],files[5])
  assert.throws(()=>assets(files.slice(1),'3.11.0'))
  assert.throws(()=>assets([...files,files[0]],'3.11.0'))
  assert.throws(()=>assets(files,'3.11.1'))
})
test('cancelled installer keeps the release available for retry',async()=>{
  const store=updateStore(async()=>({version:'4'}),async()=>{throw 'install'})
  await store.check()
  await store.install()
  assert.match(store.snapshot().message,/cancelled/)
  assert.equal(store.snapshot().release.version,'4')
})

test('release publication, manifest and desktop client share the permanent repository', async () => {
  const { readFileSync } = await import('node:fs')
  const read = path => readFileSync(new URL(path, import.meta.url),'utf8')
  const repo = 'Junroll/lumen-releases'
  const root = 'https://github.com/' + repo + '/releases'
  assert.deepEqual(JSON.parse(read('../src-tauri/tauri.conf.json')).plugins.updater.endpoints,[root+'/latest/download/latest.json'])
  assert.ok(read('../src-tauri/src/updates.rs').includes('"'+root+'"'))
  const workflow = read('../../../.github/workflows/desktop.yml')
  assert.ok(workflow.includes('GH_REPO: '+repo))
  assert.ok(workflow.includes('secrets.LUMEN_RELEASE_TOKEN'))
  assert.ok(!workflow.includes('--target "$GITHUB_SHA"'))
})
