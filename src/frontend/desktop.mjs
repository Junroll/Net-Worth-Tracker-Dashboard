import { execFileSync } from 'node:child_process'
import { features, generate, select, tauri } from './desktop-variant.mjs'

const [command, kind] = process.argv.slice(2)
if (command === 'check') {
  // Share debug dependencies only. Installer outputs have independent targets.
  for (const name of ['lab', 'production']) {
    const info = select(name)
    generate(info)
    delete process.env.CARGO_TARGET_DIR
    execFileSync('cargo', ['test', '--manifest-path', 'src-tauri/Cargo.toml', ...features(info)], {
      env: {...process.env, TAURI_CONFIG: JSON.stringify(info.config)}, stdio: 'inherit'
    })
  }
} else if (command === 'dev') {
  tauri(select(kind), 'dev')
} else if (command === 'prepare') {
  generate(select(process.env.LUMEN_EDITION))
  execFileSync(process.execPath, ['package-local.mjs'], {stdio:'inherit'})
} else {
  throw Error('Use desktop:dev, desktop:check or desktop:build with lab or production.')
}
