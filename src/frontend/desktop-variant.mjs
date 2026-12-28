import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = path => readFileSync(path, 'utf8')
const base = JSON.parse(read('src-tauri/tauri.conf.json'))
const version = JSON.parse(read('package.json')).version
const cli = 'node_modules/@tauri-apps/cli/tauri.js'

// Order local and CI installers by UTC. All three fields fit Windows version words.
export function installerVersion(date) {
  const year = date.getUTCFullYear()
  const day = 1 + Math.floor((date.getTime() - Date.UTC(year, 0, 1)) / 86400000)
  return [year, day * 100 + date.getUTCHours(), date.getUTCMinutes() * 60 + date.getUTCSeconds()].join('.')
}

export function edition(kind = 'lab', built = new Date(), run = null) {
  if (!['lab', 'production'].includes(kind)) throw Error('Select lab or production')
  const lab = kind === 'lab'
  const identifier = lab ? 'app.lumen.lab' : base.identifier
  const productName = lab ? 'Lumen Lab' : base.productName
  const binary = lab ? 'lumen-lab' : 'lumen'
  const native = lab ? installerVersion(built) : version
  const icons = lab ? 'icons/lab' : 'icons'
  const artwork = 'gen/installer/' + kind
  const service = 'binaries/' + kind + '/lumen-local'
  const prefix = lab ? 'Lumen_Lab_' + version + '_' + (run ? 'build' + run : 'local') : 'Lumen_' + version
  const colors = lab ? ['#83ffe1', '#19dcc9', '#00a5c8'] : ['#15dfbb', '#168cf7', '#8c3ce7']
  const icon = svg => lab ? svg.replace('#15dfbb', colors[0]).replace('#168cf7', colors[1]).replace('#8c3ce7', colors[2]) : svg
  const config = {
    productName, identifier, version: native,
    ...(lab && {
      mainBinaryName: binary,
      plugins: { updater: null },
      app: { windows: [{...base.app.windows[0], title: productName}] },
    }),
    build: { frontendDist: '../dist-' + kind },
    bundle: {
      icon: base.bundle.icon.map(file => file.replace('icons', icons)),
      linux: { deb: { files: {
        ['/usr/lib/' + binary + '/ledger']: service,
        ['/usr/share/metainfo/' + identifier + '.metainfo.xml']: artwork + '/metainfo.xml'
      } } },
      windows: { nsis: {
        installerIcon: icons + '/icon.ico', uninstallerIcon: icons + '/icon.ico',
        headerImage: artwork + '/header.bmp', sidebarImage: artwork + '/welcome.bmp'
      } },
    },
  }
  if (lab) config.bundle.longDescription = base.bundle.longDescription.replace('Lumen Local', productName)
  if (process.platform === 'win32') config.bundle.resources = {[service + '/']: 'ledger/'}
  return {lab, kind, identifier, productName, binary, version, native, icons, artwork, service,
    prefix, colors, icon, config, run, built: built.toISOString()}
}

export function select(kind) {
  const info = edition(kind, new Date(process.env.LUMEN_BUILT || Date.now()), process.env.GITHUB_RUN_NUMBER || null)
  const {lab, identifier, productName, version, colors, run, built, native} = info
  let commit = 'unavailable'
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8', stdio:['ignore','pipe','ignore']}).trim()
  } catch { /* Local source archives may have no Git metadata. */ }
  if (process.env.GITHUB_ACTIONS && commit === 'unavailable') throw Error('Missing revision')
  process.env.LUMEN_EDITION = info.kind
  process.env.LUMEN_IDENTIFIER = identifier
  process.env.LUMEN_BINARY = info.binary
  process.env.LUMEN_BUILD = JSON.stringify({lab, identifier, productName, version, native, colors, run, built, commit})
  process.env.CARGO_TARGET_DIR = resolve('src-tauri/target', info.kind)
  if (lab) delete process.env.LUMEN_UPDATE_PUBLIC_KEY
  return info
}

export function generate(info) {
  const dir = 'src-tauri/' + info.artwork
  mkdirSync(dir, {recursive:true})
  const source = dir + '/mark.svg'
  writeFileSync(source, info.icon(read('src-tauri/lumen.svg')))
  const meta = read('src-tauri/app.lumen.local.metainfo.xml')
  writeFileSync(dir + '/metainfo.xml', info.lab
    ? meta.replace('app.lumen.local', info.identifier).replace('Lumen Local', info.productName)
        .replace('>Lumen<', '>' + info.productName + '<').replace('Lumen.desktop', info.productName + '.desktop')
    : meta)
  execFileSync(process.execPath, [cli, 'icon', source, '-o', 'src-tauri/' + info.icons], {stdio:'inherit'})
}

export const features = info => info.lab ? [] : ['--features', 'production-updates']

export function tauri(info, command, args = []) {
  execFileSync(process.execPath, [cli, command, '--config', JSON.stringify(info.config),
    ...features(info), ...args], {stdio:'inherit'})
}
