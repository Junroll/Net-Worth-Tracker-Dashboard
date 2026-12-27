// Run locally with the repository owner's GitHub CLI login. Never print key material.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('.', import.meta.url)))
process.umask(0o077)
const repo = process.argv[2] || 'Junroll/Net-Worth-Tracker-Dashboard'
if (!/^Junroll\/[a-zA-Z0-9_.-]+$/.test(repo) || repo.toLowerCase() === 'junroll/lumen-releases')
  throw Error('Specify the trusted Junroll source repository, never the public downloads repository.')
function gh(args, input) {
  return execFileSync('gh', [...args, '--repo', repo], { encoding: 'utf8', input }).trim()
}
const dir = join(homedir(), '.config', 'lumen-release')
const key = join(dir, 'lumen.key')
const password = join(dir, 'password')
const read = path => readFileSync(path, 'utf8').trim()
const names = kind => gh([kind, 'list', '--json', 'name', '--jq', '.[].name']).split('\n')
const secrets = names('secret')
if (!secrets.includes('LUMEN_RELEASE_TOKEN')) throw Error('Add the LUMEN_RELEASE_TOKEN Actions secret in ' + repo + ' first.')
const configured = names('variable').includes('LUMEN_UPDATE_PUBLIC_KEY')
if (configured) {
  if (!existsSync(key+'.pub') || gh(['variable','get','LUMEN_UPDATE_PUBLIC_KEY']) !== read(key+'.pub'))
    throw Error('An updater key is already configured. Restore the original key before continuing.')
} else {
  if (!existsSync(key)) {
    if (process.argv[2]) throw Error('Restore the original Lumen signing key before migrating repositories.')
    if (secrets.some(name => name.startsWith('TAURI_SIGNING_PRIVATE_KEY')))
      throw Error('Existing signing secrets detected. Restore the original keys first.')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const pass = randomBytes(32).toString('hex')
    writeFileSync(password, pass, { flag: 'wx', mode: 0o600 })
    execFileSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js','signer','generate','--ci','-p',pass,'-w',key], {stdio:'ignore'})
  }
  const pub = read(key+'.pub')
  gh(['secret','set','TAURI_SIGNING_PRIVATE_KEY'], read(key))
  gh(['secret','set','TAURI_SIGNING_PRIVATE_KEY_PASSWORD'], read(password))
  gh(['variable','set','LUMEN_UPDATE_PUBLIC_KEY','--body',pub])
}
console.log('Signing configured. Keep an encrypted backup of', dir, 'and never commit it.')
if (process.argv[2]) process.exit(0) // Migration only. Publish through the next normal version bump.
const sha = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const runs = JSON.parse(gh(['run','list','--branch','lumen-dev','--commit',sha,'--json','databaseId,status,workflowName']))
const run = runs.find(r => r.workflowName === 'Desktop packages')
if (!run || run.status !== 'completed') throw Error('Run this command again after the Desktop packages run for this commit finishes.')
gh(['run','rerun',String(run.databaseId)])
console.log('Rebuilding with signing enabled at https://github.com/' + repo + '/actions/runs/' + run.databaseId)
