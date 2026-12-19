// Build on the destination OS so Python extensions match the Tauri host.
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

const host = execFileSync('rustc',['-vV'],{encoding:'utf8'}).match(/^host: (\S+)/m)[1]
const dist = fileURLToPath(new URL('./src-tauri/binaries',import.meta.url))
const temp = mkdtempSync(join(tmpdir(),'lumen-'))
mkdirSync(dist,{recursive:true})
try {
  execFileSync('uv', ['run','--locked','--with','pyinstaller==6.22.3','python','-m','PyInstaller',
    '--noconfirm','--onefile','--name','lumen-local-'+host,'--collect-all','curl_cffi',
    '--collect-data','yfinance','--copy-metadata','yfinance','--collect-data','pytz',
    '--workpath',join(temp,'work'),'--specpath',join(temp,'spec'),'--distpath',dist,'desktop.py'],
    {cwd:new URL('../backend/',import.meta.url),stdio:'inherit'})
} finally {
  rmSync(temp,{recursive:true,force:true})
}
