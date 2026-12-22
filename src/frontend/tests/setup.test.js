import test from 'node:test'
import assert from 'node:assert/strict'
import { needsSetup, rememberSetup, restartSetup } from '../src/core/setup.ts'

const empty = {accounts:[],tasks:[],goals:[],events:[],constellations:{graph:{}}}

test('first launch, skip, reopen and confirmed deletion', t => {
  const entries = new Map()
  const calls = []
  const globals = {
    localStorage: {getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)},
    history: {replaceState:(_,__,url)=>calls.push(url)},
    location: {pathname:'/',search:'',reload:()=>calls.push('reload')},
  }
  for (const [key,value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key])
  }
  assert.equal(needsSetup(empty),true)
  rememberSetup()
  assert.equal(needsSetup(empty),false)
  restartSetup()
  assert.deepEqual(calls,['/','reload'])
  assert.equal(needsSetup(empty),true)
})

test('existing, archived and partial ledgers bypass onboarding',()=>{
  for(const field of ['accounts','events','tasks','goals'])
    assert.equal(needsSetup({...empty,[field]:[{archived:true}]}),false)
  for(const field of ['nodes','paths'])
    assert.equal(needsSetup({...empty,constellations:{graph:{[field]:[{}]}}}),false)
  assert.equal(needsSetup({}),false)
})
