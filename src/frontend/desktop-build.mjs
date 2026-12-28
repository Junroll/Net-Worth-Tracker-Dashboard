import { execFileSync, spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync, mkdtempSync, readdirSync, readlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { select, tauri } from './desktop-variant.mjs'
import { verifyLedger } from './verify-local.mjs'

// Build native installers only. Check the binary shipped inside the package,
// including the installed runtime layout resolved by the Rust shell.
const target = { darwin: 'dmg', win32: 'nsis', linux: 'deb' }[process.platform]
if (!target) throw new Error('Unsupported desktop build host')
const info = select(process.argv[2])
const { productName, identifier, native, binary, version, prefix, lab } = info
if (!lab) {
  assert.equal(process.argv[2], 'production', 'Production packaging requires explicit selection')
  assert.equal(productName, 'Lumen')
  assert.equal(identifier, 'app.lumen.local')
  const base = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
  assert.equal(base.app.windows[0].title, productName)
}
const appName = productName + '.app'
const output = resolve(process.env.CARGO_TARGET_DIR, 'installers')
const bundle = resolve(process.env.CARGO_TARGET_DIR, 'release', 'bundle')
await rm(bundle, { recursive: true, force: true })
await rm(output, { recursive: true, force: true })
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })
// Tauri's recursive signing can give an ad-hoc Python bootloader the
// hardened runtime without an Apple team to sign its embedded libraries.
const args = target === 'dmg' ? ['--bundles', 'app', '--no-sign'] : ['--bundles', target]
run(process.execPath, ['installer/artwork.mjs'])
tauri(info, 'build', args)
const assets = resolve('dist-' + info.kind, 'assets')
const js = readdirSync(assets).filter(name => name.endsWith('.js')).map(name => readFileSync(join(assets, name), 'utf8')).join('')
for (const command of ['check_update', 'install_update']) assert.equal(js.includes(command), !lab)
assert.ok(js.includes(identifier))
const scratch = mkdtempSync(join(tmpdir(), 'Lumen bundle '))
try {
  let folder, artifact
  const root = join(bundle, target)
  if (target === 'dmg') {
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
    const runtime = resolve('src-tauri', info.service)
    const frozen = join(runtime, 'lumen-local')
    // Preserve the framework links made by PyInstaller before signing the app.
    run('ditto', [runtime, join(bundle, 'macos', appName, 'Contents', 'Resources', 'ledger')])
    const staging = join(scratch, 'image')
    const staged = join(staging, appName)
    mkdirSync(staging)
    mkdirSync(root, { recursive: true })
    run('ditto', [join(bundle, 'macos', appName), staged])
    // Sign only the shell. Preserve the independently signed nested code.
    run('codesign', ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime', staged])
    // Archive the finished app, including the ledger and its framework symlinks.
    if (!lab) run('/usr/bin/tar', ['--no-mac-metadata', '-czf', join(root, `Lumen_${version}_${arch}.app.tar.gz`), '-C', staging, appName])
    artifact = join(root, prefix + '_' + arch + '.dmg')
    run('uvx', ['--from', 'dmgbuild==1.6.7', 'dmgbuild', '-s', 'installer/dmg.py',
      '-D', 'app=' + staged, '-D', 'icon=' + resolve('src-tauri', info.icons, 'icon.icns'),
      '-D', 'background=' + resolve('src-tauri', info.artwork, 'install.png'), productName, artifact])
    const mount = join(scratch, 'mounted')
    const app = join(scratch, appName)
    mkdirSync(mount)
    run('hdiutil', ['verify', artifact])
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, artifact])
    try {
      if (readlinkSync(join(mount, 'Applications')) !== '/Applications' ||
          !existsSync(join(mount, '.DS_Store')) || !existsSync(join(mount, '.background.tiff'))) {
        throw new Error('Incomplete Finder installer layout')
      }
      run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', join(mount, appName)])
      run('ditto', [join(mount, appName), app])
    } finally {
      run('hdiutil', ['detach', mount])
    }
    const plist = field => execFileSync('plutil', ['-extract', field, 'raw', '-o', '-', join(app, 'Contents', 'Info.plist')], {encoding:'utf8'}).trim()
    assert.equal(plist('CFBundleIdentifier'), identifier)
    assert.equal(plist('CFBundleName'), productName)
    assert.equal(plist('CFBundleExecutable'), binary)
    assert.equal(plist('CFBundleShortVersionString'), native)
    run('cmp', [resolve('src-tauri', info.icons, 'icon.icns'), join(app, 'Contents', 'Resources', plist('CFBundleIconFile'))])
    folder = join(app, 'Contents', 'MacOS')
    const ledger = join(folder, '..', 'Resources', 'ledger', 'lumen-local')
    run('cmp', [frozen, ledger])
    const signature = spawnSync('codesign', ['-dv', '--verbose=4', ledger], { encoding: 'utf8' })
    if (signature.status !== 0 || !signature.stderr.includes('Signature=adhoc') ||
        /flags=.*\b(runtime|library-validation)\b/.test(signature.stderr)) {
      throw new Error('Unexpected macOS development ledger signature. ' + signature.stderr)
    }
    run('codesign', ['--verify', '--strict', '--verbose=2', ledger])
    console.log('Verified identical PyInstaller executable after signing and DMG extraction.')
    run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])
  } else {
    const suffix = target === 'deb' ? '.deb' : '-setup.exe'
    const matches = readdirSync(root).filter(file => file.endsWith(suffix) && file.includes(native))
    if (matches.length !== 1) throw new Error('Expected one current installer in ' + root)
    artifact = join(root, matches[0])
    if (target === 'deb') {
      run('dpkg-deb', ['--extract', artifact, scratch])
      folder = join(scratch, 'usr', 'bin')
      const field = key => execFileSync('dpkg-deb', ['-f', artifact, key], {encoding:'utf8'}).trim()
      assert.equal(field('Package'), binary)
      assert.equal(field('Version'), native)
      assert.equal(field('Architecture'), 'amd64')
      const share = join(scratch, 'usr', 'share')
      const desktop = readdirSync(join(share, 'applications')).find(file => file.endsWith('.desktop'))
      const meta = readFileSync(join(share, 'metainfo', identifier + '.metainfo.xml'), 'utf8')
      const launcher = readFileSync(join(share, 'applications', desktop), 'utf8').split(/\r?\n/)
      assert.ok(launcher.includes('Name=' + productName) && launcher.includes('Exec=' + binary) && launcher.includes('Icon=' + binary))
      assert.ok(readdirSync(join(share, 'icons'), {recursive:true}).some(path => basename(path) === binary + '.png'))
      if (!desktop || !meta.includes('>' + desktop + '<')) throw new Error('Mismatched Linux launcher')
    } else {
      const product = execFileSync('powershell.exe', ['-NoProfile', '-Command',
        '(Get-Item -LiteralPath $env:LUMEN_INSTALLER).VersionInfo.ProductName'],
        {encoding:'utf8', env:{...process.env, LUMEN_INSTALLER:artifact}}).trim()
      assert.equal(product, productName)
      run('7z', ['x', '-y', '-o' + scratch, artifact])
      const shell = readdirSync(scratch, { recursive: true })
        .find(file => basename(file).toLowerCase() === binary + '.exe')
      if (!shell) throw new Error('Installer is missing Lumen.exe')
      folder = dirname(join(scratch, shell))
    }
  }
  const ext = target === 'nsis' ? '.exe' : ''
  if (!existsSync(join(folder, binary + ext))) throw new Error('Missing Lumen shell in ' + folder)
  if (lab) {
    const shell = readFileSync(join(folder, binary + ext))
    assert.ok(!shell.includes('Junroll/lumen-releases'), 'Production update feed found in Lab')
  }
  const runtime = target === 'dmg' ? join(folder, '..', 'Resources', 'ledger')
    : target === 'deb' ? join(folder, '..', 'lib', binary, 'ledger') : join(folder, 'ledger')
  verifyLedger(join(runtime, 'lumen-local' + ext), info)
  console.log('Verified bundled ledger in', artifact)
  if (process.env.LUMEN_VERIFY_DESKTOP === '1') {
    const data = join(scratch, 'test-profile', identifier)
    const env = { ...process.env, LUMEN_LAUNCH_TEST: dirname(data), LUMEN_EXPECTED_VERSION: version, LUMEN_NATIVE_VERSION: native }
    if (target === 'dmg') {
      // Finder launches without the runner's Python environment or build tools.
      env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
      for (const key of Object.keys(env)) {
        if (/^(PYTHON|VIRTUAL_ENV|DYLD_|UV_)/.test(key)) delete env[key]
      }
    }
    for (const launch of ['first', 'reopen']) {
      const result = spawnSync(join(folder, binary + ext), [], {
        env,
        cwd: scratch, stdio: 'inherit', timeout: 90000, killSignal: 'SIGKILL'
      })
      if (result.error) throw result.error
      if (result.status === 43) throw new Error('Bundled frontend or native version differs from ' + version)
      if (result.status !== 42 || !existsSync(join(data, 'lumen.db'))) {
        throw new Error('Desktop failed to render the dashboard. Exit status ' + result.status)
      }
      console.log('Desktop startup', launch, readFileSync(join(data, 'dashboard-ready-ms'), 'utf8'))
    }
    console.log('Verified desktop launch, local ledger connection, rendered overview and version', version)
  }
  mkdirSync(output, {recursive:true})
  const name = {dmg: basename(artifact), deb: prefix + '_amd64.deb', nsis: prefix + '_x64-setup.exe'}[target]
  copyFileSync(artifact, join(output, name))
  console.log('Verified installer', name, productName, identifier, native)
  if (!lab && target === 'dmg') {
    const archive = artifact.replace(/\.dmg$/, '.app.tar.gz')
    copyFileSync(archive, join(output, basename(archive)))
  }
} finally {
  // Windows can keep the extracted EXE or the test profile locked while
  // the sidecar and WebView2 finish shutting down. Retry transient locks.
  await rm(scratch, { recursive: true, force: true, maxRetries: 15, retryDelay: 250 })
}
