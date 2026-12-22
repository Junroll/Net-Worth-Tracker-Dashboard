import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {renderer, sourceFor, markup} from './source.js'

const supportUrl=readFileSync(new URL('../src/core/support-url.txt',import.meta.url),'utf8')
function drawer(desktop){
  const calls=[]
  const icon=()=>null
  const context=vm.createContext({
    ...renderer,supportUrl,isTauri:()=>desktop,invoke:(...args)=>calls.push(args),
    useState:value=>[value,()=>{}],Heart:icon,Coffee:icon,LockKeyhole:icon,X:icon,ArrowUpRight:icon,
  })
  const view=vm.runInContext(sourceFor('Support')+'\nSupport()',context)
  return {view,calls}
}

test('browser support goes directly to Stripe without sending a referrer',()=>{
  const {view,calls}=drawer(false)
  const html=markup(view)
  assert.match(supportUrl.trim(),/^https:\/\/buy\.stripe\.com\/[A-Za-z0-9]+$/)
  assert.ok(html.includes('href="'+supportUrl.trim()+'"'))
  assert.match(html,/target="_blank" rel="noopener noreferrer"/)
  assert.deepEqual(calls,[])
})

test('desktop waits for Continue and passes no ledger or URL to the native command',async()=>{
  const {view,calls}=drawer(true)
  function find(node){
    if(node?.props?.className==='primary supportCta')return node
    return renderer.React.Children.toArray(node?.props?.children).map(find).find(Boolean)
  }
  assert.deepEqual(calls,[])
  const action=find(view)
  assert.equal(action.type,'button')
  await action.props.onClick()
  assert.deepEqual(calls,[['open_support_checkout']])
})
