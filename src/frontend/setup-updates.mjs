// Read-only audit. Restore existing credentials through the protected environment UI.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const repo = process.argv[2] || 'Junroll/Net-Worth-Tracker-Dashboard'
if (!/^Junroll\/[a-zA-Z0-9_.-]+$/.test(repo) || repo.toLowerCase() === 'junroll/lumen-releases')
  throw Error('Specify the trusted Junroll source repository.')
function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' }).trim()
}
const env = JSON.parse(gh('api', 'repos/' + repo + '/environments/production'))
if (!env.deployment_branch_policy?.custom_branch_policies) throw Error('Restrict production to main.')
const rules = JSON.parse(gh('api', 'repos/' + repo + '/environments/production/deployment-branch-policies'))
const [rule] = rules.branch_policies
if (rules.total_count !== 1 || rule.type !== 'branch' || rule.name !== 'main')
  throw Error('Allow only the main branch in production.')
const pub = readFileSync(join(homedir(), '.config/lumen-release/lumen.key.pub'), 'utf8').trim()
if (!pub || gh('variable', 'get', 'LUMEN_UPDATE_PUBLIC_KEY', '--repo', repo) !== pub)
  throw Error('Restore the original public key.')
function names(...args) {
  return gh('secret', 'list', '--repo', repo, ...args, '--json', 'name', '--jq', '.[].name').split('\n')
}
const environment = names('--env', 'production')
const repository = names()
for (const name of ['TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD', 'LUMEN_RELEASE_TOKEN']) {
  if (!environment.includes(name) || repository.includes(name))
    throw Error(name + ' must be scoped exclusively to production. See docs/UPDATES.md.')
}
console.log('Production scope and public key verified. No credentials or releases changed.')
