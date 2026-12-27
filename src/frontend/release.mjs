import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function assets(files, version) {
  function one(suffix) {
    const hits = files.filter(name => name.endsWith(suffix) && name.includes('_' + version + '_'))
    if (hits.length !== 1) throw Error('Expected exactly one ' + suffix + ' for ' + version)
    return hits[0]
  }
  one('_aarch64.dmg')
  one('_x86_64.dmg')
  return {
    'darwin-aarch64': one('_aarch64.app.tar.gz'),
    'darwin-x86_64': one('_x86_64.app.tar.gz'),
    'windows-x86_64': one('_x64-setup.exe'),
    'linux-x86_64': one('_amd64.deb')
  }
}

function keyId(encoded) {
  const line = Buffer.from(encoded, 'base64').toString().split('\n')[1]
  const bytes = Buffer.from(line, 'base64')
  if (bytes.length < 10) throw Error('Invalid key or signature')
  return bytes.subarray(2, 10).toString('hex')
}

function prepare(dir) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  const changelog = readFileSync('../../docs/CHANGELOG.md', 'utf8')
  const notes = changelog.split('## [' + version + ']')[1]?.split('\n## [')[0]
    .split('\n').slice(1).join('\n').trim().replace(/^### /gm, '')
  if (!notes) throw Error('Missing release notes')
  const { GITHUB_REPOSITORY, LUMEN_UPDATE_PUBLIC_KEY, TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD } = process.env
  if (!GITHUB_REPOSITORY || !LUMEN_UPDATE_PUBLIC_KEY || !TAURI_SIGNING_PRIVATE_KEY || !TAURI_SIGNING_PRIVATE_KEY_PASSWORD)
    throw Error('Missing updater configuration')
  const manifest = { version, notes, pub_date: new Date().toISOString(), platforms: {} }
  for (const [target, file] of Object.entries(assets(readdirSync(dir), version))) {
    const path = join(dir, file)
    execFileSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'signer', 'sign', '--app-version', version, path])
    const signature = readFileSync(path + '.sig', 'utf8').trim()
    if (keyId(signature) !== keyId(LUMEN_UPDATE_PUBLIC_KEY)) throw Error('Signing key mismatch')
    const url = 'https://github.com/' + GITHUB_REPOSITORY + '/releases/download/v' + version + '/' + file
    manifest.platforms[target] = { url, signature }
  }
  writeFileSync(join(dir, 'latest.json'), JSON.stringify(manifest, null, 2))
  writeFileSync(join(dir, '..', 'release-notes.txt'), notes)
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) prepare(process.argv[2])
