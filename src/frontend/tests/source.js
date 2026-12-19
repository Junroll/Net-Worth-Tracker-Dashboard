import { readFileSync } from 'node:fs'
import ts from 'typescript'
const ledger = ts.transpile(readFileSync(new URL('../src/core/ledger.ts',import.meta.url),'utf8'),
  {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}).replace(/^export /gm,'')

// Run individual controllers against the deterministic VM fixtures used in the ledger tests.
export function sourceFor(name) {
  const folder = name === 'model' ? 'core' : 'ui'
  const prelude = name === 'model' ? ledger : ''
  return prelude + readFileSync(new URL('../src/'+folder+'/'+name+'.js',import.meta.url),'utf8')
    .replace(/^export function /gm,'function ').replace(/^(import |export ).*$/gm,'')
}
