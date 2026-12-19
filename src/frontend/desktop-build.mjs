import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { verifyLedger } from './verify-local.mjs'

// Build native installers only. Check the binary shipped inside the package,
// including the filename that the Rust shell resolves next to its executable.
const target = { darwin: 'app', win32: 'nsis', linux: 'deb' }[process.platform]
if (!target) throw new Error('Unsupported desktop build host')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })
run(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'build', '--bundles', target])
const bundle = resolve('src-tauri', 'target', 'release', 'bundle')
const scratch = mkdtempSync(join(tmpdir(), 'Lumen bundle '))
try {
  let folder, artifact
  if (target === 'app') {
    const app = join(bundle, 'macos', 'Lumen.app')
    folder = join(app, 'Contents', 'MacOS')
    artifact = join(bundle, 'Lumen-' + version + '-macOS.zip')
    run('ditto', ['-c', '-k', '--keepParent', app, artifact])
  } else {
    const root = join(bundle, target)
    const suffix = target === 'deb' ? '.deb' : '-setup.exe'
    const matches = readdirSync(root).filter(file => file.endsWith(suffix) && file.includes(version))
    if (matches.length !== 1) throw new Error('Expected one current installer in ' + root)
    artifact = join(root, matches[0])
    if (target === 'deb') {
      run('dpkg-deb', ['--extract', artifact, scratch])
      folder = join(scratch, 'usr', 'bin')
    } else {
      run('7z', ['x', '-y', '-o' + scratch, artifact])
      const shell = readdirSync(scratch, { recursive: true })
        .find(file => basename(file).toLowerCase() === 'lumen.exe')
      if (!shell) throw new Error('Installer is missing Lumen.exe')
      folder = dirname(join(scratch, shell))
    }
  }
  const ext = target === 'nsis' ? '.exe' : ''
  if (!existsSync(join(folder, 'lumen' + ext))) throw new Error('Missing Lumen shell in ' + folder)
  verifyLedger(join(folder, 'lumen-local' + ext))
  console.log('Verified bundled ledger in', artifact)
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 })
}
