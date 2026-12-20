import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, mkdtempSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { verifyLedger } from './verify-local.mjs'

// Build native installers only. Check the binary shipped inside the package,
// including the filename that the Rust shell resolves next to its executable.
const target = { darwin: 'dmg', win32: 'nsis', linux: 'deb' }[process.platform]
if (!target) throw new Error('Unsupported desktop build host')
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })
run(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'build', '--bundles', target])
const bundle = resolve('src-tauri', 'target', 'release', 'bundle')
const scratch = mkdtempSync(join(tmpdir(), 'Lumen bundle '))
try {
  let folder, artifact
  const root = join(bundle, target)
  const suffix = { dmg: '.dmg', deb: '.deb', nsis: '-setup.exe' }[target]
  const matches = readdirSync(root).filter(file => file.endsWith(suffix) && file.includes(version))
  if (matches.length !== 1) throw new Error('Expected one current installer in ' + root)
  artifact = join(root, matches[0])
  if (target === 'dmg') {
    const mount = join(scratch, 'mounted')
    const app = join(scratch, 'Lumen.app')
    mkdirSync(mount)
    run('hdiutil', ['verify', artifact])
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, artifact])
    try {
      run('ditto', [join(mount, 'Lumen.app'), app])
    } finally {
      run('hdiutil', ['detach', mount])
    }
    folder = join(app, 'Contents', 'MacOS')
    run('codesign', ['--verify', '--strict', '--verbose=2', join(folder, 'lumen-local')])
    run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])
  } else {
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
  if (process.env.LUMEN_VERIFY_DESKTOP === '1') {
    const data = join(scratch, 'test-profile')
    const result = spawnSync(join(folder, 'lumen' + ext), [], {
      env: { ...process.env, LUMEN_LAUNCH_TEST: data },
      cwd: scratch, stdio: 'inherit', timeout: 90000, killSignal: 'SIGKILL'
    })
    if (result.error) throw result.error
    if (result.status !== 42 || !existsSync(join(data, 'networth-dev.db'))) {
      throw new Error('Desktop failed to render the dashboard. Exit status ' + result.status)
    }
    console.log('Verified desktop launch, local ledger connection and rendered overview.')
  }
} finally {
  // Windows can keep the extracted EXE or the test profile locked while
  // the sidecar and WebView2 finish shutting down. Retry transient locks.
  await rm(scratch, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 })
}
