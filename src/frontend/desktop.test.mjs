import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { edition, installerVersion, select } from './desktop-variant.mjs'

test('default Lab is isolated from production even with an inherited public key', () => {
  process.env.LUMEN_UPDATE_PUBLIC_KEY = 'public-fixture'
  process.env.LUMEN_EDITION = 'production'
  const lab = select()
  const prod = edition('production')
  assert.equal(process.env.LUMEN_UPDATE_PUBLIC_KEY, undefined)
  assert.equal(lab.identifier, 'app.lumen.lab')
  assert.equal(prod.identifier, 'app.lumen.local')
  assert.equal(lab.productName, 'Lumen Lab')
  assert.equal(lab.binary, 'lumen-lab')
  assert.equal(lab.config.plugins.updater, null)
  assert.equal(lab.config.app.windows[0].title, lab.productName)
  assert.equal(lab.config.mainBinaryName, lab.binary)
  assert.equal(lab.config.bundle.windows.nsis.installerIcon, 'icons/lab/icon.ico')
  assert.ok(lab.config.bundle.icon.includes('icons/lab/icon.icns'))
  assert.equal(lab.config.bundle.linux.deb.files['/usr/lib/lumen-lab/ledger'], lab.service)
  assert.ok(!JSON.stringify(lab.config).includes('app.lumen.local'))
  for (const field of ['identifier', 'binary', 'service', 'productName', 'icons', 'artwork'])
    assert.notEqual(lab[field], prod[field])
  assert.throws(() => edition('unknown'))
})

test('branding changes only the three editable gradient stops', () => {
  const svg = readFileSync('src-tauri/lumen.svg', 'utf8')
  const lab = edition().icon(svg)
  assert.notEqual(lab, svg)
  assert.equal(edition('production').icon(svg), svg)
  const geometry = text => text.replace(/stop-color="#[\da-f]{6}"/g, '')
  assert.equal(geometry(lab), geometry(svg))
})

test('installer ordering survives hour, day and year changes without a manifest bump', () => {
  const dates = ['2028-12-30T23:59:59Z', '2028-12-31T00:00:00Z', '2028-12-31T00:00:01Z',
    '2028-12-31T00:59:59Z', '2028-12-31T01:00:00Z', '2029-01-01T00:00:00Z'].map(s => new Date(s))
  let last = -1
  for (const date of dates) {
    const fields = installerVersion(date).split('.').map(Number)
    assert.ok(fields.length === 3 && fields.every(x => Number.isInteger(x) && x >= 0 && x < 65536))
    const current = fields.reduce((v, field) => v * 65536 + field)
    assert.ok(current > last)
    last = current
    const lab = edition('lab', date, '47')
    assert.equal(lab.prefix, 'Lumen_Lab_' + lab.version + '_build47')
    assert.equal(edition('production', date, '47').native, lab.version)
  }
})
