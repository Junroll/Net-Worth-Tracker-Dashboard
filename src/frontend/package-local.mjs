// Freeze the service on the target OS. A cross-compiled shell cannot run host extensions.
import { execFileSync } from 'node:child_process'
import { edition } from './desktop-variant.mjs'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { verifyLedger } from './verify-local.mjs'

const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch]
const os = { darwin: 'apple-darwin', win32: 'pc-windows-msvc', linux: 'unknown-linux-gnu' }[process.platform]
if (!arch || !os) throw new Error('Build on a supported native desktop host.')
const host = arch + '-' + os
if (process.env.TAURI_ENV_TARGET_TRIPLE && process.env.TAURI_ENV_TARGET_TRIPLE !== host) {
  throw new Error('Use Node and Python for the native Tauri target ' + process.env.TAURI_ENV_TARGET_TRIPLE)
}
const name = 'lumen-local'
const info = edition(process.env.LUMEN_EDITION)
const dist = resolve('src-tauri/binaries', info.kind)
const temp = mkdtempSync(join(tmpdir(), 'lumen-'))
try {
  mkdirSync(dist, { recursive: true })
  const hook = join(temp, 'identity.py')
  writeFileSync(hook, `import sys\nsys._lumen_identity = ("${info.identifier}", ${info.lab ? 'True' : 'False'})\n`)
  execFileSync('uv', [
    'run', '--locked', '--with', 'pyinstaller==6.22.3', 'python', '-m', 'PyInstaller',
    '--add-data', resolve('../backend/app/migrations/sql') + ':app/migrations/sql',
    '--noconfirm', '--onedir', '--runtime-hook', hook, '--exclude-module', 'pytest', '--name', name, '--collect-all', 'curl_cffi',
    '--collect-data', 'yfinance', '--copy-metadata', 'yfinance', '--collect-data', 'pytz',
    '--copy-metadata', 'apscheduler', '--collect-all', 'keyring',
    ...(process.platform === 'win32' ? ['--collect-data', 'tzdata'] : []),
    '--workpath', join(temp, 'work'), '--specpath', join(temp, 'spec'),
    '--distpath', dist, 'desktop.py'
  ], { cwd: new URL('../backend/', import.meta.url), stdio: 'inherit' })
  verifyLedger(join(dist, name, name + (process.platform === 'win32' ? '.exe' : '')), info)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
